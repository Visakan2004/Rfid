import 'dotenv/config';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';

function sanitizeError(err) {
  return String(err?.message || err || 'Unknown error').replace(
    /postgres(?:ql)?:\/\/[^\s]+/gi,
    'postgresql://***REDACTED***'
  );
}

function getTopologicalTables(sqliteDb) {
  const tables = sqliteDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map(r => r.name);

  const deps = new Map();
  for (const name of tables) {
    const fks = sqliteDb.prepare(`PRAGMA foreign_key_list("${name}")`).all();
    deps.set(name, new Set(fks.map(f => f.table).filter(t => t !== name)));
  }

  const ordered = [];
  const visited = new Set();
  const visiting = new Set();
  function visit(n) {
    if (visited.has(n)) return;
    if (visiting.has(n)) throw new Error(`Foreign key cycle detected at ${n}`);
    visiting.add(n);
    for (const d of deps.get(n) || []) visit(d);
    visiting.delete(n);
    visited.add(n);
    ordered.push(n);
  }
  for (const name of tables) visit(name);
  return ordered;
}

async function migrate() {
  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }

  const sqlitePath = path.resolve('data/rfid_analytics.sqlite');
  const sqliteDb = new DatabaseSync(sqlitePath, { readOnly: true });
  const orderedTables = getTopologicalTables(sqliteDb);

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    connectionTimeoutMillis: 15000,
    ssl: { rejectUnauthorized: false },
  });

  const client = await pool.connect();
  let totalMigrated = 0;

  try {
    await client.query('BEGIN');

    for (const table of orderedTables) {
      const cols = sqliteDb.prepare(`PRAGMA table_info("${table}")`).all().map(c => c.name);
      const rows = sqliteDb.prepare(`SELECT * FROM "${table}"`).all();

      if (rows.length === 0) {
        console.log(`  [0] ${table}`);
        continue;
      }

      const maxParamsPerBatch = 30000;
      const batchSize = Math.max(1, Math.min(250, Math.floor(maxParamsPerBatch / cols.length)));
      const quotedCols = cols.map(c => `"${c}"`).join(', ');

      for (let offset = 0; offset < rows.length; offset += batchSize) {
        const chunk = rows.slice(offset, offset + batchSize);
        const values = [];
        const placeholders = chunk.map((row, rIdx) => {
          const base = rIdx * cols.length;
          const rowPh = cols.map((col, cIdx) => {
            const val = row[col];
            values.push(val === undefined ? null : val);
            return `$${base + cIdx + 1}`;
          });
          return `(${rowPh.join(', ')})`;
        });

        const sql = `INSERT INTO "${table}" (${quotedCols}) VALUES ${placeholders.join(', ')} ON CONFLICT DO NOTHING`;
        await client.query(sql, values);
      }

      totalMigrated += rows.length;
      console.log(`  [${rows.length}] ${table}`);
    }

    // Reset all IDENTITY / SERIAL sequences to MAX(id)
    for (const table of orderedTables) {
      const cols = sqliteDb.prepare(`PRAGMA table_info("${table}")`).all();
      const idCol = cols.find(c => c.name === 'id' && c.pk === 1 && c.type.toUpperCase() === 'INTEGER');
      if (!idCol) continue;

      const seqRes = await client.query(`SELECT pg_get_serial_sequence($1, 'id') AS seq`, [`public.${table}`]);
      const seq = seqRes.rows[0]?.seq;
      if (seq) {
        await client.query(
          `SELECT setval($1::regclass, COALESCE((SELECT MAX("id") FROM "${table}"), 1), (SELECT MAX("id") IS NOT NULL FROM "${table}"))`,
          [seq]
        );
      }
    }

    await client.query('COMMIT');

    // Verify 100% row-count parity
    let sqliteTotal = 0;
    let pgTotal = 0;
    const mismatches = [];

    for (const table of orderedTables) {
      const sCount = sqliteDb.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get().c;
      const pRes = await client.query(`SELECT COUNT(*)::int AS c FROM "${table}"`);
      const pCount = pRes.rows[0].c;
      sqliteTotal += sCount;
      pgTotal += pCount;
      if (sCount !== pCount) {
        mismatches.push(`${table}: sqlite=${sCount}, pg=${pCount}`);
      }
    }

    console.log('=== Phase B Verification ===');
    console.log(`TABLES_VERIFIED=${orderedTables.length}`);
    console.log(`SQLITE_TOTAL_ROWS=${sqliteTotal}`);
    console.log(`PG_TOTAL_ROWS=${pgTotal}`);
    console.log(`MISMATCHES=${mismatches.length}`);

    if (mismatches.length > 0) {
      console.error('ROW MISMATCHES:', mismatches.join('; '));
      process.exitCode = 1;
    } else {
      console.log('PHASE_B_STATUS=SUCCESS');
    }
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    console.error('PHASE_B_STATUS=FAILED:', sanitizeError(err));
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
    sqliteDb.close();
  }
}

migrate().catch(err => {
  console.error('PHASE_B_STATUS=FAILED:', sanitizeError(err));
  process.exitCode = 1;
});

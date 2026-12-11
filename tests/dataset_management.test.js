import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import ExcelJS from 'exceljs';
import { loadConfig } from '../server/config.js';
import { createLogger } from '../server/logger.js';
import { openDatabase } from '../server/db/connection.js';
import { runMigrations } from '../server/db/migrate.js';
import { seedDemoRetailData } from '../server/db/seed.js';
import { createApp } from '../server/app.js';

function parseCookies(setCookieHeaders = []) {
  const jar = {};
  for (const raw of setCookieHeaders) {
    const [pair] = raw.split(';');
    const eqIdx = pair.indexOf('=');
    if (eqIdx > 0) jar[pair.slice(0, eqIdx).trim()] = pair.slice(eqIdx + 1).trim();
  }
  return jar;
}

function cookieHeader(jar) {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function buildXlsxBuffer(sheets) {
  const wb = new ExcelJS.Workbook();
  for (const { name, headers, rows } of sheets) {
    const ws = wb.addWorksheet(name);
    ws.addRow(headers);
    for (const r of rows) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('StyleHub Dataset Management & Excel Import Suite', async (t) => {
  const config = loadConfig({
    nodeEnv: 'test',
    dbPath: ':memory:',
    loginRateLimitMax: 100,
    rfidApiKey: 'test-rfid-secret-key',
  });
  const logger = createLogger('error');
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4, includeEvents: true });

  const { app } = createApp({ db, config, logger });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => new Promise((resolve) => server.close(() => { db.close(); resolve(); })));

  async function loginAs(identifier, password) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    assert.equal(res.status, 200);
    return { jar: parseCookies(res.headers.getSetCookie()), user: (await res.json()).user };
  }

  async function uploadPreview(session, { buffer, fileName, datasetKey = 'mens_collection', importMode = 'insert_only' }) {
    const fd = new FormData();
    fd.append('file', new Blob([buffer]), fileName);
    fd.append('datasetKey', datasetKey);
    fd.append('importMode', importMode);
    return fetch(`${baseUrl}/api/datasets/preview`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader(session.jar),
        'X-CSRF-Token': session.jar.rfid_csrf,
      },
      body: fd,
    });
  }

  const admin = await loginAs('admin@retailpulse.io', 'Admin@1234');
  const analyst = await loginAs('analyst@retailpulse.io', 'Analyst@1234');
  const staff = await loginAs('staff@retailpulse.io', 'Staff@1234');

  await t.test('exposes all 10 independent datasets and enforces RBAC on import/export', async () => {
    const sumRes = await fetch(`${baseUrl}/api/datasets/summary`, {
      headers: { Cookie: cookieHeader(staff.jar) },
    });
    assert.equal(sumRes.status, 200);
    const sumData = await sumRes.json();
    assert.equal(sumData.datasets.length, 10);

    // Staff cannot export
    const staffExp = await fetch(`${baseUrl}/api/datasets/mens_collection/export?format=csv`, {
      headers: { Cookie: cookieHeader(staff.jar) },
    });
    assert.equal(staffExp.status, 403);

    // Analyst cannot import
    const csvBuf = Buffer.from('SKU,Product Name,Category,Price in INR\nSH-RBAC-1,Test Shirt,Shirts,1999\n');
    const analystImp = await uploadPreview(analyst, { buffer: csvBuf, fileName: 'rbac.csv', datasetKey: 'mens_collection' });
    assert.equal(analystImp.status, 403);
  });

  await t.test('rejects invalid files, macro workbooks, missing fields, and duplicate EPCs', async () => {
    // 1. Fake .xlsx signature
    const fakeXlsx = await uploadPreview(admin, {
      buffer: Buffer.from('not-a-zip-file'),
      fileName: 'fake.xlsx',
    });
    assert.equal(fakeXlsx.status, 400);

    // 2. Macro-enabled .xlsm rejected
    const xlsmRes = await uploadPreview(admin, {
      buffer: Buffer.from('PK\x03\x04dummy'),
      fileName: 'macros.xlsm',
    });
    assert.equal(xlsmRes.status, 400);

    // 3. Missing required fields + duplicate EPC validation
    const existingSku = db.prepare("SELECT sku FROM products WHERE deleted_at IS NULL LIMIT 1").get().sku;
    const badTagsCsv = Buffer.from(
      [
        'RFID EPC,SKU,Size,Status',
        `E28099990000000000000001,${existingSku},M,assigned`,
        `E28099990000000000000001,${existingSku},L,assigned`, // duplicate EPC in file
        `,${existingSku},M,assigned`, // missing EPC
      ].join('\n')
    );
    const prevRes = await uploadPreview(admin, {
      buffer: badTagsCsv,
      fileName: 'tags_bad.csv',
      datasetKey: 'rfid_tag_mapping',
    });
    assert.equal(prevRes.status, 200);
    const prev = await prevRes.json();
    assert.equal(prev.worksheets[0].validRowsCount, 1);
    assert.equal(prev.worksheets[0].rejectedRowsCount, 2);

    // Download error report
    const errRepRes = await fetch(`${baseUrl}/api/datasets/errors/export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({ errors: prev.worksheets[0].rejectedRows, format: 'csv' }),
    });
    assert.equal(errRepRes.status, 200);
    const errCsv = await errRepRes.text();
    assert.ok(errCsv.includes('Duplicate RFID EPC in file'));
    assert.ok(errCsv.includes('Missing required field: RFID EPC'));
  });

  await t.test('supports multi-worksheet Excel import, column mapping, confirmation, rollback, and exports', async () => {
    const xlsxBuf = await buildXlsxBuffer([
      {
        name: "Boys' Collection",
        headers: ['Product ID', 'SKU', 'Title', 'Category', 'Age Group', 'Fabric', 'Colour', 'Size', 'Price in INR', 'Store ID'],
        rows: [
          ['SH-BOY-901', 'SH-B-TEST-901', 'Boys Indigo Kurta Set', 'Ethnic Wear', '8-12 Yrs', 'Cotton', 'Indigo', '10Y', '2499', '1'],
          ['SH-BOY-902', 'SH-B-TEST-902', 'Boys Chino Shorts', 'Shorts', '6-10 Yrs', 'Twill', 'Khaki', '8Y', '1299', '1'],
        ],
      },
      {
        name: 'Baby Collection',
        headers: ['SKU', 'Product Name', 'Category', 'Age Group', 'Price in INR'],
        rows: [['SH-BB-TEST-901', 'Baby Organic Cloud Onesie', 'Rompers', '0-6 Mos', '899']],
      },
    ]);

    const prevRes = await uploadPreview(admin, {
      buffer: xlsxBuf,
      fileName: 'stylehub_kids_multi.xlsx',
      datasetKey: 'boys_collection',
    });
    assert.equal(prevRes.status, 200);
    const prev = await prevRes.json();
    assert.equal(prev.worksheets.length, 2);
    assert.equal(prev.worksheets[0].datasetKey, 'boys_collection');
    assert.equal(prev.worksheets[1].datasetKey, 'baby_collection');
    // "Title" was auto-mapped to name via alias
    assert.equal(prev.worksheets[0].validRowsCount, 2);
    assert.equal(prev.worksheets[1].validRowsCount, 1);

    // Confirm import
    const confirmRes = await fetch(`${baseUrl}/api/datasets/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({ previewId: prev.previewId }),
    });
    assert.equal(confirmRes.status, 201);
    const confirmData = await confirmRes.json();
    assert.equal(confirmData.batches.length, 2);
    const boysBatchId = confirmData.batches[0].batchId;

    // Verify dataset filtering
    const boysRecordsRes = await fetch(`${baseUrl}/api/datasets/boys_collection/records?dataSource=imported&search=Indigo`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(boysRecordsRes.status, 200);
    const boysRecords = await boysRecordsRes.json();
    assert.equal(boysRecords.total, 1);
    assert.equal(boysRecords.rows[0].sku, 'SH-B-TEST-901');
    assert.equal(boysRecords.rows[0].data_source, 'imported');

    // Verify Excel & CSV export
    const exportXlsx = await fetch(`${baseUrl}/api/datasets/boys_collection/export?format=xlsx&dataSource=imported`, {
      headers: { Cookie: cookieHeader(analyst.jar) },
    });
    assert.equal(exportXlsx.status, 200);
    const exportBuf = Buffer.from(await exportXlsx.arrayBuffer());
    assert.equal(exportBuf[0], 0x50);
    assert.equal(exportBuf[1], 0x4b);

    // Verify template download
    const tplRes = await fetch(`${baseUrl}/api/datasets/template?datasetKey=all`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(tplRes.status, 200);

    // Verify cross-module analytics integration accepts boys department cleanly
    const execRes = await fetch(`${baseUrl}/api/analytics/executive?department=boys&datePreset=30d`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    assert.equal(execRes.status, 200);

    // Verify rollback removes the batch records cleanly
    const rbRes = await fetch(`${baseUrl}/api/datasets/history/${boysBatchId}/rollback`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
    });
    assert.equal(rbRes.status, 200);
    const rbData = await rbRes.json();
    assert.equal(rbData.deletedCount, 2);
    assert.equal(rbData.status, 'rolled_back');

    const afterRbRes = await fetch(`${baseUrl}/api/datasets/boys_collection/records?dataSource=imported`, {
      headers: { Cookie: cookieHeader(admin.jar) },
    });
    const afterRb = await afterRbRes.json();
    assert.equal(afterRb.total, 0);
  });

  await t.test('requires explicit confirmation before overwriting and rolls back failed transactions atomically', async () => {
    const existingWomen = db.prepare("SELECT sku, name FROM products WHERE department = 'women' AND deleted_at IS NULL LIMIT 1").get();
    const csvUpsert = Buffer.from(
      `SKU,Product Name,Category,Price in INR\n${existingWomen.sku},Updated Velvet Gown,Dresses,42000\n`
    );
    const prevRes = await uploadPreview(admin, {
      buffer: csvUpsert,
      fileName: 'upsert.csv',
      datasetKey: 'womens_collection',
      importMode: 'upsert',
    });
    assert.equal(prevRes.status, 200);
    const prev = await prevRes.json();
    assert.equal(prev.worksheets[0].willOverwriteCount, 1);

    // Without overwriteConfirmed -> 409
    const blockedRes = await fetch(`${baseUrl}/api/datasets/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({ previewId: prev.previewId, overwriteConfirmed: false }),
    });
    assert.equal(blockedRes.status, 409);

    // Simulated transaction failure -> rolls back atomically
    const failRes = await fetch(`${baseUrl}/api/datasets/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader(admin.jar),
        'X-CSRF-Token': admin.jar.rfid_csrf,
      },
      body: JSON.stringify({ previewId: prev.previewId, overwriteConfirmed: true, simulateFailure: true }),
    });
    assert.equal(failRes.status, 400);

    // Confirm original price was NOT overwritten
    const origProd = db.prepare('SELECT name, price_inr FROM products WHERE sku = ?').get(existingWomen.sku);
    assert.equal(origProd.name, existingWomen.name);
  });
});

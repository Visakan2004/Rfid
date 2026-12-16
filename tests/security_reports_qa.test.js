import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../server/config.js';
import { createLogger } from '../server/logger.js';
import { openDatabase } from '../server/db/connection.js';
import { runMigrations } from '../server/db/migrate.js';
import { seedCoreAuthAndSettings, seedDemoRetailData } from '../server/db/seed.js';
import { createApp } from '../server/app.js';
import { provisionInitialAdmin } from '../server/services/adminBootstrapService.js';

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

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (/\.(js|jsx|css|html)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test('Phase 9 & 10 Security, Product CRUD, Reports Consistency, Privacy & UI Compliance Suite', async (t) => {
  await t.test('Production config fails safely when secrets are missing or placeholders', () => {
    const prevCookieSecure = process.env.COOKIE_SECURE;
    delete process.env.COOKIE_SECURE;
    try {
      assert.throws(
        () => loadConfig({ nodeEnv: 'production', sessionSecret: 'change-this-to-a-64-char-random-secret-in-production', rfidApiKey: 'valid-production-rfid-key-12345' }),
        /SESSION_SECRET/
      );
      assert.throws(
        () => loadConfig({ nodeEnv: 'production', sessionSecret: 'a'.repeat(40), rfidApiKey: 'change-this-device-ingestion-api-key' }),
        /RFID_API_KEY/
      );
      const okProd = loadConfig({
        nodeEnv: 'production',
        sessionSecret: 'prod-9f8e7d6c5b4a3928172635445566778899',
        rfidApiKey: 'prod-rfid-gateway-key-998877',
      });
      assert.equal(okProd.isProduction, true);
      assert.equal(okProd.cookieSecure, true);
    } finally {
      if (prevCookieSecure !== undefined) process.env.COOKIE_SECURE = prevCookieSecure;
    }
  });

  await t.test('Frontend source exposes zero demo credentials and zero customer-tracking terminology', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = walkFiles(srcDir);
    const forbiddenSecrets = ['Admin@1234', 'Manager@1234', 'Analyst@1234', 'Staff@1234'];
    const forbiddenTerms = ['Customer Analysis', 'Customer Engagement', 'Customer Journey'];

    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const secret of forbiddenSecrets) {
        assert.ok(!text.includes(secret), `Forbidden demo credential "${secret}" found in ${f}`);
      }
      for (const term of forbiddenTerms) {
        assert.ok(!text.includes(term), `Forbidden customer-tracking term "${term}" found in ${f}`);
      }
    }
  });

  const config = loadConfig({
    nodeEnv: 'test',
    dbPath: ':memory:',
    loginRateLimitMax: 100,
    rfidApiKey: 'test-rfid-secret-key',
  });
  const logger = createLogger('error');
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4, includeEvents: true, seed: 20261127 });

  const { app, simulationService } = createApp({ db, config, logger });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    simulationService.shutdown();
    return new Promise((resolve) => server.close(() => { db.close(); resolve(); }));
  });

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'admin@stylehub.in', password: 'Admin@1234' }),
  });
  assert.equal(loginRes.status, 200);
  const loginBody = await loginRes.json();
  assert.equal(loginBody.user.primaryRole, 'Owner');
  const jar = parseCookies(loginRes.headers.getSetCookie());
  const headers = {
    'Content-Type': 'application/json',
    Cookie: cookieHeader(jar),
    'X-CSRF-Token': jar.rfid_csrf,
  };

  await t.test('Blocks admin self-deactivation, weak password reset, and fake image signature upload', async () => {
    const selfDeact = await fetch(`${baseUrl}/api/admin/users/${loginBody.user.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ status: 'inactive' }),
    });
    assert.equal(selfDeact.status, 400);

    const weakReset = await fetch(`${baseUrl}/api/admin/users/2/reset-password`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ newPassword: 'weak' }),
    });
    assert.equal(weakReset.status, 400);

    const fd = new FormData();
    fd.append('image', new Blob(['not-a-real-png-payload'], { type: 'image/png' }), 'fake.png');
    const badImg = await fetch(`${baseUrl}/api/catalog/products/1/image`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': jar.rfid_csrf,
      },
      body: fd,
    });
    assert.equal(badImg.status, 400);
  });

  await t.test('Supports Product CRUD with barcode, style, garment_type and archives cleanly', async () => {
    const createRes = await fetch(`${baseUrl}/api/catalog/products`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sku: 'RP-TEST-501',
        name: 'Test Merino Wool Trench',
        department: 'women',
        garment_type: 'Tailored Jacket',
        style: 'Executive',
        barcode: '8902026999501',
        size: 'M',
        color: 'Camel',
        unit_price: 420,
      }),
    });
    assert.equal(createRes.status, 201);
    const { product } = await createRes.json();
    assert.equal(product.barcode, '8902026999501');
    assert.equal(product.style, 'Executive');
    assert.equal(product.garment_type, 'Tailored Jacket');

    const searchRes = await fetch(`${baseUrl}/api/catalog/products?search=8902026999501`, { headers });
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.equal(searchBody.items.length, 1);
    assert.equal(searchBody.items[0].sku, 'RP-TEST-501');

    const delRes = await fetch(`${baseUrl}/api/catalog/products/${product.id}`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delRes.status, 200);
  });

  await t.test('Exports rfid_events, interaction_outcomes, and simulation_report matching active filters', async () => {
    for (const reportType of ['rfid_events', 'interaction_outcomes', 'simulation_report']) {
      const prevRes = await fetch(`${baseUrl}/api/reports/preview?reportType=${reportType}&datePreset=30d&dataSource=simulated`, { headers });
      assert.equal(prevRes.status, 200);
      const prev = await prevRes.json();
      assert.ok(prev.rows.length > 0, `${reportType} preview should return rows`);

      const expRes = await fetch(`${baseUrl}/api/reports/export`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reportType, format: 'csv', filters: { datePreset: '30d', dataSource: 'simulated' } }),
      });
      assert.equal(expRes.status, 200);
      const csvText = await expRes.text();
      assert.ok(csvText.length > 50);
    }
  });

  await t.test('One-time admin provisioning creates missing admin securely and never overwrites existing users', async () => {
    const isoDb = openDatabase(':memory:');
    try {
      runMigrations(isoDb);
      seedCoreAuthAndSettings(isoDb, { bcryptRounds: 4 });

      // Missing password does not create a hardcoded fallback admin
      const missingRes = await provisionInitialAdmin(isoDb, {
        email: 'owner@stylehub.in',
        username: 'owner_test',
        password: '',
        bcryptRounds: 4,
      });
      assert.equal(missingRes.provisioned, false);
      assert.equal(missingRes.reason, 'bootstrap_password_not_set');

      // Weak password is rejected
      const weakRes = await provisionInitialAdmin(isoDb, {
        email: 'owner@stylehub.in',
        username: 'owner_test',
        password: 'Admin@1234',
        bcryptRounds: 4,
      });
      assert.equal(weakRes.provisioned, false);
      assert.equal(weakRes.reason, 'weak_bootstrap_password');

      // Strong password provisions the admin once
      const okRes = await provisionInitialAdmin(isoDb, {
        email: 'owner@stylehub.in',
        username: 'owner_test',
        password: 'StyleHub#SecureAdmin2026!',
        bcryptRounds: 4,
      });
      assert.equal(okRes.provisioned, true);
      assert.equal(okRes.email, 'owner@stylehub.in');

      // Re-running never overwrites existing user
      const dupRes = await provisionInitialAdmin(isoDb, {
        email: 'owner@stylehub.in',
        username: 'owner_test',
        password: 'Another#StrongPassword99',
        bcryptRounds: 4,
      });
      assert.equal(dupRes.provisioned, false);
      assert.equal(dupRes.reason, 'user_already_exists');
    } finally {
      isoDb.close();
    }
  });
});

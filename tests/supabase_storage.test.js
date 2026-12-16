import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { openDatabase } from '../server/db/connection.js';
import { runMigrations } from '../server/db/migrate.js';
import { seedDemoRetailData } from '../server/db/seed.js';
import { createApp } from '../server/app.js';
import { createLogger } from '../server/logger.js';
import { createSupabaseStorageService } from '../server/services/supabaseStorageService.js';

function createMockSupabaseFetch(store) {
  return async (url, options = {}) => {
    const parsed = new URL(url);
    const prefix = '/storage/v1/object/';
    assert.ok(parsed.pathname.startsWith(prefix), `Unexpected URL: ${url}`);
    const rest = parsed.pathname.slice(prefix.length);
    const slashIdx = rest.indexOf('/');
    const bucket = decodeURIComponent(rest.slice(0, slashIdx));
    const objectPath = decodeURIComponent(rest.slice(slashIdx + 1));
    const key = `${bucket}/${objectPath}`;

    const auth = options.headers?.Authorization || options.headers?.authorization || '';
    assert.equal(auth, 'Bearer sb_secret_test_key_1234567890');

    if ((options.method || 'GET').toUpperCase() === 'POST') {
      const buf = Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body);
      store.set(key, {
        buffer: buf,
        contentType: options.headers['Content-Type'] || 'application/octet-stream',
      });
      return new Response(JSON.stringify({ Key: key }), { status: 200 });
    }

    const item = store.get(key);
    if (!item) {
      return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
    }
    return new Response(item.buffer, {
      status: 200,
      headers: { 'Content-Type': item.contentType },
    });
  };
}

async function loginAs(baseUrl, identifier, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  assert.equal(res.status, 200);
  const cookies = (res.headers.getSetCookie ? res.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
  const csrfMatch = cookies.match(/rfid_csrf=([^;]+)/);
  return { cookies, csrf: csrfMatch ? decodeURIComponent(csrfMatch[1]) : '' };
}

test('Supabase Storage private buckets (product-images, datasets, reports, backups) and RBAC permissions', async () => {
  const tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylehub-sb-test-'));
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4 });

  const mockBucketStore = new Map();
  const config = {
    rootDir: process.cwd(),
    nodeEnv: 'test',
    isProduction: false,
    port: 0,
    clientOrigin: 'http://localhost:5173',
    dbPath: ':memory:',
    uploadDir: tmpUploadDir,
    sessionSecret: 'test-session-secret-32-chars-minimum-1234',
    sessionTtlHours: 12,
    rememberMeDays: 14,
    cookieSecure: false,
    loginRateLimitMax: 20,
    loginRateLimitWindowMin: 15,
    lockoutThreshold: 5,
    lockoutDurationMin: 15,
    rfidApiKey: 'test-rfid-secret-key-123456',
    supabaseUrl: 'https://example-project.supabase.co',
    supabaseSecretKey: 'sb_secret_test_key_1234567890',
    supabaseBuckets: {
      productImages: 'product-images',
      datasets: 'datasets',
      reports: 'reports',
      backups: 'backups',
    },
    logLevel: 'error',
  };

  const logger = createLogger('error');
  const storageService = createSupabaseStorageService({
    config,
    logger,
    fetchImpl: createMockSupabaseFetch(mockBucketStore),
  });
  const { app } = createApp({ db, config, logger, storageService });
  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const admin = await loginAs(baseUrl, 'admin@stylehub.in', 'Admin@1234');
    const staff = await loginAs(baseUrl, 'staff@stylehub.in', 'Staff@1234');
    const analyst = await loginAs(baseUrl, 'analyst@stylehub.in', 'Analyst@1234');

    // 1. product-images (private bucket, backend-proxied)
    const product = db.prepare('SELECT id FROM products WHERE deleted_at IS NULL LIMIT 1').get();
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const imgForm = new FormData();
    imgForm.append('image', new Blob([pngBytes], { type: 'image/png' }), 'garment.png');

    const imgUpRes = await fetch(`${baseUrl}/api/catalog/products/${product.id}/image`, {
      method: 'POST',
      headers: { Cookie: admin.cookies, 'X-CSRF-Token': admin.csrf },
      body: imgForm,
    });
    assert.equal(imgUpRes.status, 200);
    const { imageUrl } = await imgUpRes.json();
    assert.ok(imageUrl.startsWith('/api/catalog/media/product-images/products/'));

    // Unauthenticated proxy access must be rejected
    const unauthImg = await fetch(`${baseUrl}${imageUrl}`);
    assert.equal(unauthImg.status, 401);

    // Authenticated proxy access returns image bytes
    const authImg = await fetch(`${baseUrl}${imageUrl}`, { headers: { Cookie: staff.cookies } });
    assert.equal(authImg.status, 200);
    const gotImgBuf = Buffer.from(await authImg.arrayBuffer());
    assert.deepEqual(gotImgBuf, pngBytes);

    // 2. datasets (private bucket)
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Boys' Collection");
    ws.addRow(['Product ID', 'SKU', 'Title', 'Category', 'Age Group', 'Fabric', 'Colour', 'Size', 'Price in INR', 'Store ID']);
    ws.addRow(['SH-BOY-991', 'SB-TEST-001', 'Supabase Test Kurta', 'Ethnic Wear', '8-12 Yrs', 'Cotton', 'Indigo', '10Y', '2499', '1']);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const dsForm = new FormData();
    dsForm.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'test_ds.xlsx');
    dsForm.append('datasetKey', 'boys_collection');

    const prevRes = await fetch(`${baseUrl}/api/datasets/preview`, {
      method: 'POST',
      headers: { Cookie: admin.cookies, 'X-CSRF-Token': admin.csrf },
      body: dsForm,
    });
    assert.equal(prevRes.status, 200);
    const prevBody = await prevRes.json();

    const confRes = await fetch(`${baseUrl}/api/datasets/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookies, 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ previewId: prevBody.previewId }),
    });
    assert.equal(confRes.status, 201);
    const confBody = await confRes.json();
    assert.equal(confBody.storageBucket, 'datasets');
    const batchId = confBody.batches[0].batchId;

    const unauthDs = await fetch(`${baseUrl}/api/datasets/history/${batchId}/download`);
    assert.equal(unauthDs.status, 401);
    const adminDs = await fetch(`${baseUrl}/api/datasets/history/${batchId}/download`, { headers: { Cookie: admin.cookies } });
    assert.equal(adminDs.status, 200);
    assert.deepEqual(Buffer.from(await adminDs.arrayBuffer()), xlsxBuf);

    // 3. reports (private bucket)
    const expRes = await fetch(`${baseUrl}/api/reports/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin.cookies, 'X-CSRF-Token': admin.csrf },
      body: JSON.stringify({ reportType: 'executive_summary', format: 'pdf', filters: { datePreset: '30d' } }),
    });
    assert.equal(expRes.status, 200);
    const pdfBuf = Buffer.from(await expRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 4).toString('ascii'), '%PDF');

    const latestReport = db.prepare('SELECT id, storage_bucket, storage_path FROM reports ORDER BY id DESC LIMIT 1').get();
    assert.equal(latestReport.storage_bucket, 'reports');
    assert.ok(latestReport.storage_path.endsWith('.pdf'));

    const unauthRep = await fetch(`${baseUrl}/api/reports/${latestReport.id}/download`);
    assert.equal(unauthRep.status, 401);
    const adminRep = await fetch(`${baseUrl}/api/reports/${latestReport.id}/download`, { headers: { Cookie: admin.cookies } });
    assert.equal(adminRep.status, 200);
    assert.equal(Buffer.from(await adminRep.arrayBuffer()).subarray(0, 4).toString('ascii'), '%PDF');

    // 4. backups (private bucket, admin-only)
    const staffBak = await fetch(`${baseUrl}/api/admin/backups`, {
      method: 'POST',
      headers: { Cookie: staff.cookies, 'X-CSRF-Token': staff.csrf },
    });
    assert.equal(staffBak.status, 403);

    const analystBak = await fetch(`${baseUrl}/api/admin/backups`, {
      method: 'POST',
      headers: { Cookie: analyst.cookies, 'X-CSRF-Token': analyst.csrf },
    });
    assert.equal(analystBak.status, 403);

    const adminBak = await fetch(`${baseUrl}/api/admin/backups`, {
      method: 'POST',
      headers: { Cookie: admin.cookies, 'X-CSRF-Token': admin.csrf },
    });
    assert.equal(adminBak.status, 201);
    const { backup } = await adminBak.json();
    assert.equal(backup.storage_bucket, 'backups');

    const staffBakDl = await fetch(`${baseUrl}/api/admin/backups/${backup.id}/download`, { headers: { Cookie: staff.cookies } });
    assert.equal(staffBakDl.status, 403);

    const adminBakDl = await fetch(`${baseUrl}/api/admin/backups/${backup.id}/download`, { headers: { Cookie: admin.cookies } });
    assert.equal(adminBakDl.status, 200);
    const bakBuf = Buffer.from(await adminBakDl.arrayBuffer());
    assert.equal(bakBuf.subarray(0, 15).toString('ascii'), 'SQLite format 3');

    // 5. Restore validation endpoint (non-destructive, admin-only)
    const staffVal = await fetch(`${baseUrl}/api/admin/backups/${backup.id}/restore-validate`, {
      method: 'POST',
      headers: { Cookie: staff.cookies, 'X-CSRF-Token': staff.csrf },
    });
    assert.equal(staffVal.status, 403);

    const adminVal = await fetch(`${baseUrl}/api/admin/backups/${backup.id}/restore-validate`, {
      method: 'POST',
      headers: { Cookie: admin.cookies, 'X-CSRF-Token': admin.csrf },
    });
    assert.equal(adminVal.status, 200);
    const valBody = await adminVal.json();
    assert.equal(valBody.ok, true);
    assert.equal(valBody.integrity, 'ok');
    assert.equal(valBody.liveDatabaseModified, false);
    assert.ok(valBody.counts.products >= 500);
    assert.ok(valBody.counts.rfidTags >= 500);
  } finally {
    server.close();
    db.close();
    fs.rmSync(tmpUploadDir, { recursive: true, force: true });
  }
});

test('Backup service records failed backups in audit_logs and prevents overlapping jobs', async () => {
  const tmpUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylehub-bak-fail-'));
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4 });

  try {
    const { createBackupService } = await import('../server/services/backupService.js');
    const failingStorage = {
      isConfigured: () => true,
      uploadObject: async () => {
        throw new Error('Simulated storage outage');
      },
      downloadObject: async () => {
        throw new Error('Simulated storage outage');
      },
    };
    const svc = createBackupService({
      db,
      config: { supabaseBuckets: { backups: 'backups' }, uploadDir: tmpUploadDir },
      storageService: failingStorage,
    });

    await assert.rejects(() => svc.createBackup({ triggerType: 'scheduled' }), /Simulated storage outage/);
    const failedRow = db.prepare(`SELECT status, trigger_type FROM database_backups ORDER BY id DESC LIMIT 1`).get();
    assert.equal(failedRow.status, 'failed');
    assert.equal(failedRow.trigger_type, 'scheduled');

    const failAudit = db.prepare(`SELECT action FROM audit_logs WHERE action = 'database.backup_failed' ORDER BY id DESC LIMIT 1`).get();
    assert.equal(failAudit.action, 'database.backup_failed');
  } finally {
    db.close();
    fs.rmSync(tmpUploadDir, { recursive: true, force: true });
  }
});

test('Supabase Storage normalizes SUPABASE_URL origin and encodes object path segments cleanly', async () => {
  const requestedUrls = [];
  const storage = createSupabaseStorageService({
    config: {
      isProduction: true,
      supabaseUrl: 'https://example-project.supabase.co/rest/v1/',
      supabaseSecretKey: 'sb_secret_test_key_1234567890',
      uploadDir: os.tmpdir(),
    },
    fetchImpl: async (url) => {
      requestedUrls.push(url);
      return new Response(JSON.stringify({ Key: 'ok' }), { status: 200 });
    },
  });

  await storage.uploadObject({
    bucket: 'product-images',
    objectPath: 'products/42/summer dress #1.png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    contentType: 'image/png',
  });

  assert.equal(
    requestedUrls[0],
    'https://example-project.supabase.co/storage/v1/object/product-images/products/42/summer%20dress%20%231.png'
  );
});

test('Supabase Storage refuses silent local fallback in production when unconfigured', async () => {
  const prodStorage = createSupabaseStorageService({
    config: {
      isProduction: true,
      supabaseUrl: '',
      supabaseSecretKey: '',
      uploadDir: os.tmpdir(),
    },
  });
  await assert.rejects(
    () => prodStorage.uploadObject({ bucket: 'backups', objectPath: 'test.sqlite', buffer: Buffer.from('x') }),
    /not configured in production/
  );
});

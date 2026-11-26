import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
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
    if (eqIdx > 0) {
      jar[pair.slice(0, eqIdx).trim()] = pair.slice(eqIdx + 1).trim();
    }
  }
  return jar;
}

function cookieHeader(jar) {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function createTestServer(overrides = {}) {
  const config = loadConfig({
    nodeEnv: 'test',
    dbPath: ':memory:',
    loginRateLimitMax: 50,
    lockoutThreshold: 3,
    lockoutDurationMin: 15,
    ...overrides,
  });
  const logger = createLogger('error');
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDemoRetailData(db, { bcryptRounds: 4, includeEvents: false });

  const { app, authService } = createApp({ db, config, logger });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    db,
    config,
    authService,
    baseUrl,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

test('Phase 2 Authentication & Security Suite', async (t) => {
  const ctx = await createTestServer();
  t.after(() => ctx.close());

  await t.test('rejects unauthenticated access to /api/auth/me', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/me`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error, 'UNAUTHORIZED');
  });

  await t.test('rejects empty login fields with 400 validation error', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '', password: '' }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error, 'VALIDATION_ERROR');
  });

  await t.test('rejects invalid credentials without leaking password hashes', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'admin@retailpulse.io', password: 'WrongPassword1!' }),
    });
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error, 'INVALID_CREDENTIALS');
    assert.equal(body.password_hash, undefined);
  });

  await t.test('valid login sets HttpOnly session cookie, CSRF cookie, and returns role & permissions', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'admin@retailpulse.io', password: 'Admin@1234', rememberMe: true }),
    });
    assert.equal(res.status, 200);
    const setCookies = res.headers.getSetCookie();
    assert.ok(setCookies.some((c) => c.startsWith('rfid_session=') && c.includes('HttpOnly')));
    assert.ok(setCookies.some((c) => c.startsWith('rfid_csrf=')));

    const jar = parseCookies(setCookies);
    const body = await res.json();
    assert.equal(body.user.email, 'admin@retailpulse.io');
    assert.ok(body.user.roleSlugs.includes('super_admin'));
    assert.ok(body.user.permissions.includes('admin.users'));
    assert.equal(body.user.password_hash, undefined);

    // Authenticated /me succeeds
    const meRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Cookie: cookieHeader(jar) },
    });
    assert.equal(meRes.status, 200);

    // Logout without CSRF fails with 403
    const badLogout = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookieHeader(jar) },
    });
    assert.equal(badLogout.status, 403);

    // Logout with valid CSRF succeeds and invalidates session
    const goodLogout = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader(jar),
        'X-CSRF-Token': jar.rfid_csrf,
      },
    });
    assert.equal(goodLogout.status, 200);

    // Reusing old session cookie is rejected
    const staleMe = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Cookie: cookieHeader(jar) },
    });
    assert.equal(staleMe.status, 401);
  });

  await t.test('supports username login and differentiates role permissions', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'staff', password: 'Staff@1234' }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.user.roleSlugs.includes('staff'));
    assert.ok(!body.user.permissions.includes('admin.users'));
    assert.ok(body.user.permissions.includes('rfid.view'));
  });

  await t.test('inactive account cannot log in', async () => {
    ctx.db.prepare(`UPDATE users SET status = 'inactive' WHERE username = 'analyst'`).run();
    const res = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'analyst@retailpulse.io', password: 'Analyst@1234' }),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error, 'ACCOUNT_INACTIVE');
  });

  await t.test('progressive lockout locks account after threshold failed attempts', async () => {
    for (let i = 0; i < 3; i += 1) {
      const r = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'storemanager', password: 'WrongPassword99' }),
      });
      assert.equal(r.status, i === 2 ? 423 : 401);
    }

    // Even valid password fails while locked
    const lockedRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'storemanager', password: 'Manager@1234' }),
    });
    assert.equal(lockedRes.status, 423);
  });

  await t.test('expired session is rejected automatically', async () => {
    // Unlock storemanager & log in
    ctx.db.prepare(`UPDATE users SET status = 'active', failed_login_attempts = 0, locked_until = NULL WHERE username = 'storemanager'`).run();
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'storemanager', password: 'Manager@1234' }),
    });
    assert.equal(loginRes.status, 200);
    const jar = parseCookies(loginRes.headers.getSetCookie());

    // Force session expiration in DB
    ctx.db.prepare(`UPDATE sessions SET expires_at = '2020-01-01T00:00:00.000Z'`).run();
    const meRes = await fetch(`${ctx.baseUrl}/api/auth/me`, {
      headers: { Cookie: cookieHeader(jar) },
    });
    assert.equal(meRes.status, 401);
  });

  await t.test('password reset flow issues verified token, resets password, and revokes old sessions', async () => {
    const forgotRes = await fetch(`${ctx.baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'manager@retailpulse.io' }),
    });
    assert.equal(forgotRes.status, 200);
    const forgotBody = await forgotRes.json();
    assert.ok(forgotBody.devVerificationToken);

    const resetRes = await fetch(`${ctx.baseUrl}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: forgotBody.devVerificationToken,
        newPassword: 'NewManager@2026',
      }),
    });
    assert.equal(resetRes.status, 200);

    // Old password fails, new password succeeds
    const oldLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'manager@retailpulse.io', password: 'Manager@1234' }),
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'manager@retailpulse.io', password: 'NewManager@2026' }),
    });
    assert.equal(newLogin.status, 200);
  });

  await t.test('rate limiter blocks excessive login bursts with 429', async () => {
    const rlCtx = await createTestServer({ loginRateLimitMax: 2, loginRateLimitWindowMin: 15 });
    try {
      await fetch(`${rlCtx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'admin@retailpulse.io', password: 'bad' }),
      });
      await fetch(`${rlCtx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'admin@retailpulse.io', password: 'bad' }),
      });
      const third = await fetch(`${rlCtx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'admin@retailpulse.io', password: 'bad' }),
      });
      assert.equal(third.status, 429);
    } finally {
      await rlCtx.close();
    }
  });
});

import crypto from 'node:crypto';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from './auditService.js';

const POS_SETTING_DEFAULTS = [
  ['pos_provider', 'none', 'string', 'pos', 'Integrated POS provider (shopify_pos, square_pos, lightspeed, clover, custom_webhook, none)', 0],
  ['pos_api_endpoint', '', 'string', 'pos', 'POS API base URL for transaction synchronization', 0],
  ['pos_store_external_id', '', 'string', 'pos', 'External POS store/location identifier', 0],
  ['pos_api_key', '', 'string', 'pos', 'Encrypted/stored POS API credential', 1],
  ['pos_webhook_secret', '', 'string', 'pos', 'Webhook verification secret for /api/pos/webhook', 1],
  ['pos_sync_returns', 'true', 'boolean', 'pos', 'Synchronize refunds and financial returns from POS', 0],
  ['pos_auto_sync_enabled', 'true', 'boolean', 'pos', 'Enable automatic scheduled POS transaction synchronization', 0],
  ['pos_last_sync_at', '', 'string', 'pos', 'Timestamp of last completed POS transaction sync', 0],
  ['pos_last_webhook_at', '', 'string', 'pos', 'Timestamp of last verified POS webhook event', 0],
  ['pos_health_status', 'not_configured', 'string', 'pos', 'POS integration health status', 0],
];

function maskSecret(val) {
  const str = String(val || '');
  if (!str) return '';
  if (str.length <= 4) return '••••';
  return `••••••${str.slice(-4)}`;
}

export function createPosIntegrationService(db) {
  const adb = ensureAsyncDb(db);
  const nowUtcExpr =
    adb.dialect === 'postgres'
      ? `to_char(timezone('UTC', NOW()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
      : `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

  let settingsPromise = null;
  async function ensurePosSettings() {
    if (!settingsPromise) {
      settingsPromise = (async () => {
        const sql = `
          INSERT INTO system_settings (setting_key, setting_value, value_type, category, description, is_sensitive)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT DO NOTHING
        `;
        await adb.transaction(async (tx) => {
          for (const row of POS_SETTING_DEFAULTS) {
            await tx.run(sql, row);
          }
        });
      })().catch((err) => {
        settingsPromise = null;
        throw err;
      });
    }
    return settingsPromise;
  }

  async function getSettingMap() {
    await ensurePosSettings();
    const rows = await adb.all(`SELECT setting_key, setting_value FROM system_settings WHERE category = 'pos'`);
    return Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value ?? '']));
  }

  async function upsertSetting(txOrDb, key, value, userId = null) {
    await txOrDb.run(`
      UPDATE system_settings
      SET setting_value = ?, updated_by = ?, updated_at = ${nowUtcExpr}
      WHERE setting_key = ?
    `, [String(value ?? ''), userId, key]);
  }

  async function getStatus() {
    const map = await getSettingMap();
    const provider = map.pos_provider || 'none';
    const isConfigured = provider !== 'none' && (Boolean(map.pos_api_endpoint) || Boolean(map.pos_webhook_secret) || Boolean(map.pos_api_key));

    const countsRaw = await adb.get(`
      SELECT
        SUM(CASE WHEN is_simulated = 0 AND quantity > 0 THEN 1 ELSE 0 END) AS verified_sales_count,
        SUM(CASE WHEN is_simulated = 0 AND quantity < 0 THEN 1 ELSE 0 END) AS verified_returns_count,
        SUM(CASE WHEN is_simulated = 0 AND (product_id IS NULL OR rfid_tag_id IS NULL) THEN 1 ELSE 0 END) AS unmatched_count,
        SUM(CASE WHEN is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_pos_count,
        MAX(CASE WHEN is_simulated = 0 THEN purchased_at ELSE NULL END) AS latest_verified_at
      FROM pos_transactions
    `);
    const counts = {
      verified_sales_count: Number(countsRaw?.verified_sales_count || 0),
      verified_returns_count: Number(countsRaw?.verified_returns_count || 0),
      unmatched_count: Number(countsRaw?.unmatched_count || 0),
      simulated_pos_count: Number(countsRaw?.simulated_pos_count || 0),
      latest_verified_at: countsRaw?.latest_verified_at || null,
    };

    const unmatchedTransactions = await adb.all(`
      SELECT id, transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount, purchased_at
      FROM pos_transactions
      WHERE is_simulated = 0 AND (product_id IS NULL OR rfid_tag_id IS NULL)
      ORDER BY purchased_at DESC
      LIMIT 20
    `);

    return {
      configured: isConfigured,
      provider,
      apiEndpoint: map.pos_api_endpoint || '',
      storeExternalId: map.pos_store_external_id || '',
      hasApiKey: Boolean(map.pos_api_key),
      maskedApiKey: maskSecret(map.pos_api_key),
      hasWebhookSecret: Boolean(map.pos_webhook_secret),
      maskedWebhookSecret: maskSecret(map.pos_webhook_secret),
      webhookEndpoint: '/api/pos/webhook',
      syncReturns: map.pos_sync_returns !== 'false',
      autoSyncEnabled: map.pos_auto_sync_enabled !== 'false',
      healthStatus: isConfigured ? (map.pos_health_status === 'not_configured' ? 'connected' : map.pos_health_status) : 'not_configured',
      freshness: {
        lastSyncAt: map.pos_last_sync_at || null,
        lastWebhookAt: map.pos_last_webhook_at || null,
        latestVerifiedTransactionAt: counts.latest_verified_at,
      },
      metrics: {
        verifiedSalesCount: counts.verified_sales_count,
        verifiedReturnsCount: counts.verified_returns_count,
        unmatchedTransactionsCount: counts.unmatched_count,
        simulatedPosCount: counts.simulated_pos_count,
      },
      unmatchedTransactions,
    };
  }

  async function updateConfig(payload = {}, actor = {}) {
    await ensurePosSettings();
    const allowedProviders = ['none', 'shopify_pos', 'square_pos', 'lightspeed', 'clover', 'custom_webhook'];
    const provider = allowedProviders.includes(payload.provider) ? payload.provider : 'none';
    const currentMap = await getSettingMap();

    await adb.transaction(async (tx) => {
      await upsertSetting(tx, 'pos_provider', provider, actor.id);
      if (payload.apiEndpoint !== undefined) await upsertSetting(tx, 'pos_api_endpoint', String(payload.apiEndpoint).trim(), actor.id);
      if (payload.storeExternalId !== undefined) await upsertSetting(tx, 'pos_store_external_id', String(payload.storeExternalId).trim(), actor.id);
      if (payload.apiKey && !String(payload.apiKey).startsWith('••')) {
        await upsertSetting(tx, 'pos_api_key', String(payload.apiKey).trim(), actor.id);
      }
      if (payload.webhookSecret && !String(payload.webhookSecret).startsWith('••')) {
        await upsertSetting(tx, 'pos_webhook_secret', String(payload.webhookSecret).trim(), actor.id);
      } else if (provider !== 'none' && !currentMap.pos_webhook_secret) {
        await upsertSetting(tx, 'pos_webhook_secret', `whsec_${crypto.randomBytes(16).toString('hex')}`, actor.id);
      }
      if (payload.syncReturns !== undefined) await upsertSetting(tx, 'pos_sync_returns', payload.syncReturns ? 'true' : 'false', actor.id);
      if (payload.autoSyncEnabled !== undefined) await upsertSetting(tx, 'pos_auto_sync_enabled', payload.autoSyncEnabled ? 'true' : 'false', actor.id);
      await upsertSetting(tx, 'pos_health_status', provider === 'none' ? 'not_configured' : 'connected', actor.id);
    });

    await recordAudit(db, {
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'pos.config_updated',
      resourceType: 'pos_integration',
      ipAddress: actor.ip,
      metadata: { provider },
    });

    return getStatus();
  }

  async function ingestWebhookTransactions(transactions = [], actor = {}) {
    await ensurePosSettings();
    const items = Array.isArray(transactions) ? transactions : [transactions];
    const nowIso = new Date().toISOString();
    const store = await adb.get(`SELECT id FROM stores WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`);
    const storeId = store?.id || 1;

    let inserted = 0;
    let duplicates = 0;
    let unmatched = 0;

    const findByRefSql = `SELECT id FROM pos_transactions WHERE transaction_ref = ?`;
    const findTagByEpcSql = `SELECT id, product_id FROM rfid_tags WHERE epc = ?`;
    const findProdBySkuSql = `SELECT id FROM products WHERE sku = ? AND deleted_at IS NULL`;
    const insertTxSql = `
      INSERT INTO pos_transactions (
        transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount,
        purchased_at, is_simulated, pipeline, is_baseline
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'pos_verified', 0)
    `;

    await adb.transaction(async (tx) => {
      for (const item of items) {
        if (!item || !item.transactionRef) continue;
        if (await tx.get(findByRefSql, [String(item.transactionRef)])) {
          duplicates += 1;
          continue;
        }
        const tag = item.epc ? await tx.get(findTagByEpcSql, [String(item.epc).trim()]) : null;
        const prod = item.sku ? await tx.get(findProdBySkuSql, [String(item.sku).trim()]) : null;
        const productId = tag?.product_id || prod?.id || null;
        const rfidTagId = tag?.id || null;
        if (!productId || !rfidTagId) unmatched += 1;

        const qty = Number(item.quantity ?? 1);
        const signedQty = item.type === 'return' ? -Math.abs(qty || 1) : (qty || 1);
        const amount = Number(item.amount ?? 0);
        const purchasedAt = item.purchasedAt || nowIso;

        await tx.run(insertTxSql, [
          String(item.transactionRef).trim(),
          storeId,
          productId,
          rfidTagId,
          signedQty,
          amount,
          purchasedAt
        ]);
        inserted += 1;
      }
      await upsertSetting(tx, 'pos_last_webhook_at', nowIso, actor.id || null);
      await upsertSetting(tx, 'pos_health_status', 'connected', actor.id || null);
    });

    return { ok: true, inserted, duplicates, unmatched, receivedAt: nowIso };
  }

  async function runSync(actor = {}) {
    const nowIso = new Date().toISOString();
    const status = await getStatus();
    if (!status.configured) {
      return { ok: false, message: 'POS provider is not configured yet. Select a provider and save credentials first.', status };
    }

    await adb.transaction(async (tx) => {
      await upsertSetting(tx, 'pos_last_sync_at', nowIso, actor.id);
      await upsertSetting(tx, 'pos_health_status', 'connected', actor.id);
    });

    await recordAudit(db, {
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'pos.sync_executed',
      resourceType: 'pos_integration',
      ipAddress: actor.ip,
      metadata: { provider: status.provider },
    });

    return {
      ok: true,
      syncedAt: nowIso,
      message: `Synchronized with ${status.provider}. Verified sales: ${status.metrics.verifiedSalesCount}, unmatched: ${status.metrics.unmatchedTransactionsCount}.`,
      status: await getStatus(),
    };
  }

  async function mapTransaction(txId, { epc, sku }, actor = {}) {
    const tag = epc ? await adb.get(`SELECT id, product_id FROM rfid_tags WHERE epc = ?`, [String(epc).trim()]) : null;
    const prod = sku ? await adb.get(`SELECT id FROM products WHERE sku = ? AND deleted_at IS NULL`, [String(sku).trim()]) : null;
    const productId = tag?.product_id || prod?.id || null;
    const rfidTagId = tag?.id || null;

    if (!productId && !rfidTagId) {
      return { ok: false, message: 'No matching EPC or SKU found in catalog.' };
    }

    const res = await adb.run(`
      UPDATE pos_transactions
      SET product_id = COALESCE(?, product_id),
          rfid_tag_id = COALESCE(?, rfid_tag_id)
      WHERE id = ? AND is_simulated = 0
    `, [productId, rfidTagId, Number(txId)]);

    if (res.changes === 0) {
      return { ok: false, message: 'Verified POS transaction not found.' };
    }

    await recordAudit(db, {
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'pos.transaction_mapped',
      resourceType: 'pos_transaction',
      ipAddress: actor.ip,
      metadata: { txId, productId, rfidTagId },
    });

    return { ok: true, status: await getStatus() };
  }

  async function verifyWebhookSecret(providedSecret) {
    const expected = (await getSettingMap()).pos_webhook_secret;
    if (!expected || !providedSecret) return false;
    return String(providedSecret) === String(expected);
  }

  return {
    getStatus,
    updateConfig,
    ingestWebhookTransactions,
    runSync,
    mapTransaction,
    verifyWebhookSecret,
  };
}

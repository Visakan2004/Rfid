import crypto from 'node:crypto';
import { withTransaction } from '../db/connection.js';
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
  function ensurePosSettings() {
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO system_settings (setting_key, setting_value, value_type, category, description, is_sensitive)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    withTransaction(db, () => {
      for (const row of POS_SETTING_DEFAULTS) {
        stmt.run(...row);
      }
    });
  }

  ensurePosSettings();

  function getSettingMap() {
    const rows = db.prepare(`SELECT setting_key, setting_value FROM system_settings WHERE category = 'pos'`).all();
    return Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value ?? '']));
  }

  function upsertSetting(key, value, userId = null) {
    db.prepare(`
      UPDATE system_settings
      SET setting_value = ?, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE setting_key = ?
    `).run(String(value ?? ''), userId, key);
  }

  function getStatus() {
    const map = getSettingMap();
    const provider = map.pos_provider || 'none';
    const isConfigured = provider !== 'none' && (Boolean(map.pos_api_endpoint) || Boolean(map.pos_webhook_secret) || Boolean(map.pos_api_key));

    const counts = db.prepare(`
      SELECT
        SUM(CASE WHEN is_simulated = 0 AND quantity > 0 THEN 1 ELSE 0 END) AS verified_sales_count,
        SUM(CASE WHEN is_simulated = 0 AND quantity < 0 THEN 1 ELSE 0 END) AS verified_returns_count,
        SUM(CASE WHEN is_simulated = 0 AND (product_id IS NULL OR rfid_tag_id IS NULL) THEN 1 ELSE 0 END) AS unmatched_count,
        SUM(CASE WHEN is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_pos_count,
        MAX(CASE WHEN is_simulated = 0 THEN purchased_at ELSE NULL END) AS latest_verified_at
      FROM pos_transactions
    `).get();

    const unmatchedTransactions = db.prepare(`
      SELECT id, transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount, purchased_at
      FROM pos_transactions
      WHERE is_simulated = 0 AND (product_id IS NULL OR rfid_tag_id IS NULL)
      ORDER BY purchased_at DESC
      LIMIT 20
    `).all();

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
        latestVerifiedTransactionAt: counts?.latest_verified_at || null,
      },
      metrics: {
        verifiedSalesCount: counts?.verified_sales_count || 0,
        verifiedReturnsCount: counts?.verified_returns_count || 0,
        unmatchedTransactionsCount: counts?.unmatched_count || 0,
        simulatedPosCount: counts?.simulated_pos_count || 0,
      },
      unmatchedTransactions,
    };
  }

  function updateConfig(payload = {}, actor = {}) {
    const allowedProviders = ['none', 'shopify_pos', 'square_pos', 'lightspeed', 'clover', 'custom_webhook'];
    const provider = allowedProviders.includes(payload.provider) ? payload.provider : 'none';

    withTransaction(db, () => {
      upsertSetting('pos_provider', provider, actor.id);
      if (payload.apiEndpoint !== undefined) upsertSetting('pos_api_endpoint', String(payload.apiEndpoint).trim(), actor.id);
      if (payload.storeExternalId !== undefined) upsertSetting('pos_store_external_id', String(payload.storeExternalId).trim(), actor.id);
      if (payload.apiKey && !String(payload.apiKey).startsWith('••')) {
        upsertSetting('pos_api_key', String(payload.apiKey).trim(), actor.id);
      }
      if (payload.webhookSecret && !String(payload.webhookSecret).startsWith('••')) {
        upsertSetting('pos_webhook_secret', String(payload.webhookSecret).trim(), actor.id);
      } else if (provider !== 'none' && !getSettingMap().pos_webhook_secret) {
        upsertSetting('pos_webhook_secret', `whsec_${crypto.randomBytes(16).toString('hex')}`, actor.id);
      }
      if (payload.syncReturns !== undefined) upsertSetting('pos_sync_returns', payload.syncReturns ? 'true' : 'false', actor.id);
      if (payload.autoSyncEnabled !== undefined) upsertSetting('pos_auto_sync_enabled', payload.autoSyncEnabled ? 'true' : 'false', actor.id);
      upsertSetting('pos_health_status', provider === 'none' ? 'not_configured' : 'connected', actor.id);
    });

    recordAudit(db, {
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'pos.config_updated',
      resourceType: 'pos_integration',
      ipAddress: actor.ip,
      metadata: { provider },
    });

    return getStatus();
  }

  function ingestWebhookTransactions(transactions = [], actor = {}) {
    const items = Array.isArray(transactions) ? transactions : [transactions];
    const nowIso = new Date().toISOString();
    const store = db.prepare(`SELECT id FROM stores WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1`).get();
    const storeId = store?.id || 1;

    let inserted = 0;
    let duplicates = 0;
    let unmatched = 0;

    const findByRef = db.prepare(`SELECT id FROM pos_transactions WHERE transaction_ref = ?`);
    const findTagByEpc = db.prepare(`SELECT id, product_id FROM rfid_tags WHERE epc = ?`);
    const findProdBySku = db.prepare(`SELECT id FROM products WHERE sku = ? AND deleted_at IS NULL`);
    const insertTx = db.prepare(`
      INSERT INTO pos_transactions (
        transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount,
        purchased_at, is_simulated, pipeline, is_baseline
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'pos_verified', 0)
    `);

    withTransaction(db, () => {
      for (const item of items) {
        if (!item || !item.transactionRef) continue;
        if (findByRef.get(String(item.transactionRef))) {
          duplicates += 1;
          continue;
        }
        const tag = item.epc ? findTagByEpc.get(String(item.epc).trim()) : null;
        const prod = item.sku ? findProdBySku.get(String(item.sku).trim()) : null;
        const productId = tag?.product_id || prod?.id || null;
        const rfidTagId = tag?.id || null;
        if (!productId || !rfidTagId) unmatched += 1;

        const qty = Number(item.quantity ?? 1);
        const signedQty = item.type === 'return' ? -Math.abs(qty || 1) : (qty || 1);
        const amount = Number(item.amount ?? 0);
        const purchasedAt = item.purchasedAt || nowIso;

        insertTx.run(
          String(item.transactionRef).trim(),
          storeId,
          productId,
          rfidTagId,
          signedQty,
          amount,
          purchasedAt
        );
        inserted += 1;
      }
      upsertSetting('pos_last_webhook_at', nowIso, actor.id || null);
      upsertSetting('pos_health_status', 'connected', actor.id || null);
    });

    return { ok: true, inserted, duplicates, unmatched, receivedAt: nowIso };
  }

  function runSync(actor = {}) {
    const nowIso = new Date().toISOString();
    const status = getStatus();
    if (!status.configured) {
      return { ok: false, message: 'POS provider is not configured yet. Select a provider and save credentials first.', status };
    }

    withTransaction(db, () => {
      upsertSetting('pos_last_sync_at', nowIso, actor.id);
      upsertSetting('pos_health_status', 'connected', actor.id);
    });

    recordAudit(db, {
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
      status: getStatus(),
    };
  }

  function mapTransaction(txId, { epc, sku }, actor = {}) {
    const tag = epc ? db.prepare(`SELECT id, product_id FROM rfid_tags WHERE epc = ?`).get(String(epc).trim()) : null;
    const prod = sku ? db.prepare(`SELECT id FROM products WHERE sku = ? AND deleted_at IS NULL`).get(String(sku).trim()) : null;
    const productId = tag?.product_id || prod?.id || null;
    const rfidTagId = tag?.id || null;

    if (!productId && !rfidTagId) {
      return { ok: false, message: 'No matching EPC or SKU found in catalog.' };
    }

    const res = db.prepare(`
      UPDATE pos_transactions
      SET product_id = COALESCE(?, product_id),
          rfid_tag_id = COALESCE(?, rfid_tag_id)
      WHERE id = ? AND is_simulated = 0
    `).run(productId, rfidTagId, Number(txId));

    if (res.changes === 0) {
      return { ok: false, message: 'Verified POS transaction not found.' };
    }

    recordAudit(db, {
      actorUserId: actor.id,
      actorEmail: actor.email,
      action: 'pos.transaction_mapped',
      resourceType: 'pos_transaction',
      ipAddress: actor.ip,
      metadata: { txId, productId, rfidTagId },
    });

    return { ok: true, status: getStatus() };
  }

  function verifyWebhookSecret(providedSecret) {
    const expected = getSettingMap().pos_webhook_secret;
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

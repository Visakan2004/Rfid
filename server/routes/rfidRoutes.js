import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { recordAudit } from '../services/auditService.js';
import { createRfidDeviceService } from '../services/rfidDeviceService.js';

function isValidApiKey(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const readerSchema = z.object({
  reader_code: z.string().trim().min(2).max(50),
  name: z.string().trim().min(2).max(120),
  model: z.string().trim().min(2).max(80).default('Impinj R700'),
  store_id: z.coerce.number().int().positive(),
  store_zone_id: z.coerce.number().int().positive().nullable().optional(),
  ip_address: z.string().trim().max(45).nullable().optional(),
  mac_address: z.string().trim().max(32).nullable().optional(),
  integration_mode: z.enum(['http', 'mqtt', 'simulator']).default('http'),
  is_live_hardware: z.boolean().default(false),
  is_active: z.boolean().default(true),
  config_json: z.record(z.any()).optional(),
});

const tagSchema = z.object({
  epc: z.string().trim().min(4).max(64),
  product_id: z.coerce.number().int().positive().nullable().optional(),
  store_id: z.coerce.number().int().positive().nullable().optional(),
  status: z.enum(['assigned', 'unassigned', 'retired', 'lost']).default('assigned'),
  notes: z.string().max(300).default(''),
});

const ingestEventSchema = z.object({
  eventId: z.string().trim().max(100).optional(),
  tagEpc: z.string().trim().min(2).max(64),
  readerCode: z.string().trim().min(2).max(64),
  timestamp: z.string().optional(),
  rssi: z.coerce.number().min(-130).max(0).nullable().optional(),
  antennaPort: z.coerce.number().int().min(1).max(32).optional(),
});

export function createRfidRoutes({ db, config, authMiddleware, rfidService, simulationService = null, physicalAdapterService = null, logger = null }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;
  const deviceService = createRfidDeviceService(db, logger);

  function scopedStoreId(req) {
    const u = req.auth.user;
    if (!u.roleSlugs.includes('super_admin') && !u.roleSlugs.includes('analyst') && u.assigned_store_id) {
      return u.assigned_store_id;
    }
    return req.query.storeId ? Number(req.query.storeId) : null;
  }

  // Readers list
  router.get('/readers', authenticate, requirePermission('rfid.view'), (req, res) => {
    rfidService.evaluateReaderHealth();
    const storeId = scopedStoreId(req);
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim();

    const clauses = ['r.deleted_at IS NULL'];
    const params = [];
    if (storeId) {
      clauses.push('r.store_id = ?');
      params.push(storeId);
    }
    if (status) {
      clauses.push('r.status = ?');
      params.push(status);
    }
    if (search) {
      const q = `%${search}%`;
      clauses.push('(r.reader_code LIKE ? OR r.name LIKE ? OR r.model LIKE ? OR r.ip_address LIKE ?)');
      params.push(q, q, q, q);
    }

    const items = db.prepare(`
      SELECT r.*, s.name AS store_name, z.name AS zone_name, z.code AS zone_code
      FROM rfid_readers r
      LEFT JOIN stores s ON s.id = r.store_id
      LEFT JOIN store_zones z ON z.id = r.store_zone_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY r.pipeline ASC, r.reader_code ASC
    `).all(...params);

    const assignRows = db.prepare(`
      SELECT rza.reader_id, z.id AS zone_id, z.code AS zone_code, z.name AS zone_name, z.store_id, st.name AS store_name
      FROM reader_zone_assignments rza
      JOIN store_zones z ON z.id = rza.store_zone_id
      JOIN stores st ON st.id = z.store_id
      WHERE rza.is_active = 1 AND z.deleted_at IS NULL
      ORDER BY rza.priority ASC, z.code ASC
    `).all();
    const assignMap = new Map();
    for (const a of assignRows) {
      if (!assignMap.has(a.reader_id)) assignMap.set(a.reader_id, []);
      assignMap.get(a.reader_id).push(a);
    }

    res.json({
      items: items.map((r) => ({
        ...r,
        assignedZones: assignMap.get(r.id) || [],
      })),
    });
  });

  // Reader detail + recent logs + heartbeats
  router.get('/readers/:id', authenticate, requirePermission('rfid.view'), (req, res) => {
    const id = Number(req.params.id);
    const reader = db.prepare(`
      SELECT r.*, s.name AS store_name, z.name AS zone_name
      FROM rfid_readers r
      LEFT JOIN stores s ON s.id = r.store_id
      LEFT JOIN store_zones z ON z.id = r.store_zone_id
      WHERE r.id = ? AND r.deleted_at IS NULL
    `).get(id);
    if (!reader) return res.status(404).json({ error: 'NOT_FOUND', message: 'Reader not found.' });

    const recentEvents = db.prepare(`
      SELECT e.*, p.name AS product_name, z.name AS zone_name
      FROM rfid_events e
      LEFT JOIN products p ON p.id = e.product_id
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      WHERE e.rfid_reader_id = ?
      ORDER BY e.event_timestamp DESC
      LIMIT 30
    `).all(id);

    const heartbeats = db.prepare(`
      SELECT * FROM reader_heartbeats WHERE rfid_reader_id = ? ORDER BY recorded_at DESC LIMIT 20
    `).all(id);

    return res.json({ reader, recentEvents, heartbeats });
  });

  router.post('/readers', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res, next) => {
    try {
      const data = readerSchema.parse(req.body);
      const existing = db.prepare('SELECT id FROM rfid_readers WHERE reader_code = ?').get(data.reader_code);
      if (existing) {
        return res.status(409).json({ error: 'CONFLICT', message: 'A reader with this code already exists.' });
      }
      const pipeline = data.is_live_hardware || data.integration_mode !== 'simulator' ? 'physical' : 'synthetic';
      const info = db.prepare(`
        INSERT INTO rfid_readers (
          reader_code, name, model, store_id, store_zone_id, ip_address, mac_address,
          integration_mode, pipeline, is_live_hardware, status, config_json, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?)
      `).run(
        data.reader_code,
        data.name,
        data.model,
        data.store_id,
        data.store_zone_id ?? null,
        data.ip_address ?? null,
        data.mac_address ?? null,
        data.integration_mode,
        pipeline,
        data.is_live_hardware ? 1 : 0,
        JSON.stringify(data.config_json || {}),
        data.is_active ? 1 : 0
      );
      const id = Number(info.lastInsertRowid);
      if (data.store_zone_id) {
        db.prepare(`INSERT OR IGNORE INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active) VALUES (?, ?, 1, 1)`).run(id, data.store_zone_id);
      }
      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'rfid_reader.created',
        resourceType: 'rfid_reader',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { reader_code: data.reader_code, store_id: data.store_id },
      });
      const created = db.prepare('SELECT * FROM rfid_readers WHERE id = ?').get(id);
      return res.status(201).json({ reader: created });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/readers/:id', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM rfid_readers WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Reader not found.' });

      const data = readerSchema.partial().parse(req.body);
      const nextLive = data.is_live_hardware !== undefined ? (data.is_live_hardware ? 1 : 0) : existing.is_live_hardware;
      const nextMode = data.integration_mode ?? existing.integration_mode;
      const nextPipeline = nextLive === 1 || nextMode !== 'simulator' ? 'physical' : 'synthetic';
      db.prepare(`
        UPDATE rfid_readers
        SET name = COALESCE(?, name),
            model = COALESCE(?, model),
            store_id = COALESCE(?, store_id),
            store_zone_id = ?,
            ip_address = ?,
            mac_address = ?,
            integration_mode = ?,
            pipeline = ?,
            is_live_hardware = ?,
            is_active = COALESCE(?, is_active),
            config_json = COALESCE(?, config_json),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        data.name ?? null,
        data.model ?? null,
        data.store_id ?? null,
        data.store_zone_id !== undefined ? data.store_zone_id : existing.store_zone_id,
        data.ip_address !== undefined ? data.ip_address : existing.ip_address,
        data.mac_address !== undefined ? data.mac_address : existing.mac_address,
        nextMode,
        nextPipeline,
        nextLive,
        data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
        data.config_json ? JSON.stringify(data.config_json) : null,
        id
      );

      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'rfid_reader.updated',
        resourceType: 'rfid_reader',
        resourceId: id,
        ipAddress: req.ip,
        metadata: data,
      });

      const updated = db.prepare('SELECT * FROM rfid_readers WHERE id = ?').get(id);
      return res.json({ reader: updated });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/readers/:id', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM rfid_readers WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Reader not found.' });

    db.prepare(`
      UPDATE rfid_readers
      SET is_active = 0, deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ?
    `).run(id);

    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'rfid_reader.deactivated',
      resourceType: 'rfid_reader',
      resourceId: id,
      ipAddress: req.ip,
      metadata: { reader_code: existing.reader_code },
    });

    return res.json({ ok: true });
  });

  // Reader heartbeat (allows either authenticated user or hardware API key)
  router.post('/readers/heartbeat', (req, res) => {
    const apiKey = req.get('x-rfid-api-key');
    if (isValidApiKey(apiKey, config.rfidApiKey)) {
      const hb = rfidService.recordHeartbeat(req.body || {});
      return res.status(hb.ok ? 200 : 404).json(hb);
    }
    return authenticate(req, res, () =>
      verifyCsrf(req, res, () =>
        requirePermission('rfid.manage')(req, res, () => {
          const hb = rfidService.recordHeartbeat(req.body || {});
          return res.status(hb.ok ? 200 : 404).json(hb);
        })
      )
    );
  });

  // Tags CRUD
  router.get('/tags', authenticate, requirePermission('rfid.view'), (req, res) => {
    const storeId = scopedStoreId(req);
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 25)));
    const offset = (page - 1) * pageSize;

    const clauses = ['1=1'];
    const params = [];
    if (storeId) {
      clauses.push('t.store_id = ?');
      params.push(storeId);
    }
    if (status) {
      clauses.push('t.status = ?');
      params.push(status);
    }
    if (search) {
      const q = `%${search}%`;
      clauses.push('(t.epc LIKE ? OR p.name LIKE ? OR p.sku LIKE ?)');
      params.push(q, q, q);
    }
    const where = clauses.join(' AND ');
    const total = db.prepare(`
      SELECT COUNT(*) AS cnt FROM rfid_tags t LEFT JOIN products p ON p.id = t.product_id WHERE ${where}
    `).get(...params).cnt;

    const items = db.prepare(`
      SELECT t.*, p.name AS product_name, p.sku AS product_sku, p.department, p.image_url AS product_image_url,
             c.name AS category_name, s.name AS store_name
      FROM rfid_tags t
      LEFT JOIN products p ON p.id = t.product_id
      LEFT JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN stores s ON s.id = t.store_id
      WHERE ${where}
      ORDER BY t.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, pageSize, offset);

    res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  });

  router.post('/tags', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res, next) => {
    try {
      const data = tagSchema.parse(req.body);
      const epc = data.epc.toUpperCase();
      const existing = db.prepare('SELECT id FROM rfid_tags WHERE epc = ?').get(epc);
      if (existing) return res.status(409).json({ error: 'CONFLICT', message: 'EPC tag already exists.' });

      const status = data.product_id ? data.status : (data.status === 'assigned' ? 'unassigned' : data.status);
      const info = db.prepare(`
        INSERT INTO rfid_tags (epc, product_id, store_id, status, notes)
        VALUES (?, ?, ?, ?, ?)
      `).run(epc, data.product_id ?? null, data.store_id ?? null, status, data.notes);

      const id = Number(info.lastInsertRowid);
      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'rfid_tag.created',
        resourceType: 'rfid_tag',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { epc, product_id: data.product_id },
      });
      return res.status(201).json({ tag: db.prepare('SELECT * FROM rfid_tags WHERE id = ?').get(id) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/tags/:id', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM rfid_tags WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'RFID tag not found.' });

      const data = tagSchema.partial().parse(req.body);
      const nextProd = data.product_id !== undefined ? data.product_id : existing.product_id;
      const nextStatus = data.status ?? (nextProd ? 'assigned' : 'unassigned');

      db.prepare(`
        UPDATE rfid_tags
        SET product_id = ?,
            store_id = ?,
            status = ?,
            notes = COALESCE(?, notes),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        nextProd,
        data.store_id !== undefined ? data.store_id : existing.store_id,
        nextStatus,
        data.notes ?? null,
        id
      );

      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'rfid_tag.updated',
        resourceType: 'rfid_tag',
        resourceId: id,
        ipAddress: req.ip,
        metadata: data,
      });

      return res.json({ tag: db.prepare('SELECT * FROM rfid_tags WHERE id = ?').get(id) });
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/tags/:id', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM rfid_tags WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Tag not found.' });
    db.prepare(`UPDATE rfid_tags SET status = 'retired', product_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(id);
    return res.json({ ok: true });
  });

  // Event Logs (paginated & filterable)
  router.get('/events', authenticate, requirePermission('rfid.view'), (req, res) => {
    const storeId = scopedStoreId(req);
    const zoneId = req.query.zoneId ? Number(req.query.zoneId) : null;
    const readerId = req.query.readerId ? Number(req.query.readerId) : null;
    const status = String(req.query.status || '').trim();
    const sourceType = String(req.query.sourceType || '').trim();
    const search = String(req.query.search || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 25)));
    const offset = (page - 1) * pageSize;

    const clauses = ['1=1'];
    const params = [];
    if (storeId) {
      clauses.push('e.store_id = ?');
      params.push(storeId);
    }
    if (zoneId) {
      clauses.push('e.store_zone_id = ?');
      params.push(zoneId);
    }
    if (readerId) {
      clauses.push('e.rfid_reader_id = ?');
      params.push(readerId);
    }
    if (status) {
      clauses.push('e.status = ?');
      params.push(status);
    }
    if (sourceType) {
      clauses.push('e.source_type = ?');
      params.push(sourceType);
    }
    if (req.query.startDate) {
      clauses.push('e.event_timestamp >= ?');
      params.push(req.query.startDate);
    }
    if (req.query.endDate) {
      clauses.push('e.event_timestamp <= ?');
      params.push(req.query.endDate.length <= 10 ? `${req.query.endDate}T23:59:59.999Z` : req.query.endDate);
    }
    if (search) {
      const q = `%${search}%`;
      clauses.push('(e.event_uid LIKE ? OR e.tag_epc LIKE ? OR e.reader_code LIKE ? OR p.name LIKE ?)');
      params.push(q, q, q, q);
    }

    const where = clauses.join(' AND ');
    const total = db.prepare(`
      SELECT COUNT(*) AS cnt FROM rfid_events e LEFT JOIN products p ON p.id = e.product_id WHERE ${where}
    `).get(...params).cnt;

    const items = db.prepare(`
      SELECT e.*, p.name AS product_name, p.sku AS product_sku,
             s.name AS store_name, z.name AS zone_name, r.name AS reader_name
      FROM rfid_events e
      LEFT JOIN products p ON p.id = e.product_id
      LEFT JOIN stores s ON s.id = e.store_id
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      LEFT JOIN rfid_readers r ON r.id = e.rfid_reader_id
      WHERE ${where}
      ORDER BY e.event_timestamp DESC, e.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, pageSize, offset);

    res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  });

  // Hardware/Edge HTTP Ingestion or Authorized User Ingestion
  router.post('/ingest', (req, res, next) => {
    const apiKey = req.get('x-rfid-api-key');
    const runIngestion = () => {
      try {
        const body = req.body;
        if (Array.isArray(body?.events)) {
          const parsed = z.array(ingestEventSchema).min(1).max(500).parse(body.events);
          const result = rfidService.ingestBatch(parsed, {
            sourceType: body.sourceType || 'http',
            isSimulated: Boolean(body.isSimulated),
          });
          return res.status(200).json(result);
        }
        const parsed = ingestEventSchema.parse(body);
        const result = rfidService.ingestEvent(parsed, {
          sourceType: body.sourceType || 'http',
          isSimulated: Boolean(body.isSimulated),
        });
        return res.status(result.ok ? 201 : 400).json(result);
      } catch (err) {
        return next(err);
      }
    };

    if (isValidApiKey(apiKey, config.rfidApiKey)) {
      return runIngestion();
    }

    return authenticate(req, res, () =>
      verifyCsrf(req, res, () => requirePermission('rfid.ingest')(req, res, runIngestion))
    );
  });

  // CSV Event Import
  router.post('/import-csv', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    const { csvText, isSimulated = false } = req.body || {};
    const result = rfidService.parseCsvAndIngest(csvText, { isSimulated });
    if (!result.ok) {
      return res.status(400).json({ error: 'CSV_INVALID', message: result.message });
    }
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'rfid.csv_imported',
      resourceType: 'rfid_event',
      ipAddress: req.ip,
      metadata: { total: result.total, processed: result.processed, duplicates: result.duplicates },
    });
    return res.json(result);
  });

  // Explicit Simulator Trigger
  router.post('/simulate', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    const count = Math.min(25, Math.max(1, Number(req.body?.count || 5)));
    const storeId = scopedStoreId(req) || req.body?.storeId || null;
    const result = rfidService.generateSimulatedEvents({ count, storeId });
    if (!result.ok) {
      return res.status(400).json({ error: 'SIMULATION_FAILED', message: result.message });
    }
    return res.json(result);
  });

  // Data Quality & Simulation Management summary
  router.get('/data-quality', authenticate, requirePermission('rfid.view'), (req, res) => {
    const eventStats = db.prepare(`
      SELECT
        COUNT(*) AS total_events,
        SUM(CASE WHEN status = 'processed' THEN 1 ELSE 0 END) AS processed_events,
        SUM(CASE WHEN status = 'duplicate' THEN 1 ELSE 0 END) AS duplicate_events,
        SUM(CASE WHEN status = 'unmapped_tag' THEN 1 ELSE 0 END) AS unmapped_tag_events,
        SUM(CASE WHEN status = 'unmapped_reader' THEN 1 ELSE 0 END) AS unmapped_reader_events,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected_events,
        SUM(CASE WHEN is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_events,
        SUM(CASE WHEN is_simulated = 0 THEN 1 ELSE 0 END) AS live_events
      FROM rfid_events
    `).get();

    const sessionStats = db.prepare(`
      SELECT
        COUNT(*) AS total_sessions,
        SUM(CASE WHEN is_simulated = 1 THEN 1 ELSE 0 END) AS simulated_sessions,
        SUM(CASE WHEN is_simulated = 0 THEN 1 ELSE 0 END) AS live_sessions
      FROM interaction_sessions
    `).get();

    const unmappedTags = db.prepare(`
      SELECT tag_epc, COUNT(*) AS occurrences, MAX(event_timestamp) AS last_seen
      FROM rfid_events
      WHERE status = 'unmapped_tag'
      GROUP BY tag_epc
      ORDER BY occurrences DESC
      LIMIT 20
    `).all();

    const unmappedReaders = db.prepare(`
      SELECT reader_code, COUNT(*) AS occurrences, MAX(event_timestamp) AS last_seen
      FROM rfid_events
      WHERE status = 'unmapped_reader'
      GROUP BY reader_code
      ORDER BY occurrences DESC
      LIMIT 20
    `).all();

    const unassignedTagsCount = db.prepare(`
      SELECT COUNT(*) AS cnt FROM rfid_tags WHERE product_id IS NULL OR status = 'unassigned'
    `).get().cnt;

    res.json({
      eventStats,
      sessionStats,
      unassignedTagsCount,
      unmappedTags,
      unmappedReaders,
    });
  });

  // Clear simulated events/sessions (for transitioning cleanly to live hardware)
  router.delete('/simulated', authenticate, verifyCsrf, requirePermission('settings.manage'), (req, res) => {
    const delSess = db.prepare('DELETE FROM interaction_sessions WHERE is_simulated = 1').run().changes;
    const delEv = db.prepare('DELETE FROM rfid_events WHERE is_simulated = 1').run().changes;
    db.exec(`
      UPDATE rfid_readers
      SET total_events = (SELECT COUNT(*) FROM rfid_events WHERE rfid_events.rfid_reader_id = rfid_readers.id);
    `);
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'rfid.simulated_cleared',
      resourceType: 'rfid_events',
      ipAddress: req.ip,
      metadata: { deletedSessions: delSess, deletedEvents: delEv },
    });
    res.json({ ok: true, deletedSessions: delSess, deletedEvents: delEv });
  });

  // Live Monitoring snapshot
  router.get('/live-snapshot', authenticate, requirePermission('rfid.view'), (req, res) => {
    rfidService.evaluateReaderHealth();
    const storeId = scopedStoreId(req);
    const storeClause = storeId ? 'AND store_id = ?' : '';
    const storeParams = storeId ? [storeId] : [];

    const recentEvents = db.prepare(`
      SELECT e.*, p.name AS product_name, p.department, p.image_url AS product_image_url,
             c.name AS category_name, z.name AS zone_name, r.name AS reader_name
      FROM rfid_events e
      LEFT JOIN products p ON p.id = e.product_id AND p.deleted_at IS NULL
      LEFT JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN store_zones z ON z.id = e.store_zone_id
      LEFT JOIN rfid_readers r ON r.id = e.rfid_reader_id
      WHERE 1=1 ${storeId ? 'AND e.store_id = ?' : ''}
      ORDER BY e.event_timestamp DESC, e.id DESC
      LIMIT 25
    `).all(...storeParams);

    const recentSessions = db.prepare(`
      SELECT s.*, p.name AS product_name, p.department, p.image_url AS product_image_url,
             c.name AS category_name, z.name AS zone_name
      FROM interaction_sessions s
      JOIN products p ON p.id = s.product_id
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN store_zones z ON z.id = s.store_zone_id
      WHERE p.deleted_at IS NULL ${storeId ? 'AND s.store_id = ?' : ''}
      ORDER BY s.last_detected_at DESC, s.id DESC
      LIMIT 15
    `).all(...storeParams);

    const readers = db.prepare(`
      SELECT r.*, z.name AS zone_name, st.name AS store_name
      FROM rfid_readers r
      LEFT JOIN store_zones z ON z.id = r.store_zone_id
      LEFT JOIN stores st ON st.id = r.store_id
      WHERE r.deleted_at IS NULL AND r.is_active = 1 ${storeId ? 'AND r.store_id = ?' : ''}
      ORDER BY r.status DESC, r.reader_code ASC
    `).all(...storeParams);

    const zoneActivity = db.prepare(`
      SELECT z.id, z.name, COUNT(s.id) AS recent_sessions
      FROM store_zones z
      LEFT JOIN interaction_sessions s ON s.store_zone_id = z.id AND s.last_detected_at >= datetime('now', '-24 hours')
      WHERE z.deleted_at IS NULL ${storeId ? 'AND z.store_id = ?' : ''}
      GROUP BY z.id
      ORDER BY recent_sessions DESC
    `).all(...storeParams);

    res.json({
      timestamp: new Date().toISOString(),
      recentEvents,
      recentSessions,
      readers,
      zoneActivity,
      hasLiveHardware: readers.some((r) => r.is_live_hardware === 1),
      storeClauseActive: Boolean(storeClause),
    });
  });

  // Virtual Reader Zone Assignments (many-to-many)
  router.put('/virtual-readers/:id/zones', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res) => {
    if (!simulationService) {
      return res.status(503).json({ error: 'UNAVAILABLE', message: 'Simulation service unavailable.' });
    }
    const readerId = Number(req.params.id);
    const zoneIds = Array.isArray(req.body?.zoneIds) ? req.body.zoneIds : [];
    const result = simulationService.updateVirtualReaderAssignments(readerId, zoneIds);
    if (!result.ok) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: result.message });
    }
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'rfid.virtual_reader_zones_updated',
      resourceType: 'rfid_reader',
      resourceId: readerId,
      ipAddress: req.ip,
      metadata: { zoneIds },
    });
    return res.json(result);
  });

  // Signal-Loss Events monitoring
  router.get('/signal-loss', authenticate, requirePermission('rfid.view'), (req, res) => {
    const storeId = scopedStoreId(req);
    const status = String(req.query.status || '').trim();
    const dataSource = String(req.query.dataSource || 'all').trim();
    const search = String(req.query.search || '').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 25)));
    const offset = (page - 1) * pageSize;

    const clauses = ['1=1'];
    const params = [];
    if (storeId) {
      clauses.push('sle.store_id = ?');
      params.push(storeId);
    }
    if (status) {
      clauses.push('sle.status = ?');
      params.push(status);
    }
    if (dataSource === 'simulated') {
      clauses.push("sle.pipeline = 'synthetic'");
    } else if (dataSource === 'live' || dataSource === 'physical') {
      clauses.push("sle.pipeline = 'physical'");
    }
    if (search) {
      const q = `%${search}%`;
      clauses.push('(sle.tag_epc LIKE ? OR p.name LIKE ? OR p.sku LIKE ? OR r.reader_code LIKE ?)');
      params.push(q, q, q, q);
    }

    const where = clauses.join(' AND ');
    const total = db.prepare(`
      SELECT COUNT(*) AS cnt
      FROM signal_loss_events sle
      LEFT JOIN products p ON p.id = sle.product_id
      LEFT JOIN rfid_readers r ON r.id = sle.rfid_reader_id
      WHERE ${where}
    `).get(...params).cnt;

    const items = db.prepare(`
      SELECT sle.*, p.name AS product_name, p.sku AS product_sku, p.department,
             z.code AS zone_code, z.name AS zone_name, r.reader_code, r.name AS reader_name, s.name AS store_name
      FROM signal_loss_events sle
      LEFT JOIN products p ON p.id = sle.product_id
      LEFT JOIN store_zones z ON z.id = sle.store_zone_id
      LEFT JOIN rfid_readers r ON r.id = sle.rfid_reader_id
      LEFT JOIN stores s ON s.id = sle.store_id
      WHERE ${where}
      ORDER BY sle.last_successful_detection_at DESC, sle.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, pageSize, offset);

    res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  });

  router.post('/signal-loss/evaluate', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    const threshold = req.body?.thresholdSec ? Number(req.body.thresholdSec) : null;
    const result = rfidService.evaluateSignalLoss({ thresholdSecOverride: threshold });
    res.json({ ok: true, ...result });
  });

  // Simulation Studio Endpoints (Pipeline A — Synthetic RFID)
  router.get('/simulation/state', authenticate, requirePermission('rfid.view'), (req, res) => {
    if (!simulationService) {
      return res.status(503).json({ error: 'UNAVAILABLE', message: 'Simulation service unavailable.' });
    }
    return res.json(simulationService.getStudioState());
  });

  router.post('/simulation/start', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    if (!simulationService) {
      return res.status(503).json({ error: 'UNAVAILABLE', message: 'Simulation service unavailable.' });
    }
    const body = req.body || {};
    const state = simulationService.startSimulation({
      scenario: body.scenario || 'normal_retail',
      seed: body.seed ?? 20261127,
      speed: body.speed ?? 1,
      signalLossThresholdSec: body.signalLossThresholdSec ?? 90,
      returnThresholdSec: body.returnThresholdSec ?? 120,
      storeId: scopedStoreId(req) || body.storeId || null,
      targetReaderCode: body.targetReaderCode || 'VR-03',
      totalSteps: body.totalSteps ?? 20,
      immediateSteps: body.immediateSteps ?? 1,
    });
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'simulation.started',
      resourceType: 'simulation_run',
      resourceId: state.activeRun?.id,
      ipAddress: req.ip,
      metadata: { scenario: body.scenario || 'normal_retail', seed: body.seed ?? 20261127 },
    });
    return res.json(state);
  });

  router.post('/simulation/pause', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    if (!simulationService) return res.status(503).json({ error: 'UNAVAILABLE', message: 'Simulation service unavailable.' });
    const state = simulationService.pauseSimulation();
    return res.json(state);
  });

  router.post('/simulation/resume', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    if (!simulationService) return res.status(503).json({ error: 'UNAVAILABLE', message: 'Simulation service unavailable.' });
    const state = simulationService.resumeSimulation();
    return res.json(state);
  });

  router.post('/simulation/stop', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    if (!simulationService) return res.status(503).json({ error: 'UNAVAILABLE', message: 'Simulation service unavailable.' });
    const state = simulationService.stopSimulation();
    return res.json(state);
  });

  router.post('/simulation/reset', authenticate, verifyCsrf, requirePermission('rfid.ingest'), (req, res) => {
    if (!simulationService) return res.status(503).json({ error: 'UNAVAILABLE', message: 'Simulation service unavailable.' });
    const result = simulationService.resetSimulationActivity();
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'simulation.reset',
      resourceType: 'simulation_run',
      ipAddress: req.ip,
      metadata: result.deleted,
    });
    return res.json(result);
  });

  router.post('/simulation/regenerate-baseline', authenticate, verifyCsrf, requirePermission('settings.manage'), (req, res) => {
    if (!simulationService) return res.status(503).json({ error: 'UNAVAILABLE', message: 'Simulation service unavailable.' });
    if (req.body?.confirm !== true) {
      return res.status(400).json({
        error: 'CONFIRMATION_REQUIRED',
        message: 'Baseline regeneration requires explicit confirmation (confirm: true).',
      });
    }
    const result = simulationService.regenerateBaseline({
      seed: req.body?.seed ?? 20261127,
      signalLossThresholdSec: req.body?.signalLossThresholdSec ?? 90,
      returnThresholdSec: req.body?.returnThresholdSec ?? 120,
    });
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'simulation.baseline_regenerated',
      resourceType: 'simulation_run',
      ipAddress: req.ip,
      metadata: result.baseline,
    });
    return res.json(result);
  });

  // Pipeline B — Physical RFID Adapter (Pending Skanixa ZX-OH Integration)
  router.get('/physical/status', authenticate, requirePermission('rfid.view'), (req, res) => {
    if (!physicalAdapterService) {
      return res.status(503).json({ error: 'UNAVAILABLE', message: 'Physical adapter service unavailable.' });
    }
    return res.json(physicalAdapterService.getStatus());
  });

  router.post('/physical/ingest', (req, res) => {
    if (!physicalAdapterService) {
      return res.status(503).json({ error: 'UNAVAILABLE', message: 'Physical adapter service unavailable.' });
    }
    const apiKey = req.get('x-rfid-api-key');
    const run = () => {
      const result = physicalAdapterService.ingestPhysicalEvent(req.body || {});
      return res.status(result.ok ? 201 : 400).json(result);
    };
    if (isValidApiKey(apiKey, config.rfidApiKey)) return run();
    return authenticate(req, res, () =>
      verifyCsrf(req, res, () => requirePermission('rfid.ingest')(req, res, run))
    );
  });

  // RFID Hardware Device Module (Skanixa ZX-OH & RFID Smart Mirror)
  router.get('/devices/overview', authenticate, requirePermission('rfid.view'), (_req, res) => {
    res.json(deviceService.getDevicesOverview());
  });

  router.get('/devices/zx-oh', authenticate, requirePermission('rfid.view'), (req, res) => {
    const zoneId = req.query.zoneId ? Number(req.query.zoneId) : null;
    res.json(deviceService.getZxOhDetail({ zoneId: Number.isInteger(zoneId) && zoneId > 0 ? zoneId : null }));
  });

  router.put('/devices/zx-oh/config', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res) => {
    const updated = deviceService.saveZxOhConfig(req.body || {});
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'rfid.zx_oh_config_updated',
      resourceType: 'rfid_device',
      ipAddress: req.ip,
      metadata: { device: 'zx-oh' },
    });
    res.json(updated);
  });

  router.post('/devices/zx-oh/test-connection', authenticate, verifyCsrf, requirePermission('rfid.view'), (req, res) => {
    const result = deviceService.testZxOhConnection();
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'rfid.zx_oh_connection_tested',
      resourceType: 'rfid_device',
      ipAddress: req.ip,
      metadata: result,
    });
    res.json(result);
  });

  router.get('/devices/smart-mirror', authenticate, requirePermission('rfid.view'), (_req, res) => {
    res.json(deviceService.getSmartMirrorDetail());
  });

  router.put('/devices/smart-mirror/config', authenticate, verifyCsrf, requirePermission('rfid.manage'), (req, res) => {
    const updated = deviceService.saveSmartMirrorConfig(req.body || {});
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'rfid.smart_mirror_config_updated',
      resourceType: 'rfid_device',
      ipAddress: req.ip,
      metadata: { device: 'smart-mirror' },
    });
    res.json(updated);
  });

  router.post('/devices/smart-mirror/test-connection', authenticate, verifyCsrf, requirePermission('rfid.view'), (_req, res) => {
    const result = deviceService.testSmartMirrorConnection();
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'rfid.smart_mirror_connection_tested',
      resourceType: 'rfid_device',
      ipAddress: req.ip,
      metadata: result,
    });
    res.json(result);
  });

  return router;
}

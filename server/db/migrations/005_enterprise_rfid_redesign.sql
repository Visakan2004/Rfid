-- 005_enterprise_rfid_redesign.sql
-- Adds 500-garment attributes, 6 logical zones support, configurable virtual reader-zone assignments,
-- two-pipeline separation (synthetic vs physical), signal-loss tracking, outcome classification,
-- and Simulation Studio run tracking without dropping or losing existing data.

-- 1. Products: barcode, style, garment_type, baseline marker
ALTER TABLE products ADD COLUMN barcode TEXT;
ALTER TABLE products ADD COLUMN style TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN garment_type TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN is_baseline INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN source_dataset TEXT NOT NULL DEFAULT 'manual';

UPDATE products
SET garment_type = COALESCE(NULLIF(garment_type, ''), NULLIF(subcategory, ''), NULLIF(dress_type, ''), 'Apparel'),
    style = COALESCE(NULLIF(style, ''), NULLIF(brand, ''), 'Contemporary'),
    barcode = COALESCE(NULLIF(barcode, ''), '890' || printf('%010d', id))
WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_garment_type ON products(garment_type);
CREATE INDEX IF NOT EXISTS idx_products_baseline ON products(is_baseline);

-- 2. Rebuild rfid_readers to support 'disconnected' and 'simulated' status states + pipeline column
CREATE TABLE IF NOT EXISTS rfid_readers_v5 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reader_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT 'Virtual-RFID-Sim',
  store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  store_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  ip_address TEXT,
  mac_address TEXT,
  integration_mode TEXT NOT NULL DEFAULT 'http' CHECK (integration_mode IN ('http', 'mqtt', 'simulator', 'physical_pending')),
  pipeline TEXT NOT NULL DEFAULT 'synthetic' CHECK (pipeline IN ('synthetic', 'physical')),
  is_live_hardware INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('online', 'offline', 'disconnected', 'warning', 'unknown', 'simulated')),
  last_heartbeat_at TEXT,
  last_event_at TEXT,
  total_events INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);

INSERT INTO rfid_readers_v5 (
  id, reader_code, name, model, store_id, store_zone_id, ip_address, mac_address,
  integration_mode, pipeline, is_live_hardware, status, last_heartbeat_at, last_event_at,
  total_events, config_json, is_active, created_at, updated_at, deleted_at
)
SELECT
  id, reader_code, name, model, store_id, store_zone_id, ip_address, mac_address,
  integration_mode,
  CASE WHEN is_live_hardware = 1 THEN 'physical' ELSE 'synthetic' END,
  is_live_hardware,
  CASE WHEN is_live_hardware = 0 AND integration_mode = 'simulator' AND status = 'online' THEN 'simulated' ELSE status END,
  last_heartbeat_at, last_event_at, total_events, config_json, is_active, created_at, updated_at, deleted_at
FROM rfid_readers;

DROP TABLE rfid_readers;
ALTER TABLE rfid_readers_v5 RENAME TO rfid_readers;

CREATE INDEX IF NOT EXISTS idx_readers_store_zone ON rfid_readers(store_id, store_zone_id);
CREATE INDEX IF NOT EXISTS idx_readers_status ON rfid_readers(status);
CREATE INDEX IF NOT EXISTS idx_readers_pipeline ON rfid_readers(pipeline);

-- 3. Many-to-Many Configurable Reader-to-Zone Assignments (does not assume 1:1)
CREATE TABLE IF NOT EXISTS reader_zone_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reader_id INTEGER NOT NULL REFERENCES rfid_readers(id) ON DELETE CASCADE,
  store_zone_id INTEGER NOT NULL REFERENCES store_zones(id) ON DELETE CASCADE,
  priority INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (reader_id, store_zone_id)
);

INSERT OR IGNORE INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active)
SELECT id, store_zone_id, 1, 1
FROM rfid_readers
WHERE store_zone_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_rza_reader ON reader_zone_assignments(reader_id);
CREATE INDEX IF NOT EXISTS idx_rza_zone ON reader_zone_assignments(store_zone_id);

-- 4. Simulation Runs (tracks baseline vs live interactive simulation runs)
CREATE TABLE IF NOT EXISTS simulation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_code TEXT NOT NULL UNIQUE,
  is_baseline INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'running', 'paused', 'stopped', 'completed')),
  scenario TEXT NOT NULL DEFAULT 'normal_retail',
  seed INTEGER NOT NULL DEFAULT 20261127,
  speed REAL NOT NULL DEFAULT 1.0,
  signal_loss_threshold_sec INTEGER NOT NULL DEFAULT 90,
  return_threshold_sec INTEGER NOT NULL DEFAULT 120,
  events_generated INTEGER NOT NULL DEFAULT 0,
  events_processed INTEGER NOT NULL DEFAULT 0,
  progress_pct REAL NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT,
  paused_at TEXT,
  stopped_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 5. Extend rfid_events with pipeline, event_type, simulation_run_id, is_baseline, phase_deg, data_source_label
ALTER TABLE rfid_events ADD COLUMN event_type TEXT NOT NULL DEFAULT 'detection';
ALTER TABLE rfid_events ADD COLUMN pipeline TEXT NOT NULL DEFAULT 'synthetic';
ALTER TABLE rfid_events ADD COLUMN simulation_run_id INTEGER REFERENCES simulation_runs(id) ON DELETE SET NULL;
ALTER TABLE rfid_events ADD COLUMN is_baseline INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rfid_events ADD COLUMN phase_deg REAL;
ALTER TABLE rfid_events ADD COLUMN data_source_label TEXT NOT NULL DEFAULT 'SIMULATED';

UPDATE rfid_events
SET pipeline = CASE WHEN is_simulated = 1 THEN 'synthetic' ELSE 'physical' END,
    data_source_label = CASE WHEN is_simulated = 1 THEN 'SIMULATED' ELSE 'PHYSICAL_SKANIXA' END;

CREATE INDEX IF NOT EXISTS idx_events_pipeline_time ON rfid_events(pipeline, event_timestamp);
CREATE INDEX IF NOT EXISTS idx_events_sim_run ON rfid_events(simulation_run_id, is_baseline);
CREATE INDEX IF NOT EXISTS idx_events_type ON rfid_events(event_type);

-- 6. Extend interaction_sessions with outcomes (SOLD, TRIED, RETURNED, UNCLASSIFIED) and signal-loss lifecycle
ALTER TABLE interaction_sessions ADD COLUMN outcome TEXT NOT NULL DEFAULT 'UNCLASSIFIED' CHECK (outcome IN ('SOLD', 'TRIED', 'RETURNED', 'UNCLASSIFIED'));
ALTER TABLE interaction_sessions ADD COLUMN outcome_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE interaction_sessions ADD COLUMN pos_transaction_id INTEGER REFERENCES pos_transactions(id) ON DELETE SET NULL;
ALTER TABLE interaction_sessions ADD COLUMN is_qualified INTEGER NOT NULL DEFAULT 1;
ALTER TABLE interaction_sessions ADD COLUMN pipeline TEXT NOT NULL DEFAULT 'synthetic';
ALTER TABLE interaction_sessions ADD COLUMN simulation_run_id INTEGER REFERENCES simulation_runs(id) ON DELETE SET NULL;
ALTER TABLE interaction_sessions ADD COLUMN is_baseline INTEGER NOT NULL DEFAULT 0;
ALTER TABLE interaction_sessions ADD COLUMN last_successful_detection_at TEXT;
ALTER TABLE interaction_sessions ADD COLUMN inferred_signal_loss_start_at TEXT;
ALTER TABLE interaction_sessions ADD COLUMN signal_loss_confirmed_at TEXT;

UPDATE interaction_sessions
SET pipeline = CASE WHEN is_simulated = 1 THEN 'synthetic' ELSE 'physical' END,
    last_successful_detection_at = last_detected_at;

CREATE INDEX IF NOT EXISTS idx_isess_outcome ON interaction_sessions(outcome, first_detected_at);
CREATE INDEX IF NOT EXISTS idx_isess_pipeline_time ON interaction_sessions(pipeline, first_detected_at);
CREATE INDEX IF NOT EXISTS idx_isess_sim_run ON interaction_sessions(simulation_run_id, is_baseline);

-- 7. Signal-Loss Events table (tracks Last Successful Detection -> Inferred Start -> Confirmation)
CREATE TABLE IF NOT EXISTS signal_loss_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rfid_tag_id INTEGER REFERENCES rfid_tags(id) ON DELETE CASCADE,
  tag_epc TEXT NOT NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  store_id INTEGER REFERENCES stores(id) ON DELETE CASCADE,
  store_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  rfid_reader_id INTEGER REFERENCES rfid_readers(id) ON DELETE SET NULL,
  last_successful_detection_at TEXT NOT NULL,
  inferred_signal_loss_start_at TEXT NOT NULL,
  signal_loss_confirmed_at TEXT,
  missing_duration_sec REAL NOT NULL DEFAULT 0,
  threshold_sec INTEGER NOT NULL DEFAULT 90,
  status TEXT NOT NULL DEFAULT 'inferred' CHECK (status IN ('inferred', 'confirmed', 'recovered')),
  pipeline TEXT NOT NULL DEFAULT 'synthetic' CHECK (pipeline IN ('synthetic', 'physical')),
  simulation_run_id INTEGER REFERENCES simulation_runs(id) ON DELETE SET NULL,
  is_baseline INTEGER NOT NULL DEFAULT 0,
  is_simulated INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_sigloss_time ON signal_loss_events(last_successful_detection_at);
CREATE INDEX IF NOT EXISTS idx_sigloss_status ON signal_loss_events(status, pipeline);
CREATE INDEX IF NOT EXISTS idx_sigloss_run ON signal_loss_events(simulation_run_id, is_baseline);

-- 8. Extend pos_transactions for synthetic vs physical evidence separation
ALTER TABLE pos_transactions ADD COLUMN pipeline TEXT NOT NULL DEFAULT 'synthetic';
ALTER TABLE pos_transactions ADD COLUMN simulation_run_id INTEGER REFERENCES simulation_runs(id) ON DELETE SET NULL;
ALTER TABLE pos_transactions ADD COLUMN is_baseline INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_pos_pipeline_time ON pos_transactions(pipeline, purchased_at);
CREATE INDEX IF NOT EXISTS idx_pos_run ON pos_transactions(simulation_run_id, is_baseline);

-- 9. System Settings for Signal Loss, Return Rule, Seed & Physical Adapter Status
INSERT OR IGNORE INTO system_settings (setting_key, setting_value, value_type, category, description) VALUES
  ('signal_loss_threshold_sec', '90', 'number', 'rfid', 'Missing-read threshold (seconds) before confirming tag signal loss'),
  ('return_rule_threshold_sec', '120', 'number', 'analytics', 'Minimum return-to-display window (seconds) after fitting-room or checkout zone activity to classify RETURNED'),
  ('min_qualified_duration_sec', '2', 'number', 'analytics', 'Minimum elapsed duration or multi-read evidence required for a qualified interaction session'),
  ('simulation_default_seed', '20261127', 'number', 'rfid', 'Default deterministic PRNG seed for reproducible synthetic simulation'),
  ('physical_adapter_status', 'pending', 'string', 'rfid', 'Skanixa ZX-OH physical hardware adapter readiness state');

UPDATE system_settings
SET setting_value = 'RetailPulse RFID Product Analytics',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE setting_key = 'platform_name';

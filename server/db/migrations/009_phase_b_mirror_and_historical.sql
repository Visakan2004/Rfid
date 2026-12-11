-- 009_phase_b_mirror_and_historical.sql
-- Phase B: Historical RFID Reader Events, Smart Mirror Sessions & Events, POS Sales,
-- Device Configuration, Simulation Configuration, and 30-Day Daily Summaries.
-- Reuses existing rfid_readers, rfid_events, interaction_sessions, pos_transactions, and system_settings.

-- 1. Extend rfid_events with variant_id, sku, device_name, read_count, simulation_batch_id, raw_event_type
ALTER TABLE rfid_events ADD COLUMN variant_id INTEGER REFERENCES product_variants(id) ON DELETE SET NULL;
ALTER TABLE rfid_events ADD COLUMN sku TEXT NOT NULL DEFAULT '';
ALTER TABLE rfid_events ADD COLUMN device_name TEXT NOT NULL DEFAULT '';
ALTER TABLE rfid_events ADD COLUMN read_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE rfid_events ADD COLUMN simulation_batch_id TEXT NOT NULL DEFAULT '';
ALTER TABLE rfid_events ADD COLUMN raw_event_type TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_events_variant ON rfid_events(variant_id);
CREATE INDEX IF NOT EXISTS idx_events_sku ON rfid_events(sku);
CREATE INDEX IF NOT EXISTS idx_events_sim_batch ON rfid_events(simulation_batch_id);

-- 2. Extend interaction_sessions with variant_id, sku, data_source, data_source_label
ALTER TABLE interaction_sessions ADD COLUMN variant_id INTEGER REFERENCES product_variants(id) ON DELETE SET NULL;
ALTER TABLE interaction_sessions ADD COLUMN sku TEXT NOT NULL DEFAULT '';
ALTER TABLE interaction_sessions ADD COLUMN data_source TEXT NOT NULL DEFAULT 'simulated';
ALTER TABLE interaction_sessions ADD COLUMN data_source_label TEXT NOT NULL DEFAULT 'SIMULATED';

UPDATE interaction_sessions
SET data_source = CASE WHEN is_simulated = 1 THEN 'simulated' ELSE 'physical' END,
    data_source_label = CASE WHEN is_simulated = 1 THEN 'SIMULATED' ELSE 'PHYSICAL_SKANIXA' END;

CREATE INDEX IF NOT EXISTS idx_isess_variant ON interaction_sessions(variant_id);
CREATE INDEX IF NOT EXISTS idx_isess_data_source ON interaction_sessions(data_source);

-- 3. Extend pos_transactions with variant_id, sku, transaction_status, source_label, data_source_label
ALTER TABLE pos_transactions ADD COLUMN variant_id INTEGER REFERENCES product_variants(id) ON DELETE SET NULL;
ALTER TABLE pos_transactions ADD COLUMN sku TEXT NOT NULL DEFAULT '';
ALTER TABLE pos_transactions ADD COLUMN transaction_status TEXT NOT NULL DEFAULT 'Completed';
ALTER TABLE pos_transactions ADD COLUMN source_label TEXT NOT NULL DEFAULT '';
ALTER TABLE pos_transactions ADD COLUMN data_source_label TEXT NOT NULL DEFAULT 'SIMULATED';

CREATE INDEX IF NOT EXISTS idx_pos_variant ON pos_transactions(variant_id);
CREATE INDEX IF NOT EXISTS idx_pos_tx_status ON pos_transactions(transaction_status);

-- 4. Extend simulation_runs with data_source so imported historical runs are protected on live reset
ALTER TABLE simulation_runs ADD COLUMN data_source TEXT NOT NULL DEFAULT 'simulated';

-- 5. Dedicated Smart Mirror Sessions table (preserves Mirror_Sessions workbook fidelity)
CREATE TABLE IF NOT EXISTS mirror_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mirror_session_uid TEXT NOT NULL UNIQUE,
  session_start TEXT NOT NULL,
  session_end TEXT NOT NULL,
  duration_sec REAL NOT NULL DEFAULT 0,
  rfid_tag_id INTEGER REFERENCES rfid_tags(id) ON DELETE SET NULL,
  tag_epc TEXT NOT NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  variant_id INTEGER REFERENCES product_variants(id) ON DELETE SET NULL,
  sku TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  mirror_reader_id INTEGER REFERENCES rfid_readers(id) ON DELETE SET NULL,
  mirror_code TEXT NOT NULL,
  store_id INTEGER NOT NULL DEFAULT 1 REFERENCES stores(id) ON DELETE CASCADE,
  store_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  zone_label TEXT NOT NULL DEFAULT '',
  primary_interaction TEXT NOT NULL DEFAULT '',
  mirror_outcome TEXT NOT NULL DEFAULT '',
  customer_ref TEXT NOT NULL DEFAULT '',
  interaction_session_id INTEGER REFERENCES interaction_sessions(id) ON DELETE SET NULL,
  is_simulated INTEGER NOT NULL DEFAULT 1,
  data_source TEXT NOT NULL DEFAULT 'imported',
  data_source_label TEXT NOT NULL DEFAULT 'SIMULATED_SYNTHETIC',
  import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_msess_time ON mirror_sessions(session_start, mirror_code);
CREATE INDEX IF NOT EXISTS idx_msess_product ON mirror_sessions(product_id, variant_id);
CREATE INDEX IF NOT EXISTS idx_msess_epc ON mirror_sessions(tag_epc);
CREATE INDEX IF NOT EXISTS idx_msess_source ON mirror_sessions(data_source, is_simulated);

-- 6. Dedicated Smart Mirror Events table (preserves Mirror_Events workbook fidelity)
CREATE TABLE IF NOT EXISTS mirror_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mirror_event_uid TEXT NOT NULL UNIQUE,
  mirror_session_id INTEGER REFERENCES mirror_sessions(id) ON DELETE CASCADE,
  mirror_session_uid TEXT NOT NULL,
  event_timestamp TEXT NOT NULL,
  mirror_reader_id INTEGER REFERENCES rfid_readers(id) ON DELETE SET NULL,
  mirror_code TEXT NOT NULL,
  rfid_tag_id INTEGER REFERENCES rfid_tags(id) ON DELETE SET NULL,
  tag_epc TEXT NOT NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  variant_id INTEGER REFERENCES product_variants(id) ON DELETE SET NULL,
  sku TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  event_result TEXT NOT NULL DEFAULT '',
  store_id INTEGER NOT NULL DEFAULT 1 REFERENCES stores(id) ON DELETE CASCADE,
  is_simulated INTEGER NOT NULL DEFAULT 1,
  data_source TEXT NOT NULL DEFAULT 'imported',
  data_source_label TEXT NOT NULL DEFAULT 'SIMULATED_SYNTHETIC',
  import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_mevt_session ON mirror_events(mirror_session_id, mirror_session_uid);
CREATE INDEX IF NOT EXISTS idx_mevt_time ON mirror_events(event_timestamp, mirror_code);
CREATE INDEX IF NOT EXISTS idx_mevt_type ON mirror_events(event_type, event_result);

-- 7. 30-Day Historical Daily Summary validation / rollup table
CREATE TABLE IF NOT EXISTS historical_daily_summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  summary_date TEXT NOT NULL UNIQUE,
  store_id INTEGER NOT NULL DEFAULT 1 REFERENCES stores(id) ON DELETE CASCADE,
  reader_event_count INTEGER NOT NULL DEFAULT 0,
  mirror_session_count INTEGER NOT NULL DEFAULT 0,
  pos_transaction_count INTEGER NOT NULL DEFAULT 0,
  is_simulated INTEGER NOT NULL DEFAULT 1,
  data_source TEXT NOT NULL DEFAULT 'imported',
  data_status TEXT NOT NULL DEFAULT 'SYNTHETIC',
  import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_hds_date ON historical_daily_summaries(summary_date);

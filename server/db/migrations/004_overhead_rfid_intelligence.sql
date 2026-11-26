-- 004_overhead_rfid_intelligence.sql
-- Dedicated tables for the Overhead RFID Intelligence module (i-TEK SkaniXa ZX-OH reference)
-- Preserves all existing Fashion Retail catalog, readers, tags, and interaction sessions independently.

CREATE TABLE IF NOT EXISTS overhead_zones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  zone_type TEXT NOT NULL CHECK (zone_type IN ('entrance', 'display', 'promotional', 'fitting_room', 'aisle', 'checkout')),
  department_focus TEXT NOT NULL DEFAULT 'all' CHECK (department_focus IN ('all', 'men', 'women')),
  layout_x INTEGER NOT NULL DEFAULT 0,
  layout_y INTEGER NOT NULL DEFAULT 0,
  layout_w INTEGER NOT NULL DEFAULT 2,
  layout_h INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 10,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (store_id, code)
);

CREATE TABLE IF NOT EXISTS overhead_readers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reader_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT 'i-TEK SkaniXa ZX-OH',
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  primary_zone_id INTEGER REFERENCES overhead_zones(id) ON DELETE SET NULL,
  coverage_zone_codes TEXT NOT NULL DEFAULT '',
  antenna_beams INTEGER NOT NULL DEFAULT 4,
  mount_height_m REAL NOT NULL DEFAULT 3.6,
  status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'warning', 'offline')),
  is_simulated INTEGER NOT NULL DEFAULT 1,
  last_heartbeat_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS overhead_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  epc TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  department TEXT NOT NULL CHECK (department IN ('men', 'women')),
  category_id INTEGER REFERENCES product_categories(id) ON DELETE SET NULL,
  category_name TEXT NOT NULL,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  home_zone_id INTEGER REFERENCES overhead_zones(id) ON DELETE SET NULL,
  is_premium INTEGER NOT NULL DEFAULT 0,
  is_simulated INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS overhead_detections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  detection_uid TEXT NOT NULL UNIQUE,
  overhead_product_id INTEGER NOT NULL REFERENCES overhead_products(id) ON DELETE CASCADE,
  epc TEXT NOT NULL,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  zone_id INTEGER NOT NULL REFERENCES overhead_zones(id) ON DELETE CASCADE,
  from_zone_id INTEGER REFERENCES overhead_zones(id) ON DELETE SET NULL,
  reader_id INTEGER REFERENCES overhead_readers(id) ON DELETE SET NULL,
  reader_code TEXT NOT NULL,
  movement_type TEXT NOT NULL DEFAULT 'presence' CHECK (movement_type IN ('presence', 'entry', 'exit', 'transfer', 'return_to_display')),
  dwell_sec INTEGER NOT NULL DEFAULT 0,
  read_count INTEGER NOT NULL DEFAULT 1,
  rssi REAL NOT NULL DEFAULT -54.0,
  event_timestamp TEXT NOT NULL,
  is_simulated INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_oh_zones_store ON overhead_zones(store_id);
CREATE INDEX IF NOT EXISTS idx_oh_readers_store ON overhead_readers(store_id);
CREATE INDEX IF NOT EXISTS idx_oh_products_dept ON overhead_products(department, category_id, store_id);
CREATE INDEX IF NOT EXISTS idx_oh_det_time ON overhead_detections(event_timestamp);
CREATE INDEX IF NOT EXISTS idx_oh_det_zone_time ON overhead_detections(zone_id, event_timestamp);
CREATE INDEX IF NOT EXISTS idx_oh_det_store_sim ON overhead_detections(store_id, is_simulated, event_timestamp);
CREATE INDEX IF NOT EXISTS idx_oh_det_prod ON overhead_detections(overhead_product_id, event_timestamp);

INSERT OR IGNORE INTO system_settings (setting_key, setting_value, value_type, category, description)
VALUES (
  'overhead_simulation_enabled',
  'true',
  'boolean',
  'rfid',
  'Enable deterministic i-TEK SkaniXa ZX-OH overhead RFID mock telemetry generation'
);

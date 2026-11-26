-- 001_initial_schema.sql
-- Normalized relational schema for Enterprise RFID Customer Interaction Analytics

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 1. Users & RBAC
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'locked')),
  assigned_store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  preferences_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  remember_me INTEGER NOT NULL DEFAULT 0,
  ip_address TEXT,
  user_agent TEXT,
  expires_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  identifier TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  success INTEGER NOT NULL DEFAULT 0,
  failure_reason TEXT,
  attempted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 2. Stores & Zones
CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  floor_area_sqm REAL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS store_zones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  zone_type TEXT NOT NULL DEFAULT 'display' CHECK (zone_type IN ('entrance', 'display', 'fitting_room', 'checkout', 'promotional', 'aisle', 'storage')),
  floor_level INTEGER NOT NULL DEFAULT 1,
  layout_x INTEGER NOT NULL DEFAULT 0,
  layout_y INTEGER NOT NULL DEFAULT 0,
  layout_w INTEGER NOT NULL DEFAULT 2,
  layout_h INTEGER NOT NULL DEFAULT 2,
  is_illustrative_layout INTEGER NOT NULL DEFAULT 1,
  description TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT,
  UNIQUE (store_id, code)
);

-- 3. Product Categories & Products
CREATE TABLE IF NOT EXISTS product_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id INTEGER REFERENCES product_categories(id) ON DELETE SET NULL,
  store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  default_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  unit_price REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);

-- 4. RFID Tags & Readers
CREATE TABLE IF NOT EXISTS rfid_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  epc TEXT NOT NULL UNIQUE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'unassigned', 'retired', 'lost')),
  notes TEXT NOT NULL DEFAULT '',
  last_seen_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS rfid_readers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reader_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT 'Impinj R700',
  store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  store_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  ip_address TEXT,
  mac_address TEXT,
  integration_mode TEXT NOT NULL DEFAULT 'http' CHECK (integration_mode IN ('http', 'mqtt', 'simulator')),
  is_live_hardware INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('online', 'offline', 'warning', 'unknown')),
  last_heartbeat_at TEXT,
  last_event_at TEXT,
  total_events INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT
);

-- 5. Raw RFID Detection Events & Reader Heartbeats
CREATE TABLE IF NOT EXISTS rfid_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_uid TEXT NOT NULL UNIQUE,
  rfid_tag_id INTEGER REFERENCES rfid_tags(id) ON DELETE SET NULL,
  tag_epc TEXT NOT NULL,
  rfid_reader_id INTEGER REFERENCES rfid_readers(id) ON DELETE SET NULL,
  reader_code TEXT NOT NULL,
  store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  store_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  rssi REAL,
  antenna_port INTEGER DEFAULT 1,
  event_timestamp TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  status TEXT NOT NULL DEFAULT 'processed' CHECK (status IN ('processed', 'duplicate', 'unmapped_tag', 'unmapped_reader', 'rejected')),
  is_simulated INTEGER NOT NULL DEFAULT 0,
  source_type TEXT NOT NULL DEFAULT 'http' CHECK (source_type IN ('http', 'mqtt', 'csv', 'simulator')),
  raw_payload TEXT
);

CREATE TABLE IF NOT EXISTS reader_heartbeats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rfid_reader_id INTEGER NOT NULL REFERENCES rfid_readers(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('online', 'warning', 'offline')),
  cpu_temp REAL,
  signal_noise REAL,
  firmware_version TEXT,
  uptime_sec INTEGER,
  is_simulated INTEGER NOT NULL DEFAULT 0,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 6. Calculated Interaction Sessions & Analytics Snapshots
CREATE TABLE IF NOT EXISTS interaction_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_code TEXT NOT NULL UNIQUE,
  rfid_tag_id INTEGER NOT NULL REFERENCES rfid_tags(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  store_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  rfid_reader_id INTEGER REFERENCES rfid_readers(id) ON DELETE SET NULL,
  previous_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  first_detected_at TEXT NOT NULL,
  last_detected_at TEXT NOT NULL,
  duration_sec REAL NOT NULL DEFAULT 0,
  detection_count INTEGER NOT NULL DEFAULT 1,
  avg_rssi REAL,
  classification TEXT NOT NULL DEFAULT 'short' CHECK (classification IN ('short', 'medium', 'long')),
  status TEXT NOT NULL DEFAULT 'closed' CHECK (status IN ('active', 'closed')),
  is_simulated INTEGER NOT NULL DEFAULT 0,
  rule_version TEXT NOT NULL DEFAULT 'v1',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS analytics_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_bucket TEXT NOT NULL,
  granularity TEXT NOT NULL CHECK (granularity IN ('hourly', 'daily')),
  store_id INTEGER REFERENCES stores(id) ON DELETE CASCADE,
  store_zone_id INTEGER REFERENCES store_zones(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
  total_detections INTEGER NOT NULL DEFAULT 0,
  qualified_sessions INTEGER NOT NULL DEFAULT 0,
  total_duration_sec REAL NOT NULL DEFAULT 0,
  avg_duration_sec REAL NOT NULL DEFAULT 0,
  is_simulated INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Optional POS verified purchase records (only populated if POS data is imported/integrated)
CREATE TABLE IF NOT EXISTS pos_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_ref TEXT NOT NULL UNIQUE,
  store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  rfid_tag_id INTEGER REFERENCES rfid_tags(id) ON DELETE SET NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  amount REAL NOT NULL DEFAULT 0,
  purchased_at TEXT NOT NULL,
  is_simulated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 7. Notifications, Reports, Audit Logs, Settings
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL CHECK (alert_type IN ('reader_offline', 'reader_comm_failure', 'unusual_volume', 'no_events', 'processing_failure', 'system_error', 'engagement_anomaly')),
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'error')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  report_type TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('pdf', 'csv', 'xlsx', 'json')),
  filters_json TEXT NOT NULL DEFAULT '{}',
  summary_json TEXT NOT NULL DEFAULT '{}',
  row_count INTEGER NOT NULL DEFAULT 0,
  generated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  file_name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_email TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  ip_address TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  value_type TEXT NOT NULL DEFAULT 'string' CHECK (value_type IN ('string', 'number', 'boolean', 'json')),
  category TEXT NOT NULL DEFAULT 'general',
  description TEXT NOT NULL DEFAULT '',
  is_sensitive INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Indexes for analytical performance & pagination
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_login_attempts_lookup ON login_attempts(identifier, ip_address, attempted_at);

CREATE INDEX IF NOT EXISTS idx_zones_store ON store_zones(store_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_store ON products(store_id);
CREATE INDEX IF NOT EXISTS idx_tags_product ON rfid_tags(product_id);
CREATE INDEX IF NOT EXISTS idx_tags_epc ON rfid_tags(epc);
CREATE INDEX IF NOT EXISTS idx_readers_store_zone ON rfid_readers(store_id, store_zone_id);
CREATE INDEX IF NOT EXISTS idx_readers_status ON rfid_readers(status);

CREATE INDEX IF NOT EXISTS idx_events_timestamp ON rfid_events(event_timestamp);
CREATE INDEX IF NOT EXISTS idx_events_store_time ON rfid_events(store_id, event_timestamp);
CREATE INDEX IF NOT EXISTS idx_events_zone_time ON rfid_events(store_zone_id, event_timestamp);
CREATE INDEX IF NOT EXISTS idx_events_product_time ON rfid_events(product_id, event_timestamp);
CREATE INDEX IF NOT EXISTS idx_events_reader_time ON rfid_events(rfid_reader_id, event_timestamp);
CREATE INDEX IF NOT EXISTS idx_events_tag_time ON rfid_events(rfid_tag_id, event_timestamp);
CREATE INDEX IF NOT EXISTS idx_events_status ON rfid_events(status);

CREATE INDEX IF NOT EXISTS idx_isess_time ON interaction_sessions(first_detected_at, last_detected_at);
CREATE INDEX IF NOT EXISTS idx_isess_store_time ON interaction_sessions(store_id, first_detected_at);
CREATE INDEX IF NOT EXISTS idx_isess_zone_time ON interaction_sessions(store_zone_id, first_detected_at);
CREATE INDEX IF NOT EXISTS idx_isess_product_time ON interaction_sessions(product_id, first_detected_at);
CREATE INDEX IF NOT EXISTS idx_isess_tag_time ON interaction_sessions(rfid_tag_id, last_detected_at);
CREATE INDEX IF NOT EXISTS idx_isess_class ON interaction_sessions(classification);

CREATE INDEX IF NOT EXISTS idx_heartbeats_reader_time ON reader_heartbeats(rfid_reader_id, recorded_at);
CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(is_read, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_time ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

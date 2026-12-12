-- 013_rc522_hardware_uid_tags.sql
-- Dedicated RC522 HF RFID UID registration & scan audit tables.
-- Keeps 13.56 MHz MIFARE/HF UIDs completely separate from UHF EPCs (rfid_tags)
-- and simulated/historical RFID telemetry (rfid_events, interaction_sessions).

CREATE TABLE IF NOT EXISTS hardware_rfid_uids (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL UNIQUE,
  tag_technology TEXT NOT NULL DEFAULT 'HF_MIFARE_UID',
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  reader_device_id TEXT NOT NULL DEFAULT 'ESP32-RC522-01',
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'retired')),
  assigned_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_scanned_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_hw_uid_product ON hardware_rfid_uids(product_id, status);
CREATE INDEX IF NOT EXISTS idx_hw_uid_status ON hardware_rfid_uids(status);

CREATE TABLE IF NOT EXISTS hardware_uid_scan_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT NOT NULL,
  scan_mode TEXT NOT NULL CHECK (scan_mode IN ('register', 'identify', 'unsolicited')),
  device_id TEXT NOT NULL DEFAULT 'ESP32-RC522-01',
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  result_status TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  scanned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_hw_uid_logs_uid ON hardware_uid_scan_logs(uid, scanned_at DESC);
CREATE INDEX IF NOT EXISTS idx_hw_uid_logs_product ON hardware_uid_scan_logs(product_id, scanned_at DESC);

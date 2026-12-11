-- 012_simplified_5_area_trial_rooms.sql
-- Non-destructive migration supporting the Simplified 5-Area Store Model:
-- 1. Men's Wear | 2. Women's Wear | 3. Kids' Wear | 4. Trial Room | 5. Billing / Checkout
-- Positions Smart Mirrors physically inside Trial Room 01..03 and links trial_room_sessions
-- cleanly to parent mirror_sessions without deleting or overwriting 30-day historical telemetry.

CREATE TABLE IF NOT EXISTS trial_rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mirror_code TEXT NOT NULL DEFAULT '',
  store_id INTEGER NOT NULL DEFAULT 1 REFERENCES stores(id) ON DELETE CASCADE,
  store_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'Available' CHECK (status IN ('Available', 'Occupied', 'Cleaning / Reset', 'Offline')),
  active_epcs_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS trial_room_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trial_session_uid TEXT NOT NULL UNIQUE,
  trial_room_id INTEGER NOT NULL REFERENCES trial_rooms(id) ON DELETE CASCADE,
  trial_room_code TEXT NOT NULL,
  rfid_tag_id INTEGER REFERENCES rfid_tags(id) ON DELETE SET NULL,
  tag_epc TEXT NOT NULL DEFAULT '',
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  sku TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT 'women',
  session_start TEXT NOT NULL,
  session_end TEXT,
  duration_sec REAL NOT NULL DEFAULT 0,
  garments_entering INTEGER NOT NULL DEFAULT 1,
  garments_leaving INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'Completed' CHECK (status IN ('Active', 'Completed', 'Cancelled')),
  journey_session_uid TEXT NOT NULL DEFAULT '',
  is_simulated INTEGER NOT NULL DEFAULT 1,
  data_source TEXT NOT NULL DEFAULT 'imported',
  data_source_label TEXT NOT NULL DEFAULT 'SIMULATED',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_trs_room ON trial_room_sessions(trial_room_id, session_start);
CREATE INDEX IF NOT EXISTS idx_trs_epc ON trial_room_sessions(tag_epc);
CREATE INDEX IF NOT EXISTS idx_trs_dept ON trial_room_sessions(department);
CREATE INDEX IF NOT EXISTS idx_trs_journey ON trial_room_sessions(journey_session_uid);

-- Link Smart Mirror sessions to their parent Trial Room and Trial Room Session
ALTER TABLE mirror_sessions ADD COLUMN trial_room_id INTEGER REFERENCES trial_rooms(id) ON DELETE SET NULL;
ALTER TABLE mirror_sessions ADD COLUMN trial_room_session_id INTEGER REFERENCES trial_room_sessions(id) ON DELETE SET NULL;
ALTER TABLE mirror_sessions ADD COLUMN journey_session_uid TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_msess_trial_room ON mirror_sessions(trial_room_id, trial_room_session_id);

-- Provision Trial Room 01..03 and Smart Mirror 03 if store 1 already exists
INSERT OR IGNORE INTO trial_rooms (room_code, name, mirror_code, store_id, store_zone_id, status)
SELECT 'TR-01', 'Trial Room 01', 'Mirror-01', s.id,
       COALESCE((SELECT id FROM store_zones WHERE store_id = s.id AND code = 'Z04' AND deleted_at IS NULL LIMIT 1), NULL),
       'Available'
FROM stores s WHERE s.id = 1 AND s.deleted_at IS NULL;

INSERT OR IGNORE INTO trial_rooms (room_code, name, mirror_code, store_id, store_zone_id, status)
SELECT 'TR-02', 'Trial Room 02', 'Mirror-02', s.id,
       COALESCE((SELECT id FROM store_zones WHERE store_id = s.id AND code = 'Z04' AND deleted_at IS NULL LIMIT 1), NULL),
       'Available'
FROM stores s WHERE s.id = 1 AND s.deleted_at IS NULL;

INSERT OR IGNORE INTO trial_rooms (room_code, name, mirror_code, store_id, store_zone_id, status)
SELECT 'TR-03', 'Trial Room 03', 'Mirror-03', s.id,
       COALESCE((SELECT id FROM store_zones WHERE store_id = s.id AND code = 'Z04' AND deleted_at IS NULL LIMIT 1), NULL),
       'Available'
FROM stores s WHERE s.id = 1 AND s.deleted_at IS NULL;

-- Provision simulated Smart Mirror 03 inside Trial Room 03 (Z04)
INSERT OR IGNORE INTO rfid_readers (
  reader_code, name, model, store_id, store_zone_id, integration_mode, is_live_hardware, status, pipeline, config_json, is_active
)
SELECT
  'Mirror-03',
  'RFID Smart Mirror (SIMULATED) — Trial Room 03 (Mirror-03)',
  'RFID Smart Mirror (SIMULATED)',
  s.id,
  (SELECT id FROM store_zones WHERE store_id = s.id AND code = 'Z04' AND deleted_at IS NULL LIMIT 1),
  'simulator',
  0,
  'simulated',
  'synthetic',
  '{"assignedZoneLabel":"Trial Room 03 (TR-03)","parentTrialRoomCode":"TR-03","parentTrialRoomName":"Trial Room 03","isSimulated":true}',
  1
FROM stores s
WHERE s.id = 1 AND s.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM rfid_readers WHERE reader_code = 'Mirror-01' AND deleted_at IS NULL);

-- Position Smart Mirrors inside Trial Room 01..03 (non-destructively updating metadata & store_zone_id -> Z04)
UPDATE rfid_readers
SET store_zone_id = COALESCE((SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z04' AND deleted_at IS NULL LIMIT 1), store_zone_id),
    name = CASE reader_code
      WHEN 'Mirror-01' THEN 'RFID Smart Mirror (SIMULATED) — Trial Room 01 (Mirror-01)'
      WHEN 'Mirror-02' THEN 'RFID Smart Mirror (SIMULATED) — Trial Room 02 (Mirror-02)'
      ELSE name
    END,
    config_json = CASE reader_code
      WHEN 'Mirror-01' THEN '{"assignedZoneLabel":"Trial Room 01 (TR-01)","parentTrialRoomCode":"TR-01","parentTrialRoomName":"Trial Room 01","isSimulated":true}'
      WHEN 'Mirror-02' THEN '{"assignedZoneLabel":"Trial Room 02 (TR-02)","parentTrialRoomCode":"TR-02","parentTrialRoomName":"Trial Room 02","isSimulated":true}'
      ELSE config_json
    END
WHERE reader_code IN ('Mirror-01', 'Mirror-02') AND deleted_at IS NULL;

-- Deterministically link existing imported mirror_sessions to Trial Room 01..03 and historical trial_room_sessions
INSERT OR IGNORE INTO trial_room_sessions (
  trial_session_uid, trial_room_id, trial_room_code, rfid_tag_id, tag_epc, product_id, sku,
  department, session_start, session_end, duration_sec, garments_entering, garments_leaving,
  status, journey_session_uid, is_simulated, data_source, data_source_label
)
SELECT
  'TRS-' || ms.mirror_session_uid,
  COALESCE(
    (SELECT id FROM trial_rooms WHERE mirror_code = ms.mirror_code LIMIT 1),
    (SELECT id FROM trial_rooms WHERE room_code = 'TR-01' LIMIT 1)
  ),
  COALESCE(
    (SELECT room_code FROM trial_rooms WHERE mirror_code = ms.mirror_code LIMIT 1),
    'TR-01'
  ),
  ms.rfid_tag_id,
  ms.tag_epc,
  ms.product_id,
  ms.sku,
  CASE WHEN lower(ms.department) IN ('boys', 'girls', 'baby', 'kids') THEN 'kids'
       WHEN lower(ms.department) = 'men' THEN 'men'
       ELSE 'women' END,
  ms.session_start,
  ms.session_end,
  ms.duration_sec,
  1,
  1,
  'Completed',
  'JRN-HIST-' || ms.mirror_session_uid,
  ms.is_simulated,
  ms.data_source,
  ms.data_source_label
FROM mirror_sessions ms
WHERE EXISTS (SELECT 1 FROM trial_rooms);

UPDATE mirror_sessions
SET trial_room_id = COALESCE(
      (SELECT trs.trial_room_id FROM trial_room_sessions trs WHERE trs.trial_session_uid = 'TRS-' || mirror_sessions.mirror_session_uid LIMIT 1),
      trial_room_id
    ),
    trial_room_session_id = COALESCE(
      (SELECT trs.id FROM trial_room_sessions trs WHERE trs.trial_session_uid = 'TRS-' || mirror_sessions.mirror_session_uid LIMIT 1),
      trial_room_session_id
    ),
    journey_session_uid = CASE
      WHEN journey_session_uid = '' THEN 'JRN-HIST-' || mirror_session_uid
      ELSE journey_session_uid
    END
WHERE trial_room_session_id IS NULL;

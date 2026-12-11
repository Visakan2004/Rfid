-- 007_single_store_stylehub.sql
-- Consolidates StyleHub into a single-store architecture ("StyleHub Fashion Store")
-- Preserves all existing products, RFID tags, readers, events, sessions, POS transactions, and inventory records
-- without deleting or duplicating product rows.

-- 1. Ensure primary store (lowest active id, typically id=1) is named "StyleHub Fashion Store"
UPDATE stores
SET name = 'StyleHub Fashion Store',
    code = 'SH-STR-01',
    is_active = 1,
    deleted_at = NULL,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

-- 2. Ensure canonical StyleHub store zones exist on the single store (id = primary store)
INSERT OR IGNORE INTO store_zones (
  store_id, code, name, zone_type, department, floor_level, layout_x, layout_y, layout_w, layout_h, is_illustrative_layout, description, is_active
)
SELECT
  (SELECT id FROM stores ORDER BY id ASC LIMIT 1),
  v.code, v.name, v.zone_type, v.department, v.floor_level, v.lx, v.ly, v.lw, v.lh, 1, v.descr, 1
FROM (
  SELECT 'Z01' AS code, 'Men''s Section' AS name, 'display' AS zone_type, 'men' AS department, 1 AS floor_level, 0 AS lx, 0 AS ly, 2 AS lw, 2 AS lh, 'StyleHub Men''s Wear display and RFID tracking zone' AS descr
  UNION ALL SELECT 'Z02', 'Women''s Section', 'display', 'women', 1, 2, 0, 2, 2, 'StyleHub Women''s Wear display and RFID tracking zone'
  UNION ALL SELECT 'Z03', 'Men''s Fitting Room', 'fitting_room', 'men', 1, 0, 2, 2, 2, 'StyleHub Men''s fitting suites with RFID detection'
  UNION ALL SELECT 'Z04', 'Fitting Room', 'fitting_room', 'women', 1, 2, 2, 2, 2, 'StyleHub fitting suites and try-on RFID zone'
  UNION ALL SELECT 'Z05', 'Premium Display', 'promotional', '', 1, 4, 0, 2, 2, 'StyleHub curated premium fashion showcase'
  UNION ALL SELECT 'Z06', 'Sales / Billing', 'checkout', '', 1, 4, 2, 2, 2, 'StyleHub POS billing and checkout counter'
  UNION ALL SELECT 'Z07', 'Boys'' Section', 'display', 'boys', 1, 0, 4, 2, 2, 'StyleHub Boys'' Wear apparel display zone'
  UNION ALL SELECT 'Z08', 'Girls'' Section', 'display', 'girls', 1, 2, 4, 2, 2, 'StyleHub Girls'' Wear apparel display zone'
  UNION ALL SELECT 'Z09', 'Baby Section', 'display', 'baby', 1, 4, 4, 2, 2, 'StyleHub Baby & Infant apparel display zone'
  UNION ALL SELECT 'Z10', 'Smart Mirror Zone', 'fitting_room', '', 1, 6, 2, 2, 2, 'Interactive RFID Smart Mirror fitting room zone'
  UNION ALL SELECT 'Z11', 'Stockroom', 'storage', '', 1, 6, 0, 2, 2, 'StyleHub back-of-house stockroom and inventory staging'
) AS v
WHERE EXISTS (SELECT 1 FROM stores);

-- Standardize canonical zone names & active status on the primary store
UPDATE store_zones
SET name = CASE code
      WHEN 'Z01' THEN 'Men''s Section'
      WHEN 'Z02' THEN 'Women''s Section'
      WHEN 'Z03' THEN 'Men''s Fitting Room'
      WHEN 'Z04' THEN 'Fitting Room'
      WHEN 'Z05' THEN 'Premium Display'
      WHEN 'Z06' THEN 'Sales / Billing'
      WHEN 'Z07' THEN 'Boys'' Section'
      WHEN 'Z08' THEN 'Girls'' Section'
      WHEN 'Z09' THEN 'Baby Section'
      WHEN 'Z10' THEN 'Smart Mirror Zone'
      WHEN 'Z11' THEN 'Stockroom'
      ELSE name
    END,
    department = CASE code
      WHEN 'Z01' THEN 'men'
      WHEN 'Z02' THEN 'women'
      WHEN 'Z03' THEN 'men'
      WHEN 'Z04' THEN 'women'
      WHEN 'Z07' THEN 'boys'
      WHEN 'Z08' THEN 'girls'
      WHEN 'Z09' THEN 'baby'
      ELSE department
    END,
    is_active = 1,
    deleted_at = NULL,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
  AND code IN ('Z01','Z02','Z03','Z04','Z05','Z06','Z07','Z08','Z09','Z10','Z11');

-- 3. Remap zone references from secondary stores onto matching primary-store zones before consolidating store_id
UPDATE products
SET default_zone_id = COALESCE(
  (
    SELECT pz.id
    FROM store_zones oz
    JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
    WHERE oz.id = products.default_zone_id
    LIMIT 1
  ),
  (
    SELECT id FROM store_zones
    WHERE store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
      AND code = CASE products.department
        WHEN 'men' THEN 'Z01'
        WHEN 'boys' THEN 'Z07'
        WHEN 'girls' THEN 'Z08'
        WHEN 'baby' THEN 'Z09'
        ELSE 'Z02'
      END
    LIMIT 1
  ),
  default_zone_id
)
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
   OR default_zone_id IN (SELECT id FROM store_zones WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1));

UPDATE rfid_tags
SET zone_id = COALESCE(
  (
    SELECT pz.id
    FROM store_zones oz
    JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
    WHERE oz.id = rfid_tags.zone_id
    LIMIT 1
  ),
  zone_id
)
WHERE zone_id IN (SELECT id FROM store_zones WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1));

UPDATE rfid_readers
SET store_zone_id = COALESCE(
  (
    SELECT pz.id
    FROM store_zones oz
    JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
    WHERE oz.id = rfid_readers.store_zone_id
    LIMIT 1
  ),
  (SELECT id FROM store_zones WHERE store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1) AND deleted_at IS NULL ORDER BY id ASC LIMIT 1)
)
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
   OR store_zone_id IN (SELECT id FROM store_zones WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1));

-- Remap reader_zone_assignments cleanly without violating UNIQUE(reader_id, store_zone_id)
INSERT OR IGNORE INTO reader_zone_assignments (reader_id, store_zone_id, priority, is_active, assigned_at)
SELECT rza.reader_id, pz.id, rza.priority, rza.is_active, rza.assigned_at
FROM reader_zone_assignments rza
JOIN store_zones oz ON oz.id = rza.store_zone_id
JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE oz.store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

DELETE FROM reader_zone_assignments
WHERE store_zone_id IN (SELECT id FROM store_zones WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1));

UPDATE rfid_events
SET store_zone_id = COALESCE(
  (
    SELECT pz.id
    FROM store_zones oz
    JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
    WHERE oz.id = rfid_events.store_zone_id
    LIMIT 1
  ),
  (SELECT id FROM store_zones WHERE store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1) AND code = 'Z02' LIMIT 1),
  store_zone_id
)
WHERE store_zone_id IN (SELECT id FROM store_zones WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1));

UPDATE interaction_sessions
SET store_zone_id = COALESCE(
      (
        SELECT pz.id
        FROM store_zones oz
        JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
        WHERE oz.id = interaction_sessions.store_zone_id
        LIMIT 1
      ),
      (SELECT id FROM store_zones WHERE store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1) AND code = 'Z02' LIMIT 1),
      store_zone_id
    ),
    previous_zone_id = CASE
      WHEN previous_zone_id IS NULL THEN NULL
      ELSE COALESCE(
        (
          SELECT pz.id
          FROM store_zones oz
          JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
          WHERE oz.id = interaction_sessions.previous_zone_id
          LIMIT 1
        ),
        previous_zone_id
      )
    END
WHERE store_zone_id IN (SELECT id FROM store_zones WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1))
   OR previous_zone_id IN (SELECT id FROM store_zones WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1));

UPDATE signal_loss_events
SET store_zone_id = COALESCE(
  (
    SELECT pz.id
    FROM store_zones oz
    JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
    WHERE oz.id = signal_loss_events.store_zone_id
    LIMIT 1
  ),
  store_zone_id
)
WHERE store_zone_id IN (SELECT id FROM store_zones WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1));

-- 4. Merge inventory_records safely (UNIQUE(product_id, store_id)) before reassigning store_id
UPDATE inventory_records
SET quantity_on_hand = quantity_on_hand + COALESCE((
      SELECT SUM(ir2.quantity_on_hand)
      FROM inventory_records ir2
      WHERE ir2.product_id = inventory_records.product_id
        AND ir2.store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
    ), 0),
    reserved_qty = reserved_qty + COALESCE((
      SELECT SUM(ir2.reserved_qty)
      FROM inventory_records ir2
      WHERE ir2.product_id = inventory_records.product_id
        AND ir2.store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
    ), 0),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
  AND EXISTS (
    SELECT 1 FROM inventory_records ir2
    WHERE ir2.product_id = inventory_records.product_id
      AND ir2.store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
  );

DELETE FROM inventory_records
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
  AND EXISTS (
    SELECT 1 FROM inventory_records ir1
    WHERE ir1.product_id = inventory_records.product_id
      AND ir1.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
  );

UPDATE inventory_records
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1),
    zone_id = COALESCE(
      (
        SELECT pz.id
        FROM store_zones oz
        JOIN store_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
        WHERE oz.id = inventory_records.zone_id
        LIMIT 1
      ),
      zone_id
    )
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

-- 5. Assign all products, tags, readers, events, sessions, POS transactions, signal loss, and users to primary store
UPDATE products
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id IS NULL OR store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE rfid_tags
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id IS NULL OR store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE rfid_readers
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id IS NULL OR store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE rfid_events
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id IS NULL OR store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE interaction_sessions
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE pos_transactions
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE signal_loss_events
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id IS NULL OR store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE analytics_snapshots
SET store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id IS NOT NULL AND store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE users
SET assigned_store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE assigned_store_id IS NOT NULL AND assigned_store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

-- 6. Consolidate Overhead RFID tables (overhead_zones, overhead_readers, overhead_products, overhead_detections) onto primary store
UPDATE overhead_detections
SET zone_id = COALESCE(
      (
        SELECT pz.id
        FROM overhead_zones oz
        JOIN overhead_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
        WHERE oz.id = overhead_detections.zone_id
        LIMIT 1
      ),
      zone_id
    ),
    from_zone_id = CASE
      WHEN from_zone_id IS NULL THEN NULL
      ELSE COALESCE(
        (
          SELECT pz.id
          FROM overhead_zones oz
          JOIN overhead_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
          WHERE oz.id = overhead_detections.from_zone_id
          LIMIT 1
        ),
        from_zone_id
      )
    END,
    store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

UPDATE overhead_products
SET home_zone_id = COALESCE(
      (
        SELECT pz.id
        FROM overhead_zones oz
        JOIN overhead_zones pz ON pz.code = oz.code AND pz.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
        WHERE oz.id = overhead_products.home_zone_id
        LIMIT 1
      ),
      home_zone_id
    ),
    store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

-- Remap overhead_detections reader_id/reader_code to primary store readers before removing secondary overhead readers
UPDATE overhead_detections
SET reader_id = COALESCE(
      (
        SELECT pr.id
        FROM overhead_readers pr
        WHERE pr.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
          AND substr(pr.reader_code, -2) = substr(overhead_detections.reader_code, -2)
        LIMIT 1
      ),
      (
        SELECT pr.id
        FROM overhead_readers pr
        WHERE pr.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
        ORDER BY pr.id ASC LIMIT 1
      )
    ),
    reader_code = COALESCE(
      (
        SELECT pr.reader_code
        FROM overhead_readers pr
        WHERE pr.store_id = (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
          AND substr(pr.reader_code, -2) = substr(overhead_detections.reader_code, -2)
        LIMIT 1
      ),
      reader_code
    )
WHERE reader_id IN (SELECT id FROM overhead_readers WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1));

-- Archive secondary overhead readers & zones
DELETE FROM overhead_readers
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

DELETE FROM overhead_zones
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

-- 7. Soft-archive secondary store zones & all secondary stores (e.g., Beverly Hills Fashion Boutique)
UPDATE store_zones
SET is_active = 0,
    deleted_at = COALESCE(deleted_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
WHERE store_id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1)
  AND deleted_at IS NULL;

UPDATE stores
SET is_active = 0,
    deleted_at = COALESCE(deleted_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id != (SELECT id FROM stores ORDER BY id ASC LIMIT 1);

-- Update platform display name to StyleHub Retail Intelligence
UPDATE system_settings
SET setting_value = 'StyleHub Retail Intelligence',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE setting_key = 'platform_name';

-- 010_consolidate_stylehub_zones.sql
-- Archive obsolete boutique-specific legacy zones (Z-DRS-*, Z-MEN-*, Z-WMN-ETH)
-- safely after remapping any existing references to canonical StyleHub store zones,
-- and standardize Sales & Billing zone naming.

-- Remap products.default_zone_id
UPDATE products
SET default_zone_id = COALESCE(
  CASE (SELECT code FROM store_zones sz WHERE sz.id = products.default_zone_id)
    WHEN 'Z-DRS-CHK' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z06' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-FIT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z04' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-CAS' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-SRT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-WMN-ETH' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-CKT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-DAY' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-ENT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z05' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-EVN' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    ELSE default_zone_id
  END,
  default_zone_id
)
WHERE default_zone_id IN (
  SELECT id FROM store_zones WHERE code IN (
    'Z-DRS-CHK', 'Z-DRS-CKT', 'Z-DRS-DAY', 'Z-DRS-ENT', 'Z-DRS-EVN', 'Z-DRS-FIT',
    'Z-MEN-CAS', 'Z-MEN-SRT', 'Z-WMN-ETH'
  )
);

-- Remap rfid_tags.zone_id
UPDATE rfid_tags
SET zone_id = COALESCE(
  CASE (SELECT code FROM store_zones sz WHERE sz.id = rfid_tags.zone_id)
    WHEN 'Z-DRS-CHK' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z06' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-FIT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z04' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-CAS' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-SRT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-WMN-ETH' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-CKT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-DAY' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-ENT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z05' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-EVN' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    ELSE zone_id
  END,
  zone_id
)
WHERE zone_id IN (
  SELECT id FROM store_zones WHERE code IN (
    'Z-DRS-CHK', 'Z-DRS-CKT', 'Z-DRS-DAY', 'Z-DRS-ENT', 'Z-DRS-EVN', 'Z-DRS-FIT',
    'Z-MEN-CAS', 'Z-MEN-SRT', 'Z-WMN-ETH'
  )
);

-- Remap rfid_events.store_zone_id
UPDATE rfid_events
SET store_zone_id = COALESCE(
  CASE (SELECT code FROM store_zones sz WHERE sz.id = rfid_events.store_zone_id)
    WHEN 'Z-DRS-CHK' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z06' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-FIT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z04' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-CAS' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-SRT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-WMN-ETH' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-CKT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-DAY' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-ENT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z05' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-EVN' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    ELSE store_zone_id
  END,
  store_zone_id
)
WHERE store_zone_id IN (
  SELECT id FROM store_zones WHERE code IN (
    'Z-DRS-CHK', 'Z-DRS-CKT', 'Z-DRS-DAY', 'Z-DRS-ENT', 'Z-DRS-EVN', 'Z-DRS-FIT',
    'Z-MEN-CAS', 'Z-MEN-SRT', 'Z-WMN-ETH'
  )
);

-- Remap interaction_sessions.store_zone_id and previous_zone_id
UPDATE interaction_sessions
SET store_zone_id = COALESCE(
  CASE (SELECT code FROM store_zones sz WHERE sz.id = interaction_sessions.store_zone_id)
    WHEN 'Z-DRS-CHK' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z06' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-FIT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z04' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-CAS' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-SRT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-WMN-ETH' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-CKT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-DAY' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-ENT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z05' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-EVN' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    ELSE store_zone_id
  END,
  store_zone_id
)
WHERE store_zone_id IN (
  SELECT id FROM store_zones WHERE code IN (
    'Z-DRS-CHK', 'Z-DRS-CKT', 'Z-DRS-DAY', 'Z-DRS-ENT', 'Z-DRS-EVN', 'Z-DRS-FIT',
    'Z-MEN-CAS', 'Z-MEN-SRT', 'Z-WMN-ETH'
  )
);

UPDATE interaction_sessions
SET previous_zone_id = COALESCE(
  CASE (SELECT code FROM store_zones sz WHERE sz.id = interaction_sessions.previous_zone_id)
    WHEN 'Z-DRS-CHK' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z06' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-FIT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z04' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-CAS' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-MEN-SRT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z01' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-WMN-ETH' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-CKT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-DAY' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-ENT' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z05' AND deleted_at IS NULL LIMIT 1)
    WHEN 'Z-DRS-EVN' THEN (SELECT id FROM store_zones WHERE store_id = 1 AND code = 'Z02' AND deleted_at IS NULL LIMIT 1)
    ELSE previous_zone_id
  END,
  previous_zone_id
)
WHERE previous_zone_id IN (
  SELECT id FROM store_zones WHERE code IN (
    'Z-DRS-CHK', 'Z-DRS-CKT', 'Z-DRS-DAY', 'Z-DRS-ENT', 'Z-DRS-EVN', 'Z-DRS-FIT',
    'Z-MEN-CAS', 'Z-MEN-SRT', 'Z-WMN-ETH'
  )
);

-- Remove reader zone assignments pointing to obsolete zones
DELETE FROM reader_zone_assignments
WHERE store_zone_id IN (
  SELECT id FROM store_zones WHERE code IN (
    'Z-DRS-CHK', 'Z-DRS-CKT', 'Z-DRS-DAY', 'Z-DRS-ENT', 'Z-DRS-EVN', 'Z-DRS-FIT',
    'Z-MEN-CAS', 'Z-MEN-SRT', 'Z-WMN-ETH'
  )
);

-- Soft-archive the obsolete boutique-specific zones cleanly
UPDATE store_zones
SET deleted_at = COALESCE(deleted_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE code IN (
  'Z-DRS-CHK', 'Z-DRS-CKT', 'Z-DRS-DAY', 'Z-DRS-ENT', 'Z-DRS-EVN', 'Z-DRS-FIT',
  'Z-MEN-CAS', 'Z-MEN-SRT', 'Z-WMN-ETH'
);

-- Standardize Sales & Billing zone name
UPDATE store_zones
SET name = 'Sales & Billing',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE store_id = 1 AND code = 'Z06' AND deleted_at IS NULL;

-- Reversible curated merchandising assortment support (Phase 3: 450-product catalogue)
-- Preserves all original rows, protected 500-garment RP-* simulation baseline, variants, EPCs, and telemetry.

ALTER TABLE products ADD COLUMN is_curated INTEGER NOT NULL DEFAULT 1;
ALTER TABLE products ADD COLUMN demographic_group TEXT;

UPDATE products
SET demographic_group = LOWER(COALESCE(NULLIF(TRIM(department), ''), 'women'))
WHERE demographic_group IS NULL;

CREATE INDEX IF NOT EXISTS idx_products_curated ON products(is_curated, deleted_at, department);

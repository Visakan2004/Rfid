-- 008_product_variants_master.sql
-- Adds normalized product_variants table and Master Catalogue fields on products & rfid_tags
-- Reuses existing products, product_categories, rfid_tags, inventory_records, stores, and store_zones tables.

-- 1. Extend products with StyleHub Master Catalogue attributes
ALTER TABLE products ADD COLUMN pattern TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN season_tag TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN market TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN mrp_inr REAL;
ALTER TABLE products ADD COLUMN selling_price_inr REAL;

-- 2. Normalized Product Variants table (Variant_Master)
CREATE TABLE IF NOT EXISTS product_variants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variant_id TEXT NOT NULL UNIQUE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '',
  size TEXT NOT NULL DEFAULT '',
  fabric TEXT NOT NULL DEFAULT '',
  pattern TEXT NOT NULL DEFAULT '',
  mrp_inr REAL NOT NULL DEFAULT 0,
  selling_price_inr REAL NOT NULL DEFAULT 0,
  store_stock_qty INTEGER NOT NULL DEFAULT 0,
  variant_status TEXT NOT NULL DEFAULT 'Active',
  store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  data_source TEXT NOT NULL DEFAULT 'imported' CHECK (data_source IN ('manual', 'imported', 'simulated', 'physical')),
  import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_variants_product ON product_variants(product_id);
CREATE INDEX IF NOT EXISTS idx_variants_sku ON product_variants(sku);
CREATE INDEX IF NOT EXISTS idx_variants_store ON product_variants(store_id);
CREATE INDEX IF NOT EXISTS idx_variants_source ON product_variants(data_source);

-- 3. Extend rfid_tags to link directly to product_variants + Variant_ID + SKU + Tag_Type
ALTER TABLE rfid_tags ADD COLUMN variant_id INTEGER REFERENCES product_variants(id) ON DELETE SET NULL;
ALTER TABLE rfid_tags ADD COLUMN variant_code TEXT NOT NULL DEFAULT '';
ALTER TABLE rfid_tags ADD COLUMN sku TEXT NOT NULL DEFAULT '';
ALTER TABLE rfid_tags ADD COLUMN tag_type TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_tags_variant ON rfid_tags(variant_id);
CREATE INDEX IF NOT EXISTS idx_tags_sku ON rfid_tags(sku);

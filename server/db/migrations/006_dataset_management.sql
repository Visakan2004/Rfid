-- 006_dataset_management.sql
-- Adds StyleHub Dataset Management, multi-department support (Men, Women, Boys, Girls, Baby),
-- Inventory records, import audit/batch tracking, and data_source separation (manual, imported, simulated, physical).

-- 1. Dataset Import Batches & Audit Log
CREATE TABLE IF NOT EXISTS dataset_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_code TEXT NOT NULL UNIQUE,
  dataset_key TEXT NOT NULL,
  worksheet_name TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,
  file_format TEXT NOT NULL CHECK (file_format IN ('xlsx', 'csv')),
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  import_mode TEXT NOT NULL DEFAULT 'insert_only' CHECK (import_mode IN ('insert_only', 'upsert')),
  status TEXT NOT NULL DEFAULT 'committed' CHECK (status IN ('committed', 'rolled_back', 'failed')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  inserted_rows INTEGER NOT NULL DEFAULT 0,
  updated_rows INTEGER NOT NULL DEFAULT 0,
  rejected_rows INTEGER NOT NULL DEFAULT 0,
  errors_json TEXT NOT NULL DEFAULT '[]',
  column_mapping_json TEXT NOT NULL DEFAULT '{}',
  imported_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  imported_by_email TEXT,
  rolled_back_at TEXT,
  rolled_back_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_dataset_imports_key ON dataset_imports(dataset_key, created_at);
CREATE INDEX IF NOT EXISTS idx_dataset_imports_status ON dataset_imports(status);

-- 2. Rebuild product_categories to support all 5 fashion departments (men, women, boys, girls, baby)
CREATE TABLE IF NOT EXISTS product_categories_v6 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department TEXT NOT NULL DEFAULT 'women' CHECK (department IN ('men', 'women', 'boys', 'girls', 'baby')),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 50,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (department, name)
);

INSERT INTO product_categories_v6 (id, department, name, slug, description, sort_order, is_active, created_at)
SELECT id, department, name, slug, description, sort_order, is_active, created_at
FROM product_categories;

DROP TABLE product_categories;
ALTER TABLE product_categories_v6 RENAME TO product_categories;
CREATE INDEX IF NOT EXISTS idx_categories_department ON product_categories(department);

-- 3. Rebuild products to support 5 departments and full StyleHub fields
CREATE TABLE IF NOT EXISTS products_v6 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_code TEXT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id INTEGER REFERENCES product_categories(id) ON DELETE SET NULL,
  store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  default_zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  unit_price REAL NOT NULL DEFAULT 0,
  price_inr REAL,
  currency TEXT NOT NULL DEFAULT 'INR',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  deleted_at TEXT,
  dress_type TEXT,
  dress_size TEXT,
  dress_color TEXT,
  department TEXT NOT NULL DEFAULT 'women' CHECK (department IN ('men', 'women', 'boys', 'girls', 'baby')),
  age_group TEXT NOT NULL DEFAULT '',
  subcategory TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT 'StyleHub',
  region TEXT NOT NULL DEFAULT '',
  material TEXT NOT NULL DEFAULT '',
  fabric TEXT NOT NULL DEFAULT '',
  available_sizes TEXT NOT NULL DEFAULT '',
  size TEXT,
  color TEXT,
  occasion TEXT NOT NULL DEFAULT '',
  stock_status TEXT NOT NULL DEFAULT 'in_stock' CHECK (stock_status IN ('in_stock', 'low_stock', 'out_of_stock', 'discontinued')),
  barcode TEXT,
  style TEXT NOT NULL DEFAULT '',
  garment_type TEXT NOT NULL DEFAULT '',
  is_baseline INTEGER NOT NULL DEFAULT 0,
  source_dataset TEXT NOT NULL DEFAULT 'manual',
  data_source TEXT NOT NULL DEFAULT 'manual' CHECK (data_source IN ('manual', 'imported', 'simulated', 'physical')),
  import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL
);

INSERT INTO products_v6 (
  id, product_code, sku, name, category_id, store_id, default_zone_id, unit_price, price_inr, currency,
  description, image_url, is_active, created_at, updated_at, deleted_at, dress_type, dress_size, dress_color,
  department, age_group, subcategory, brand, region, material, fabric, available_sizes, size, color, occasion,
  stock_status, barcode, style, garment_type, is_baseline, source_dataset, data_source
)
SELECT
  id,
  'PRD-' || printf('%05d', id),
  sku,
  name,
  category_id,
  store_id,
  default_zone_id,
  unit_price,
  CASE WHEN UPPER(COALESCE(currency, 'USD')) = 'INR' THEN unit_price ELSE ROUND(unit_price * 84, 2) END,
  COALESCE(NULLIF(currency, ''), 'USD'),
  description,
  image_url,
  is_active,
  created_at,
  updated_at,
  deleted_at,
  dress_type,
  dress_size,
  dress_color,
  department,
  CASE WHEN department IN ('men', 'women') THEN 'Adult' ELSE 'Kids' END,
  subcategory,
  brand,
  'Pan-India',
  material,
  material,
  available_sizes,
  size,
  color,
  'All Occasion',
  stock_status,
  barcode,
  style,
  garment_type,
  is_baseline,
  source_dataset,
  CASE
    WHEN is_baseline = 1 THEN 'simulated'
    WHEN source_dataset = 'imported' THEN 'imported'
    ELSE 'manual'
  END
FROM products;

DROP TABLE products;
ALTER TABLE products_v6 RENAME TO products;

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_store ON products(store_id);
CREATE INDEX IF NOT EXISTS idx_products_dress_type ON products(dress_type);
CREATE INDEX IF NOT EXISTS idx_products_dress_size ON products(dress_size);
CREATE INDEX IF NOT EXISTS idx_products_dress_color ON products(dress_color);
CREATE INDEX IF NOT EXISTS idx_products_department ON products(department);
CREATE INDEX IF NOT EXISTS idx_products_subcategory ON products(subcategory);
CREATE INDEX IF NOT EXISTS idx_products_size ON products(size);
CREATE INDEX IF NOT EXISTS idx_products_color ON products(color);
CREATE INDEX IF NOT EXISTS idx_products_stock_status ON products(stock_status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_garment_type ON products(garment_type);
CREATE INDEX IF NOT EXISTS idx_products_baseline ON products(is_baseline);
CREATE INDEX IF NOT EXISTS idx_products_data_source ON products(data_source);
CREATE INDEX IF NOT EXISTS idx_products_import_batch ON products(import_batch_id);

-- 4. Extend rfid_tags (garment unit + EPC mapping separate from style/size master)
ALTER TABLE rfid_tags ADD COLUMN garment_unit_code TEXT;
ALTER TABLE rfid_tags ADD COLUMN size TEXT NOT NULL DEFAULT '';
ALTER TABLE rfid_tags ADD COLUMN color TEXT NOT NULL DEFAULT '';
ALTER TABLE rfid_tags ADD COLUMN zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL;
ALTER TABLE rfid_tags ADD COLUMN data_source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE rfid_tags ADD COLUMN import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_tags_data_source ON rfid_tags(data_source);
CREATE INDEX IF NOT EXISTS idx_tags_import_batch ON rfid_tags(import_batch_id);

-- 5. Extend rfid_events with import_batch_id and data_source
ALTER TABLE rfid_events ADD COLUMN data_source TEXT NOT NULL DEFAULT 'simulated';
ALTER TABLE rfid_events ADD COLUMN import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL;

UPDATE rfid_events
SET data_source = CASE WHEN is_simulated = 1 THEN 'simulated' ELSE 'physical' END;

CREATE INDEX IF NOT EXISTS idx_events_data_source ON rfid_events(data_source);
CREATE INDEX IF NOT EXISTS idx_events_import_batch ON rfid_events(import_batch_id);

-- 6. Extend pos_transactions with data_source, import_batch_id, currency, payment_method
ALTER TABLE pos_transactions ADD COLUMN data_source TEXT NOT NULL DEFAULT 'simulated';
ALTER TABLE pos_transactions ADD COLUMN import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL;
ALTER TABLE pos_transactions ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR';
ALTER TABLE pos_transactions ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'card';

UPDATE pos_transactions
SET data_source = CASE WHEN is_simulated = 1 THEN 'simulated' ELSE 'physical' END;

CREATE INDEX IF NOT EXISTS idx_pos_data_source ON pos_transactions(data_source);
CREATE INDEX IF NOT EXISTS idx_pos_import_batch ON pos_transactions(import_batch_id);

-- 7. Extend store_zones with department, data_source, import_batch_id
ALTER TABLE store_zones ADD COLUMN department TEXT NOT NULL DEFAULT '';
ALTER TABLE store_zones ADD COLUMN data_source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE store_zones ADD COLUMN import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL;

-- 8. Independent Inventory dataset table
CREATE TABLE IF NOT EXISTS inventory_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_code TEXT NOT NULL UNIQUE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
  zone_id INTEGER REFERENCES store_zones(id) ON DELETE SET NULL,
  quantity_on_hand INTEGER NOT NULL DEFAULT 0,
  reserved_qty INTEGER NOT NULL DEFAULT 0,
  reorder_level INTEGER NOT NULL DEFAULT 5,
  stock_status TEXT NOT NULL DEFAULT 'in_stock' CHECK (stock_status IN ('in_stock', 'low_stock', 'out_of_stock', 'discontinued')),
  last_counted_at TEXT,
  data_source TEXT NOT NULL DEFAULT 'manual' CHECK (data_source IN ('manual', 'imported', 'simulated', 'physical')),
  import_batch_id INTEGER REFERENCES dataset_imports(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (product_id, store_id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_store ON inventory_records(store_id);
CREATE INDEX IF NOT EXISTS idx_inventory_status ON inventory_records(stock_status);
CREATE INDEX IF NOT EXISTS idx_inventory_source ON inventory_records(data_source);

-- Backfill inventory_records from existing active products
INSERT OR IGNORE INTO inventory_records (
  inventory_code, product_id, store_id, zone_id, quantity_on_hand, reserved_qty, reorder_level, stock_status, last_counted_at, data_source
)
SELECT
  'INV-' || printf('%05d', id),
  id,
  store_id,
  default_zone_id,
  CASE stock_status
    WHEN 'out_of_stock' THEN 0
    WHEN 'low_stock' THEN 4
    WHEN 'discontinued' THEN 0
    ELSE 18
  END,
  0,
  5,
  stock_status,
  updated_at,
  data_source
FROM products
WHERE deleted_at IS NULL;

-- 9. Dataset permissions
INSERT OR IGNORE INTO permissions (code, module, action, description) VALUES
  ('datasets.view', 'datasets', 'view', 'View datasets, records, and import history'),
  ('datasets.import', 'datasets', 'import', 'Upload, validate, and import Excel/CSV datasets'),
  ('datasets.export', 'datasets', 'export', 'Export datasets to Excel and CSV');

INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('datasets.view', 'datasets.import', 'datasets.export')
WHERE r.slug IN ('super_admin', 'store_manager');

INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('datasets.view', 'datasets.export')
WHERE r.slug = 'analyst';

INSERT OR IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code = 'datasets.view'
WHERE r.slug = 'staff';

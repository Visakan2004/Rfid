-- 003_mens_womens_fashion_expansion.sql
-- Safely expands RetailPulse from Women's Dresses to complete Men's & Women's Fashion Retail Intelligence
-- Preserves all existing dress products, RFID tag mappings, and interaction sessions without data loss.

-- 1. Upgrade product_categories to support Men's Wear and Women's Wear departments with UNIQUE(department, name)
CREATE TABLE IF NOT EXISTS product_categories_v3 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  department TEXT NOT NULL DEFAULT 'women' CHECK (department IN ('men', 'women')),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 50,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (department, name)
);

INSERT INTO product_categories_v3 (id, department, name, slug, description, sort_order, is_active, created_at)
SELECT id, 'women', name, slug, description, 1, 1, created_at
FROM product_categories;

DROP TABLE product_categories;
ALTER TABLE product_categories_v3 RENAME TO product_categories;

CREATE INDEX IF NOT EXISTS idx_categories_department ON product_categories(department);

-- 2. Seed Men's Wear Categories (12)
INSERT OR IGNORE INTO product_categories (department, name, slug, description, sort_order) VALUES
  ('men', 'Shirts', 'men-shirts', 'Formal, Oxford, linen, and casual tailored shirts for men', 10),
  ('men', 'T-Shirts', 'men-t-shirts', 'Crew neck, Supima, and graphic cotton tees for men', 20),
  ('men', 'Polo Shirts', 'men-polo-shirts', 'Classic piqué knit and mercerized polos for men', 30),
  ('men', 'Trousers', 'men-trousers', 'Tailored wool, pleated, and chino trousers for men', 40),
  ('men', 'Jeans', 'men-jeans', 'Selvedge, slim, and tapered denim jeans for men', 50),
  ('men', 'Jackets', 'men-jackets', 'Bomber, suede overshirt, and outerwear jackets for men', 60),
  ('men', 'Blazers', 'men-blazers', 'Single-breasted and structured tailored blazers for men', 70),
  ('men', 'Suits', 'men-suits', 'Two-piece and three-piece formal suiting for men', 80),
  ('men', 'Traditional Wear', 'men-traditional-wear', 'Bandhgala, sherwani, and ceremonial menswear', 90),
  ('men', 'Ethnic Wear', 'men-ethnic-wear', 'Festive kurtas, handloom sets, and Nehru jackets for men', 100),
  ('men', 'Shorts', 'men-shorts', 'Tailored chino and resort shorts for men', 110),
  ('men', 'Other Men''s Clothing', 'men-other', 'Additional menswear essentials and seasonal capsules', 120);

-- 3. Seed Women's Wear Categories (15 — preserving 'dresses' slug id)
INSERT OR IGNORE INTO product_categories (department, name, slug, description, sort_order) VALUES
  ('women', 'Dresses', 'dresses', 'Signature cocktail, midi, maxi, wrap, slip, and mini dresses', 10),
  ('women', 'Gowns', 'women-gowns', 'Floor-length evening, bridal, and gala gowns for women', 20),
  ('women', 'Tops', 'women-tops', 'Silk blouses, camisoles, and statement tops for women', 30),
  ('women', 'Shirts', 'women-shirts', 'Tailored poplin and silk button-down shirts for women', 40),
  ('women', 'T-Shirts', 'women-t-shirts', 'Fine cotton and modal jersey t-shirts for women', 50),
  ('women', 'Trousers', 'women-trousers', 'Wide-leg tailored and crepe trousers for women', 60),
  ('women', 'Jeans', 'women-jeans', 'High-rise, straight, and wide-leg denim jeans for women', 70),
  ('women', 'Skirts', 'women-skirts', 'Pleated midi, satin bias, and A-line skirts for women', 80),
  ('women', 'Kurtis', 'women-kurtis', 'Embroidered Chikankari and contemporary kurtis for women', 90),
  ('women', 'Sarees', 'women-sarees', 'Kanjivaram, Banarasi silk, and handloom drapes for women', 100),
  ('women', 'Salwar Suits', 'women-salwar-suits', 'Anarkali, straight-cut, and festive salwar suit sets', 110),
  ('women', 'Jackets', 'women-jackets', 'Cropped tweed, leather, and tailored jackets for women', 120),
  ('women', 'Traditional Wear', 'women-traditional-wear', 'Lehengas, ceremonial ensembles, and heritage bridal wear', 130),
  ('women', 'Ethnic Wear', 'women-ethnic-wear', 'Festive ethnic separates, dupattas, and fusion sets', 140),
  ('women', 'Other Women''s Clothing', 'women-other', 'Additional womenswear essentials and seasonal capsules', 150);

-- 4. Expand products table cleanly without losing any existing dress rows or tag/session foreign keys
ALTER TABLE products ADD COLUMN department TEXT NOT NULL DEFAULT 'women' CHECK (department IN ('men', 'women'));
ALTER TABLE products ADD COLUMN subcategory TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN brand TEXT NOT NULL DEFAULT 'RetailPulse Atelier';
ALTER TABLE products ADD COLUMN material TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN available_sizes TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN size TEXT;
ALTER TABLE products ADD COLUMN color TEXT;
ALTER TABLE products ADD COLUMN stock_status TEXT NOT NULL DEFAULT 'in_stock' CHECK (stock_status IN ('in_stock', 'low_stock', 'out_of_stock', 'discontinued'));

-- 5. Backfill all existing active/historical dress records cleanly
UPDATE products
SET department = 'women',
    subcategory = COALESCE(NULLIF(subcategory, ''), NULLIF(dress_type, ''), 'Dress'),
    size = COALESCE(size, dress_size, 'M'),
    color = COALESCE(color, dress_color, ''),
    available_sizes = CASE
      WHEN TRIM(available_sizes) != '' THEN available_sizes
      WHEN dress_size IS NOT NULL AND TRIM(dress_size) != '' THEN dress_size || ', S, M, L'
      ELSE 'XS, S, M, L, XL'
    END,
    material = CASE WHEN TRIM(material) = '' THEN 'Atelier Silk & Crepe Blend' ELSE material END,
    brand = CASE WHEN TRIM(brand) = '' THEN 'RetailPulse Atelier' ELSE brand END,
    stock_status = COALESCE(stock_status, 'in_stock'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE category_id = (SELECT id FROM product_categories WHERE slug = 'dresses');

CREATE INDEX IF NOT EXISTS idx_products_department ON products(department);
CREATE INDEX IF NOT EXISTS idx_products_subcategory ON products(subcategory);
CREATE INDEX IF NOT EXISTS idx_products_size ON products(size);
CREATE INDEX IF NOT EXISTS idx_products_color ON products(color);
CREATE INDEX IF NOT EXISTS idx_products_stock_status ON products(stock_status);

UPDATE system_settings
SET setting_value = 'RetailPulse Fashion Intelligence',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE setting_key = 'platform_name';

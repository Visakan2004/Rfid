-- 002_dress_fashion_pivot.sql
-- Adds fashion dress attributes and narrows active catalog strictly to Dresses

ALTER TABLE products ADD COLUMN dress_type TEXT;
ALTER TABLE products ADD COLUMN dress_size TEXT;
ALTER TABLE products ADD COLUMN dress_color TEXT;

CREATE INDEX IF NOT EXISTS idx_products_dress_type ON products(dress_type);
CREATE INDEX IF NOT EXISTS idx_products_dress_size ON products(dress_size);
CREATE INDEX IF NOT EXISTS idx_products_dress_color ON products(dress_color);

-- Ensure the single 'Dresses' category exists
INSERT OR IGNORE INTO product_categories (name, slug, description)
VALUES (
  'Dresses',
  'dresses',
  'Fashion retail dresses across evening, cocktail, midi, maxi, wrap, and daywear silhouettes'
);

-- Archive any legacy non-dress products while preserving historical rows
UPDATE products
SET is_active = 0,
    deleted_at = COALESCE(deleted_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE category_id IS NULL
   OR category_id != (SELECT id FROM product_categories WHERE slug = 'dresses');

-- Remove all unrelated product categories so only 'Dresses' remains
DELETE FROM product_categories WHERE slug != 'dresses';

-- Update platform display name to RetailPulse Fashion Analytics
UPDATE system_settings
SET setting_value = 'RetailPulse Fashion Analytics',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE setting_key = 'platform_name';

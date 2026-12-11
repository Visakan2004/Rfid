import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import {
  CANONICAL_DEPARTMENT_CATEGORIES,
  COLOUR_PALETTE,
  DEPARTMENT_SIZES,
  normalizeColourName,
  normalizeSizeForDepartment,
} from '../utils/catalogueTaxonomy.js';

const CORE_DIVERSE_COLOURS = COLOUR_PALETTE.slice(0, 24).map((c) => c.name);
const ETHNIC_ACCENT_COLOURS = [
  'Maroon', 'Wine', 'Navy', 'Royal Blue', 'Sky Blue', 'Red', 'Pink', 'Baby Pink',
  'Lavender', 'Purple', 'Green', 'Olive', 'Mint', 'Yellow', 'Mustard', 'Orange',
  'Peach', 'Beige', 'Brown', 'Black', 'White', 'Teal', 'Gold', 'Indigo',
];
const PATTERNS_BY_CAT = {
  'formal shirts': ['Solid', 'Striped', 'Checked', 'Micro-Check'],
  'casual shirts': ['Checked', 'Solid', 'Striped', 'Printed'],
  't-shirts': ['Solid', 'Graphic Print', 'Striped', 'Colorblock'],
  'polo shirts': ['Solid', 'Tipped Solid', 'Striped', 'Textured'],
  'jeans': ['Washed', 'Solid', 'Clean Indigo', 'Distressed'],
  'trousers': ['Solid', 'Pleated Solid', 'Textured', 'Micro-Check'],
  'joggers': ['Solid', 'Colorblock', 'Melange', 'Textured'],
  'shorts': ['Solid', 'Printed', 'Checked', 'Chino Solid'],
  'kurtas': ['Embroidered', 'Solid', 'Self-Design', 'Chikankari'],
  'kurtis': ['Embroidered', 'Printed', 'Floral', 'Solid'],
  'ethnic sets': ['Embroidered', 'Woven Zari', 'Bandhani', 'Mirror Work'],
  'ethnic wear': ['Embroidered', 'Printed', 'Festive Motif', 'Solid'],
  'sarees': ['Zari Woven', 'Floral Print', 'Handloom Border', 'Self-Design'],
  'dresses': ['Solid', 'Floral', 'Printed', 'Pleated'],
  'gowns': ['Embellished', 'Solid', 'Satin Draped', 'Sequined'],
  'frocks': ['Floral', 'Polka Dot', 'Printed', 'Lace Trim'],
  'baby frocks': ['Floral', 'Printed', 'Lace Trim', 'Solid'],
  'nightwear': ['Printed', 'Pastel Solid', 'Checked', 'Piped Solid'],
  'sleepsuits': ['Printed', 'Pastel Solid', 'Star Motif', 'Striped'],
};
const DEFAULT_PATTERNS = ['Solid', 'Printed', 'Textured', 'Striped', 'Embroidered', 'Floral'];

function fnv1aHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function resolveCanonicalCategorySlug(product, currentSlug) {
  const dept = String(product.department || 'women').toLowerCase();
  const slug = String(currentSlug || '').toLowerCase();
  const name = String(product.name || '').toLowerCase();
  const sub = String(product.subcategory || product.garment_type || '').toLowerCase();
  const h = fnv1aHash(product.sku || String(product.id));

  if (dept === 'men') {
    if (slug === 'men-t-shirts') {
      if (sub.includes('track') || name.includes('track')) return h % 2 === 0 ? 'men-joggers' : 'men-sweatshirts';
      if (name.includes('heavyweight') && h % 3 === 0) return 'men-sweatshirts';
      return 'men-t-shirts';
    }
    if (slug === 'men-polo-shirts' || slug === 'men-polo-t-shirts') return 'men-polo-shirts';
    if (slug === 'men-casual-shirts') {
      if (sub.includes('nightwear') || sub.includes('innerwear') || name.includes('nightwear')) return 'men-sweatshirts';
      return 'men-casual-shirts';
    }
    if (slug === 'men-formal-shirts') return 'men-formal-shirts';
    if (slug === 'men-sweatshirts') return 'men-sweatshirts';
    if (slug === 'men-shirts') {
      if (name.includes('linen') || name.includes('chambray') || name.includes('casual')) return 'men-casual-shirts';
      if (name.includes('oxford') || name.includes('twill') || name.includes('poplin') || name.includes('formal')) return 'men-formal-shirts';
      return h % 2 === 0 ? 'men-casual-shirts' : 'men-formal-shirts';
    }
    if (slug === 'men-jeans') return 'men-jeans';
    if (slug === 'men-trousers') return sub.includes('jogger') ? 'men-joggers' : 'men-trousers';
    if (slug === 'men-shorts') return 'men-shorts';
    if (slug === 'men-joggers') return 'men-joggers';
    if (slug === 'men-kurtas') return 'men-kurtas';
    if (slug === 'men-ethnic-sets') return 'men-ethnic-sets';
    if (slug === 'men-ethnic-wear' || slug === 'men-traditional-wear') {
      if (name.includes('kurta') && !name.includes('bandhgala') && !name.includes('sherwani') && !name.includes('dhoti')) {
        return h % 2 === 0 ? 'men-kurtas' : 'men-ethnic-sets';
      }
      return 'men-ethnic-sets';
    }
    if (slug === 'men-jackets' || slug === 'men-blazers') return 'men-jackets';
    if (slug === 'men-suits') {
      return h % 2 === 0 ? 'men-jackets' : 'men-formal-shirts';
    }
    if (slug === 'men-other') {
      return h % 2 === 0 ? 'men-joggers' : 'men-sweatshirts';
    }
    return 'men-casual-shirts';
  }

  if (dept === 'women') {
    if (slug === 'women-kurtis') return 'women-kurtis';
    if (slug === 'women-kurtas') return 'women-kurtas';
    if (slug === 'women-kurtas-sets') return name.includes('set') ? 'women-ethnic-sets' : 'women-kurtas';
    if (slug === 'women-ethnic-wear') {
      if (sub.includes('kurti') || name.includes('kurti')) return h % 2 === 0 ? 'women-kurtis' : 'women-kurtas';
      return 'women-ethnic-sets';
    }
    if (slug === 'women-salwar-suits' || slug === 'women-traditional-wear' || slug === 'women-ethnic-sets') {
      return h % 5 === 0 ? 'women-kurtas' : 'women-ethnic-sets';
    }
    if (slug === 'women-tops' || slug === 'women-t-shirts') return 'women-tops';
    if (slug === 'women-shirts') return 'women-shirts';
    if (slug === 'women-jackets') {
      return (name.includes('blazer') || name.includes('tweed')) ? 'women-shirts' : 'women-tops';
    }
    if (slug === 'dresses') {
      if (name.includes('salwar suit') || name.includes('lehenga') || name.includes('chaniya choli') || name.includes('mekhela') || sub.includes('kurtas & sets')) {
        return 'women-ethnic-sets';
      }
      return 'dresses';
    }
    if (slug === 'women-gowns') return 'women-gowns';
    if (slug === 'women-sarees') return 'women-sarees';
    if (slug === 'women-jeans') return 'women-jeans';
    if (slug === 'women-trousers') return h % 5 === 0 ? 'women-leggings' : 'women-trousers';
    if (slug === 'women-leggings') return 'women-leggings';
    if (slug === 'women-skirts') return 'women-skirts';
    if (slug === 'women-nightwear' || slug === 'women-other') return 'women-nightwear';
    return 'dresses';
  }

  if (dept === 'boys') {
    if (slug === 'boys-t-shirts') return 'boys-t-shirts';
    if (slug === 'boys-shirts') {
      if (name.includes('polo') && h % 2 === 0) return 'boys-t-shirts';
      return 'boys-shirts';
    }
    if (slug === 'boys-jeans') return 'boys-jeans';
    if (slug === 'boys-trousers') return 'boys-trousers';
    if (slug === 'boys-track-pants' || slug === 'boys-joggers') {
      return (slug === 'boys-track-pants' || h % 2 === 0) ? 'boys-joggers' : 'boys-trousers';
    }
    if (slug === 'boys-shorts') return 'boys-shorts';
    if (slug === 'boys-ethnic-wear') return 'boys-ethnic-wear';
    if (slug === 'boys-jackets') {
      if ((name.includes('thermal') || name.includes('sweatshirt')) && !name.includes('varsity') && !name.includes('zip-up')) return 'boys-sweatshirts';
      return 'boys-jackets';
    }
    if (slug === 'boys-sweatshirts') {
      if (name.includes('quilted varsity') || name.includes('fleece zip-up')) return 'boys-jackets';
      return 'boys-sweatshirts';
    }
    return 'boys-t-shirts';
  }

  if (dept === 'girls') {
    if (slug === 'girls-frocks') return 'girls-frocks';
    if (slug === 'girls-dresses') {
      return (name.includes('frock') || (sub.includes('party dress') && h % 3 === 0)) ? 'girls-frocks' : 'girls-dresses';
    }
    if (slug === 'girls-tops') {
      if (name.includes('shirt') || name.includes('blouse') || (sub.includes('casual top') && h % 4 === 0)) return 'girls-shirts';
      return 'girls-tops';
    }
    if (slug === 'girls-shirts') return 'girls-shirts';
    if (slug === 'girls-skirts') {
      if (name.includes('uniform') && h % 2 === 0) return 'girls-shirts';
      return 'girls-skirts';
    }
    if (slug === 'girls-leggings') return 'girls-leggings';
    if (slug === 'girls-jeans') {
      if (sub.includes('nightwear') || name.includes('nightwear') || name.includes('sleep')) return 'girls-nightwear';
      return 'girls-jeans';
    }
    if (slug === 'girls-ethnic-wear') return 'girls-ethnic-wear';
    if (slug === 'girls-nightwear') return 'girls-nightwear';
    return 'girls-dresses';
  }

  if (dept === 'baby') {
    if (slug === 'baby-rompers') {
      if (name.includes('onesie')) return 'baby-onesies';
      return 'baby-rompers';
    }
    if (slug === 'baby-onesies') return 'baby-onesies';
    if (slug === 'baby-sets' || slug === 'baby-baby-sets' || slug === 'baby-suits') return 'baby-suits';
    if (slug === 'baby-dresses' || slug === 'baby-frocks') return 'baby-frocks';
    if (slug === 'baby-bodysuits') return 'baby-bodysuits';
    if (slug === 'baby-sleepwear' || slug === 'baby-sleepsuits') {
      if (name.includes('innerwear') || sub.includes('innerwear')) {
        return h % 2 === 0 ? 'baby-bodysuits' : 'baby-sleepsuits';
      }
      return 'baby-sleepsuits';
    }
    if (slug === 'baby-t-shirts') return 'baby-t-shirts';
    if (slug === 'baby-leggings') return 'baby-leggings';
    return 'baby-rompers';
  }

  return 'dresses';
}

function chooseDiverseColour(product, catName) {
  const hash = fnv1aHash(`${product.sku || product.id}-${product.department}`);
  const lowCat = String(catName || '').toLowerCase();
  if (lowCat.includes('kurta') || lowCat.includes('kurti') || lowCat.includes('saree') || lowCat.includes('ethnic')) {
    return ETHNIC_ACCENT_COLOURS[hash % ETHNIC_ACCENT_COLOURS.length];
  }
  return CORE_DIVERSE_COLOURS[hash % CORE_DIVERSE_COLOURS.length];
}

function choosePattern(product, catName) {
  const existing = String(product.pattern || '').trim();
  if (existing) return existing;
  const lowCat = String(catName || '').toLowerCase();
  const pool = PATTERNS_BY_CAT[lowCat] || DEFAULT_PATTERNS;
  return pool[fnv1aHash(product.sku || String(product.id)) % pool.length];
}

function cleanProductNameWithColor(rawName, nextColor) {
  const s = String(rawName || '').trim();
  if (/\([^)]+\)\s*$/.test(s)) {
    return s.replace(/\([^)]+\)\s*$/, `(${nextColor})`);
  }
  return s;
}

const dbPath = path.resolve(process.cwd(), 'data/rfid_analytics.sqlite');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('BEGIN IMMEDIATE;');

try {
  // 1. Upsert all 51 canonical categories across the 5 departments
  const canonicalSlugs = new Set();
  const findBySlug = db.prepare('SELECT id, department, name, slug FROM product_categories WHERE slug = ?');
  const findByDeptName = db.prepare('SELECT id, department, name, slug FROM product_categories WHERE department = ? AND LOWER(name) = LOWER(?)');
  const insertCat = db.prepare(`
    INSERT INTO product_categories (department, name, slug, description, sort_order, is_active)
    VALUES (?, ?, ?, ?, ?, 1)
  `);
  const updateCat = db.prepare(`
    UPDATE product_categories
    SET name = ?, slug = ?, sort_order = ?, is_active = 1
    WHERE id = ?
  `);

  const catIdBySlug = {};

  for (const [dept, list] of Object.entries(CANONICAL_DEPARTMENT_CATEGORIES)) {
    for (const item of list) {
      canonicalSlugs.add(item.slug);
      let row = findBySlug.get(item.slug) || findByDeptName.get(dept, item.name);
      if (row) {
        updateCat.run(item.name, item.slug, item.sortOrder, row.id);
        catIdBySlug[item.slug] = row.id;
      } else {
        const info = insertCat.run(dept, item.name, item.slug, `${item.name} in ${dept} apparel`, item.sortOrder);
        catIdBySlug[item.slug] = Number(info.lastInsertRowid);
      }
    }
  }

  // Build map of canonical categories for lookup
  const canonicalMetaBySlug = {};
  for (const [dept, list] of Object.entries(CANONICAL_DEPARTMENT_CATEGORIES)) {
    for (const item of list) {
      canonicalMetaBySlug[item.slug] = { ...item, department: dept, id: catIdBySlug[item.slug] };
    }
  }

  // 2. Remap & normalize all active products
  const products = db.prepare(`
    SELECT p.*, c.slug AS current_cat_slug, c.name AS current_cat_name
    FROM products p
    LEFT JOIN product_categories c ON c.id = p.category_id
    WHERE p.deleted_at IS NULL
    ORDER BY p.id ASC
  `).all();

  const updateProd = db.prepare(`
    UPDATE products
    SET name = ?,
        category_id = ?,
        subcategory = ?,
        garment_type = ?,
        size = ?,
        dress_size = ?,
        available_sizes = ?,
        color = ?,
        dress_color = ?,
        fabric = ?,
        material = ?,
        pattern = ?,
        selling_price_inr = ?,
        price_inr = ?,
        mrp_inr = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ?
  `);

  let categoryReassigned = 0;
  let colorsNormalized = 0;
  let sizesNormalized = 0;

  for (const p of products) {
    const targetSlug = resolveCanonicalCategorySlug(p, p.current_cat_slug);
    const targetCat = canonicalMetaBySlug[targetSlug];
    if (targetCat.id !== p.category_id) categoryReassigned += 1;

    const dept = String(p.department || targetCat.department || 'women').toLowerCase();
    const rawSize = p.size || p.dress_size;
    const nextSize = normalizeSizeForDepartment(rawSize, dept, p.id);
    if (nextSize !== rawSize) sizesNormalized += 1;

    const allowedSizes = (DEPARTMENT_SIZES[dept] || DEPARTMENT_SIZES.women).join(', ');
    const rawColor = p.color || p.dress_color;
    let nextColor;
    let nextName = p.name;

    if (p.data_source === 'simulated') {
      nextColor = chooseDiverseColour(p, targetCat.name);
      nextName = cleanProductNameWithColor(p.name, nextColor);
      if (nextColor !== rawColor) colorsNormalized += 1;
    } else {
      nextColor = normalizeColourName(rawColor);
      if (nextColor !== rawColor) colorsNormalized += 1;
    }

    const nextSubcat = (p.data_source === 'imported')
      ? targetCat.name
      : (String(p.subcategory || p.garment_type || targetCat.name).trim() || targetCat.name);

    const nextFabric = String(p.fabric || p.material || 'Cotton Blend').trim();
    const nextPattern = choosePattern(p, targetCat.name);
    const sellingInr = Number(p.selling_price_inr || p.price_inr || (p.currency === 'USD' ? Math.round(Number(p.unit_price || 0) * 84) : p.unit_price) || 999);
    const mrpInr = Number(p.mrp_inr && p.mrp_inr >= sellingInr ? p.mrp_inr : Math.ceil((sellingInr * 1.15) / 10) * 10);

    updateProd.run(
      nextName,
      targetCat.id,
      nextSubcat,
      nextSubcat,
      nextSize,
      nextSize,
      p.data_source === 'imported' && p.available_sizes ? p.available_sizes : allowedSizes,
      nextColor,
      nextColor,
      nextFabric,
      nextFabric,
      nextPattern,
      sellingInr,
      sellingInr,
      mrpInr,
      p.id
    );
  }

  // 3. Deactivate non-canonical categories ONLY if zero active products point to them
  const nonCanonical = db.prepare(`
    SELECT id, department, name, slug,
           (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS prod_cnt
    FROM product_categories c
    WHERE c.is_active = 1
  `).all().filter((c) => !canonicalSlugs.has(c.slug));

  let deactivatedCats = 0;
  for (const nc of nonCanonical) {
    if (nc.prod_cnt === 0) {
      db.prepare('UPDATE product_categories SET is_active = 0 WHERE id = ?').run(nc.id);
      deactivatedCats += 1;
    }
  }

  db.exec('COMMIT;');

  // Verify final state
  const activeCatStats = db.prepare(`
    SELECT c.department, COUNT(*) AS cat_count
    FROM product_categories c
    WHERE c.is_active = 1
    GROUP BY c.department
    ORDER BY c.department
  `).all();

  const emptyActiveCats = db.prepare(`
    SELECT c.department, c.name, c.slug
    FROM product_categories c
    WHERE c.is_active = 1
      AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL)
  `).all();

  const distinctProdColours = db.prepare(`
    SELECT COALESCE(color, dress_color) AS col, COUNT(*) c
    FROM products WHERE deleted_at IS NULL
    GROUP BY 1 ORDER BY c DESC
  `).all();

  const remainingSizeAnomalies = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM products
    WHERE deleted_at IS NULL
      AND (
        (department IN ('men','women') AND COALESCE(size, dress_size) NOT IN ('XS','S','M','L','XL','XXL','XXXL'))
        OR (department IN ('boys','girls') AND COALESCE(size, dress_size) NOT IN ('2-3Y','3-4Y','4-5Y','5-6Y','7-8Y','9-10Y','11-12Y'))
        OR (department = 'baby' AND COALESCE(size, dress_size) NOT IN ('0-3M','3-6M','6-9M','9-12M','12-18M','18-24M'))
      )
  `).get().cnt;

  console.log(JSON.stringify({
    totalProductsProcessed: products.length,
    categoryReassigned,
    colorsNormalized,
    sizesNormalized,
    deactivatedCats,
    activeCatStats,
    emptyActiveCats,
    distinctProdColoursCount: distinctProdColours.length,
    topColours: distinctProdColours.slice(0, 12),
    bottomColours: distinctProdColours.slice(-8),
    remainingSizeAnomalies,
  }, null, 2));
} catch (err) {
  db.exec('ROLLBACK;');
  console.error('Normalization failed:', err);
  process.exit(1);
} finally {
  db.close();
}

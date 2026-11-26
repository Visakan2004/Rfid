import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { recordAudit } from '../services/auditService.js';

const productSchema = z.object({
  sku: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(160),
  department: z.enum(['men', 'women']).optional(),
  category_id: z.coerce.number().int().positive().nullable().optional(),
  store_id: z.coerce.number().int().positive().nullable().optional(),
  default_zone_id: z.coerce.number().int().positive().nullable().optional(),
  subcategory: z.string().trim().max(80).optional(),
  brand: z.string().trim().max(80).optional(),
  material: z.string().trim().max(120).optional(),
  available_sizes: z.string().trim().max(120).optional(),
  size: z.string().trim().max(30).optional(),
  color: z.string().trim().max(60).optional(),
  stock_status: z.enum(['in_stock', 'low_stock', 'out_of_stock', 'discontinued']).default('in_stock'),
  image_url: z.string().trim().max(500).nullable().optional(),
  dress_type: z.string().trim().max(80).optional(),
  dress_size: z.string().trim().max(30).optional(),
  dress_color: z.string().trim().max(60).optional(),
  unit_price: z.coerce.number().min(0).default(0),
  currency: z.string().trim().max(8).default('USD'),
  description: z.string().max(1000).default(''),
  is_active: z.boolean().default(true),
  tag_epc: z.string().trim().max(64).optional(),
});

const categorySchema = z.object({
  department: z.enum(['men', 'women']),
  name: z.string().trim().min(2).max(80),
  description: z.string().max(400).default(''),
  sort_order: z.coerce.number().int().min(0).max(999).default(100),
  is_active: z.boolean().default(true),
});

const storeSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(140),
  address: z.string().max(240).default(''),
  city: z.string().max(80).default(''),
  country: z.string().max(80).default(''),
  timezone: z.string().max(60).default('UTC'),
  floor_area_sqm: z.coerce.number().positive().nullable().optional(),
  is_active: z.boolean().default(true),
});

const zoneSchema = z.object({
  store_id: z.coerce.number().int().positive(),
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(120),
  zone_type: z.enum(['entrance', 'display', 'fitting_room', 'checkout', 'promotional', 'aisle', 'storage']).default('display'),
  floor_level: z.coerce.number().int().min(1).max(20).default(1),
  layout_x: z.coerce.number().int().min(0).max(20).default(0),
  layout_y: z.coerce.number().int().min(0).max(20).default(0),
  layout_w: z.coerce.number().int().min(1).max(12).default(2),
  layout_h: z.coerce.number().int().min(1).max(12).default(2),
  is_illustrative_layout: z.boolean().default(true),
  description: z.string().max(500).default(''),
});

export function createProductStoreRoutes({ db, config, authMiddleware }) {
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;

  fs.mkdirSync(config.uploadDir, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, config.uploadDir),
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const safeExt = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ? ext : '.png';
        cb(null, `dress_${crypto.randomBytes(10).toString('hex')}${safeExt}`);
      },
    }),
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const allowed = ['image/png', 'image/jpeg', 'image/webp'];
      if (!allowed.includes(file.mimetype)) {
        return cb(new Error('Only PNG, JPEG, and WEBP images are allowed.'));
      }
      return cb(null, true);
    },
  });

  function getDefaultCategory(department = 'women') {
    const slug = department === 'men' ? 'men-shirts' : 'dresses';
    let cat = db.prepare(`SELECT id, department FROM product_categories WHERE slug = ?`).get(slug);
    if (!cat) {
      cat = db.prepare(`SELECT id, department FROM product_categories WHERE department = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC LIMIT 1`).get(department);
    }
    if (!cat) {
      const name = department === 'men' ? 'Shirts' : 'Dresses';
      const info = db.prepare(`
        INSERT INTO product_categories (department, name, slug, description, sort_order)
        VALUES (?, ?, ?, ?, 10)
      `).run(department, name, slug, `${name} fashion category`);
      cat = { id: Number(info.lastInsertRowid), department };
    }
    return cat;
  }

  function slugifyCategory(department, name) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category';
    return `${department}-${base}`;
  }

  function resolveProductFields(data, existing = null) {
    let categoryRow = null;
    if (data.category_id) {
      categoryRow = db.prepare('SELECT id, department, name FROM product_categories WHERE id = ?').get(data.category_id);
    }
    const department = data.department || categoryRow?.department || existing?.department || 'women';
    if (!categoryRow) {
      if (existing?.category_id && !data.department) {
        categoryRow = db.prepare('SELECT id, department, name FROM product_categories WHERE id = ?').get(existing.category_id);
      } else {
        categoryRow = getDefaultCategory(department);
      }
    }

    const subcategory = (data.subcategory ?? data.dress_type ?? existing?.subcategory ?? existing?.dress_type ?? categoryRow?.name ?? 'Fashion Item').trim();
    const size = (data.size ?? data.dress_size ?? existing?.size ?? existing?.dress_size ?? 'M').trim();
    const color = (data.color ?? data.dress_color ?? existing?.color ?? existing?.dress_color ?? 'Classic Navy').trim();
    const availableSizes = (data.available_sizes ?? existing?.available_sizes ?? size ?? 'S, M, L, XL').trim();
    const brand = (data.brand ?? existing?.brand ?? 'RetailPulse Atelier').trim();
    const material = (data.material ?? existing?.material ?? '').trim();

    return {
      department: categoryRow?.department || department,
      categoryId: categoryRow.id,
      subcategory,
      size,
      color,
      availableSizes,
      brand,
      material,
    };
  }

  function getScopedStoreId(req) {
    const u = req.auth.user;
    if (!u.roleSlugs.includes('super_admin') && !u.roleSlugs.includes('analyst') && u.assigned_store_id) {
      return u.assigned_store_id;
    }
    return req.query.storeId ? Number(req.query.storeId) : null;
  }

  // Categories: Men's Wear & Women's Wear (extensible by admins/managers)
  router.get('/categories', authenticate, (req, res) => {
    const department = String(req.query.department || '').trim().toLowerCase();
    const includeInactive = req.query.includeInactive === 'true';
    const clauses = [];
    const params = [];
    if (department === 'men' || department === 'women') {
      clauses.push('c.department = ?');
      params.push(department);
    }
    if (!includeInactive) {
      clauses.push('c.is_active = 1');
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const items = db.prepare(`
      SELECT c.*,
             (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS product_count
      FROM product_categories c
      ${whereSql}
      ORDER BY c.department ASC, c.sort_order ASC, c.name ASC
    `).all(...params);
    res.json({ items });
  });

  router.post('/categories', authenticate, verifyCsrf, requirePermission('products.manage'), (req, res, next) => {
    try {
      const data = categorySchema.parse(req.body);
      const dup = db.prepare('SELECT id FROM product_categories WHERE department = ? AND LOWER(name) = LOWER(?)').get(data.department, data.name);
      if (dup) {
        return res.status(409).json({ error: 'CONFLICT', message: `Category "${data.name}" already exists in ${data.department === 'men' ? "Men's Wear" : "Women's Wear"}.` });
      }
      let slug = slugifyCategory(data.department, data.name);
      if (db.prepare('SELECT id FROM product_categories WHERE slug = ?').get(slug)) {
        slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
      }
      const info = db.prepare(`
        INSERT INTO product_categories (department, name, slug, description, sort_order, is_active)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(data.department, data.name, slug, data.description, data.sort_order, data.is_active ? 1 : 0);
      const category = db.prepare('SELECT * FROM product_categories WHERE id = ?').get(Number(info.lastInsertRowid));
      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'category.created',
        resourceType: 'product_category',
        resourceId: category.id,
        ipAddress: req.ip,
        metadata: { department: data.department, name: data.name, slug },
      });
      return res.status(201).json({ category });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/categories/:id', authenticate, verifyCsrf, requirePermission('products.manage'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM product_categories WHERE id = ?').get(id);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Category not found.' });
      const data = categorySchema.partial().parse(req.body);
      const nextDept = data.department || existing.department;
      const nextName = data.name || existing.name;
      const dup = db.prepare('SELECT id FROM product_categories WHERE department = ? AND LOWER(name) = LOWER(?) AND id != ?').get(nextDept, nextName, id);
      if (dup) return res.status(409).json({ error: 'CONFLICT', message: 'Another category with that name exists in this department.' });

      db.prepare(`
        UPDATE product_categories
        SET department = COALESCE(?, department),
            name = COALESCE(?, name),
            description = COALESCE(?, description),
            sort_order = COALESCE(?, sort_order),
            is_active = COALESCE(?, is_active)
        WHERE id = ?
      `).run(
        data.department ?? null,
        data.name ?? null,
        data.description ?? null,
        data.sort_order ?? null,
        data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
        id
      );
      const category = db.prepare('SELECT * FROM product_categories WHERE id = ?').get(id);
      return res.json({ category });
    } catch (err) {
      return next(err);
    }
  });

  function sendFashionAttributes(req, res) {
    const department = String(req.query.department || '').trim().toLowerCase();
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const clauses = ['p.deleted_at IS NULL'];
    const params = [];
    if (department === 'men' || department === 'women') {
      clauses.push('p.department = ?');
      params.push(department);
    }
    if (categoryId) {
      clauses.push('p.category_id = ?');
      params.push(categoryId);
    }
    const whereSql = clauses.join(' AND ');

    const subcategories = db.prepare(`
      SELECT DISTINCT COALESCE(NULLIF(TRIM(p.subcategory), ''), NULLIF(TRIM(p.dress_type), '')) AS value
      FROM products p
      WHERE ${whereSql} AND COALESCE(NULLIF(TRIM(p.subcategory), ''), NULLIF(TRIM(p.dress_type), '')) IS NOT NULL
      ORDER BY value ASC
    `).all(...params).map((r) => r.value);

    const sizes = db.prepare(`
      SELECT DISTINCT COALESCE(NULLIF(TRIM(p.size), ''), NULLIF(TRIM(p.dress_size), '')) AS value
      FROM products p
      WHERE ${whereSql} AND COALESCE(NULLIF(TRIM(p.size), ''), NULLIF(TRIM(p.dress_size), '')) IS NOT NULL
      ORDER BY value ASC
    `).all(...params).map((r) => r.value);

    const colors = db.prepare(`
      SELECT DISTINCT COALESCE(NULLIF(TRIM(p.color), ''), NULLIF(TRIM(p.dress_color), '')) AS value
      FROM products p
      WHERE ${whereSql} AND COALESCE(NULLIF(TRIM(p.color), ''), NULLIF(TRIM(p.dress_color), '')) IS NOT NULL
      ORDER BY value ASC
    `).all(...params).map((r) => r.value);

    const brands = db.prepare(`
      SELECT DISTINCT TRIM(p.brand) AS value
      FROM products p
      WHERE ${whereSql} AND p.brand IS NOT NULL AND TRIM(p.brand) != ''
      ORDER BY value ASC
    `).all(...params).map((r) => r.value);

    const materials = db.prepare(`
      SELECT DISTINCT TRIM(p.material) AS value
      FROM products p
      WHERE ${whereSql} AND p.material IS NOT NULL AND TRIM(p.material) != ''
      ORDER BY value ASC
    `).all(...params).map((r) => r.value);

    const categories = db.prepare(`
      SELECT id, department, name, slug
      FROM product_categories
      WHERE is_active = 1 ${department === 'men' || department === 'women' ? 'AND department = ?' : ''}
      ORDER BY department ASC, sort_order ASC, name ASC
    `).all(...(department === 'men' || department === 'women' ? [department] : []));

    res.json({
      departments: [
        { value: 'men', label: "Men's Wear" },
        { value: 'women', label: "Women's Wear" },
      ],
      categories,
      subcategories,
      types: subcategories,
      sizes,
      colors,
      brands,
      materials,
    });
  }

  // Fashion filter attribute options (plus legacy alias /dress-attributes)
  router.get('/attributes', authenticate, sendFashionAttributes);
  router.get('/dress-attributes', authenticate, sendFashionAttributes);

  // Fashion Product Catalog CRUD (Men's Wear & Women's Wear)
  router.get('/products', authenticate, requirePermission('products.view'), (req, res) => {
    const storeId = getScopedStoreId(req);
    const search = String(req.query.search || '').trim();
    const department = String(req.query.department || '').trim().toLowerCase();
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const subcategory = String(req.query.subcategory || req.query.dressType || '').trim();
    const size = String(req.query.size || req.query.dressSize || '').trim();
    const color = String(req.query.color || req.query.dressColor || '').trim();
    const brand = String(req.query.brand || '').trim();
    const stockStatus = String(req.query.stockStatus || '').trim();

    const clauses = ['p.deleted_at IS NULL'];
    const params = [];

    if (storeId) {
      clauses.push('p.store_id = ?');
      params.push(storeId);
    }
    if (department === 'men' || department === 'women') {
      clauses.push('p.department = ?');
      params.push(department);
    }
    if (categoryId) {
      clauses.push('p.category_id = ?');
      params.push(categoryId);
    }
    if (subcategory) {
      clauses.push("COALESCE(NULLIF(p.subcategory, ''), p.dress_type) = ?");
      params.push(subcategory);
    }
    if (size) {
      clauses.push('COALESCE(p.size, p.dress_size) = ?');
      params.push(size);
    }
    if (color) {
      clauses.push('COALESCE(p.color, p.dress_color) = ?');
      params.push(color);
    }
    if (brand) {
      clauses.push('p.brand = ?');
      params.push(brand);
    }
    if (stockStatus) {
      clauses.push('p.stock_status = ?');
      params.push(stockStatus);
    }
    if (search) {
      const q = `%${search}%`;
      clauses.push(`(
        p.sku LIKE ? OR p.name LIKE ? OR p.subcategory LIKE ? OR p.dress_type LIKE ?
        OR p.color LIKE ? OR p.dress_color LIKE ? OR p.brand LIKE ? OR p.material LIKE ?
        OR p.description LIKE ? OR c.name LIKE ?
        OR EXISTS (SELECT 1 FROM rfid_tags t WHERE t.product_id = p.id AND t.epc LIKE ?)
      )`);
      params.push(q, q, q, q, q, q, q, q, q, q, q);
    }

    const items = db.prepare(`
      SELECT p.*,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             c.name AS category_name, c.slug AS category_slug,
             s.name AS store_name, z.name AS default_zone_name,
             (SELECT GROUP_CONCAT(t.epc, ', ') FROM rfid_tags t WHERE t.product_id = p.id) AS tag_epcs,
             (SELECT COUNT(*) FROM rfid_tags t WHERE t.product_id = p.id) AS tag_count,
             (SELECT COUNT(*) FROM interaction_sessions sess WHERE sess.product_id = p.id) AS total_sessions,
             ROUND(COALESCE((SELECT AVG(sess.duration_sec) FROM interaction_sessions sess WHERE sess.product_id = p.id), 0), 1) AS avg_duration_sec
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN stores s ON s.id = p.store_id
      LEFT JOIN store_zones z ON z.id = p.default_zone_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY p.id DESC
    `).all(...params);

    res.json({ items });
  });

  // Bulk export fashion catalog CSV
  router.get('/products/export', authenticate, requirePermission('products.view'), (req, res) => {
    const storeId = getScopedStoreId(req);
    const department = String(req.query.department || '').trim().toLowerCase();
    const clauses = ['p.deleted_at IS NULL'];
    const params = [];
    if (storeId) {
      clauses.push('p.store_id = ?');
      params.push(storeId);
    }
    if (department === 'men' || department === 'women') {
      clauses.push('p.department = ?');
      params.push(department);
    }
    const rows = db.prepare(`
      SELECT p.id, p.sku, p.name, p.department, c.name AS category, p.subcategory,
             p.brand, p.material, p.available_sizes, COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color, p.unit_price, p.stock_status,
             s.name AS store_name, p.image_url,
             (SELECT GROUP_CONCAT(t.epc, ';') FROM rfid_tags t WHERE t.product_id = p.id) AS tag_epcs
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN stores s ON s.id = p.store_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY p.department ASC, c.sort_order ASC, p.name ASC
    `).all(...params);

    const headers = ['id', 'sku', 'name', 'department', 'category', 'subcategory', 'brand', 'material', 'available_sizes', 'size', 'color', 'unit_price', 'stock_status', 'store_name', 'tag_epcs', 'image_url'];
    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csv = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
    ].join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fashion-catalog.csv"');
    res.send(csv);
  });

  // Bulk import products via CSV or JSON array
  router.post('/products/import', authenticate, verifyCsrf, requirePermission('products.manage'), (req, res, next) => {
    try {
      let rows = Array.isArray(req.body?.items) ? req.body.items : null;
      if (!rows && typeof req.body?.csv === 'string') {
        const lines = req.body.csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length < 2) {
          return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'CSV must include header row and at least one product row.' });
        }
        const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
        rows = lines.slice(1).map((line) => {
          const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
          const obj = {};
          headers.forEach((h, i) => { obj[h] = cols[i] ?? ''; });
          return obj;
        });
      }
      if (!rows || rows.length === 0) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Provide items array or csv string.' });
      }

      const stores = db.prepare('SELECT id, name, code FROM stores WHERE deleted_at IS NULL').all();
      const cats = db.prepare('SELECT id, department, name, slug FROM product_categories').all();
      let created = 0;
      let updated = 0;
      const errors = [];

      rows.forEach((raw, idx) => {
        try {
          const dept = String(raw.department || 'women').toLowerCase().startsWith('men') ? 'men' : 'women';
          const catMatch = cats.find((c) =>
            (c.id === Number(raw.category_id)) ||
            (c.department === dept && (c.name.toLowerCase() === String(raw.category || '').toLowerCase() || c.slug === String(raw.category_slug || '').toLowerCase()))
          ) || getDefaultCategory(dept);
          const storeMatch = stores.find((s) => s.id === Number(raw.store_id) || s.name === raw.store_name || s.code === raw.store_code);
          const sku = String(raw.sku || '').trim();
          const name = String(raw.name || '').trim();
          if (!sku || !name) throw new Error('SKU and product name are required');

          const existing = db.prepare('SELECT id FROM products WHERE sku = ?').get(sku);
          const sub = String(raw.subcategory || raw.dress_type || catMatch.name).trim();
          const sizeVal = String(raw.size || raw.dress_size || 'M').trim();
          const colorVal = String(raw.color || raw.dress_color || 'Classic').trim();
          const priceVal = Number(raw.unit_price || 0) || 0;
          const stockVal = ['in_stock', 'low_stock', 'out_of_stock', 'discontinued'].includes(raw.stock_status) ? raw.stock_status : 'in_stock';

          if (existing) {
            db.prepare(`
              UPDATE products
              SET name = ?, department = ?, category_id = ?, subcategory = ?, brand = COALESCE(NULLIF(?, ''), brand),
                  material = COALESCE(NULLIF(?, ''), material), size = ?, color = ?, dress_type = ?, dress_size = ?, dress_color = ?,
                  unit_price = ?, stock_status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
              WHERE id = ?
            `).run(name, dept, catMatch.id, sub, raw.brand || '', raw.material || '', sizeVal, colorVal, sub, sizeVal, colorVal, priceVal, stockVal, existing.id);
            updated += 1;
          } else {
            db.prepare(`
              INSERT INTO products (
                sku, name, department, category_id, store_id, subcategory, brand, material, available_sizes,
                size, color, dress_type, dress_size, dress_color, unit_price, stock_status, description, is_active
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
            `).run(
              sku, name, dept, catMatch.id, storeMatch?.id ?? null, sub,
              raw.brand || 'RetailPulse Atelier', raw.material || '', raw.available_sizes || sizeVal,
              sizeVal, colorVal, sub, sizeVal, colorVal, priceVal, stockVal, raw.description || ''
            );
            created += 1;
          }
        } catch (err) {
          errors.push({ row: idx + 1, sku: raw.sku || '', error: err.message });
        }
      });

      return res.json({ created, updated, errors });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/products/:id', authenticate, requirePermission('products.view'), (req, res) => {
    const id = Number(req.params.id);
    const product = db.prepare(`
      SELECT p.*,
             COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
             COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
             COALESCE(p.size, p.dress_size) AS size,
             COALESCE(p.color, p.dress_color) AS color,
             c.name AS category_name, c.slug AS category_slug,
             s.name AS store_name, z.name AS default_zone_name
      FROM products p
      JOIN product_categories c ON c.id = p.category_id
      LEFT JOIN stores s ON s.id = p.store_id
      LEFT JOIN store_zones z ON z.id = p.default_zone_id
      WHERE p.id = ? AND p.deleted_at IS NULL
    `).get(id);
    if (!product) return res.status(404).json({ error: 'NOT_FOUND', message: 'Product not found.' });

    const tags = db.prepare('SELECT * FROM rfid_tags WHERE product_id = ?').all(id);
    const history = db.prepare(`
      SELECT substr(first_detected_at, 1, 10) AS date, COUNT(*) AS sessions, ROUND(AVG(duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions
      WHERE product_id = ?
      GROUP BY date
      ORDER BY date ASC
    `).all(id);

    const byZone = db.prepare(`
      SELECT z.name AS zone_name, COUNT(*) AS sessions, ROUND(AVG(s.duration_sec), 1) AS avg_duration_sec
      FROM interaction_sessions s
      JOIN store_zones z ON z.id = s.store_zone_id
      WHERE s.product_id = ?
      GROUP BY z.id
      ORDER BY sessions DESC
    `).all(id);

    const rawHourly = db.prepare(`
      SELECT CAST(strftime('%H', first_detected_at) AS INTEGER) AS hour_utc, COUNT(*) AS sessions
      FROM interaction_sessions
      WHERE product_id = ?
      GROUP BY hour_utc
      ORDER BY hour_utc ASC
    `).all(id);
    const hourMap = new Map(rawHourly.map((h) => [h.hour_utc, h.sessions]));
    const hourly = Array.from({ length: 24 }, (_, hr) => ({
      hour: hr,
      label: `${String(hr).padStart(2, '0')}:00`,
      sessions: hourMap.get(hr) || 0,
    }));

    const summary = db.prepare(`
      SELECT COUNT(*) AS total_sessions,
             COALESCE(SUM(detection_count), 0) AS total_detections,
             ROUND(COALESCE(AVG(duration_sec), 0), 1) AS avg_duration_sec,
             COALESCE(MAX(duration_sec), 0) AS max_duration_sec
      FROM interaction_sessions
      WHERE product_id = ?
    `).get(id);

    return res.json({ product, tags, history, byZone, hourly, summary });
  });

  router.post('/products', authenticate, verifyCsrf, requirePermission('products.manage'), (req, res, next) => {
    try {
      const data = productSchema.parse(req.body);
      const dup = db.prepare('SELECT id FROM products WHERE sku = ?').get(data.sku);
      if (dup) return res.status(409).json({ error: 'CONFLICT', message: 'Product SKU already exists.' });

      const resolved = resolveProductFields(data);
      const epc = data.tag_epc ? data.tag_epc.trim().toUpperCase() : '';
      if (epc) {
        const assignedTag = db.prepare(`
          SELECT t.id, t.product_id, p.name AS product_name
          FROM rfid_tags t
          LEFT JOIN products p ON p.id = t.product_id AND p.deleted_at IS NULL
          WHERE t.epc = ?
        `).get(epc);
        if (assignedTag?.product_id && assignedTag.product_name) {
          return res.status(409).json({
            error: 'CONFLICT',
            message: `RFID tag EPC ${epc} is already assigned to "${assignedTag.product_name}".`,
          });
        }
      }

      const info = db.prepare(`
        INSERT INTO products (
          sku, name, department, category_id, store_id, default_zone_id,
          subcategory, brand, material, available_sizes, size, color,
          dress_type, dress_size, dress_color,
          unit_price, currency, stock_status, image_url, description, is_active
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        data.sku,
        data.name,
        resolved.department,
        resolved.categoryId,
        data.store_id ?? null,
        data.default_zone_id ?? null,
        resolved.subcategory,
        resolved.brand,
        resolved.material,
        resolved.availableSizes,
        resolved.size,
        resolved.color,
        resolved.subcategory,
        resolved.size,
        resolved.color,
        data.unit_price,
        data.currency,
        data.stock_status,
        data.image_url || null,
        data.description,
        data.is_active ? 1 : 0
      );
      const id = Number(info.lastInsertRowid);

      if (epc) {
        const existingTag = db.prepare('SELECT id FROM rfid_tags WHERE epc = ?').get(epc);
        if (existingTag) {
          db.prepare(`UPDATE rfid_tags SET product_id = ?, store_id = ?, status = 'assigned' WHERE id = ?`).run(id, data.store_id ?? null, existingTag.id);
        } else {
          db.prepare(`INSERT INTO rfid_tags (epc, product_id, store_id, status, notes) VALUES (?, ?, ?, 'assigned', ?)`).run(epc, id, data.store_id ?? null, `${data.name} (${resolved.size})`);
        }
      }

      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'product.created',
        resourceType: 'product',
        resourceId: id,
        ipAddress: req.ip,
        metadata: {
          sku: data.sku,
          name: data.name,
          department: resolved.department,
          category_id: resolved.categoryId,
          subcategory: resolved.subcategory,
          size: resolved.size,
          color: resolved.color,
        },
      });
      return res.status(201).json({ product: db.prepare('SELECT * FROM products WHERE id = ?').get(id) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/products/:id', authenticate, verifyCsrf, requirePermission('products.manage'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = db.prepare(`SELECT * FROM products WHERE id = ? AND deleted_at IS NULL`).get(id);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Product not found.' });

      const data = productSchema.partial().parse(req.body);
      const resolved = resolveProductFields(data, existing);
      const epc = data.tag_epc ? data.tag_epc.trim().toUpperCase() : '';
      if (epc) {
        const assignedTag = db.prepare(`
          SELECT t.id, t.product_id, p.name AS product_name
          FROM rfid_tags t
          LEFT JOIN products p ON p.id = t.product_id AND p.deleted_at IS NULL
          WHERE t.epc = ?
        `).get(epc);
        if (assignedTag?.product_id && assignedTag.product_id !== id && assignedTag.product_name) {
          return res.status(409).json({
            error: 'CONFLICT',
            message: `RFID tag EPC ${epc} is already assigned to "${assignedTag.product_name}".`,
          });
        }
      }

      db.prepare(`
        UPDATE products
        SET name = COALESCE(?, name),
            department = ?,
            category_id = ?,
            store_id = ?,
            default_zone_id = ?,
            subcategory = ?,
            brand = ?,
            material = ?,
            available_sizes = ?,
            size = ?,
            color = ?,
            dress_type = ?,
            dress_size = ?,
            dress_color = ?,
            unit_price = COALESCE(?, unit_price),
            stock_status = COALESCE(?, stock_status),
            image_url = ?,
            description = COALESCE(?, description),
            is_active = COALESCE(?, is_active),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        data.name ?? null,
        resolved.department,
        resolved.categoryId,
        data.store_id !== undefined ? data.store_id : existing.store_id,
        data.default_zone_id !== undefined ? data.default_zone_id : existing.default_zone_id,
        resolved.subcategory,
        resolved.brand,
        resolved.material,
        resolved.availableSizes,
        resolved.size,
        resolved.color,
        resolved.subcategory,
        resolved.size,
        resolved.color,
        data.unit_price ?? null,
        data.stock_status ?? null,
        data.image_url !== undefined ? data.image_url : existing.image_url,
        data.description ?? null,
        data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
        id
      );

      if (epc) {
        const existingTag = db.prepare('SELECT id FROM rfid_tags WHERE epc = ?').get(epc);
        if (existingTag) {
          db.prepare(`UPDATE rfid_tags SET product_id = ?, store_id = ?, status = 'assigned' WHERE id = ?`).run(id, data.store_id ?? existing.store_id ?? null, existingTag.id);
        } else {
          db.prepare(`INSERT INTO rfid_tags (epc, product_id, store_id, status, notes) VALUES (?, ?, ?, 'assigned', ?)`).run(epc, id, data.store_id ?? existing.store_id ?? null, `${data.name || existing.name} (${resolved.size})`);
        }
      }

      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'product.updated',
        resourceType: 'product',
        resourceId: id,
        ipAddress: req.ip,
        metadata: data,
      });

      return res.json({ product: db.prepare('SELECT * FROM products WHERE id = ?').get(id) });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/products/:id/image', authenticate, verifyCsrf, requirePermission('products.manage'), upload.single('image'), (req, res) => {
    const id = Number(req.params.id);
    if (!req.file) return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Image file is required.' });
    const imageUrl = `/uploads/${req.file.filename}`;
    db.prepare(`UPDATE products SET image_url = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(imageUrl, id);
    return res.json({ imageUrl });
  });

  router.delete('/products/:id', authenticate, verifyCsrf, requirePermission('products.manage'), (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Product not found.' });
    db.prepare(`UPDATE products SET is_active = 0, deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`).run(id);
    recordAudit(db, {
      actorUserId: req.auth.user.id,
      actorEmail: req.auth.user.email,
      action: 'product.archived',
      resourceType: 'product',
      resourceId: id,
      ipAddress: req.ip,
      metadata: { sku: existing.sku },
    });
    return res.json({ ok: true });
  });

  // Stores CRUD
  router.get('/stores', authenticate, requirePermission('stores.view'), (req, res) => {
    const scopedId = getScopedStoreId(req);
    const items = db.prepare(`
      SELECT s.*,
             (SELECT COUNT(*) FROM store_zones z WHERE z.store_id = s.id AND z.deleted_at IS NULL) AS zone_count,
             (SELECT COUNT(*) FROM rfid_readers r WHERE r.store_id = s.id AND r.deleted_at IS NULL) AS reader_count,
             (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id AND p.deleted_at IS NULL AND p.is_active = 1) AS product_count
      FROM stores s
      WHERE s.deleted_at IS NULL ${scopedId ? 'AND s.id = ?' : ''}
      ORDER BY s.id ASC
    `).all(...(scopedId ? [scopedId] : []));
    res.json({ items });
  });

  router.post('/stores', authenticate, verifyCsrf, requirePermission('stores.manage'), (req, res, next) => {
    try {
      const data = storeSchema.parse(req.body);
      const dup = db.prepare('SELECT id FROM stores WHERE code = ?').get(data.code);
      if (dup) return res.status(409).json({ error: 'CONFLICT', message: 'Store code already exists.' });
      const info = db.prepare(`
        INSERT INTO stores (code, name, address, city, country, timezone, floor_area_sqm, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(data.code, data.name, data.address, data.city, data.country, data.timezone, data.floor_area_sqm ?? null, data.is_active ? 1 : 0);
      const id = Number(info.lastInsertRowid);
      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'store.created',
        resourceType: 'store',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { code: data.code, name: data.name },
      });
      return res.status(201).json({ store: db.prepare('SELECT * FROM stores WHERE id = ?').get(id) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/stores/:id', authenticate, verifyCsrf, requirePermission('stores.manage'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM stores WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Store not found.' });
      const data = storeSchema.partial().parse(req.body);
      db.prepare(`
        UPDATE stores
        SET name = COALESCE(?, name),
            address = COALESCE(?, address),
            city = COALESCE(?, city),
            country = COALESCE(?, country),
            timezone = COALESCE(?, timezone),
            floor_area_sqm = ?,
            is_active = COALESCE(?, is_active),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        data.name ?? null,
        data.address ?? null,
        data.city ?? null,
        data.country ?? null,
        data.timezone ?? null,
        data.floor_area_sqm !== undefined ? data.floor_area_sqm : existing.floor_area_sqm,
        data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
        id
      );
      return res.json({ store: db.prepare('SELECT * FROM stores WHERE id = ?').get(id) });
    } catch (err) {
      return next(err);
    }
  });

  // Zones CRUD
  router.get('/zones', authenticate, requirePermission('stores.view'), (req, res) => {
    const scopedId = getScopedStoreId(req);
    const items = db.prepare(`
      SELECT z.*, s.name AS store_name
      FROM store_zones z
      JOIN stores s ON s.id = z.store_id
      WHERE z.deleted_at IS NULL ${scopedId ? 'AND z.store_id = ?' : ''}
      ORDER BY z.store_id ASC, z.id ASC
    `).all(...(scopedId ? [scopedId] : []));
    res.json({ items });
  });

  router.post('/zones', authenticate, verifyCsrf, requirePermission('stores.manage'), (req, res, next) => {
    try {
      const data = zoneSchema.parse(req.body);
      const info = db.prepare(`
        INSERT INTO store_zones (store_id, code, name, zone_type, floor_level, layout_x, layout_y, layout_w, layout_h, is_illustrative_layout, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        data.store_id, data.code, data.name, data.zone_type, data.floor_level,
        data.layout_x, data.layout_y, data.layout_w, data.layout_h,
        data.is_illustrative_layout ? 1 : 0, data.description
      );
      const id = Number(info.lastInsertRowid);
      recordAudit(db, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'zone.created',
        resourceType: 'store_zone',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { code: data.code, store_id: data.store_id },
      });
      return res.status(201).json({ zone: db.prepare('SELECT * FROM store_zones WHERE id = ?').get(id) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/zones/:id', authenticate, verifyCsrf, requirePermission('stores.manage'), (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = db.prepare('SELECT * FROM store_zones WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Zone not found.' });
      const data = zoneSchema.partial().parse(req.body);
      db.prepare(`
        UPDATE store_zones
        SET name = COALESCE(?, name),
            zone_type = COALESCE(?, zone_type),
            layout_x = COALESCE(?, layout_x),
            layout_y = COALESCE(?, layout_y),
            layout_w = COALESCE(?, layout_w),
            layout_h = COALESCE(?, layout_h),
            description = COALESCE(?, description),
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE id = ?
      `).run(
        data.name ?? null, data.zone_type ?? null,
        data.layout_x ?? null, data.layout_y ?? null, data.layout_w ?? null, data.layout_h ?? null,
        data.description ?? null, id
      );
      return res.json({ zone: db.prepare('SELECT * FROM store_zones WHERE id = ?').get(id) });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

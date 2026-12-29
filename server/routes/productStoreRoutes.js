import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from '../services/auditService.js';
import {
  COLOUR_PALETTE,
  DEPARTMENT_LABELS,
  DEPARTMENT_SIZES,
  getDepartmentSizes,
  normalizeColourName,
} from '../utils/catalogueTaxonomy.js';

const optionalText = (max) => z.string().trim().max(max).nullish().transform((v) => (v === null ? undefined : v));
const optionalPositiveInt = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? null : v),
  z.coerce.number().int().positive().nullable().optional()
);
const optionalNonNegNum = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? undefined : v),
  z.coerce.number().min(0).optional()
);

const productSchema = z.object({
  product_code: optionalText(64),
  sku: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(160),
  department: z.enum(['men', 'women', 'kids', 'boys', 'girls', 'baby']).nullish().transform((v) => v ?? undefined),
  demographic_group: z.enum(['men', 'women', 'boys', 'girls', 'baby']).nullish().transform((v) => v ?? undefined),
  age_group: optionalText(40),
  category_id: optionalPositiveInt,
  store_id: optionalPositiveInt,
  default_zone_id: optionalPositiveInt,
  subcategory: optionalText(80),
  garment_type: optionalText(80),
  style: optionalText(80),
  occasion: optionalText(80),
  region: optionalText(80),
  barcode: z.string().trim().max(64).nullish(),
  brand: optionalText(80),
  material: optionalText(120),
  fabric: optionalText(120),
  pattern: optionalText(80),
  available_sizes: optionalText(120),
  size: optionalText(30),
  color: optionalText(60),
  stock_status: z.enum(['in_stock', 'low_stock', 'out_of_stock', 'discontinued']).default('in_stock'),
  image_url: z.string().trim().max(500).nullish(),
  dress_type: optionalText(80),
  dress_size: optionalText(30),
  dress_color: optionalText(60),
  unit_price: z.coerce.number().min(0).default(0),
  price_inr: optionalNonNegNum,
  mrp_inr: optionalNonNegNum,
  selling_price_inr: optionalNonNegNum,
  currency: z.string().trim().max(8).default('INR'),
  description: z.string().max(1000).nullish().transform((v) => v ?? ''),
  is_active: z.boolean().default(true),
  tag_epc: optionalText(64),
});

const categorySchema = z.object({
  department: z.enum(['men', 'women', 'boys', 'girls', 'baby']),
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
  store_id: z.coerce.number().int().positive().optional(),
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

export function createProductStoreRoutes({ db, config, authMiddleware, storageService = null }) {
  const adb = ensureAsyncDb(db);
  const likeOp = adb.dialect === 'postgres' ? 'ILIKE' : 'LIKE';
  const aggEpc = (sep) => (adb.dialect === 'postgres' ? `STRING_AGG(t.epc, '${sep}')` : `GROUP_CONCAT(t.epc, '${sep}')`);
  const round1 = (expr) => (adb.dialect === 'postgres' ? `ROUND((${expr})::numeric, 1)` : `ROUND(${expr}, 1)`);
  const router = Router();
  const { authenticate, verifyCsrf, requirePermission } = authMiddleware;
  const productImagesBucket = config?.supabaseBuckets?.productImages || 'product-images';

  fs.mkdirSync(config.uploadDir, { recursive: true });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const allowed = ['image/png', 'image/jpeg', 'image/webp'];
      if (!allowed.includes(file.mimetype)) {
        return cb(new Error('Only PNG, JPEG, and WEBP images are allowed.'));
      }
      return cb(null, true);
    },
  });

  async function getDefaultCategory(department = 'women') {
    const slugMap = {
      men: 'men-casual-shirts',
      women: 'dresses',
      kids: 'boys-t-shirts',
      boys: 'boys-t-shirts',
      girls: 'girls-dresses',
      baby: 'baby-rompers',
    };
    const lookupDept = department === 'kids' ? 'boys' : department;
    const slug = slugMap[department] || `${lookupDept}-apparel`;
    let cat = await adb.get(`SELECT id, department, name FROM product_categories WHERE slug = ? AND is_active = 1`, [slug]);
    if (!cat && lookupDept === 'men') {
      cat = await adb.get(`SELECT id, department, name FROM product_categories WHERE slug = 'men-shirts' AND is_active = 1`);
    }
    if (!cat) {
      cat = await adb.get(
        `SELECT id, department, name FROM product_categories WHERE department = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC LIMIT 1`,
        [lookupDept]
      );
    }
    if (!cat) {
      const name = department === 'men' ? 'Casual shirts' : department === 'women' ? 'Dresses' : 'Apparel';
      const insertSql =
        adb.dialect === 'postgres'
          ? `INSERT INTO product_categories (department, name, slug, description, sort_order) VALUES (?, ?, ?, ?, 10) RETURNING id`
          : `INSERT INTO product_categories (department, name, slug, description, sort_order) VALUES (?, ?, ?, ?, 10)`;
      const info = await adb.run(insertSql, [department, name, slug, `${name} fashion category`]);
      cat = { id: Number(info.lastInsertRowid), department, name };
    }
    return cat;
  }

  function slugifyCategory(department, name) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category';
    return `${department}-${base}`;
  }

  async function resolveProductFields(data, existing = null) {
    let categoryRow = null;
    if (data.category_id) {
      categoryRow = await adb.get('SELECT id, department, name FROM product_categories WHERE id = ?', [data.category_id]);
    }
    const department = data.department || categoryRow?.department || existing?.department || 'women';
    if (!categoryRow) {
      if (existing?.category_id && !data.department) {
        categoryRow = await adb.get('SELECT id, department, name FROM product_categories WHERE id = ?', [existing.category_id]);
      } else {
        categoryRow = await getDefaultCategory(department);
      }
    }

    const deptSizes = getDepartmentSizes(department);
    const defaultDeptSize = deptSizes[Math.min(2, deptSizes.length - 1)] || 'M';
    const subcategory = (data.garment_type ?? data.subcategory ?? data.dress_type ?? existing?.garment_type ?? existing?.subcategory ?? existing?.dress_type ?? categoryRow?.name ?? 'Fashion Item').trim();
    const garmentType = subcategory;
    const style = (data.style ?? existing?.style ?? 'Contemporary').trim();
    const pattern = (data.pattern ?? existing?.pattern ?? 'Solid').trim();
    const barcode = data.barcode !== undefined ? (data.barcode ? data.barcode.trim() : null) : (existing?.barcode ?? null);
    const size = (data.size ?? data.dress_size ?? existing?.size ?? existing?.dress_size ?? defaultDeptSize).trim();
    const color = String(data.color ?? data.dress_color ?? existing?.color ?? existing?.dress_color ?? 'Navy').trim();
    const availableSizes = (data.available_sizes ?? existing?.available_sizes ?? deptSizes.join(', ')).trim();
    const brand = (data.brand ?? existing?.brand ?? 'StyleHub Studio').trim();
    const material = (data.fabric ?? data.material ?? existing?.fabric ?? existing?.material ?? 'Cotton Blend').trim();

    return {
      department: categoryRow?.department || department,
      categoryId: categoryRow.id,
      subcategory,
      garmentType,
      style,
      pattern,
      barcode,
      size,
      color,
      availableSizes,
      brand,
      material,
    };
  }

  async function getDefaultStoreId() {
    const row = await adb.get('SELECT id FROM stores WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1');
    return row?.id ?? 1;
  }

  function getScopedStoreId(req) {
    const u = req.auth.user;
    if (!u.roleSlugs.includes('super_admin') && !u.roleSlugs.includes('analyst') && u.assigned_store_id) {
      return u.assigned_store_id;
    }
    return req.query.storeId ? Number(req.query.storeId) : null;
  }

  const VALID_DEPTS = new Set(['men', 'women', 'kids', 'boys', 'girls', 'baby']);
  const VALID_DEMOGRAPHICS = new Set(['boys', 'girls', 'baby']);

  function appendDeptFilter(clauses, params, department, demographic = '', alias = 'p') {
    if (department === 'kids') {
      if (VALID_DEMOGRAPHICS.has(demographic)) {
        clauses.push(`COALESCE(${alias}.demographic_group, ${alias}.department) = ?`);
        params.push(demographic);
      } else {
        clauses.push(`(COALESCE(${alias}.demographic_group, ${alias}.department) IN ('boys', 'girls', 'baby') OR ${alias}.department = 'kids')`);
      }
    } else if (VALID_DEPTS.has(department)) {
      clauses.push(`${alias}.department = ?`);
      params.push(department);
    } else if (VALID_DEMOGRAPHICS.has(demographic)) {
      clauses.push(`COALESCE(${alias}.demographic_group, ${alias}.department) = ?`);
      params.push(demographic);
    }
  }

  function parseCategoryIdList(categoryIdParam, categoryIdsParam) {
    const out = [];
    if (categoryIdsParam) {
      for (const part of String(categoryIdsParam).split(',')) {
        const n = Number(part.trim());
        if (Number.isInteger(n) && n > 0) out.push(n);
      }
    } else if (categoryIdParam) {
      const n = Number(categoryIdParam);
      if (Number.isInteger(n) && n > 0) out.push(n);
    }
    return [...new Set(out)];
  }

  async function getCuratedDeptBreakdown(includeNonCurated = false) {
    const curatedClause = includeNonCurated ? '' : 'AND COALESCE(is_curated, 1) = 1';
    return adb.get(`
      SELECT
        COUNT(*) AS curatedTotal,
        SUM(CASE WHEN department = 'men' THEN 1 ELSE 0 END) AS menCount,
        SUM(CASE WHEN department = 'women' THEN 1 ELSE 0 END) AS womenCount,
        SUM(CASE WHEN COALESCE(demographic_group, department) IN ('boys', 'girls', 'baby') OR department = 'kids' THEN 1 ELSE 0 END) AS kidsCount
      FROM products
      WHERE deleted_at IS NULL AND is_active = 1 ${curatedClause}
    `);
  }

  // Categories: Men, Women & Kids (with internal Boys/Girls/Baby demographics preserved)
  router.get('/categories', authenticate, async (req, res, next) => {
    try {
      const department = String(req.query.department || '').trim().toLowerCase();
      const demographic = String(req.query.demographic || '').trim().toLowerCase();
      const includeInactive = req.query.includeInactive === 'true';
      const includeNonCurated = req.query.includeNonCurated === 'true';
      const clauses = [];
      const params = [];
      if (department === 'kids') {
        if (VALID_DEMOGRAPHICS.has(demographic)) {
          clauses.push('c.department = ?');
          params.push(demographic);
        } else {
          clauses.push("c.department IN ('boys', 'girls', 'baby', 'kids')");
        }
      } else if (VALID_DEPTS.has(department)) {
        clauses.push('c.department = ?');
        params.push(department);
      }
      if (!includeInactive) {
        clauses.push('c.is_active = 1');
      }
      const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const curatedSub = includeNonCurated ? '' : 'AND COALESCE(p.is_curated, 1) = 1';
      const items = await adb.all(
        `
        SELECT c.*,
               (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL AND p.is_active = 1 ${curatedSub}) AS product_count
        FROM product_categories c
        ${whereSql}
        ORDER BY c.department ASC, c.sort_order ASC, c.name ASC
      `,
        params
      );
      res.json({ items: items.map((r) => ({ ...r, product_count: Number(r.product_count ?? 0) })) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/categories', authenticate, verifyCsrf, requirePermission('products.manage'), async (req, res, next) => {
    try {
      const data = categorySchema.parse(req.body);
      const dup = await adb.get('SELECT id FROM product_categories WHERE department = ? AND LOWER(name) = LOWER(?)', [
        data.department,
        data.name,
      ]);
      if (dup) {
        return res.status(409).json({ error: 'CONFLICT', message: `Category "${data.name}" already exists in ${DEPARTMENT_LABELS[data.department] || data.department}.` });
      }
      let slug = slugifyCategory(data.department, data.name);
      if (await adb.get('SELECT id FROM product_categories WHERE slug = ?', [slug])) {
        slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
      }
      const insertSql =
        adb.dialect === 'postgres'
          ? `INSERT INTO product_categories (department, name, slug, description, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`
          : `INSERT INTO product_categories (department, name, slug, description, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?)`;
      const info = await adb.run(insertSql, [data.department, data.name, slug, data.description, data.sort_order, data.is_active ? 1 : 0]);
      const category = await adb.get('SELECT * FROM product_categories WHERE id = ?', [Number(info.lastInsertRowid)]);
      await recordAudit(adb, {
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

  router.put('/categories/:id', authenticate, verifyCsrf, requirePermission('products.manage'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await adb.get('SELECT * FROM product_categories WHERE id = ?', [id]);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Category not found.' });
      const data = categorySchema.partial().parse(req.body);
      const nextDept = data.department || existing.department;
      const nextName = data.name || existing.name;
      const dup = await adb.get('SELECT id FROM product_categories WHERE department = ? AND LOWER(name) = LOWER(?) AND id != ?', [
        nextDept,
        nextName,
        id,
      ]);
      if (dup) return res.status(409).json({ error: 'CONFLICT', message: 'Another category with that name exists in this department.' });

      await adb.run(
        `
        UPDATE product_categories
        SET department = COALESCE(?, department),
            name = COALESCE(?, name),
            description = COALESCE(?, description),
            sort_order = COALESCE(?, sort_order),
            is_active = COALESCE(?, is_active)
        WHERE id = ?
      `,
        [
          data.department ?? null,
          data.name ?? null,
          data.description ?? null,
          data.sort_order ?? null,
          data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
          id,
        ]
      );
      const category = await adb.get('SELECT * FROM product_categories WHERE id = ?', [id]);
      return res.json({ category });
    } catch (err) {
      return next(err);
    }
  });

  async function sendFashionAttributes(req, res, next) {
    try {
      const department = String(req.query.department || '').trim().toLowerCase();
      const demographic = String(req.query.demographic || '').trim().toLowerCase();
      const categoryIdList = parseCategoryIdList(req.query.categoryId, req.query.categoryIds);
      const includeNonCurated = req.query.includeNonCurated === 'true';
      const clauses = ['p.deleted_at IS NULL', 'p.is_active = 1'];
      if (!includeNonCurated) clauses.push('COALESCE(p.is_curated, 1) = 1');
      const params = [];
      appendDeptFilter(clauses, params, department, demographic, 'p');
      if (categoryIdList.length === 1) {
        clauses.push('p.category_id = ?');
        params.push(categoryIdList[0]);
      } else if (categoryIdList.length > 1) {
        clauses.push(`p.category_id IN (${categoryIdList.map(() => '?').join(',')})`);
        params.push(...categoryIdList);
      }
      const whereSql = clauses.join(' AND ');

      const subcategories = (
        await adb.all(
          `
        SELECT DISTINCT COALESCE(NULLIF(TRIM(p.subcategory), ''), NULLIF(TRIM(p.dress_type), '')) AS value
        FROM products p
        WHERE ${whereSql} AND COALESCE(NULLIF(TRIM(p.subcategory), ''), NULLIF(TRIM(p.dress_type), '')) IS NOT NULL
        ORDER BY value ASC
      `,
          params
        )
      ).map((r) => r.value);

      const sizes = (
        await adb.all(
          `
        SELECT DISTINCT COALESCE(NULLIF(TRIM(p.size), ''), NULLIF(TRIM(p.dress_size), '')) AS value
        FROM products p
        WHERE ${whereSql} AND COALESCE(NULLIF(TRIM(p.size), ''), NULLIF(TRIM(p.dress_size), '')) IS NOT NULL
        ORDER BY value ASC
      `,
          params
        )
      ).map((r) => r.value);

      const colors = (
        await adb.all(
          `
        SELECT DISTINCT COALESCE(NULLIF(TRIM(p.color), ''), NULLIF(TRIM(p.dress_color), '')) AS value
        FROM products p
        WHERE ${whereSql} AND COALESCE(NULLIF(TRIM(p.color), ''), NULLIF(TRIM(p.dress_color), '')) IS NOT NULL
        ORDER BY value ASC
      `,
          params
        )
      ).map((r) => r.value);

      const brands = (
        await adb.all(
          `
        SELECT DISTINCT TRIM(p.brand) AS value
        FROM products p
        WHERE ${whereSql} AND p.brand IS NOT NULL AND TRIM(p.brand) != ''
        ORDER BY value ASC
      `,
          params
        )
      ).map((r) => r.value);

      const materials = (
        await adb.all(
          `
        SELECT DISTINCT COALESCE(NULLIF(TRIM(p.fabric), ''), NULLIF(TRIM(p.material), '')) AS value
        FROM products p
        WHERE ${whereSql} AND COALESCE(NULLIF(TRIM(p.fabric), ''), NULLIF(TRIM(p.material), '')) IS NOT NULL
        ORDER BY value ASC
      `,
          params
        )
      ).map((r) => r.value);

      const catDeptWhere = [];
      const catDeptParams = [];
      if (department === 'kids') {
        if (VALID_DEMOGRAPHICS.has(demographic)) {
          catDeptWhere.push('c.department = ?');
          catDeptParams.push(demographic);
        } else {
          catDeptWhere.push("c.department IN ('boys', 'girls', 'baby', 'kids')");
        }
      } else if (VALID_DEPTS.has(department)) {
        catDeptWhere.push('c.department = ?');
        catDeptParams.push(department);
      }
      const curatedSub = includeNonCurated ? '' : 'AND COALESCE(p.is_curated, 1) = 1';
      const categories = (
        await adb.all(
          `
        SELECT c.id, c.department, c.name, c.slug,
               (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL AND p.is_active = 1 ${curatedSub}) AS product_count
        FROM product_categories c
        WHERE c.is_active = 1 ${catDeptWhere.length ? `AND ${catDeptWhere.join(' AND ')}` : ''}
        ORDER BY c.department ASC, c.sort_order ASC, c.name ASC
      `,
          catDeptParams
        )
      ).map((r) => ({ ...r, product_count: Number(r.product_count ?? 0) }));

      const summaryWhere = clauses.join(' AND ');
      const summaryRow = await adb.get(
        `
        SELECT
          COUNT(*) AS totalStyles,
          COUNT(DISTINCT p.category_id) AS activeCategories,
          (SELECT COUNT(*) FROM product_variants pv JOIN products p ON p.id = pv.product_id WHERE ${summaryWhere}) AS totalVariants,
          (SELECT COUNT(DISTINCT t.product_id) FROM rfid_tags t JOIN products p ON p.id = t.product_id WHERE ${summaryWhere} AND t.status != 'retired') AS taggedProducts,
          (SELECT COUNT(*) FROM rfid_tags t JOIN products p ON p.id = t.product_id WHERE ${summaryWhere} AND t.status != 'retired') AS rfidTaggedGarments
        FROM products p
        WHERE ${summaryWhere}
      `,
        [...params, ...params, ...params, ...params]
      );

      const curatedDepts = await getCuratedDeptBreakdown(includeNonCurated);

      res.json({
        departments: [
          { value: 'men', label: "Men's Wear" },
          { value: 'women', label: "Women's Wear" },
          { value: 'kids', label: "Kids' Wear" },
        ],
        kidsDemographics: [
          { value: 'boys', label: 'Boys' },
          { value: 'girls', label: 'Girls' },
          { value: 'baby', label: 'Baby' },
        ],
        categories,
        subcategories,
        types: subcategories,
        sizes: VALID_DEPTS.has(department) ? getDepartmentSizes(VALID_DEMOGRAPHICS.has(demographic) ? demographic : department) : sizes,
        departmentSizes: DEPARTMENT_SIZES,
        colors,
        colorPalette: COLOUR_PALETTE,
        brands,
        materials,
        fabrics: materials,
        summary: {
          totalStyles: Number(summaryRow?.totalStyles ?? summaryRow?.totalstyles ?? 0),
          curatedTotal: Number(curatedDepts?.curatedTotal ?? curatedDepts?.curatedtotal ?? 0),
          menCount: Number(curatedDepts?.menCount ?? curatedDepts?.mencount ?? 0),
          womenCount: Number(curatedDepts?.womenCount ?? curatedDepts?.womencount ?? 0),
          kidsCount: Number(curatedDepts?.kidsCount ?? curatedDepts?.kidscount ?? 0),
          totalVariants: Number(summaryRow?.totalVariants ?? summaryRow?.totalvariants ?? 0),
          taggedProducts: Number(summaryRow?.taggedProducts ?? summaryRow?.taggedproducts ?? 0),
          rfidTaggedGarments: Number(summaryRow?.rfidTaggedGarments ?? summaryRow?.rfidtaggedgarments ?? 0),
          totalCategories: Number(summaryRow?.activeCategories ?? summaryRow?.activecategories ?? categories.length),
          availableColors: colors.length,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  // Fashion filter attribute options (plus legacy alias /dress-attributes)
  router.get('/attributes', authenticate, sendFashionAttributes);
  router.get('/dress-attributes', authenticate, sendFashionAttributes);

  // Curated Fashion Product Catalogue (3 Main Departments: Men's, Women's, Kids')
  router.get('/products', authenticate, requirePermission('products.view'), async (req, res, next) => {
    try {
      const storeId = getScopedStoreId(req);
      const search = String(req.query.search || '').trim();
      const department = String(req.query.department || '').trim().toLowerCase();
      const demographic = String(req.query.demographic || '').trim().toLowerCase();
      const categoryIdList = parseCategoryIdList(req.query.categoryId, req.query.categoryIds);
      const includeNonCurated = req.query.includeNonCurated === 'true';
      const subcategory = String(req.query.subcategory || req.query.dressType || '').trim();
      const size = String(req.query.size || req.query.dressSize || '').trim();
      const color = String(req.query.color || req.query.dressColor || '').trim();
      const brand = String(req.query.brand || '').trim();
      const fabric = String(req.query.fabric || req.query.material || '').trim();
      const minPrice = req.query.minPrice !== undefined && req.query.minPrice !== '' ? Number(req.query.minPrice) : null;
      const maxPrice = req.query.maxPrice !== undefined && req.query.maxPrice !== '' ? Number(req.query.maxPrice) : null;
      const rfidStatus = String(req.query.rfidStatus || '').trim().toLowerCase();
      const stockStatus = String(req.query.stockStatus || '').trim();
      const hasPagination = req.query.page !== undefined || req.query.pageSize !== undefined;
      const page = Math.max(1, Number(req.query.page || 1));
      const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 24)));

      const clauses = ['p.deleted_at IS NULL', 'p.is_active = 1'];
      if (!includeNonCurated) clauses.push('COALESCE(p.is_curated, 1) = 1');
      const params = [];

      if (storeId) {
        clauses.push('p.store_id = ?');
        params.push(storeId);
      }
      appendDeptFilter(clauses, params, department, demographic, 'p');
      if (categoryIdList.length === 1) {
        clauses.push('p.category_id = ?');
        params.push(categoryIdList[0]);
      } else if (categoryIdList.length > 1) {
        clauses.push(`p.category_id IN (${categoryIdList.map(() => '?').join(',')})`);
        params.push(...categoryIdList);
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
        clauses.push('LOWER(COALESCE(p.color, p.dress_color)) = LOWER(?)');
        params.push(color);
      }
      if (brand) {
        clauses.push('p.brand = ?');
        params.push(brand);
      }
      if (fabric) {
        clauses.push("COALESCE(NULLIF(TRIM(p.fabric), ''), TRIM(p.material)) = ?");
        params.push(fabric);
      }
      if (Number.isFinite(minPrice)) {
        clauses.push("COALESCE(NULLIF(p.selling_price_inr, 0), NULLIF(p.price_inr, 0), ROUND(p.unit_price * 84)) >= ?");
        params.push(minPrice);
      }
      if (Number.isFinite(maxPrice)) {
        clauses.push("COALESCE(NULLIF(p.selling_price_inr, 0), NULLIF(p.price_inr, 0), ROUND(p.unit_price * 84)) <= ?");
        params.push(maxPrice);
      }
      if (rfidStatus === 'assigned') {
        clauses.push("(EXISTS (SELECT 1 FROM rfid_tags t WHERE t.product_id = p.id AND t.status != 'retired') OR EXISTS (SELECT 1 FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned'))");
      } else if (rfidStatus === 'unassigned') {
        clauses.push("(NOT EXISTS (SELECT 1 FROM rfid_tags t WHERE t.product_id = p.id AND t.status != 'retired') AND NOT EXISTS (SELECT 1 FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned'))");
      } else if (rfidStatus === 'retired') {
        clauses.push("(EXISTS (SELECT 1 FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'retired') AND NOT EXISTS (SELECT 1 FROM hardware_rfid_uids h2 WHERE h2.product_id = p.id AND h2.status = 'assigned'))");
      }
      if (stockStatus) {
        clauses.push('p.stock_status = ?');
        params.push(stockStatus);
      }
      if (search) {
        const q = `%${search}%`;
        clauses.push(`(
          p.sku ${likeOp} ? OR p.product_code ${likeOp} ? OR p.name ${likeOp} ? OR p.subcategory ${likeOp} ? OR p.garment_type ${likeOp} ? OR p.style ${likeOp} ?
          OR p.barcode ${likeOp} ? OR p.dress_type ${likeOp} ? OR p.color ${likeOp} ? OR p.dress_color ${likeOp} ?
          OR p.brand ${likeOp} ? OR p.fabric ${likeOp} ? OR p.material ${likeOp} ? OR p.description ${likeOp} ? OR c.name ${likeOp} ?
          OR EXISTS (SELECT 1 FROM rfid_tags t WHERE t.product_id = p.id AND t.epc ${likeOp} ?)
          OR EXISTS (SELECT 1 FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned' AND h.uid ${likeOp} ?)
          OR EXISTS (SELECT 1 FROM product_variants pv WHERE pv.product_id = p.id AND (pv.sku ${likeOp} ? OR pv.variant_id ${likeOp} ?))
        )`);
        params.push(q, q, q, q, q, q, q, q, q, q, q, q, q, q, q, q, q, q, q);
      }

      const whereSql = clauses.join(' AND ');
      const baseSelect = `
        SELECT p.*,
               COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
               COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
               COALESCE(p.size, p.dress_size) AS size,
               COALESCE(p.color, p.dress_color) AS color,
               COALESCE(NULLIF(TRIM(p.fabric), ''), NULLIF(TRIM(p.material), ''), 'Cotton Blend') AS fabric_display,
               COALESCE(NULLIF(p.selling_price_inr, 0), NULLIF(p.price_inr, 0), ROUND(p.unit_price * 84)) AS effective_price_inr,
               c.name AS category_name, c.slug AS category_slug,
               s.name AS store_name, z.name AS default_zone_name,
               (SELECT ${aggEpc(', ')} FROM rfid_tags t WHERE t.product_id = p.id AND t.status != 'retired') AS tag_epcs,
               (SELECT COUNT(*) FROM rfid_tags t WHERE t.product_id = p.id AND t.status != 'retired') AS tag_count,
               (SELECT h.uid FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned' ORDER BY h.assigned_at DESC LIMIT 1) AS hardware_uid,
               (SELECT h.assigned_at FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned' ORDER BY h.assigned_at DESC LIMIT 1) AS hardware_uid_assigned_at,
               (SELECT h.last_scanned_at FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned' ORDER BY h.assigned_at DESC LIMIT 1) AS hardware_uid_last_scanned_at,
               CASE
                 WHEN EXISTS (SELECT 1 FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned') THEN 'Assigned'
                 WHEN EXISTS (SELECT 1 FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'retired') THEN 'Retired'
                 ELSE 'Unassigned'
               END AS hardware_uid_status,
               (SELECT COUNT(*) FROM product_variants pv WHERE pv.product_id = p.id) AS variant_count,
               (SELECT COALESCE(SUM(pv.store_stock_qty), 0) FROM product_variants pv WHERE pv.product_id = p.id) AS variant_stock_qty,
               CASE
                 WHEN COALESCE((SELECT COUNT(*) FROM product_variants pv WHERE pv.product_id = p.id), 0) > 0
                   THEN (SELECT COALESCE(SUM(pv.store_stock_qty), 0) FROM product_variants pv WHERE pv.product_id = p.id)
                 ELSE COALESCE(
                   (SELECT SUM(ir.quantity_on_hand) FROM inventory_records ir WHERE ir.product_id = p.id),
                   CASE WHEN p.stock_status = 'out_of_stock' THEN 0 WHEN p.stock_status = 'low_stock' THEN 3 ELSE 12 END
                 )
               END AS stock_qty,
               (SELECT COUNT(*) FROM interaction_sessions sess WHERE sess.product_id = p.id) AS total_sessions,
               ${round1("COALESCE((SELECT AVG(sess.duration_sec) FROM interaction_sessions sess WHERE sess.product_id = p.id), 0)")} AS avg_duration_sec
        FROM products p
        JOIN product_categories c ON c.id = p.category_id
        LEFT JOIN stores s ON s.id = p.store_id
        LEFT JOIN store_zones z ON z.id = p.default_zone_id
        WHERE ${whereSql}
        ORDER BY p.id DESC
      `;

      const summaryStats = await adb.get(
        `
        SELECT
          COUNT(*) AS totalStyles,
          COUNT(DISTINCT c.id) AS totalCategories,
          COUNT(DISTINCT COALESCE(p.color, p.dress_color)) AS availableColors,
          COALESCE(SUM((SELECT COUNT(*) FROM product_variants pv WHERE pv.product_id = p.id)), 0) AS totalVariants,
          COALESCE(SUM((SELECT COUNT(*) FROM rfid_tags t WHERE t.product_id = p.id AND t.status != 'retired')), 0) AS rfidTaggedGarments,
          COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM rfid_tags t WHERE t.product_id = p.id AND t.status != 'retired') THEN 1 ELSE 0 END), 0) AS taggedProducts
        FROM products p
        JOIN product_categories c ON c.id = p.category_id
        WHERE ${whereSql}
      `,
        params
      );

      const categoryCounts = (
        await adb.all(
          `
        SELECT c.id AS category_id, c.name AS category_name, c.slug AS category_slug, c.department, COUNT(*) AS count
        FROM products p
        JOIN product_categories c ON c.id = p.category_id
        WHERE ${whereSql}
        GROUP BY c.id, c.name, c.slug, c.department, c.sort_order
        ORDER BY c.sort_order ASC, count DESC, c.name ASC
      `,
          params
        )
      ).map((r) => ({ ...r, count: Number(r.count ?? 0) }));

      const curatedDepts = await getCuratedDeptBreakdown(includeNonCurated);
      const total = Number(summaryStats?.totalStyles ?? summaryStats?.totalstyles ?? 0);
      const rawItems = hasPagination
        ? await adb.all(`${baseSelect} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize])
        : await adb.all(baseSelect, params);

      const items = rawItems.map((row) => ({
        ...row,
        tag_count: Number(row.tag_count ?? 0),
        variant_count: Number(row.variant_count ?? 0),
        variant_stock_qty: Number(row.variant_stock_qty ?? 0),
        stock_qty: Number(row.stock_qty ?? 0),
        total_sessions: Number(row.total_sessions ?? 0),
        avg_duration_sec: Number(row.avg_duration_sec ?? 0),
        effective_price_inr: Number(row.effective_price_inr ?? 0),
        main_department: ['boys', 'girls', 'baby', 'kids'].includes(row.department) ? 'kids' : row.department,
        demographic: row.demographic_group || row.department,
      }));

      res.json({
        items,
        total,
        page: hasPagination ? page : 1,
        pageSize: hasPagination ? pageSize : total,
        totalPages: hasPagination ? Math.max(1, Math.ceil(total / pageSize)) : 1,
        summary: {
          totalStyles: total,
          curatedTotal: Number(curatedDepts?.curatedTotal ?? curatedDepts?.curatedtotal ?? 0),
          menCount: Number(curatedDepts?.menCount ?? curatedDepts?.mencount ?? 0),
          womenCount: Number(curatedDepts?.womenCount ?? curatedDepts?.womencount ?? 0),
          kidsCount: Number(curatedDepts?.kidsCount ?? curatedDepts?.kidscount ?? 0),
          totalVariants: Number(summaryStats?.totalVariants ?? summaryStats?.totalvariants ?? 0),
          rfidTaggedGarments: Number(summaryStats?.rfidTaggedGarments ?? summaryStats?.rfidtaggedgarments ?? 0),
          taggedProducts: Number(summaryStats?.taggedProducts ?? summaryStats?.taggedproducts ?? 0),
          totalCategories: Number(summaryStats?.totalCategories ?? summaryStats?.totalcategories ?? 0),
          availableColors: Number(summaryStats?.availableColors ?? summaryStats?.availablecolors ?? 0),
        },
        categoryCounts,
      });
    } catch (err) {
      next(err);
    }
  });

  // Bulk export fashion catalog CSV
  router.get('/products/export', authenticate, requirePermission('products.view'), async (req, res, next) => {
    try {
      const storeId = getScopedStoreId(req);
      const department = String(req.query.department || '').trim().toLowerCase();
      const clauses = ['p.deleted_at IS NULL'];
      const params = [];
      if (storeId) {
        clauses.push('p.store_id = ?');
        params.push(storeId);
      }
      if (VALID_DEPTS.has(department)) {
        clauses.push('p.department = ?');
        params.push(department);
      }
      const rows = await adb.all(
        `
        SELECT p.id, p.sku, p.name, p.department, c.name AS category, p.subcategory,
               p.brand, p.material, p.available_sizes, COALESCE(p.size, p.dress_size) AS size,
               COALESCE(p.color, p.dress_color) AS color, p.unit_price, p.stock_status,
               s.name AS store_name, p.image_url,
               (SELECT ${aggEpc(';')} FROM rfid_tags t WHERE t.product_id = p.id) AS tag_epcs
        FROM products p
        JOIN product_categories c ON c.id = p.category_id
        LEFT JOIN stores s ON s.id = p.store_id
        WHERE ${clauses.join(' AND ')}
        ORDER BY p.department ASC, c.sort_order ASC, p.name ASC
      `,
        params
      );

      const headers = ['id', 'sku', 'name', 'department', 'category', 'subcategory', 'brand', 'material', 'available_sizes', 'size', 'color', 'unit_price', 'stock_status', 'store_name', 'tag_epcs', 'image_url'];
      const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
      const csv = [
        headers.join(','),
        ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
      ].join('\r\n');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="fashion-catalog.csv"');
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  // Bulk import products via CSV or JSON array
  router.post('/products/import', authenticate, verifyCsrf, requirePermission('products.manage'), async (req, res, next) => {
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

      const stores = await adb.all('SELECT id, name, code FROM stores WHERE deleted_at IS NULL');
      const cats = await adb.all('SELECT id, department, name, slug FROM product_categories');
      let created = 0;
      let updated = 0;
      const errors = [];

      for (let idx = 0; idx < rows.length; idx += 1) {
        const raw = rows[idx];
        try {
          const rawDept = String(raw.department || 'women').trim().toLowerCase();
          const dept = VALID_DEPTS.has(rawDept)
            ? rawDept
            : (rawDept.startsWith('men') ? 'men' : rawDept.startsWith('boy') ? 'boys' : rawDept.startsWith('girl') ? 'girls' : (rawDept.startsWith('baby') || rawDept.includes('infant')) ? 'baby' : 'women');
          const catMatch = cats.find((c) =>
            (c.id === Number(raw.category_id)) ||
            (c.department === dept && (c.name.toLowerCase() === String(raw.category || '').toLowerCase() || c.slug === String(raw.category_slug || '').toLowerCase()))
          ) || (await getDefaultCategory(dept));
          const storeMatch = stores.find((s) => s.id === Number(raw.store_id) || s.name === raw.store_name || s.code === raw.store_code);
          const sku = String(raw.sku || '').trim();
          const name = String(raw.name || '').trim();
          if (!sku || !name) throw new Error('SKU and product name are required');

          const existing = await adb.get('SELECT id FROM products WHERE sku = ?', [sku]);
          const deptSizes = getDepartmentSizes(dept);
          const sub = String(raw.subcategory || raw.dress_type || catMatch.name).trim();
          const sizeVal = String(raw.size || raw.dress_size || deptSizes[2] || 'M').trim();
          const colorVal = normalizeColourName(raw.color || raw.dress_color || 'Navy');
          const priceVal = Number(raw.unit_price || 0) || 0;
          const fabricVal = String(raw.fabric || raw.material || '').trim();
          const stockVal = ['in_stock', 'low_stock', 'out_of_stock', 'discontinued'].includes(raw.stock_status) ? raw.stock_status : 'in_stock';

          if (existing) {
            await adb.run(
              `
              UPDATE products
              SET name = ?, department = ?, category_id = ?, subcategory = ?, brand = COALESCE(NULLIF(?, ''), brand),
                  material = COALESCE(NULLIF(?, ''), material), fabric = COALESCE(NULLIF(?, ''), fabric),
                  size = ?, color = ?, dress_type = ?, dress_size = ?, dress_color = ?,
                  unit_price = ?, stock_status = ?, updated_at = ?
              WHERE id = ?
            `,
              [name, dept, catMatch.id, sub, raw.brand || '', fabricVal, fabricVal, sizeVal, colorVal, sub, sizeVal, colorVal, priceVal, stockVal, new Date().toISOString(), existing.id]
            );
            updated += 1;
          } else {
            await adb.run(
              `
              INSERT INTO products (
                sku, name, department, category_id, store_id, subcategory, brand, material, fabric, available_sizes,
                size, color, dress_type, dress_size, dress_color, unit_price, stock_status, description, is_active
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
            `,
              [
                sku, name, dept, catMatch.id, storeMatch?.id ?? null, sub,
                raw.brand || 'StyleHub Studio', fabricVal, fabricVal, raw.available_sizes || deptSizes.join(', '),
                sizeVal, colorVal, sub, sizeVal, colorVal, priceVal, stockVal, raw.description || '',
              ]
            );
            created += 1;
          }
        } catch (err) {
          errors.push({ row: idx + 1, sku: raw.sku || '', error: err.message });
        }
      }

      return res.json({ created, updated, errors });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/products/:id', authenticate, requirePermission('products.view'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const product = await adb.get(
        `
        SELECT p.*,
               COALESCE(NULLIF(p.department, ''), c.department, 'women') AS department,
               COALESCE(NULLIF(p.subcategory, ''), p.dress_type, c.name) AS subcategory,
               COALESCE(p.size, p.dress_size) AS size,
               COALESCE(p.color, p.dress_color) AS color,
               COALESCE(NULLIF(TRIM(p.fabric), ''), NULLIF(TRIM(p.material), ''), 'Cotton Blend') AS fabric_display,
               COALESCE(NULLIF(p.selling_price_inr, 0), NULLIF(p.price_inr, 0), ROUND(p.unit_price * 84)) AS effective_price_inr,
               c.name AS category_name, c.slug AS category_slug,
               s.name AS store_name, z.name AS default_zone_name,
               (SELECT h.uid FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned' ORDER BY h.assigned_at DESC LIMIT 1) AS hardware_uid,
               (SELECT h.assigned_at FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned' ORDER BY h.assigned_at DESC LIMIT 1) AS hardware_uid_assigned_at,
               (SELECT h.last_scanned_at FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned' ORDER BY h.assigned_at DESC LIMIT 1) AS hardware_uid_last_scanned_at,
               CASE
                 WHEN EXISTS (SELECT 1 FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned') THEN 'Assigned'
                 WHEN EXISTS (SELECT 1 FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'retired') THEN 'Retired'
                 ELSE 'Unassigned'
               END AS hardware_uid_status,
               (SELECT h.reader_device_id FROM hardware_rfid_uids h WHERE h.product_id = p.id AND h.status = 'assigned' ORDER BY h.assigned_at DESC LIMIT 1) AS hardware_uid_device_id,
               CASE
                 WHEN COALESCE((SELECT COUNT(*) FROM product_variants pv WHERE pv.product_id = p.id), 0) > 0
                   THEN (SELECT COALESCE(SUM(pv.store_stock_qty), 0) FROM product_variants pv WHERE pv.product_id = p.id)
                 ELSE COALESCE(
                   (SELECT SUM(ir.quantity_on_hand) FROM inventory_records ir WHERE ir.product_id = p.id),
                   CASE WHEN p.stock_status = 'out_of_stock' THEN 0 WHEN p.stock_status = 'low_stock' THEN 3 ELSE 12 END
                 )
               END AS stock_qty
        FROM products p
        JOIN product_categories c ON c.id = p.category_id
        LEFT JOIN stores s ON s.id = p.store_id
        LEFT JOIN store_zones z ON z.id = p.default_zone_id
        WHERE p.id = ? AND p.deleted_at IS NULL
      `,
        [id]
      );
      if (!product) return res.status(404).json({ error: 'NOT_FOUND', message: 'Product not found.' });

      const tags = await adb.all(
        `
        SELECT t.*, z.name AS zone_name
        FROM rfid_tags t
        LEFT JOIN store_zones z ON z.id = t.zone_id
        WHERE t.product_id = ? AND t.status != 'retired'
        ORDER BY t.id ASC
      `,
        [id]
      );
      const variants = (
        await adb.all(
          `
        SELECT pv.*,
               (SELECT ${aggEpc(', ')} FROM rfid_tags t WHERE t.variant_id = pv.id AND t.status != 'retired') AS tag_epcs,
               (SELECT COUNT(*) FROM rfid_tags t WHERE t.variant_id = pv.id AND t.status != 'retired') AS tag_count
        FROM product_variants pv
        WHERE pv.product_id = ?
        ORDER BY pv.id ASC
      `,
          [id]
        )
      ).map((v) => ({ ...v, tag_count: Number(v.tag_count ?? 0) }));
      const recentSessions = await adb.all(
        `
        SELECT s.id, s.session_code, s.classification, s.duration_sec, s.detection_count,
               s.first_detected_at, s.last_detected_at, s.data_source, z.name AS zone_name
        FROM interaction_sessions s
        LEFT JOIN store_zones z ON z.id = s.store_zone_id
        WHERE s.product_id = ?
        ORDER BY s.first_detected_at DESC
        LIMIT 10
      `,
        [id]
      );
      const history = (
        await adb.all(
          `
        SELECT substr(first_detected_at, 1, 10) AS date, COUNT(*) AS sessions, ${round1('AVG(duration_sec)')} AS avg_duration_sec
        FROM interaction_sessions
        WHERE product_id = ?
        GROUP BY substr(first_detected_at, 1, 10)
        ORDER BY date ASC
      `,
          [id]
        )
      ).map((r) => ({ ...r, sessions: Number(r.sessions ?? 0), avg_duration_sec: Number(r.avg_duration_sec ?? 0) }));

      const byZone = (
        await adb.all(
          `
        SELECT z.name AS zone_name, COUNT(*) AS sessions, ${round1('AVG(s.duration_sec)')} AS avg_duration_sec
        FROM interaction_sessions s
        JOIN store_zones z ON z.id = s.store_zone_id
        WHERE s.product_id = ?
        GROUP BY z.id, z.name
        ORDER BY sessions DESC
      `,
          [id]
        )
      ).map((r) => ({ ...r, sessions: Number(r.sessions ?? 0), avg_duration_sec: Number(r.avg_duration_sec ?? 0) }));

      const hourExpr =
        adb.dialect === 'postgres'
          ? 'EXTRACT(HOUR FROM first_detected_at::timestamptz)::int'
          : "CAST(strftime('%H', first_detected_at) AS INTEGER)";
      const rawHourly = await adb.all(
        `
        SELECT ${hourExpr} AS hour_utc, COUNT(*) AS sessions
        FROM interaction_sessions
        WHERE product_id = ?
        GROUP BY hour_utc
        ORDER BY hour_utc ASC
      `,
        [id]
      );
      const hourMap = new Map(rawHourly.map((h) => [Number(h.hour_utc), Number(h.sessions ?? 0)]));
      const hourly = Array.from({ length: 24 }, (_, hr) => ({
        hour: hr,
        label: `${String(hr).padStart(2, '0')}:00`,
        sessions: hourMap.get(hr) || 0,
      }));

      const rawSummary = await adb.get(
        `
        SELECT COUNT(*) AS total_sessions,
               COALESCE(SUM(detection_count), 0) AS total_detections,
               ${round1('COALESCE(AVG(duration_sec), 0)')} AS avg_duration_sec,
               COALESCE(MAX(duration_sec), 0) AS max_duration_sec
        FROM interaction_sessions
        WHERE product_id = ?
      `,
        [id]
      );
      const summary = {
        total_sessions: Number(rawSummary?.total_sessions ?? 0),
        total_detections: Number(rawSummary?.total_detections ?? 0),
        avg_duration_sec: Number(rawSummary?.avg_duration_sec ?? 0),
        max_duration_sec: Number(rawSummary?.max_duration_sec ?? 0),
      };

      return res.json({
        product: {
          ...product,
          stock_qty: Number(product.stock_qty ?? 0),
          effective_price_inr: Number(product.effective_price_inr ?? 0),
        },
        variants,
        tags,
        recentSessions,
        history,
        byZone,
        hourly,
        summary,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/products', authenticate, verifyCsrf, requirePermission('products.manage'), async (req, res, next) => {
    try {
      const data = productSchema.parse(req.body);
      const dup = await adb.get('SELECT id FROM products WHERE sku = ?', [data.sku]);
      if (dup) return res.status(409).json({ error: 'CONFLICT', message: 'Product SKU already exists.' });

      const resolved = await resolveProductFields(data);
      const epc = data.tag_epc ? data.tag_epc.trim().toUpperCase() : '';
      if (epc) {
        const assignedTag = await adb.get(
          `
          SELECT t.id, t.product_id, p.name AS product_name
          FROM rfid_tags t
          LEFT JOIN products p ON p.id = t.product_id AND p.deleted_at IS NULL
          WHERE t.epc = ?
        `,
          [epc]
        );
        if (assignedTag?.product_id && assignedTag.product_name) {
          return res.status(409).json({
            error: 'CONFLICT',
            message: `RFID tag EPC ${epc} is already assigned to "${assignedTag.product_name}".`,
          });
        }
      }

      const targetStoreId = data.store_id ?? (await getDefaultStoreId());
      const sellingInr = data.selling_price_inr ?? data.price_inr ?? (data.currency === 'USD' ? Math.round(Number(data.unit_price || 0) * 84) : Number(data.unit_price || 0));
      const mrpInr = data.mrp_inr ?? (sellingInr > 0 ? Math.ceil((sellingInr * 1.15) / 10) * 10 : 0);
      const insertSql = `
        INSERT INTO products (
          sku, name, department, demographic_group, is_curated, category_id, store_id, default_zone_id,
          subcategory, garment_type, style, pattern, barcode, brand, material, fabric, available_sizes, size, color,
          dress_type, dress_size, dress_color,
          unit_price, price_inr, mrp_inr, selling_price_inr, currency, stock_status, image_url, description, is_active
        )
        VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ${adb.dialect === 'postgres' ? 'RETURNING id' : ''}
      `;
      const info = await adb.run(insertSql, [
        data.sku,
        data.name,
        resolved.department,
        data.demographic_group || resolved.department,
        resolved.categoryId,
        targetStoreId,
        data.default_zone_id ?? null,
        resolved.subcategory,
        resolved.garmentType,
        resolved.style,
        resolved.pattern,
        resolved.barcode || `890${Date.now().toString().slice(-10)}`,
        resolved.brand,
        resolved.material,
        resolved.material,
        resolved.availableSizes,
        resolved.size,
        resolved.color,
        resolved.subcategory,
        resolved.size,
        resolved.color,
        data.unit_price,
        sellingInr,
        mrpInr,
        sellingInr,
        data.currency,
        data.stock_status,
        data.image_url || null,
        data.description,
        data.is_active ? 1 : 0,
      ]);
      const id = Number(info.lastInsertRowid);

      if (epc) {
        const existingTag = await adb.get('SELECT id FROM rfid_tags WHERE epc = ?', [epc]);
        if (existingTag) {
          await adb.run(`UPDATE rfid_tags SET product_id = ?, store_id = ?, status = 'assigned' WHERE id = ?`, [
            id,
            targetStoreId,
            existingTag.id,
          ]);
        } else {
          await adb.run(`INSERT INTO rfid_tags (epc, product_id, store_id, status, notes) VALUES (?, ?, ?, 'assigned', ?)`, [
            epc,
            id,
            targetStoreId,
            `${data.name} (${resolved.size})`,
          ]);
        }
      }

      await recordAudit(adb, {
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
      return res.status(201).json({ product: await adb.get('SELECT * FROM products WHERE id = ?', [id]) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/products/:id', authenticate, verifyCsrf, requirePermission('products.manage'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await adb.get(`SELECT * FROM products WHERE id = ? AND deleted_at IS NULL`, [id]);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Product not found.' });

      const data = productSchema.partial().parse(req.body);
      const resolved = await resolveProductFields(data, existing);
      const epc = data.tag_epc ? data.tag_epc.trim().toUpperCase() : '';
      if (epc) {
        const assignedTag = await adb.get(
          `
          SELECT t.id, t.product_id, p.name AS product_name
          FROM rfid_tags t
          LEFT JOIN products p ON p.id = t.product_id AND p.deleted_at IS NULL
          WHERE t.epc = ?
        `,
          [epc]
        );
        if (assignedTag?.product_id && assignedTag.product_id !== id && assignedTag.product_name) {
          return res.status(409).json({
            error: 'CONFLICT',
            message: `RFID tag EPC ${epc} is already assigned to "${assignedTag.product_name}".`,
          });
        }
      }

      await adb.run(
        `
        UPDATE products
        SET name = COALESCE(?, name),
            department = ?,
            category_id = ?,
            store_id = ?,
            default_zone_id = ?,
            subcategory = ?,
            garment_type = ?,
            style = ?,
            pattern = ?,
            barcode = COALESCE(?, barcode),
            brand = ?,
            material = ?,
            fabric = ?,
            available_sizes = ?,
            size = ?,
            color = ?,
            dress_type = ?,
            dress_size = ?,
            dress_color = ?,
            unit_price = COALESCE(?, unit_price),
            selling_price_inr = COALESCE(?, selling_price_inr),
            price_inr = COALESCE(?, price_inr),
            mrp_inr = COALESCE(?, mrp_inr),
            stock_status = COALESCE(?, stock_status),
            image_url = ?,
            description = COALESCE(?, description),
            is_active = COALESCE(?, is_active),
            updated_at = ?
        WHERE id = ?
      `,
        [
          data.name ?? null,
          resolved.department,
          resolved.categoryId,
          data.store_id !== undefined ? data.store_id : existing.store_id,
          data.default_zone_id !== undefined ? data.default_zone_id : existing.default_zone_id,
          resolved.subcategory,
          resolved.garmentType,
          resolved.style,
          resolved.pattern,
          resolved.barcode,
          resolved.brand,
          resolved.material,
          resolved.material,
          resolved.availableSizes,
          resolved.size,
          resolved.color,
          resolved.subcategory,
          resolved.size,
          resolved.color,
          data.unit_price ?? null,
          data.selling_price_inr ?? data.price_inr ?? (data.unit_price !== undefined ? Number(data.unit_price) : null),
          data.selling_price_inr ?? data.price_inr ?? (data.unit_price !== undefined ? Number(data.unit_price) : null),
          data.mrp_inr ?? null,
          data.stock_status ?? null,
          data.image_url !== undefined ? data.image_url : existing.image_url,
          data.description ?? null,
          data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
          new Date().toISOString(),
          id,
        ]
      );

      if (epc) {
        const existingTag = await adb.get('SELECT id FROM rfid_tags WHERE epc = ?', [epc]);
        if (existingTag) {
          await adb.run(`UPDATE rfid_tags SET product_id = ?, store_id = ?, status = 'assigned' WHERE id = ?`, [
            id,
            data.store_id ?? existing.store_id ?? null,
            existingTag.id,
          ]);
        } else {
          await adb.run(`INSERT INTO rfid_tags (epc, product_id, store_id, status, notes) VALUES (?, ?, ?, 'assigned', ?)`, [
            epc,
            id,
            data.store_id ?? existing.store_id ?? null,
            `${data.name || existing.name} (${resolved.size})`,
          ]);
        }
      }

      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'product.updated',
        resourceType: 'product',
        resourceId: id,
        ipAddress: req.ip,
        metadata: data,
      });

      return res.json({ product: await adb.get('SELECT * FROM products WHERE id = ?', [id]) });
    } catch (err) {
      return next(err);
    }
  });

  function isSupportedImageSignature(buf) {
    try {
      if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
      const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      const isWebp =
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP';
      return isPng || isJpeg || isWebp;
    } catch {
      return false;
    }
  }

  router.post('/products/:id/image', authenticate, verifyCsrf, requirePermission('products.manage'), upload.single('image'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const product = await adb.get('SELECT id FROM products WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!product) return res.status(404).json({ error: 'NOT_FOUND', message: 'Product not found.' });
      if (!req.file) return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Image file is required.' });
      if (!isSupportedImageSignature(req.file.buffer)) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Uploaded file signature is not a valid PNG, JPEG, or WEBP image.' });
      }

      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const safeExt = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ? ext : '.png';
      const safeFilename = `dress_${crypto.randomBytes(10).toString('hex')}${safeExt}`;
      let imageUrl;

      if (storageService && (storageService.isConfigured() || config.isProduction)) {
        const objectPath = `products/${id}/${safeFilename}`;
        await storageService.uploadObject({
          bucket: productImagesBucket,
          objectPath,
          buffer: req.file.buffer,
          contentType: req.file.mimetype,
        });
        imageUrl = `/api/catalog/media/product-images/${objectPath}`;
      } else {
        fs.mkdirSync(config.uploadDir, { recursive: true });
        fs.writeFileSync(path.join(config.uploadDir, safeFilename), req.file.buffer);
        imageUrl = `/uploads/${safeFilename}`;
      }

      await adb.run(`UPDATE products SET image_url = ?, updated_at = ? WHERE id = ?`, [imageUrl, new Date().toISOString(), id]);
      return res.json({ imageUrl });
    } catch (err) {
      return next(err);
    }
  });

  // Backend-proxied access for private product-images bucket
  router.get(/^\/media\/product-images\/(.+)$/, authenticate, requirePermission('products.view'), async (req, res, next) => {
    try {
      const objectPath = String(req.params[0] || '').replace(/^\/+/, '');
      if (!objectPath || objectPath.includes('..') || !storageService) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Image not found.' });
      }
      const downloaded = await storageService.downloadObject({
        bucket: productImagesBucket,
        objectPath,
      });
      res.setHeader('Content-Type', downloaded.contentType || 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      return res.send(downloaded.buffer);
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/products/:id', authenticate, verifyCsrf, requirePermission('products.manage'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await adb.get('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Product not found.' });
      await adb.run(`UPDATE products SET is_active = 0, deleted_at = ? WHERE id = ?`, [new Date().toISOString(), id]);
      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'product.archived',
        resourceType: 'product',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { sku: existing.sku },
      });
      return res.json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  // Stores CRUD
  router.get('/stores', authenticate, requirePermission('stores.view'), async (req, res, next) => {
    try {
      const scopedId = getScopedStoreId(req);
      const items = (
        await adb.all(
          `
        SELECT s.*,
               (SELECT COUNT(*) FROM store_zones z WHERE z.store_id = s.id AND z.deleted_at IS NULL) AS zone_count,
               (SELECT COUNT(*) FROM rfid_readers r WHERE r.store_id = s.id AND r.deleted_at IS NULL) AS reader_count,
               (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id AND p.deleted_at IS NULL AND p.is_active = 1) AS product_count
        FROM stores s
        WHERE s.deleted_at IS NULL ${scopedId ? 'AND s.id = ?' : ''}
        ORDER BY s.id ASC
      `,
          scopedId ? [scopedId] : []
        )
      ).map((s) => ({
        ...s,
        zone_count: Number(s.zone_count ?? 0),
        reader_count: Number(s.reader_count ?? 0),
        product_count: Number(s.product_count ?? 0),
      }));
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post('/stores', authenticate, verifyCsrf, requirePermission('stores.manage'), async (req, res, next) => {
    try {
      const data = storeSchema.parse(req.body);
      const dup = await adb.get('SELECT id FROM stores WHERE code = ?', [data.code]);
      if (dup) return res.status(409).json({ error: 'CONFLICT', message: 'Store code already exists.' });
      const insertSql = `
        INSERT INTO stores (code, name, address, city, country, timezone, floor_area_sqm, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ${adb.dialect === 'postgres' ? 'RETURNING id' : ''}
      `;
      const info = await adb.run(insertSql, [
        data.code,
        data.name,
        data.address,
        data.city,
        data.country,
        data.timezone,
        data.floor_area_sqm ?? null,
        data.is_active ? 1 : 0,
      ]);
      const id = Number(info.lastInsertRowid);
      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'store.created',
        resourceType: 'store',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { code: data.code, name: data.name },
      });
      return res.status(201).json({ store: await adb.get('SELECT * FROM stores WHERE id = ?', [id]) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/stores/:id', authenticate, verifyCsrf, requirePermission('stores.manage'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await adb.get('SELECT * FROM stores WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Store not found.' });
      const data = storeSchema.partial().parse(req.body);
      await adb.run(
        `
        UPDATE stores
        SET name = COALESCE(?, name),
            address = COALESCE(?, address),
            city = COALESCE(?, city),
            country = COALESCE(?, country),
            timezone = COALESCE(?, timezone),
            floor_area_sqm = ?,
            is_active = COALESCE(?, is_active),
            updated_at = ?
        WHERE id = ?
      `,
        [
          data.name ?? null,
          data.address ?? null,
          data.city ?? null,
          data.country ?? null,
          data.timezone ?? null,
          data.floor_area_sqm !== undefined ? data.floor_area_sqm : existing.floor_area_sqm,
          data.is_active !== undefined ? (data.is_active ? 1 : 0) : null,
          new Date().toISOString(),
          id,
        ]
      );
      return res.json({ store: await adb.get('SELECT * FROM stores WHERE id = ?', [id]) });
    } catch (err) {
      return next(err);
    }
  });

  // Zones CRUD
  router.get('/zones', authenticate, requirePermission('stores.view'), async (req, res, next) => {
    try {
      const scopedId = getScopedStoreId(req);
      const items = await adb.all(
        `
        SELECT z.*, s.name AS store_name
        FROM store_zones z
        JOIN stores s ON s.id = z.store_id
        WHERE z.deleted_at IS NULL ${scopedId ? 'AND z.store_id = ?' : ''}
        ORDER BY z.store_id ASC, z.id ASC
      `,
        scopedId ? [scopedId] : []
      );
      res.json({ items });
    } catch (err) {
      next(err);
    }
  });

  router.post('/zones', authenticate, verifyCsrf, requirePermission('stores.manage'), async (req, res, next) => {
    try {
      const data = zoneSchema.parse(req.body);
      const targetStoreId = data.store_id ?? (await getDefaultStoreId());
      const insertSql = `
        INSERT INTO store_zones (store_id, code, name, zone_type, floor_level, layout_x, layout_y, layout_w, layout_h, is_illustrative_layout, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ${adb.dialect === 'postgres' ? 'RETURNING id' : ''}
      `;
      const info = await adb.run(insertSql, [
        targetStoreId,
        data.code,
        data.name,
        data.zone_type,
        data.floor_level,
        data.layout_x,
        data.layout_y,
        data.layout_w,
        data.layout_h,
        data.is_illustrative_layout ? 1 : 0,
        data.description,
      ]);
      const id = Number(info.lastInsertRowid);
      await recordAudit(adb, {
        actorUserId: req.auth.user.id,
        actorEmail: req.auth.user.email,
        action: 'zone.created',
        resourceType: 'store_zone',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { code: data.code, store_id: targetStoreId },
      });
      return res.status(201).json({ zone: await adb.get('SELECT * FROM store_zones WHERE id = ?', [id]) });
    } catch (err) {
      return next(err);
    }
  });

  router.put('/zones/:id', authenticate, verifyCsrf, requirePermission('stores.manage'), async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const existing = await adb.get('SELECT * FROM store_zones WHERE id = ? AND deleted_at IS NULL', [id]);
      if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Zone not found.' });
      const data = zoneSchema.partial().parse(req.body);
      await adb.run(
        `
        UPDATE store_zones
        SET name = COALESCE(?, name),
            zone_type = COALESCE(?, zone_type),
            layout_x = COALESCE(?, layout_x),
            layout_y = COALESCE(?, layout_y),
            layout_w = COALESCE(?, layout_w),
            layout_h = COALESCE(?, layout_h),
            description = COALESCE(?, description),
            updated_at = ?
        WHERE id = ?
      `,
        [
          data.name ?? null,
          data.zone_type ?? null,
          data.layout_x ?? null,
          data.layout_y ?? null,
          data.layout_w ?? null,
          data.layout_h ?? null,
          data.description ?? null,
          new Date().toISOString(),
          id,
        ]
      );
      return res.json({ zone: await adb.get('SELECT * FROM store_zones WHERE id = ?', [id]) });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

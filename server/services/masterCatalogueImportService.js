import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from './auditService.js';

function cellScalar(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  if (rawVal instanceof Date) return rawVal.toISOString();
  if (typeof rawVal === 'object') {
    if ('result' in rawVal) return rawVal.result === null || rawVal.result === undefined ? '' : String(rawVal.result).trim();
    if ('richText' in rawVal && Array.isArray(rawVal.richText)) {
      return rawVal.richText.map((r) => r.text || '').join('').trim();
    }
    if ('text' in rawVal) return String(rawVal.text || '').trim();
    return '';
  }
  return String(rawVal).trim();
}

function normalizeDepartment(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'men' || s === 'mens' || s === "men's") return 'men';
  if (s === 'women' || s === 'womens' || s === "women's") return 'women';
  if (s === 'boys' || s === 'boy') return 'boys';
  if (s === 'girls' || s === 'girl') return 'girls';
  if (s === 'baby' || s === 'infant') return 'baby';
  return null;
}

function slugify(val) {
  return String(val || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'category';
}

function readSheetObjects(workbook, preferredNames) {
  const ws = preferredNames.map((n) => workbook.getWorksheet(n)).find(Boolean);
  if (!ws) {
    throw new Error(`Required worksheet not found (expected one of: ${preferredNames.join(', ')})`);
  }
  const headerRow = ws.getRow(1);
  const headers = [];
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[colNumber] = cellScalar(cell.value);
  });

  const rows = [];
  for (let r = 2; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const obj = {};
    let hasValue = false;
    for (let c = 1; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      const val = cellScalar(row.getCell(c).value);
      if (val !== '') hasValue = true;
      obj[key] = val;
    }
    if (hasValue) rows.push(obj);
  }
  return { sheetName: ws.name, rows };
}

export async function importStyleHubMasterCatalogue(db, filePath, { user = null, ipAddress = null } = {}) {
  const resolvedPath = path.resolve(filePath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Excel workbook not found: ${resolvedPath}`);
  }
  const stat = fs.statSync(resolvedPath);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(resolvedPath);

  const productSheet = readSheetObjects(workbook, ['Product_Master', 'Product_Catalogue']);
  const variantSheet = readSheetObjects(workbook, ['Variant_Master', 'Variant_SKUs']);
  const epcSheet = readSheetObjects(workbook, ['EPC_Inventory', 'RFID_EPC_Map']);

  // Pre-group Variant_Master by Product_ID so parent products receive accurate sizes/stock rollups
  const variantsByProductId = new Map();
  for (const v of variantSheet.rows) {
    const pid = String(v.Product_ID || '').trim();
    if (!pid) continue;
    if (!variantsByProductId.has(pid)) variantsByProductId.set(pid, []);
    variantsByProductId.get(pid).push(v);
  }

  const adb = ensureAsyncDb(db);
  const nowIso = new Date().toISOString();

  const result = await adb.transaction(async (tx) => {
    const retId = tx.dialect === 'postgres' ? ' RETURNING id' : '';
    const store = await tx.get('SELECT id, code, name FROM stores WHERE deleted_at IS NULL ORDER BY id ASC LIMIT 1');
    if (!store) {
      throw new Error('No active store found in database.');
    }

    const zoneRows = await tx.all('SELECT id, code, name FROM store_zones WHERE store_id = ? AND deleted_at IS NULL', [store.id]);
    const zoneByCode = Object.fromEntries(zoneRows.map((z) => [String(z.code).toUpperCase(), z.id]));
    const deptZoneCode = {
      men: 'Z01',
      women: 'Z02',
      boys: 'Z07',
      girls: 'Z08',
      baby: 'Z09',
    };

    const resolveZoneId = (zoneLabel, dept) => {
      const label = String(zoneLabel || '').trim().toLowerCase();
      if (label.includes('smart mirror')) return zoneByCode.Z10 ?? zoneByCode.Z04 ?? null;
      if (label.includes('fitting')) return zoneByCode.Z04 ?? zoneByCode.Z03 ?? null;
      if (label.includes('backroom') || label.includes('stock')) return zoneByCode.Z11 ?? zoneByCode.Z02 ?? null;
      const code = deptZoneCode[dept] || 'Z02';
      return zoneByCode[code] ?? zoneRows[0]?.id ?? null;
    };

    const batchCode = `SH-PH-A-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const totalRows = productSheet.rows.length + variantSheet.rows.length + epcSheet.rows.length;
    const batchInfo = await tx.run(
      `
      INSERT INTO dataset_imports (
        batch_code, dataset_key, worksheet_name, file_name, file_format, file_size_bytes,
        import_mode, status, total_rows, inserted_rows, updated_rows, rejected_rows,
        imported_by, imported_by_email
      ) VALUES (?, 'stylehub_master_catalogue', ?, ?, 'xlsx', ?, 'upsert', 'committed', ?, 0, 0, 0, ?, ?)${retId}
    `,
      [
        batchCode,
        `${productSheet.sheetName},${variantSheet.sheetName},${epcSheet.sheetName}`,
        path.basename(resolvedPath),
        stat.size,
        totalRows,
        user?.id ?? null,
        user?.email ?? 'cli-importer',
      ]
    );
    const batchId = Number(batchInfo.lastInsertRowid);

    const ensureCategory = async (dept, catName) => {
      const cleanName = String(catName || 'Apparel').trim();
      const existing = await tx.get('SELECT id FROM product_categories WHERE department = ? AND LOWER(name) = LOWER(?)', [
        dept,
        cleanName,
      ]);
      if (existing) return existing.id;
      let slug = `${dept}-${slugify(cleanName)}`;
      if (await tx.get('SELECT id FROM product_categories WHERE slug = ?', [slug])) {
        slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
      }
      const info = await tx.run(
        `
        INSERT INTO product_categories (department, name, slug, description, sort_order, is_active)
        VALUES (?, ?, ?, ?, 60, 1)${retId}
      `,
        [dept, cleanName, slug, `${cleanName} (${dept}) imported from StyleHub Master Catalogue`]
      );
      return Number(info.lastInsertRowid);
    };

    const stats = {
      batchCode,
      storeId: store.id,
      storeName: store.name,
      productsInserted: 0,
      productsUpdated: 0,
      variantsInserted: 0,
      variantsUpdated: 0,
      epcsInserted: 0,
      epcsUpdated: 0,
      inventoryUpserted: 0,
    };

    const productIdMap = new Map();

    // 1. Import Product_Master (125 parent products)
    const insertProductSql = `
      INSERT INTO products (
        product_code, sku, name, category_id, store_id, default_zone_id,
        unit_price, price_inr, mrp_inr, selling_price_inr, currency, description,
        department, age_group, subcategory, brand, region, market, material, fabric,
        pattern, season_tag, available_sizes, size, color, occasion, stock_status,
        style, garment_type, is_active, is_baseline, source_dataset, data_source, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?, ?, 'StyleHub', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 'stylehub_master', 'imported', ?)${retId}
    `;
    const updateProductSql = `
      UPDATE products
      SET product_code = ?, name = ?, category_id = ?, store_id = ?, default_zone_id = ?,
          unit_price = ?, price_inr = ?, mrp_inr = ?, selling_price_inr = ?, currency = 'INR',
          description = ?, department = ?, age_group = ?, subcategory = ?, brand = 'StyleHub',
          region = ?, market = ?, material = ?, fabric = ?, pattern = ?, season_tag = ?,
          available_sizes = ?, size = ?, color = ?, occasion = ?, stock_status = ?,
          style = ?, garment_type = ?, is_active = 1, deleted_at = NULL,
          is_baseline = 0, source_dataset = 'stylehub_master', data_source = 'imported',
          import_batch_id = ?, updated_at = ?
      WHERE id = ?
    `;

    const upsertInventorySql = `
      INSERT INTO inventory_records (
        inventory_code, product_id, store_id, zone_id, quantity_on_hand, reserved_qty,
        reorder_level, stock_status, last_counted_at, data_source, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, 0, 10, ?, ?, 'imported', ?)
      ON CONFLICT(product_id, store_id) DO UPDATE SET
        zone_id = excluded.zone_id,
        quantity_on_hand = excluded.quantity_on_hand,
        stock_status = excluded.stock_status,
        last_counted_at = excluded.last_counted_at,
        data_source = 'imported',
        import_batch_id = excluded.import_batch_id,
        updated_at = excluded.updated_at
    `;

    for (const p of productSheet.rows) {
      const productCode = String(p.Product_ID || '').trim();
      const dept = normalizeDepartment(p.Department);
      if (!productCode || !dept) {
        throw new Error(`Invalid Product_Master row: Product_ID="${p.Product_ID}", Department="${p.Department}"`);
      }
      const catName = String(p.Category || 'Apparel').trim();
      const categoryId = await ensureCategory(dept, catName);
      const zoneId = resolveZoneId('Sales Floor', dept);
      const mrp = Number(p.MRP_INR || 0);
      const selling = Number(p.Selling_Price_INR || mrp || 0);
      const fabric = String(p.Fabric || '').trim();
      const pattern = String(p.Pattern || '').trim();
      const seasonTag = String(p.Season_Tag || 'All Season').trim();
      const market = String(p.Market || 'India').trim();
      const style = String(p.Style || catName).trim();
      const ageGroup = ['men', 'women'].includes(dept) ? 'Adult' : dept === 'baby' ? 'Baby' : 'Kids';

      const childVariants = variantsByProductId.get(productCode) || [];
      const uniqSizes = Array.from(new Set(childVariants.map((v) => String(v.Size || '').trim()).filter(Boolean)));
      const uniqColors = Array.from(new Set(childVariants.map((v) => String(v.Colour || v.Color || '').trim()).filter(Boolean)));
      const totalStock = childVariants.reduce((sum, v) => sum + (Number.parseInt(v.Store_Stock_Qty, 10) || 0), 0);
      const stockStatus = totalStock === 0 ? 'out_of_stock' : totalStock <= 10 ? 'low_stock' : 'in_stock';
      const availableSizes = uniqSizes.join(', ') || 'Free Size';
      const primarySize = uniqSizes[0] || '';
      const primaryColor = uniqColors[0] || '';
      const desc = `${style} (${fabric}${pattern ? `, ${pattern}` : ''}) — ${seasonTag}`;

      const existing = await tx.get('SELECT id, is_baseline FROM products WHERE product_code = ? OR sku = ? LIMIT 1', [
        productCode,
        productCode,
      ]);
      if (existing?.is_baseline === 1) {
        throw new Error(`Identifier collision with 500-garment simulation baseline for Product_ID "${productCode}"`);
      }

      let dbProductId;
      if (existing) {
        await tx.run(updateProductSql, [
          productCode, String(p.Product_Name || style).trim(), categoryId, store.id, zoneId,
          selling, selling, mrp, selling, desc,
          dept, ageGroup, catName, market, market, fabric, fabric, pattern, seasonTag,
          availableSizes, primarySize, primaryColor, seasonTag, stockStatus, style, catName,
          batchId, nowIso, existing.id,
        ]);
        dbProductId = existing.id;
        stats.productsUpdated += 1;
      } else {
        const info = await tx.run(insertProductSql, [
          productCode, productCode, String(p.Product_Name || style).trim(), categoryId, store.id, zoneId,
          selling, selling, mrp, selling, desc,
          dept, ageGroup, catName, market, market, fabric, fabric, pattern, seasonTag,
          availableSizes, primarySize, primaryColor, seasonTag, stockStatus, style, catName,
          batchId,
        ]);
        dbProductId = Number(info.lastInsertRowid);
        stats.productsInserted += 1;
      }

      productIdMap.set(productCode, { id: dbProductId, dept });
      await tx.run(upsertInventorySql, [`INV-${productCode}`, dbProductId, store.id, zoneId, totalStock, stockStatus, nowIso, batchId]);
      stats.inventoryUpserted += 1;
    }

    // 2. Import Variant_Master (1,125 variants)
    const insertVariantSql = `
      INSERT INTO product_variants (
        variant_id, product_id, sku, color, size, fabric, pattern,
        mrp_inr, selling_price_inr, store_stock_qty, variant_status, store_id, data_source, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'imported', ?)${retId}
    `;
    const updateVariantSql = `
      UPDATE product_variants
      SET variant_id = ?, product_id = ?, sku = ?, color = ?, size = ?, fabric = ?, pattern = ?,
          mrp_inr = ?, selling_price_inr = ?, store_stock_qty = ?, variant_status = ?,
          store_id = ?, data_source = 'imported', import_batch_id = ?,
          updated_at = ?
      WHERE id = ?
    `;

    const variantMap = new Map();
    const variantBySku = new Map();

    for (const v of variantSheet.rows) {
      const variantCode = String(v.Variant_ID || '').trim();
      const parentCode = String(v.Product_ID || '').trim();
      const sku = String(v.SKU || '').trim();
      const parent = productIdMap.get(parentCode);
      if (!variantCode || !sku || !parent) {
        throw new Error(`Invalid Variant_Master row: Variant_ID="${v.Variant_ID}", Product_ID="${v.Product_ID}", SKU="${v.SKU}"`);
      }
      const color = String(v.Colour || v.Color || '').trim();
      const size = String(v.Size || '').trim();
      const fabric = String(v.Fabric || '').trim();
      const pattern = String(v.Pattern || '').trim();
      const mrp = Number(v.MRP_INR || 0);
      const selling = Number(v.Selling_Price_INR || mrp || 0);
      const stockQty = Number.parseInt(v.Store_Stock_Qty, 10) || 0;
      const vStatus = String(v.Variant_Status || 'Active').trim();

      const existing = await tx.get('SELECT id FROM product_variants WHERE variant_id = ? OR sku = ? LIMIT 1', [
        variantCode,
        sku,
      ]);
      let dbVariantId;
      if (existing) {
        await tx.run(updateVariantSql, [
          variantCode, parent.id, sku, color, size, fabric, pattern,
          mrp, selling, stockQty, vStatus, store.id, batchId, nowIso, existing.id,
        ]);
        dbVariantId = existing.id;
        stats.variantsUpdated += 1;
      } else {
        const info = await tx.run(insertVariantSql, [
          variantCode, parent.id, sku, color, size, fabric, pattern,
          mrp, selling, stockQty, vStatus, store.id, batchId,
        ]);
        dbVariantId = Number(info.lastInsertRowid);
        stats.variantsInserted += 1;
      }

      const meta = { id: dbVariantId, productId: parent.id, dept: parent.dept, sku, size, color, variantCode };
      variantMap.set(variantCode, meta);
      variantBySku.set(sku, meta);
    }

    // 3. Import EPC_Inventory (2,250 RFID EPC mappings)
    const insertTagSql = `
      INSERT INTO rfid_tags (
        epc, product_id, variant_id, variant_code, sku, store_id, zone_id,
        size, color, status, tag_type, notes, data_source, import_batch_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'assigned', ?, ?, 'imported', ?)
    `;
    const updateTagSql = `
      UPDATE rfid_tags
      SET product_id = ?, variant_id = ?, variant_code = ?, sku = ?, store_id = ?, zone_id = ?,
          size = ?, color = ?, status = 'assigned', tag_type = ?, notes = ?,
          data_source = 'imported', import_batch_id = ?,
          updated_at = ?
      WHERE id = ?
    `;

    for (const e of epcSheet.rows) {
      const epc = String(e.RFID_EPC || '').trim().toUpperCase();
      const variantCode = String(e.Variant_ID || '').trim();
      const sku = String(e.SKU || '').trim();
      const vMeta = variantMap.get(variantCode) || variantBySku.get(sku);
      if (!epc || !vMeta) {
        throw new Error(`Invalid EPC_Inventory row: RFID_EPC="${e.RFID_EPC}", Variant_ID="${e.Variant_ID}", SKU="${e.SKU}"`);
      }
      const dept = normalizeDepartment(e.Department) || vMeta.dept;
      const zoneId = resolveZoneId(e.Last_Known_Zone, dept);
      const tagType = String(e.Tag_Type || 'SIMULATED_TAG').trim();
      const notes = String(e.EPC_Status || '').trim();

      const existing = await tx.get('SELECT id, data_source FROM rfid_tags WHERE epc = ? LIMIT 1', [epc]);
      if (existing?.data_source === 'simulated') {
        throw new Error(`EPC collision with simulation baseline tag "${epc}"`);
      }

      if (existing) {
        await tx.run(updateTagSql, [
          vMeta.productId, vMeta.id, vMeta.variantCode, vMeta.sku, store.id, zoneId,
          vMeta.size, vMeta.color, tagType, notes, batchId, nowIso, existing.id,
        ]);
        stats.epcsUpdated += 1;
      } else {
        await tx.run(insertTagSql, [
          epc, vMeta.productId, vMeta.id, vMeta.variantCode, vMeta.sku, store.id, zoneId,
          vMeta.size, vMeta.color, tagType, notes, batchId,
        ]);
        stats.epcsInserted += 1;
      }
    }

    const insertedTotal = stats.productsInserted + stats.variantsInserted + stats.epcsInserted;
    const updatedTotal = stats.productsUpdated + stats.variantsUpdated + stats.epcsUpdated;
    await tx.run('UPDATE dataset_imports SET inserted_rows = ?, updated_rows = ? WHERE id = ?', [
      insertedTotal,
      updatedTotal,
      batchId,
    ]);

    await recordAudit(tx, {
      actorUserId: user?.id ?? null,
      actorEmail: user?.email ?? 'cli-importer',
      action: 'STYLEHUB_PHASE_A_IMPORT',
      resourceType: 'dataset_import',
      resourceId: batchCode,
      ipAddress,
      metadata: stats,
    });

    return stats;
  });

  return result;
}

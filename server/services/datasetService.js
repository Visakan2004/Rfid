import crypto from 'node:crypto';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from './auditService.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_ROWS_PER_SHEET = 10000;

export const DATASETS = [
  {
    key: 'mens_collection',
    label: "Men's Collection",
    group: 'Collections',
    department: 'men',
    table: 'products',
    description: 'Product styles, SKUs, sizes, fabrics, and INR pricing for Men',
  },
  {
    key: 'womens_collection',
    label: "Women's Collection",
    group: 'Collections',
    department: 'women',
    table: 'products',
    description: 'Product styles, SKUs, sizes, fabrics, and INR pricing for Women',
  },
  {
    key: 'boys_collection',
    label: "Boys' Collection",
    group: 'Collections',
    department: 'boys',
    table: 'products',
    description: 'Product styles, SKUs, age groups, and INR pricing for Boys',
  },
  {
    key: 'girls_collection',
    label: "Girls' Collection",
    group: 'Collections',
    department: 'girls',
    table: 'products',
    description: 'Product styles, SKUs, age groups, and INR pricing for Girls',
  },
  {
    key: 'baby_collection',
    label: 'Baby Collection',
    group: 'Collections',
    department: 'baby',
    table: 'products',
    description: 'Product styles, SKUs, age groups, and INR pricing for Baby',
  },
  {
    key: 'rfid_tag_mapping',
    label: 'RFID Tag Mapping',
    group: 'RFID & Units',
    department: null,
    table: 'rfid_tags',
    description: 'Individual garment unit EPCs mapped separately to SKUs, sizes, and zones',
  },
  {
    key: 'inventory',
    label: 'Inventory',
    group: 'Operations',
    department: null,
    table: 'inventory_records',
    description: 'Store and zone-level stock quantities, reserved stock, and reorder levels',
  },
  {
    key: 'rfid_events',
    label: 'RFID Events',
    group: 'RFID & Units',
    department: null,
    table: 'rfid_events',
    description: 'Raw RFID reader detection logs with source distinction (imported, simulated, physical)',
  },
  {
    key: 'sales_transactions',
    label: 'Sales and Transactions',
    group: 'Operations',
    department: null,
    table: 'pos_transactions',
    description: 'Verified POS sales transactions linked to SKUs, stores, and garment tags',
  },
  {
    key: 'store_zones',
    label: 'Store Zones',
    group: 'Operations',
    department: null,
    table: 'store_zones',
    description: 'Store floor zones, zone types, and department allocations',
  },
];

export const DATASET_MAP = Object.fromEntries(DATASETS.map((d) => [d.key, d]));

const PRODUCT_FIELDS = [
  { key: 'product_code', label: 'Product ID', type: 'string', required: false, aliases: ['product id', 'product_id', 'product_code', 'id'] },
  { key: 'sku', label: 'SKU', type: 'string', required: true, aliases: ['sku', 'product sku', 'item sku', 'style sku'] },
  { key: 'name', label: 'Product Name', type: 'string', required: true, aliases: ['product name', 'name', 'title', 'item name', 'garment name'] },
  { key: 'department', label: 'Department', type: 'enum', values: ['men', 'women', 'boys', 'girls', 'baby'], required: false, aliases: ['department', 'dept', 'collection'] },
  { key: 'age_group', label: 'Age Group', type: 'string', required: false, aliases: ['age group', 'age_group', 'age'] },
  { key: 'category', label: 'Category', type: 'string', required: true, aliases: ['category', 'product category', 'category_name'] },
  { key: 'subcategory', label: 'Subcategory', type: 'string', required: false, aliases: ['subcategory', 'sub_category', 'sub category', 'garment_type'] },
  { key: 'brand', label: 'Brand', type: 'string', required: false, aliases: ['brand', 'label'] },
  { key: 'region', label: 'Region', type: 'string', required: false, aliases: ['region', 'market', 'zone_region'] },
  { key: 'fabric', label: 'Fabric', type: 'string', required: false, aliases: ['fabric', 'material', 'composition'] },
  { key: 'color', label: 'Colour', type: 'string', required: false, aliases: ['colour', 'color', 'shade'] },
  { key: 'size', label: 'Size', type: 'string', required: false, aliases: ['size', 'sizes'] },
  { key: 'style', label: 'Style', type: 'string', required: false, aliases: ['style', 'silhouette', 'fit'] },
  { key: 'occasion', label: 'Occasion', type: 'string', required: false, aliases: ['occasion', 'wear_type', 'event'] },
  { key: 'price_inr', label: 'Price in INR', type: 'number', min: 0, required: true, aliases: ['price in inr', 'price_inr', 'price', 'mrp', 'inr price', 'unit_price'] },
  { key: 'image_url', label: 'Image Reference', type: 'string', required: false, aliases: ['image reference', 'image_url', 'image', 'photo', 'img'] },
  { key: 'store_id', label: 'Store ID', type: 'store', required: false, aliases: ['store id', 'store_id', 'store', 'store code', 'store_code'] },
  { key: 'stock_status', label: 'Inventory Status', type: 'enum', values: ['in_stock', 'low_stock', 'out_of_stock', 'discontinued'], required: false, aliases: ['inventory status', 'stock_status', 'status', 'stock'] },
];

export const DATASET_FIELDS = {
  mens_collection: PRODUCT_FIELDS,
  womens_collection: PRODUCT_FIELDS,
  boys_collection: PRODUCT_FIELDS,
  girls_collection: PRODUCT_FIELDS,
  baby_collection: PRODUCT_FIELDS,
  rfid_tag_mapping: [
    { key: 'epc', label: 'RFID EPC', type: 'string', required: true, aliases: ['epc', 'rfid epc', 'tag epc', 'tag_epc', 'rfid_epc'] },
    { key: 'garment_unit_code', label: 'Garment Unit ID', type: 'string', required: false, aliases: ['garment unit id', 'garment_unit_code', 'unit_id', 'unit code'] },
    { key: 'sku', label: 'SKU', type: 'string', required: true, aliases: ['sku', 'product sku', 'item sku'] },
    { key: 'size', label: 'Size', type: 'string', required: false, aliases: ['size'] },
    { key: 'color', label: 'Colour', type: 'string', required: false, aliases: ['colour', 'color'] },
    { key: 'store_id', label: 'Store ID', type: 'store', required: false, aliases: ['store id', 'store_id', 'store', 'store code'] },
    { key: 'zone_code', label: 'Zone Code', type: 'string', required: false, aliases: ['zone code', 'zone_code', 'zone', 'zone id'] },
    { key: 'status', label: 'Tag Status', type: 'enum', values: ['assigned', 'unassigned', 'retired', 'lost'], required: false, aliases: ['status', 'tag status', 'tag_status'] },
    { key: 'notes', label: 'Notes', type: 'string', required: false, aliases: ['notes', 'remarks'] },
  ],
  inventory: [
    { key: 'inventory_code', label: 'Inventory ID', type: 'string', required: false, aliases: ['inventory id', 'inventory_code', 'inv_id'] },
    { key: 'sku', label: 'SKU', type: 'string', required: true, aliases: ['sku', 'product sku'] },
    { key: 'store_id', label: 'Store ID', type: 'store', required: true, aliases: ['store id', 'store_id', 'store', 'store code'] },
    { key: 'zone_code', label: 'Zone Code', type: 'string', required: false, aliases: ['zone code', 'zone_code', 'zone'] },
    { key: 'quantity_on_hand', label: 'Quantity On Hand', type: 'integer', min: 0, required: true, aliases: ['quantity on hand', 'quantity_on_hand', 'qty', 'quantity', 'stock_qty'] },
    { key: 'reserved_qty', label: 'Reserved Qty', type: 'integer', min: 0, required: false, aliases: ['reserved qty', 'reserved_qty', 'reserved'] },
    { key: 'reorder_level', label: 'Reorder Level', type: 'integer', min: 0, required: false, aliases: ['reorder level', 'reorder_level', 'min_stock'] },
    { key: 'stock_status', label: 'Inventory Status', type: 'enum', values: ['in_stock', 'low_stock', 'out_of_stock', 'discontinued'], required: false, aliases: ['inventory status', 'stock_status', 'status'] },
    { key: 'last_counted_at', label: 'Last Counted At', type: 'date', required: false, aliases: ['last counted at', 'last_counted_at', 'counted_at'] },
  ],
  rfid_events: [
    { key: 'event_uid', label: 'Event UID', type: 'string', required: false, aliases: ['event uid', 'event_uid', 'uid'] },
    { key: 'tag_epc', label: 'RFID EPC', type: 'string', required: true, aliases: ['rfid epc', 'tag_epc', 'epc', 'tag epc'] },
    { key: 'reader_code', label: 'Reader Code', type: 'string', required: true, aliases: ['reader code', 'reader_code', 'reader'] },
    { key: 'store_id', label: 'Store ID', type: 'store', required: false, aliases: ['store id', 'store_id', 'store'] },
    { key: 'zone_code', label: 'Zone Code', type: 'string', required: false, aliases: ['zone code', 'zone_code', 'zone'] },
    { key: 'rssi', label: 'RSSI (dBm)', type: 'number', min: -120, max: 0, required: false, aliases: ['rssi', 'signal', 'rssi_dbm'] },
    { key: 'antenna_port', label: 'Antenna Port', type: 'integer', min: 1, max: 32, required: false, aliases: ['antenna port', 'antenna_port', 'port'] },
    { key: 'event_timestamp', label: 'Event Timestamp', type: 'date', required: true, aliases: ['event timestamp', 'event_timestamp', 'timestamp', 'detected_at'] },
    { key: 'event_type', label: 'Event Type', type: 'enum', values: ['detection', 'entry', 'exit', 'heartbeat'], required: false, aliases: ['event type', 'event_type', 'type'] },
  ],
  sales_transactions: [
    { key: 'transaction_ref', label: 'Transaction Ref', type: 'string', required: true, aliases: ['transaction ref', 'transaction_ref', 'tx_ref', 'invoice_no', 'receipt_no'] },
    { key: 'sku', label: 'SKU', type: 'string', required: true, aliases: ['sku', 'product sku'] },
    { key: 'tag_epc', label: 'RFID EPC', type: 'string', required: false, aliases: ['rfid epc', 'tag_epc', 'epc'] },
    { key: 'store_id', label: 'Store ID', type: 'store', required: true, aliases: ['store id', 'store_id', 'store'] },
    { key: 'quantity', label: 'Quantity', type: 'integer', min: 1, required: true, aliases: ['quantity', 'qty', 'units'] },
    { key: 'amount', label: 'Amount (INR)', type: 'number', min: 0, required: true, aliases: ['amount', 'amount (inr)', 'total_inr', 'price_inr', 'total'] },
    { key: 'currency', label: 'Currency', type: 'string', required: false, aliases: ['currency'] },
    { key: 'payment_method', label: 'Payment Method', type: 'string', required: false, aliases: ['payment method', 'payment_method', 'payment'] },
    { key: 'purchased_at', label: 'Purchased At', type: 'date', required: true, aliases: ['purchased at', 'purchased_at', 'sale_date', 'timestamp'] },
  ],
  store_zones: [
    { key: 'store_id', label: 'Store ID', type: 'store', required: true, aliases: ['store id', 'store_id', 'store'] },
    { key: 'code', label: 'Zone Code', type: 'string', required: true, aliases: ['zone code', 'code', 'zone_code'] },
    { key: 'name', label: 'Zone Name', type: 'string', required: true, aliases: ['zone name', 'name'] },
    { key: 'zone_type', label: 'Zone Type', type: 'enum', values: ['entrance', 'display', 'fitting_room', 'checkout', 'promotional', 'aisle', 'storage'], required: false, aliases: ['zone type', 'zone_type', 'type'] },
    { key: 'department', label: 'Department', type: 'string', required: false, aliases: ['department', 'dept'] },
    { key: 'floor_level', label: 'Floor Level', type: 'integer', min: 1, max: 20, required: false, aliases: ['floor level', 'floor_level', 'floor'] },
    { key: 'description', label: 'Description', type: 'string', required: false, aliases: ['description', 'desc'] },
  ],
};

const SAMPLE_ROWS = {
  mens_collection: {
    product_code: 'SH-MEN-001',
    sku: 'SH-M-LIN-101',
    name: 'Linen Mandarin Collar Shirt',
    department: 'men',
    age_group: 'Adult',
    category: 'Shirts',
    subcategory: 'Casual Shirt',
    brand: 'StyleHub Atelier',
    region: 'West India',
    fabric: '100% European Linen',
    color: 'Ivory',
    size: 'L',
    style: 'Slim Fit',
    occasion: 'Smart Casual',
    price_inr: 2999,
    image_url: '/images/dresses/drs-shrt-107.svg',
    store_id: '1',
    stock_status: 'in_stock',
  },
  womens_collection: {
    product_code: 'SH-WMN-001',
    sku: 'SH-W-SLK-201',
    name: 'Emerald Pleated Midi Dress',
    department: 'women',
    age_group: 'Adult',
    category: 'Dresses',
    subcategory: 'Midi Dress',
    brand: 'StyleHub Couture',
    region: 'South India',
    fabric: 'Mulberry Silk Crepe',
    color: 'Emerald',
    size: 'M',
    style: 'A-Line',
    occasion: 'Evening',
    price_inr: 4999,
    image_url: '/images/dresses/drs-max-108.svg',
    store_id: '1',
    stock_status: 'in_stock',
  },
  boys_collection: {
    product_code: 'SH-BOY-001',
    sku: 'SH-B-DEN-301',
    name: 'Boys Stretch Denim Jacket',
    department: 'boys',
    age_group: '8-12 Yrs',
    category: 'Jackets',
    subcategory: 'Denim Jacket',
    brand: 'StyleHub Junior',
    region: 'North India',
    fabric: 'Cotton Elastane Denim',
    color: 'Indigo',
    size: '10Y',
    style: 'Regular Fit',
    occasion: 'Casual',
    price_inr: 1899,
    image_url: '',
    store_id: '1',
    stock_status: 'in_stock',
  },
  girls_collection: {
    product_code: 'SH-GRL-001',
    sku: 'SH-G-FLR-401',
    name: 'Girls Embroidered Festive Dress',
    department: 'girls',
    age_group: '6-10 Yrs',
    category: 'Dresses',
    subcategory: 'Party Dress',
    brand: 'StyleHub Junior',
    region: 'West India',
    fabric: 'Organic Cotton Voile',
    color: 'Rose Pink',
    size: '8Y',
    style: 'Flared',
    occasion: 'Festive',
    price_inr: 2199,
    image_url: '',
    store_id: '1',
    stock_status: 'in_stock',
  },
  baby_collection: {
    product_code: 'SH-BBY-001',
    sku: 'SH-BB-ORG-501',
    name: 'Organic Cotton Cloud Romper',
    department: 'baby',
    age_group: '6-12 Mos',
    category: 'Rompers',
    subcategory: 'Sleepsuit',
    brand: 'StyleHub Little',
    region: 'Pan-India',
    fabric: '100% GOTS Organic Cotton',
    color: 'Pastel Sky',
    size: '6-12M',
    style: 'Snap-Front',
    occasion: 'Everyday',
    price_inr: 999,
    image_url: '',
    store_id: '1',
    stock_status: 'in_stock',
  },
  rfid_tag_mapping: {
    epc: 'E28011700000020F99100001',
    garment_unit_code: 'UNIT-0001',
    sku: 'SH-M-LIN-101',
    size: 'L',
    color: 'Ivory',
    store_id: '1',
    zone_code: 'Z1-ENT',
    status: 'assigned',
    notes: 'Tagged at central DC',
  },
  inventory: {
    inventory_code: 'INV-SH-001',
    sku: 'SH-M-LIN-101',
    store_id: '1',
    zone_code: 'Z1-ENT',
    quantity_on_hand: 24,
    reserved_qty: 2,
    reorder_level: 6,
    stock_status: 'in_stock',
    last_counted_at: '2026-12-01T10:00:00Z',
  },
  rfid_events: {
    event_uid: 'IMP-EVT-0001',
    tag_epc: 'E28011700000020F99100001',
    reader_code: 'RDR-01',
    store_id: '1',
    zone_code: 'Z1-ENT',
    rssi: -52,
    antenna_port: 1,
    event_timestamp: '2026-12-01T11:15:00Z',
    event_type: 'detection',
  },
  sales_transactions: {
    transaction_ref: 'POS-IND-9001',
    sku: 'SH-M-LIN-101',
    tag_epc: 'E28011700000020F99100001',
    store_id: '1',
    quantity: 1,
    amount: 2999,
    currency: 'INR',
    payment_method: 'upi',
    purchased_at: '2026-12-01T14:30:00Z',
  },
  store_zones: {
    store_id: '1',
    code: 'Z-KIDS-01',
    name: 'Kids & Baby Pavilion',
    zone_type: 'display',
    department: 'boys',
    floor_level: 1,
    description: 'Dedicated apparel bay for Boys, Girls, and Baby collections',
  },
};

function sanitizeCellScalar(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  if (rawVal instanceof Date) return rawVal.toISOString();
  if (typeof rawVal === 'object') {
    // ExcelJS formula object: { formula, result } — never execute formulas, only read scalar result if safe
    if ('result' in rawVal) {
      const res = rawVal.result;
      if (res === null || res === undefined || typeof res === 'object') return '';
      return String(res).trim();
    }
    if ('richText' in rawVal && Array.isArray(rawVal.richText)) {
      return rawVal.richText.map((r) => r.text || '').join('').trim();
    }
    if ('text' in rawVal) return String(rawVal.text || '').trim();
    return '';
  }
  return String(rawVal).trim();
}

function neutralizeCsvFormula(val) {
  const s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function csvEscape(val) {
  const safe = neutralizeCsvFormula(val);
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function parseCsvText(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

export function validateUploadFile(fileName, buffer) {
  if (!fileName || !buffer || !Buffer.isBuffer(buffer)) {
    throw new Error('A valid file upload is required.');
  }
  if (buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`File exceeds maximum allowed size of ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`);
  }
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.xlsm' || ext === '.xls' || ext === '.xlsb') {
    throw new Error(`Macro-enabled or legacy Excel format (${ext}) is rejected for security. Upload .xlsx or .csv.`);
  }
  if (ext !== '.xlsx' && ext !== '.csv') {
    throw new Error(`Unsupported file extension "${ext}". Only .xlsx and .csv files are allowed.`);
  }

  if (ext === '.xlsx') {
    // ZIP magic bytes: PK\x03\x04
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
      throw new Error('Invalid .xlsx file signature. File content does not match a valid Excel workbook.');
    }
    if (buffer.includes(Buffer.from('vbaProject.bin'))) {
      throw new Error('Workbook contains VBA macros (vbaProject.bin), which are strictly prohibited.');
    }
  } else {
    // CSV must not be binary/ZIP/PE executable
    if (buffer.includes(0x00)) {
      throw new Error('Invalid .csv file: binary null bytes detected.');
    }
    if (buffer.length >= 2 && ((buffer[0] === 0x50 && buffer[1] === 0x4b) || (buffer[0] === 0x4d && buffer[1] === 0x5a))) {
      throw new Error('Invalid .csv file signature.');
    }
  }
  return ext.slice(1);
}

export function inferDatasetKeyFromSheetName(sheetName, fallbackKey = 'mens_collection') {
  const norm = String(sheetName || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!norm) return fallbackKey;
  if (norm.includes('men') && !norm.includes('women')) return 'mens_collection';
  if (norm.includes('women')) return 'womens_collection';
  if (norm.includes('boy')) return 'boys_collection';
  if (norm.includes('girl')) return 'girls_collection';
  if (norm.includes('baby') || norm.includes('infant')) return 'baby_collection';
  if (norm.includes('tag') || norm.includes('epc') || norm.includes('mapping')) return 'rfid_tag_mapping';
  if (norm.includes('inventory') || norm.includes('stock')) return 'inventory';
  if (norm.includes('event') || norm.includes('detection')) return 'rfid_events';
  if (norm.includes('sale') || norm.includes('transaction') || norm.includes('pos')) return 'sales_transactions';
  if (norm.includes('zone')) return 'store_zones';
  return fallbackKey;
}

export function suggestColumnMapping(headers, datasetKey) {
  const fields = DATASET_FIELDS[datasetKey] || [];
  const mapping = {};
  for (const field of fields) {
    const match = headers.find((h) => {
      const normH = h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      return normH === field.key.replace(/_/g, ' ') || normH === field.label.toLowerCase() || field.aliases.includes(normH);
    });
    if (match) {
      mapping[field.key] = match;
    }
  }
  return mapping;
}

export function createDatasetService(db, logger = null) {
  const adb = ensureAsyncDb(db);
  const likeOp = adb.dialect === 'postgres' ? 'ILIKE' : 'LIKE';
  const nowUtcExpr =
    adb.dialect === 'postgres'
      ? `to_char(timezone('UTC', NOW()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
      : `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
  const previewCache = new Map();
  const PREVIEW_TTL_MS = 30 * 60 * 1000;

  function cleanupPreviewCache() {
    const now = Date.now();
    for (const [id, entry] of previewCache.entries()) {
      if (now - entry.createdAt > PREVIEW_TTL_MS) {
        previewCache.delete(id);
      }
    }
  }

  async function resolveStoreId(val, txOrDb = adb) {
    if (val === undefined || val === null || val === '') return null;
    const str = String(val).trim();
    if (/^\d+$/.test(str)) {
      const row = await txOrDb.get('SELECT id FROM stores WHERE id = ? AND deleted_at IS NULL', [Number(str)]);
      return row ? row.id : null;
    }
    const row = await txOrDb.get('SELECT id FROM stores WHERE (LOWER(code) = LOWER(?) OR LOWER(name) = LOWER(?)) AND deleted_at IS NULL', [str, str]);
    return row ? row.id : null;
  }

  async function resolveZoneId(storeId, zoneVal, txOrDb = adb) {
    if (!zoneVal) return null;
    const str = String(zoneVal).trim();
    if (/^\d+$/.test(str)) {
      const row = await txOrDb.get('SELECT id FROM store_zones WHERE id = ? AND deleted_at IS NULL', [Number(str)]);
      return row ? row.id : null;
    }
    if (storeId) {
      const row = await txOrDb.get('SELECT id FROM store_zones WHERE store_id = ? AND (LOWER(code) = LOWER(?) OR LOWER(name) = LOWER(?)) AND deleted_at IS NULL', [storeId, str, str]);
      if (row) return row.id;
    }
    const fallback = await txOrDb.get('SELECT id FROM store_zones WHERE LOWER(code) = LOWER(?) AND deleted_at IS NULL LIMIT 1', [str]);
    return fallback ? fallback.id : null;
  }

  async function validateWorksheetRows({ datasetKey, headers, rawRows, customMapping = null, importMode = 'insert_only' }) {
    const dataset = DATASET_MAP[datasetKey];
    if (!dataset) throw new Error(`Unknown dataset: ${datasetKey}`);
    const fields = DATASET_FIELDS[datasetKey];
    const mapping = { ...suggestColumnMapping(headers, datasetKey), ...(customMapping || {}) };

    const validRecords = [];
    const rejectedRows = [];
    const seenSkusInFile = new Set();
    const seenEpcsInFile = new Set();
    const seenTxRefsInFile = new Set();
    let willOverwriteCount = 0;

    // Preload lookup sets for fast validation
    const existingSkus = new Set((await adb.all('SELECT LOWER(sku) AS k FROM products WHERE deleted_at IS NULL')).map((r) => r.k));
    const existingEpcs = new Set((await adb.all('SELECT LOWER(epc) AS k FROM rfid_tags')).map((r) => r.k));
    const existingTxRefs = new Set((await adb.all('SELECT LOWER(transaction_ref) AS k FROM pos_transactions')).map((r) => r.k));
    const existingReaders = new Set((await adb.all('SELECT LOWER(reader_code) AS k FROM rfid_readers WHERE deleted_at IS NULL')).map((r) => r.k));

    for (let idx = 0; idx < rawRows.length; idx += 1) {
      const rowObj = rawRows[idx];
      const rowNumber = idx + 2; // 1-indexed with header at row 1
      const errors = [];
      const record = {};

      for (const field of fields) {
        const sourceCol = mapping[field.key];
        let rawVal = sourceCol ? rowObj[sourceCol] : undefined;
        if (rawVal === undefined && rowObj[field.key] !== undefined) rawVal = rowObj[field.key];
        const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();

        if (/^[=+\-@]/.test(strVal) && field.type !== 'number' && field.type !== 'integer') {
          errors.push(`Potential formula expression rejected in "${field.label}"`);
          continue;
        }

        if (field.required && strVal === '') {
          errors.push(`Missing required field: ${field.label}`);
          continue;
        }

        if (strVal === '') {
          record[field.key] = null;
          continue;
        }

        if (field.type === 'number') {
          const num = Number(strVal.replace(/[₹,\s]/g, ''));
          if (!Number.isFinite(num)) {
            errors.push(`Invalid number in ${field.label}: "${strVal}"`);
          } else if (field.min !== undefined && num < field.min) {
            errors.push(`${field.label} must be >= ${field.min}`);
          } else if (field.max !== undefined && num > field.max) {
            errors.push(`${field.label} must be <= ${field.max}`);
          } else {
            record[field.key] = num;
          }
        } else if (field.type === 'integer') {
          const num = Number(strVal);
          if (!Number.isInteger(num)) {
            errors.push(`Invalid integer in ${field.label}: "${strVal}"`);
          } else if (field.min !== undefined && num < field.min) {
            errors.push(`${field.label} must be >= ${field.min}`);
          } else if (field.max !== undefined && num > field.max) {
            errors.push(`${field.label} must be <= ${field.max}`);
          } else {
            record[field.key] = num;
          }
        } else if (field.type === 'enum') {
          const normEnum = strVal.toLowerCase().replace(/\s+/g, '_');
          if (!field.values.includes(normEnum)) {
            errors.push(`Invalid ${field.label} "${strVal}". Allowed: ${field.values.join(', ')}`);
          } else {
            record[field.key] = normEnum;
          }
        } else if (field.type === 'date') {
          const dt = new Date(strVal);
          if (Number.isNaN(dt.getTime())) {
            errors.push(`Invalid date/timestamp in ${field.label}: "${strVal}"`);
          } else {
            record[field.key] = dt.toISOString();
          }
        } else if (field.type === 'store') {
          const resolved = await resolveStoreId(strVal);
          if (!resolved) {
            errors.push(`Store not found for ${field.label}: "${strVal}"`);
          } else {
            record[field.key] = resolved;
          }
        } else {
          record[field.key] = strVal;
        }
      }

      // Dataset-specific cross-field & uniqueness checks
      if (dataset.table === 'products') {
        record.department = dataset.department;
        if (record.sku) {
          const skuKey = record.sku.toLowerCase();
          if (seenSkusInFile.has(skuKey)) {
            errors.push(`Duplicate SKU in file: ${record.sku}`);
          } else {
            seenSkusInFile.add(skuKey);
          }
          if (existingSkus.has(skuKey)) {
            if (importMode === 'insert_only') {
              errors.push(`Duplicate SKU already exists in database: ${record.sku} (switch to Upsert + confirm overwrite to update)`);
            } else {
              willOverwriteCount += 1;
            }
          }
        }
      } else if (datasetKey === 'rfid_tag_mapping') {
        if (record.epc) {
          const epcKey = record.epc.toLowerCase();
          if (seenEpcsInFile.has(epcKey)) {
            errors.push(`Duplicate RFID EPC in file: ${record.epc}`);
          } else {
            seenEpcsInFile.add(epcKey);
          }
          if (existingEpcs.has(epcKey)) {
            if (importMode === 'insert_only') {
              errors.push(`Duplicate RFID EPC already exists in database: ${record.epc}`);
            } else {
              willOverwriteCount += 1;
            }
          }
        }
        if (record.sku && !existingSkus.has(record.sku.toLowerCase())) {
          errors.push(`Referenced SKU not found in product catalog: ${record.sku}`);
        }
      } else if (datasetKey === 'inventory') {
        if (record.sku && !existingSkus.has(record.sku.toLowerCase())) {
          errors.push(`Referenced SKU not found in product catalog: ${record.sku}`);
        }
      } else if (datasetKey === 'rfid_events') {
        if (record.reader_code && !existingReaders.has(record.reader_code.toLowerCase())) {
          errors.push(`Referenced Reader Code not found: ${record.reader_code}`);
        }
      } else if (datasetKey === 'sales_transactions') {
        if (record.sku && !existingSkus.has(record.sku.toLowerCase())) {
          errors.push(`Referenced SKU not found in product catalog: ${record.sku}`);
        }
        if (record.transaction_ref) {
          const txKey = record.transaction_ref.toLowerCase();
          if (seenTxRefsInFile.has(txKey)) {
            errors.push(`Duplicate Transaction Ref in file: ${record.transaction_ref}`);
          } else {
            seenTxRefsInFile.add(txKey);
          }
          if (existingTxRefs.has(txKey)) {
            if (importMode === 'insert_only') {
              errors.push(`Duplicate Transaction Ref already exists: ${record.transaction_ref}`);
            } else {
              willOverwriteCount += 1;
            }
          }
        }
      }

      if (errors.length > 0) {
        rejectedRows.push({
          rowNumber,
          datasetKey,
          errors,
          raw: rowObj,
        });
      } else {
        validRecords.push({ rowNumber, ...record });
      }
    }

    return {
      datasetKey,
      datasetLabel: dataset.label,
      headers,
      mapping,
      totalRows: rawRows.length,
      validRowsCount: validRecords.length,
      rejectedRowsCount: rejectedRows.length,
      willOverwriteCount,
      validRecords,
      rejectedRows,
    };
  }

  async function parseAndPreviewUpload({
    buffer,
    fileName,
    datasetKey = 'mens_collection',
    sheetMappings = null,
    columnMappings = null,
    importMode = 'insert_only',
  }) {
    cleanupPreviewCache();
    const format = validateUploadFile(fileName, buffer);
    const parsedSheets = [];

    if (format === 'csv') {
      const rows = parseCsvText(buffer.toString('utf8'));
      if (rows.length < 2) {
        throw new Error('CSV file must include a header row and at least one data row.');
      }
      if (rows.length - 1 > MAX_ROWS_PER_SHEET) {
        throw new Error(`CSV exceeds maximum row limit of ${MAX_ROWS_PER_SHEET} rows.`);
      }
      const headers = rows[0];
      const rawRows = rows.slice(1).map((vals) => {
        const obj = {};
        headers.forEach((h, i) => {
          obj[h] = vals[i] ?? '';
        });
        return obj;
      });
      parsedSheets.push({
        worksheetName: 'CSV',
        targetDatasetKey: datasetKey,
        headers,
        rawRows,
      });
    } else {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer);
      if (!workbook.worksheets.length) {
        throw new Error('Excel workbook contains no worksheets.');
      }
      for (const sheet of workbook.worksheets) {
        if (sheet.rowCount < 2) continue;
        if (sheet.rowCount - 1 > MAX_ROWS_PER_SHEET) {
          throw new Error(`Worksheet "${sheet.name}" exceeds maximum row limit of ${MAX_ROWS_PER_SHEET} rows.`);
        }
        const headerRow = sheet.getRow(1);
        const headers = [];
        headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
          headers[colNumber - 1] = sanitizeCellScalar(cell.value);
        });
        const cleanHeaders = headers.filter(Boolean);
        if (cleanHeaders.length === 0) continue;

        const rawRows = [];
        for (let r = 2; r <= sheet.rowCount; r += 1) {
          const row = sheet.getRow(r);
          const obj = {};
          let hasData = false;
          headers.forEach((h, colIdx) => {
            if (!h) return;
            const val = sanitizeCellScalar(row.getCell(colIdx + 1).value);
            obj[h] = val;
            if (val !== '') hasData = true;
          });
          if (hasData) rawRows.push(obj);
        }
        if (rawRows.length > 0) {
          const targetKey =
            (sheetMappings && sheetMappings[sheet.name]) ||
            (workbook.worksheets.length === 1 ? datasetKey : inferDatasetKeyFromSheetName(sheet.name, datasetKey));
          parsedSheets.push({
            worksheetName: sheet.name,
            targetDatasetKey: targetKey,
            headers: cleanHeaders,
            rawRows,
          });
        }
      }
      if (parsedSheets.length === 0) {
        throw new Error('No populated worksheets found in the uploaded workbook.');
      }
    }

    const worksheets = [];
    for (const sheet of parsedSheets) {
      const customMap = columnMappings?.[sheet.worksheetName] || columnMappings?.[sheet.targetDatasetKey] || null;
      const validated = await validateWorksheetRows({
        datasetKey: sheet.targetDatasetKey,
        headers: sheet.headers,
        rawRows: sheet.rawRows,
        customMapping: customMap,
        importMode,
      });
      worksheets.push({
        worksheetName: sheet.worksheetName,
        ...validated,
        previewRows: validated.validRecords.slice(0, 50),
      });
    }

    const previewId = crypto.randomUUID();
    previewCache.set(previewId, {
      createdAt: Date.now(),
      fileName,
      fileFormat: format,
      fileSizeBytes: buffer.length,
      importMode,
      parsedSheets,
      worksheets,
    });

    return {
      previewId,
      fileName,
      fileFormat: format,
      fileSizeBytes: buffer.length,
      importMode,
      worksheets: worksheets.map(({ validRecords, ...rest }) => ({
        ...rest,
        validCount: validRecords.length,
      })),
    };
  }

  async function revalidatePreview({ previewId, sheetMappings, columnMappings, importMode }) {
    const cached = previewCache.get(previewId);
    if (!cached) {
      throw new Error('Import preview session expired or not found. Please re-upload the file.');
    }
    const mode = importMode || cached.importMode;
    const worksheets = [];
    for (const sheet of cached.parsedSheets) {
      const targetKey = (sheetMappings && sheetMappings[sheet.worksheetName]) || sheet.targetDatasetKey;
      sheet.targetDatasetKey = targetKey;
      const customMap = columnMappings?.[sheet.worksheetName] || columnMappings?.[targetKey] || null;
      const validated = await validateWorksheetRows({
        datasetKey: targetKey,
        headers: sheet.headers,
        rawRows: sheet.rawRows,
        customMapping: customMap,
        importMode: mode,
      });
      worksheets.push({
        worksheetName: sheet.worksheetName,
        ...validated,
        previewRows: validated.validRecords.slice(0, 50),
      });
    }

    cached.importMode = mode;
    cached.worksheets = worksheets;

    return {
      previewId,
      fileName: cached.fileName,
      fileFormat: cached.fileFormat,
      fileSizeBytes: cached.fileSizeBytes,
      importMode: mode,
      worksheets: worksheets.map(({ validRecords, ...rest }) => ({
        ...rest,
        validCount: validRecords.length,
      })),
    };
  }

  async function ensureCategory(department, categoryName, txOrDb = adb) {
    const cleanName = String(categoryName || 'General').trim() || 'General';
    const existing = await txOrDb.get('SELECT id FROM product_categories WHERE department = ? AND LOWER(name) = LOWER(?)', [department, cleanName]);
    if (existing) return existing.id;
    const baseSlug = `${department}-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cat'}`;
    let slug = baseSlug;
    let suffix = 1;
    while (await txOrDb.get('SELECT 1 FROM product_categories WHERE slug = ?', [slug])) {
      slug = `${baseSlug}-${suffix++}`;
    }
    const row = await txOrDb.get(
      'INSERT INTO product_categories (department, name, slug, description, sort_order) VALUES (?, ?, ?, ?, 100) RETURNING id',
      [department, cleanName, slug, `${cleanName} in ${department} collection`]
    );
    return Number(row.id);
  }

  async function confirmImport({ previewId, selectedWorksheets = null, overwriteConfirmed = false, user, ipAddress = null, simulateFailure = false }) {
    const cached = previewCache.get(previewId);
    if (!cached) {
      throw new Error('Import preview session expired or not found. Please re-upload the file.');
    }

    const targets = selectedWorksheets?.length
      ? cached.worksheets.filter((w) => selectedWorksheets.includes(w.worksheetName))
      : cached.worksheets;

    if (!targets.length) {
      throw new Error('No worksheets selected for import.');
    }

    const totalOverwrites = targets.reduce((sum, w) => sum + (w.willOverwriteCount || 0), 0);
    if (totalOverwrites > 0 && !overwriteConfirmed) {
      const err = new Error(`Explicit confirmation required before overwriting ${totalOverwrites} existing record(s).`);
      err.statusCode = 409;
      err.code = 'OVERWRITE_CONFIRMATION_REQUIRED';
      throw err;
    }

    const committedBatches = [];

    await adb.transaction(async (tx) => {
      for (const sheet of targets) {
        if (sheet.validRecords.length === 0) continue;

        const batchCode = `IMP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const batchRow = await tx.get(`
          INSERT INTO dataset_imports (
            batch_code, dataset_key, worksheet_name, file_name, file_format, file_size_bytes,
            import_mode, status, total_rows, inserted_rows, updated_rows, rejected_rows,
            errors_json, column_mapping_json, imported_by, imported_by_email
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'committed', ?, 0, 0, ?, ?, ?, ?, ?)
          RETURNING id
        `, [
          batchCode,
          sheet.datasetKey,
          sheet.worksheetName,
          cached.fileName,
          cached.fileFormat,
          cached.fileSizeBytes,
          cached.importMode,
          sheet.totalRows,
          sheet.rejectedRowsCount,
          JSON.stringify(sheet.rejectedRows.slice(0, 200)),
          JSON.stringify(sheet.mapping),
          user?.id || null,
          user?.email || null
        ]);
        const batchId = Number(batchRow.id);
        let inserted = 0;
        let updated = 0;

        for (const row of sheet.validRecords) {
          if (DATASET_MAP[sheet.datasetKey].table === 'products') {
            const catId = await ensureCategory(row.department, row.category, tx);
            const existing = await tx.get('SELECT id FROM products WHERE LOWER(sku) = LOWER(?) AND deleted_at IS NULL', [row.sku]);
            const priceInr = Number(row.price_inr ?? 0);
            const fabric = row.fabric || '';
            const stockStatus = row.stock_status || 'in_stock';

            if (existing) {
              await tx.run(`
                UPDATE products
                SET product_code = COALESCE(?, product_code),
                    name = ?,
                    category_id = ?,
                    store_id = COALESCE(?, store_id),
                    unit_price = ?,
                    price_inr = ?,
                    currency = 'INR',
                    image_url = COALESCE(?, image_url),
                    department = ?,
                    age_group = COALESCE(?, age_group),
                    subcategory = COALESCE(?, subcategory),
                    brand = COALESCE(?, brand),
                    region = COALESCE(?, region),
                    material = COALESCE(NULLIF(?, ''), material),
                    fabric = COALESCE(NULLIF(?, ''), fabric),
                    size = COALESCE(?, size),
                    color = COALESCE(?, color),
                    style = COALESCE(?, style),
                    occasion = COALESCE(?, occasion),
                    stock_status = ?,
                    garment_type = COALESCE(?, garment_type),
                    source_dataset = 'imported',
                    data_source = 'imported',
                    import_batch_id = ?,
                    updated_at = ${nowUtcExpr}
                WHERE id = ?
              `, [
                row.product_code,
                row.name,
                catId,
                row.store_id,
                priceInr,
                priceInr,
                row.image_url,
                row.department,
                row.age_group,
                row.subcategory || row.category,
                row.brand,
                row.region,
                fabric,
                fabric,
                row.size,
                row.color,
                row.style,
                row.occasion,
                stockStatus,
                row.subcategory || row.category,
                batchId,
                existing.id
              ]);
              updated += 1;
            } else {
              await tx.run(`
                INSERT INTO products (
                  product_code, sku, name, category_id, store_id, unit_price, price_inr, currency,
                  image_url, department, age_group, subcategory, brand, region, material, fabric,
                  available_sizes, size, color, style, occasion, stock_status, garment_type,
                  is_baseline, source_dataset, data_source, import_batch_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'imported', 'imported', ?)
              `, [
                row.product_code || `PRD-${Date.now().toString().slice(-5)}`,
                row.sku,
                row.name,
                catId,
                row.store_id || 1,
                priceInr,
                priceInr,
                row.image_url || null,
                row.department,
                row.age_group || (['men', 'women'].includes(row.department) ? 'Adult' : 'Kids'),
                row.subcategory || row.category,
                row.brand || 'StyleHub',
                row.region || 'Pan-India',
                fabric,
                fabric,
                row.size || 'M',
                row.size || 'M',
                row.color || '',
                row.style || 'Contemporary',
                row.occasion || 'All Occasion',
                stockStatus,
                row.subcategory || row.category,
                batchId
              ]);
              inserted += 1;
            }
          } else if (sheet.datasetKey === 'rfid_tag_mapping') {
            const prod = await tx.get('SELECT id, store_id FROM products WHERE LOWER(sku) = LOWER(?) AND deleted_at IS NULL', [row.sku]);
            const storeId = row.store_id || prod?.store_id || 1;
            const zoneId = await resolveZoneId(storeId, row.zone_code, tx);
            const existing = await tx.get('SELECT id FROM rfid_tags WHERE LOWER(epc) = LOWER(?)', [row.epc]);
            if (existing) {
              await tx.run(`
                UPDATE rfid_tags
                SET product_id = ?, store_id = ?, zone_id = ?, garment_unit_code = COALESCE(?, garment_unit_code),
                    size = COALESCE(?, size), color = COALESCE(?, color), status = COALESCE(?, status),
                    notes = COALESCE(?, notes), data_source = 'imported', import_batch_id = ?,
                    updated_at = ${nowUtcExpr}
                WHERE id = ?
              `, [prod.id, storeId, zoneId, row.garment_unit_code, row.size, row.color, row.status, row.notes, batchId, existing.id]);
              updated += 1;
            } else {
              await tx.run(`
                INSERT INTO rfid_tags (
                  epc, product_id, store_id, zone_id, garment_unit_code, size, color, status, notes, data_source, import_batch_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'imported', ?)
              `, [
                row.epc,
                prod.id,
                storeId,
                zoneId,
                row.garment_unit_code || `UNIT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
                row.size || '',
                row.color || '',
                row.status || 'assigned',
                row.notes || '',
                batchId
              ]);
              inserted += 1;
            }
          } else if (sheet.datasetKey === 'inventory') {
            const prod = await tx.get('SELECT id FROM products WHERE LOWER(sku) = LOWER(?) AND deleted_at IS NULL', [row.sku]);
            const zoneId = await resolveZoneId(row.store_id, row.zone_code, tx);
            const existing = await tx.get('SELECT id FROM inventory_records WHERE product_id = ? AND store_id = ?', [prod.id, row.store_id]);
            const qty = row.quantity_on_hand ?? 0;
            const reorder = row.reorder_level ?? 5;
            const status = row.stock_status || (qty === 0 ? 'out_of_stock' : qty <= reorder ? 'low_stock' : 'in_stock');

            if (existing) {
              await tx.run(`
                UPDATE inventory_records
                SET zone_id = COALESCE(?, zone_id), quantity_on_hand = ?, reserved_qty = COALESCE(?, reserved_qty),
                    reorder_level = ?, stock_status = ?, last_counted_at = COALESCE(?, last_counted_at),
                    data_source = 'imported', import_batch_id = ?, updated_at = ${nowUtcExpr}
                WHERE id = ?
              `, [zoneId, qty, row.reserved_qty, reorder, status, row.last_counted_at, batchId, existing.id]);
              updated += 1;
            } else {
              await tx.run(`
                INSERT INTO inventory_records (
                  inventory_code, product_id, store_id, zone_id, quantity_on_hand, reserved_qty,
                  reorder_level, stock_status, last_counted_at, data_source, import_batch_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'imported', ?)
              `, [
                row.inventory_code || `INV-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
                prod.id,
                row.store_id,
                zoneId,
                qty,
                row.reserved_qty ?? 0,
                reorder,
                status,
                row.last_counted_at || new Date().toISOString(),
                batchId
              ]);
              inserted += 1;
            }
          } else if (sheet.datasetKey === 'rfid_events') {
            const reader = await tx.get('SELECT id, store_id, store_zone_id FROM rfid_readers WHERE LOWER(reader_code) = LOWER(?) AND deleted_at IS NULL', [row.reader_code]);
            const tag = await tx.get('SELECT id, product_id FROM rfid_tags WHERE LOWER(epc) = LOWER(?)', [row.tag_epc]);
            const storeId = row.store_id || reader?.store_id || 1;
            const zoneId = (await resolveZoneId(storeId, row.zone_code, tx)) || reader?.store_zone_id || null;
            const uid = row.event_uid || `IMP-${crypto.randomUUID().slice(0, 12)}`;
            await tx.run(`
              INSERT INTO rfid_events (
                event_uid, rfid_tag_id, tag_epc, rfid_reader_id, reader_code, store_id, store_zone_id,
                product_id, rssi, antenna_port, event_timestamp, status, is_simulated, source_type,
                event_type, pipeline, is_baseline, data_source_label, data_source, import_batch_id
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'csv', ?, 'physical', 0, 'IMPORTED', 'imported', ?)
            `, [
              uid,
              tag?.id || null,
              row.tag_epc,
              reader.id,
              row.reader_code,
              storeId,
              zoneId,
              tag?.product_id || null,
              row.rssi ?? -55,
              row.antenna_port ?? 1,
              row.event_timestamp,
              tag ? 'processed' : 'unmapped_tag',
              row.event_type || 'detection',
              batchId
            ]);
            inserted += 1;
          } else if (sheet.datasetKey === 'sales_transactions') {
            const prod = await tx.get('SELECT id FROM products WHERE LOWER(sku) = LOWER(?) AND deleted_at IS NULL', [row.sku]);
            const tag = row.tag_epc ? await tx.get('SELECT id FROM rfid_tags WHERE LOWER(epc) = LOWER(?)', [row.tag_epc]) : null;
            const existing = await tx.get('SELECT id FROM pos_transactions WHERE LOWER(transaction_ref) = LOWER(?)', [row.transaction_ref]);
            if (existing) {
              await tx.run(`
                UPDATE pos_transactions
                SET store_id = ?, product_id = ?, rfid_tag_id = COALESCE(?, rfid_tag_id),
                    quantity = ?, amount = ?, currency = COALESCE(?, currency),
                    payment_method = COALESCE(?, payment_method), purchased_at = ?,
                    is_simulated = 0, pipeline = 'physical', data_source = 'imported', import_batch_id = ?
                WHERE id = ?
              `, [
                row.store_id,
                prod.id,
                tag?.id || null,
                row.quantity,
                row.amount,
                row.currency || 'INR',
                row.payment_method || 'card',
                row.purchased_at,
                batchId,
                existing.id
              ]);
              updated += 1;
            } else {
              await tx.run(`
                INSERT INTO pos_transactions (
                  transaction_ref, store_id, product_id, rfid_tag_id, quantity, amount,
                  currency, payment_method, purchased_at, is_simulated, pipeline, is_baseline, data_source, import_batch_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'physical', 0, 'imported', ?)
              `, [
                row.transaction_ref,
                row.store_id,
                prod.id,
                tag?.id || null,
                row.quantity,
                row.amount,
                row.currency || 'INR',
                row.payment_method || 'card',
                row.purchased_at,
                batchId
              ]);
              inserted += 1;
            }
          } else if (sheet.datasetKey === 'store_zones') {
            const existing = await tx.get('SELECT id FROM store_zones WHERE store_id = ? AND LOWER(code) = LOWER(?) AND deleted_at IS NULL', [row.store_id, row.code]);
            if (existing) {
              await tx.run(`
                UPDATE store_zones
                SET name = ?, zone_type = COALESCE(?, zone_type), department = COALESCE(?, department),
                    floor_level = COALESCE(?, floor_level), description = COALESCE(?, description),
                    data_source = 'imported', import_batch_id = ?, updated_at = ${nowUtcExpr}
                WHERE id = ?
              `, [row.name, row.zone_type, row.department, row.floor_level, row.description, batchId, existing.id]);
              updated += 1;
            } else {
              await tx.run(`
                INSERT INTO store_zones (
                  store_id, code, name, zone_type, department, floor_level, description, data_source, import_batch_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'imported', ?)
              `, [
                row.store_id,
                row.code,
                row.name,
                row.zone_type || 'display',
                row.department || '',
                row.floor_level || 1,
                row.description || '',
                batchId
              ]);
              inserted += 1;
            }
          }
        }

        if (simulateFailure) {
          throw new Error('Simulated transaction failure for rollback verification');
        }

        await tx.run('UPDATE dataset_imports SET inserted_rows = ?, updated_rows = ? WHERE id = ?', [inserted, updated, batchId]);
        committedBatches.push({ batchId, batchCode, datasetKey: sheet.datasetKey, inserted, updated });
      }

      await recordAudit(tx, {
        actorUserId: user?.id,
        actorEmail: user?.email,
        action: 'DATASET_IMPORT_COMMITTED',
        resourceType: 'dataset_import',
        resourceId: committedBatches.map((b) => b.batchCode).join(','),
        ipAddress,
        metadata: { fileName: cached.fileName, batches: committedBatches },
      });
    });

    previewCache.delete(previewId);
    logger?.info?.('Dataset import committed', { batches: committedBatches });
    return { batches: committedBatches };
  }

  async function rollbackImport(batchId, { user, ipAddress = null }) {
    const batch = await adb.get('SELECT * FROM dataset_imports WHERE id = ?', [batchId]);
    if (!batch) {
      throw new Error('Import batch not found.');
    }
    if (batch.status === 'rolled_back') {
      throw new Error('Import batch has already been rolled back.');
    }

    const dataset = DATASET_MAP[batch.dataset_key];
    if (!dataset) {
      throw new Error(`Unsupported dataset for rollback: ${batch.dataset_key}`);
    }

    let deletedCount = 0;
    await adb.transaction(async (tx) => {
      const info = await tx.run(`DELETE FROM ${dataset.table} WHERE import_batch_id = ?`, [batchId]);
      deletedCount = Number(info.changes || 0);

      await tx.run(`
        UPDATE dataset_imports
        SET status = 'rolled_back',
            rolled_back_at = ${nowUtcExpr},
            rolled_back_by = ?
        WHERE id = ?
      `, [user?.id || null, batchId]);

      await recordAudit(tx, {
        actorUserId: user?.id,
        actorEmail: user?.email,
        action: 'DATASET_IMPORT_ROLLED_BACK',
        resourceType: 'dataset_import',
        resourceId: batch.batch_code,
        ipAddress,
        metadata: { batchId, datasetKey: batch.dataset_key, deletedCount },
      });
    });

    return { batchId, batchCode: batch.batch_code, deletedCount, status: 'rolled_back' };
  }

  async function getDatasetSummaries() {
    const prodCounts = await adb.all(`
      SELECT department, COUNT(*) AS cnt
      FROM products
      WHERE deleted_at IS NULL
      GROUP BY department
    `);
    const prodMap = Object.fromEntries(prodCounts.map((r) => [r.department, Number(r.cnt)]));

    const tagCount = Number((await adb.get('SELECT COUNT(*) AS cnt FROM rfid_tags'))?.cnt || 0);
    const invCount = Number((await adb.get('SELECT COUNT(*) AS cnt FROM inventory_records'))?.cnt || 0);
    const evtCount = Number((await adb.get('SELECT COUNT(*) AS cnt FROM rfid_events'))?.cnt || 0);
    const salesCount = Number((await adb.get('SELECT COUNT(*) AS cnt FROM pos_transactions'))?.cnt || 0);
    const zoneCount = Number((await adb.get('SELECT COUNT(*) AS cnt FROM store_zones WHERE deleted_at IS NULL'))?.cnt || 0);

    const countsByKey = {
      mens_collection: prodMap.men || 0,
      womens_collection: prodMap.women || 0,
      boys_collection: prodMap.boys || 0,
      girls_collection: prodMap.girls || 0,
      baby_collection: prodMap.baby || 0,
      rfid_tag_mapping: tagCount,
      inventory: invCount,
      rfid_events: evtCount,
      sales_transactions: salesCount,
      store_zones: zoneCount,
    };

    const lastImports = await adb.all(`
      SELECT dataset_key, MAX(created_at) AS last_imported_at
      FROM dataset_imports
      WHERE status = 'committed'
      GROUP BY dataset_key
    `);
    const lastMap = Object.fromEntries(lastImports.map((r) => [r.dataset_key, r.last_imported_at]));

    return DATASETS.map((d) => ({
      ...d,
      recordCount: countsByKey[d.key] || 0,
      lastImportedAt: lastMap[d.key] || null,
    }));
  }

  async function queryDatasetRecords({
    datasetKey,
    department = 'all',
    search = '',
    storeId = 'all',
    dataSource = 'all',
    stockStatus = 'all',
    category = 'all',
    sortBy = 'id',
    sortDir = 'desc',
    page = 1,
    pageSize = 25,
  }) {
    const dataset = DATASET_MAP[datasetKey];
    if (!dataset) throw new Error(`Unknown dataset: ${datasetKey}`);

    const safePage = Math.max(1, Number(page) || 1);
    const safePageSize = Math.min(200, Math.max(1, Number(pageSize) || 25));
    const offset = (safePage - 1) * safePageSize;
    const dir = String(sortDir).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const where = [];
    const params = [];

    if (dataset.table === 'products') {
      where.push('p.deleted_at IS NULL');
      if (dataset.department) {
        where.push('p.department = ?');
        params.push(dataset.department);
      } else if (department && department !== 'all') {
        where.push('p.department = ?');
        params.push(department);
      }
      if (storeId && storeId !== 'all') {
        where.push('p.store_id = ?');
        params.push(Number(storeId));
      }
      if (dataSource && dataSource !== 'all') {
        where.push('p.data_source = ?');
        params.push(dataSource);
      }
      if (stockStatus && stockStatus !== 'all') {
        where.push('p.stock_status = ?');
        params.push(stockStatus);
      }
      if (category && category !== 'all') {
        where.push('LOWER(pc.name) = LOWER(?)');
        params.push(category);
      }
      if (search) {
        const q = `%${search}%`;
        where.push(`(p.sku ${likeOp} ? OR p.name ${likeOp} ? OR p.brand ${likeOp} ? OR p.color ${likeOp} ? OR p.product_code ${likeOp} ?)`);
        params.push(q, q, q, q, q);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const allowedSort = {
        id: 'p.id',
        sku: 'p.sku',
        name: 'p.name',
        price_inr: 'p.price_inr',
        brand: 'p.brand',
        stock_status: 'p.stock_status',
        created_at: 'p.created_at',
      };
      const sortCol = allowedSort[sortBy] || 'p.id';

      const total = Number(
        (await adb.get(`SELECT COUNT(*) AS cnt FROM products p LEFT JOIN product_categories pc ON pc.id = p.category_id ${whereSql}`, params))?.cnt || 0
      );

      const rows = await adb.all(`
          SELECT
            p.id, p.product_code, p.sku, p.name, p.department, p.age_group,
            COALESCE(pc.name, p.subcategory, 'Uncategorized') AS category,
            p.subcategory, p.brand, p.region, COALESCE(NULLIF(p.fabric, ''), p.material) AS fabric,
            p.color, p.size, p.style, p.occasion,
            COALESCE(p.price_inr, p.unit_price) AS price_inr,
            p.image_url, p.store_id, s.name AS store_name, p.stock_status, p.data_source, p.created_at
          FROM products p
          LEFT JOIN product_categories pc ON pc.id = p.category_id
          LEFT JOIN stores s ON s.id = p.store_id
          ${whereSql}
          ORDER BY ${sortCol} ${dir}
          LIMIT ? OFFSET ?
        `, [...params, safePageSize, offset]);

      return { total, page: safePage, pageSize: safePageSize, rows };
    }

    if (datasetKey === 'rfid_tag_mapping') {
      if (storeId && storeId !== 'all') {
        where.push('t.store_id = ?');
        params.push(Number(storeId));
      }
      if (dataSource && dataSource !== 'all') {
        where.push('t.data_source = ?');
        params.push(dataSource);
      }
      if (department && department !== 'all') {
        where.push('p.department = ?');
        params.push(department);
      }
      if (search) {
        const q = `%${search}%`;
        where.push(`(t.epc ${likeOp} ? OR t.garment_unit_code ${likeOp} ? OR p.sku ${likeOp} ? OR p.name ${likeOp} ?)`);
        params.push(q, q, q, q);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const allowedSort = { id: 't.id', epc: 't.epc', sku: 'p.sku', status: 't.status', created_at: 't.created_at' };
      const sortCol = allowedSort[sortBy] || 't.id';

      const total = Number(
        (await adb.get(`SELECT COUNT(*) AS cnt FROM rfid_tags t LEFT JOIN products p ON p.id = t.product_id ${whereSql}`, params))?.cnt || 0
      );
      const rows = await adb.all(`
          SELECT
            t.id, t.epc, t.garment_unit_code, p.sku, p.name AS product_name, p.department,
            COALESCE(NULLIF(t.size, ''), p.size) AS size,
            COALESCE(NULLIF(t.color, ''), p.color) AS color,
            t.store_id, s.name AS store_name, z.code AS zone_code, t.status, t.data_source, t.last_seen_at, t.created_at
          FROM rfid_tags t
          LEFT JOIN products p ON p.id = t.product_id
          LEFT JOIN stores s ON s.id = t.store_id
          LEFT JOIN store_zones z ON z.id = t.zone_id
          ${whereSql}
          ORDER BY ${sortCol} ${dir}
          LIMIT ? OFFSET ?
        `, [...params, safePageSize, offset]);

      return { total, page: safePage, pageSize: safePageSize, rows };
    }

    if (datasetKey === 'inventory') {
      if (storeId && storeId !== 'all') {
        where.push('ir.store_id = ?');
        params.push(Number(storeId));
      }
      if (dataSource && dataSource !== 'all') {
        where.push('ir.data_source = ?');
        params.push(dataSource);
      }
      if (stockStatus && stockStatus !== 'all') {
        where.push('ir.stock_status = ?');
        params.push(stockStatus);
      }
      if (department && department !== 'all') {
        where.push('p.department = ?');
        params.push(department);
      }
      if (search) {
        const q = `%${search}%`;
        where.push(`(ir.inventory_code ${likeOp} ? OR p.sku ${likeOp} ? OR p.name ${likeOp} ?)`);
        params.push(q, q, q);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const allowedSort = { id: 'ir.id', sku: 'p.sku', quantity_on_hand: 'ir.quantity_on_hand', stock_status: 'ir.stock_status' };
      const sortCol = allowedSort[sortBy] || 'ir.id';

      const total = Number(
        (await adb.get(`SELECT COUNT(*) AS cnt FROM inventory_records ir JOIN products p ON p.id = ir.product_id ${whereSql}`, params))?.cnt || 0
      );
      const rows = await adb.all(`
          SELECT
            ir.id, ir.inventory_code, p.sku, p.name AS product_name, p.department,
            ir.store_id, s.name AS store_name, z.code AS zone_code,
            ir.quantity_on_hand, ir.reserved_qty, ir.reorder_level, ir.stock_status,
            ir.last_counted_at, ir.data_source
          FROM inventory_records ir
          JOIN products p ON p.id = ir.product_id
          LEFT JOIN stores s ON s.id = ir.store_id
          LEFT JOIN store_zones z ON z.id = ir.zone_id
          ${whereSql}
          ORDER BY ${sortCol} ${dir}
          LIMIT ? OFFSET ?
        `, [...params, safePageSize, offset]);

      return { total, page: safePage, pageSize: safePageSize, rows };
    }

    if (datasetKey === 'rfid_events') {
      if (storeId && storeId !== 'all') {
        where.push('e.store_id = ?');
        params.push(Number(storeId));
      }
      if (dataSource && dataSource !== 'all') {
        where.push('e.data_source = ?');
        params.push(dataSource);
      }
      if (department && department !== 'all') {
        where.push('p.department = ?');
        params.push(department);
      }
      if (search) {
        const q = `%${search}%`;
        where.push(`(e.event_uid ${likeOp} ? OR e.tag_epc ${likeOp} ? OR e.reader_code ${likeOp} ? OR p.sku ${likeOp} ?)`);
        params.push(q, q, q, q);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const allowedSort = { id: 'e.id', event_timestamp: 'e.event_timestamp', tag_epc: 'e.tag_epc', rssi: 'e.rssi' };
      const sortCol = allowedSort[sortBy] || 'e.event_timestamp';

      const total = Number(
        (await adb.get(`SELECT COUNT(*) AS cnt FROM rfid_events e LEFT JOIN products p ON p.id = e.product_id ${whereSql}`, params))?.cnt || 0
      );
      const rows = await adb.all(`
          SELECT
            e.id, e.event_uid, e.tag_epc, e.reader_code, e.store_id, s.name AS store_name,
            z.code AS zone_code, p.sku, p.department, e.rssi, e.antenna_port,
            e.event_type, e.status, e.data_source, e.event_timestamp
          FROM rfid_events e
          LEFT JOIN products p ON p.id = e.product_id
          LEFT JOIN stores s ON s.id = e.store_id
          LEFT JOIN store_zones z ON z.id = e.store_zone_id
          ${whereSql}
          ORDER BY ${sortCol} ${dir}
          LIMIT ? OFFSET ?
        `, [...params, safePageSize, offset]);

      return { total, page: safePage, pageSize: safePageSize, rows };
    }

    if (datasetKey === 'sales_transactions') {
      if (storeId && storeId !== 'all') {
        where.push('pt.store_id = ?');
        params.push(Number(storeId));
      }
      if (dataSource && dataSource !== 'all') {
        where.push('pt.data_source = ?');
        params.push(dataSource);
      }
      if (department && department !== 'all') {
        where.push('p.department = ?');
        params.push(department);
      }
      if (search) {
        const q = `%${search}%`;
        where.push(`(pt.transaction_ref ${likeOp} ? OR p.sku ${likeOp} ? OR p.name ${likeOp} ?)`);
        params.push(q, q, q);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const allowedSort = { id: 'pt.id', purchased_at: 'pt.purchased_at', amount: 'pt.amount', quantity: 'pt.quantity' };
      const sortCol = allowedSort[sortBy] || 'pt.purchased_at';

      const total = Number(
        (await adb.get(`SELECT COUNT(*) AS cnt FROM pos_transactions pt JOIN products p ON p.id = pt.product_id ${whereSql}`, params))?.cnt || 0
      );
      const rows = await adb.all(`
          SELECT
            pt.id, pt.transaction_ref, p.sku, p.name AS product_name, p.department,
            t.epc AS tag_epc, pt.store_id, s.name AS store_name, pt.quantity,
            pt.amount, pt.currency, pt.payment_method, pt.data_source, pt.purchased_at
          FROM pos_transactions pt
          JOIN products p ON p.id = pt.product_id
          LEFT JOIN rfid_tags t ON t.id = pt.rfid_tag_id
          LEFT JOIN stores s ON s.id = pt.store_id
          ${whereSql}
          ORDER BY ${sortCol} ${dir}
          LIMIT ? OFFSET ?
        `, [...params, safePageSize, offset]);

      return { total, page: safePage, pageSize: safePageSize, rows };
    }

    // store_zones
    where.push('z.deleted_at IS NULL');
    if (storeId && storeId !== 'all') {
      where.push('z.store_id = ?');
      params.push(Number(storeId));
    }
    if (dataSource && dataSource !== 'all') {
      where.push('z.data_source = ?');
      params.push(dataSource);
    }
    if (department && department !== 'all') {
      where.push('z.department = ?');
      params.push(department);
    }
    if (search) {
      const q = `%${search}%`;
      where.push(`(z.code ${likeOp} ? OR z.name ${likeOp} ? OR z.zone_type ${likeOp} ?)`);
      params.push(q, q, q);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const allowedSort = { id: 'z.id', code: 'z.code', name: 'z.name', zone_type: 'z.zone_type' };
    const sortCol = allowedSort[sortBy] || 'z.id';

    const total = Number((await adb.get(`SELECT COUNT(*) AS cnt FROM store_zones z ${whereSql}`, params))?.cnt || 0);
    const rows = await adb.all(`
        SELECT
          z.id, z.store_id, s.name AS store_name, z.code, z.name, z.zone_type,
          z.department, z.floor_level, z.description, z.data_source, z.created_at
        FROM store_zones z
        LEFT JOIN stores s ON s.id = z.store_id
        ${whereSql}
        ORDER BY ${sortCol} ${dir}
        LIMIT ? OFFSET ?
      `, [...params, safePageSize, offset]);

    return { total, page: safePage, pageSize: safePageSize, rows };
  }

  async function listImportHistory(datasetKey = 'all', limit = 50) {
    const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
    if (datasetKey && datasetKey !== 'all') {
      return adb.all('SELECT * FROM dataset_imports WHERE dataset_key = ? ORDER BY created_at DESC LIMIT ?', [datasetKey, safeLimit]);
    }
    return adb.all('SELECT * FROM dataset_imports ORDER BY created_at DESC LIMIT ?', [safeLimit]);
  }

  async function generateTemplateWorkbook(datasetKey = 'all') {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'StyleHub RetailPulse';
    const targetKeys = datasetKey === 'all' ? DATASETS.map((d) => d.key) : [datasetKey];

    for (const key of targetKeys) {
      const ds = DATASET_MAP[key];
      const fields = DATASET_FIELDS[key];
      if (!ds || !fields) continue;
      const ws = wb.addWorksheet(ds.label.slice(0, 31));
      ws.columns = fields.map((f) => ({
        header: f.label,
        key: f.key,
        width: Math.max(16, f.label.length + 4),
      }));
      ws.getRow(1).font = { bold: true };
      const sample = SAMPLE_ROWS[key];
      if (sample) ws.addRow(sample);
    }
    return wb.xlsx.writeBuffer();
  }

  async function exportDatasetBuffer({ datasetKey, filters = {}, columns = null, format = 'xlsx' }) {
    const result = await queryDatasetRecords({
      datasetKey,
      ...filters,
      page: 1,
      pageSize: 10000,
    });
    const rows = result.rows || [];
    const availableKeys = rows.length > 0 ? Object.keys(rows[0]) : (DATASET_FIELDS[datasetKey] || []).map((f) => f.key);
    const cols = Array.isArray(columns) && columns.length > 0 ? columns.filter((c) => availableKeys.includes(c)) : availableKeys;

    if (format === 'csv') {
      const headerLine = cols.map(csvEscape).join(',');
      const dataLines = rows.map((r) => cols.map((c) => csvEscape(r[c] ?? '')).join(','));
      return {
        buffer: Buffer.from([headerLine, ...dataLines].join('\n'), 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        ext: 'csv',
        rowCount: rows.length,
      };
    }

    const wb = new ExcelJS.Workbook();
    const ds = DATASET_MAP[datasetKey];
    const ws = wb.addWorksheet((ds?.label || datasetKey).slice(0, 31));
    ws.columns = cols.map((c) => ({ header: c, key: c, width: 20 }));
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      const rowData = {};
      for (const c of cols) {
        rowData[c] = typeof r[c] === 'string' ? neutralizeCsvFormula(r[c]) : r[c];
      }
      ws.addRow(rowData);
    }
    const buf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buf),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: 'xlsx',
      rowCount: rows.length,
    };
  }

  async function generateErrorReportBuffer(errors = [], format = 'xlsx') {
    const normalized = (errors || []).map((e) => ({
      rowNumber: e.rowNumber ?? '',
      datasetKey: e.datasetKey ?? '',
      errors: Array.isArray(e.errors) ? e.errors.join('; ') : String(e.errors || ''),
      rawData: JSON.stringify(e.raw || {}),
    }));

    if (format === 'csv') {
      const header = ['Row Number', 'Dataset', 'Error Reasons', 'Raw Data'].map(csvEscape).join(',');
      const lines = normalized.map((r) => [r.rowNumber, r.datasetKey, r.errors, r.rawData].map(csvEscape).join(','));
      return {
        buffer: Buffer.from([header, ...lines].join('\n'), 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        ext: 'csv',
      };
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Import Errors');
    ws.columns = [
      { header: 'Row Number', key: 'rowNumber', width: 14 },
      { header: 'Dataset', key: 'datasetKey', width: 22 },
      { header: 'Error Reasons', key: 'errors', width: 52 },
      { header: 'Raw Data', key: 'rawData', width: 60 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const r of normalized) ws.addRow(r);
    return {
      buffer: Buffer.from(await wb.xlsx.writeBuffer()),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: 'xlsx',
    };
  }

  return {
    DATASETS,
    DATASET_FIELDS,
    getDatasetSummaries,
    queryDatasetRecords,
    listImportHistory,
    parseAndPreviewUpload,
    revalidatePreview,
    confirmImport,
    rollbackImport,
    generateTemplateWorkbook,
    exportDatasetBuffer,
    generateErrorReportBuffer,
  };
}

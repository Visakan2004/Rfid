import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { openDatabase, withTransaction } from './connection.js';
import { runMigrations } from './migrate.js';
import { config } from '../config.js';
import { recalculateAllSessions } from '../services/sessionizationService.js';

const __filename = fileURLToPath(import.meta.url);

export const PERMISSIONS = [
  ['dashboard.view', 'dashboard', 'view', 'View Executive Overview and live dress overview'],
  ['rfid.view', 'rfid', 'view', 'View RFID readers, tags, and detection event logs'],
  ['rfid.manage', 'rfid', 'manage', 'Add, edit, configure, and deactivate RFID readers and tags'],
  ['rfid.ingest', 'rfid', 'ingest', 'Ingest or simulate RFID events and CSV imports'],
  ['analytics.view', 'analytics', 'view', 'View dress interaction, size, colour, and store zone analytics'],
  ['products.view', 'products', 'view', 'View dress catalog and dress performance intelligence'],
  ['products.manage', 'products', 'manage', 'Create, edit, and archive dresses'],
  ['stores.view', 'stores', 'view', 'View stores, zones, and layout analytics'],
  ['stores.manage', 'stores', 'manage', 'Manage stores, zones, and floor layouts'],
  ['reports.view', 'reports', 'view', 'View and preview dress analytics reports'],
  ['reports.export', 'reports', 'export', 'Generate and export PDF, CSV, and Excel reports'],
  ['admin.users', 'admin', 'users', 'Manage user accounts and store assignments'],
  ['admin.roles', 'admin', 'roles', 'Manage roles and permission assignments'],
  ['admin.audit', 'admin', 'audit', 'View immutable security and administrative audit logs'],
  ['settings.view', 'settings', 'view', 'View platform and analytics settings'],
  ['settings.manage', 'settings', 'manage', 'Modify system, RFID, analytics, and retention settings'],
];

export const ROLE_DEFS = [
  {
    name: 'Super Admin',
    slug: 'super_admin',
    description: 'Full platform access across all boutiques, users, permissions, and system configurations.',
    permissions: PERMISSIONS.map((p) => p[0]),
  },
  {
    name: 'Store Manager',
    slug: 'store_manager',
    description: 'Manage assigned boutique, dress catalog, zones, RFID devices, analytics, and reports.',
    permissions: [
      'dashboard.view', 'rfid.view', 'rfid.manage', 'rfid.ingest',
      'analytics.view', 'products.view', 'products.manage',
      'stores.view', 'stores.manage', 'reports.view', 'reports.export', 'settings.view',
    ],
  },
  {
    name: 'Analyst',
    slug: 'analyst',
    description: 'Analyze dress interaction trends, compare silhouettes/sizes/colours, and export reports.',
    permissions: [
      'dashboard.view', 'rfid.view', 'analytics.view',
      'products.view', 'stores.view', 'reports.view', 'reports.export', 'settings.view',
    ],
  },
  {
    name: 'Staff',
    slug: 'staff',
    description: 'Operational access to assigned RFID devices and limited dress interaction views.',
    permissions: [
      'dashboard.view', 'rfid.view', 'products.view', 'stores.view',
    ],
  },
];

export const DEFAULT_SETTINGS = [
  ['platform_name', 'RetailPulse Fashion Analytics', 'string', 'general', 'Platform display name'],
  ['default_timezone', 'UTC', 'string', 'general', 'Default timezone for analytics and reports'],
  ['date_format', 'YYYY-MM-DD', 'string', 'general', 'Default display date format'],
  ['session_inactivity_timeout_sec', '180', 'number', 'analytics', 'Maximum gap in seconds before starting a new dress interaction session'],
  ['duplicate_window_sec', '5', 'number', 'rfid', 'Suppress identical reader/tag pings within this many seconds'],
  ['short_session_max_sec', '15', 'number', 'analytics', 'Maximum duration (sec) classified as a short interaction'],
  ['medium_session_max_sec', '60', 'number', 'analytics', 'Maximum duration (sec) classified as a medium interaction'],
  ['zone_transition_window_sec', '300', 'number', 'analytics', 'Maximum gap (sec) to infer zone-to-zone dress movement'],
  ['session_rule_version', 'v1', 'string', 'analytics', 'Current sessionization algorithm rule tag'],
  ['reader_warning_threshold_sec', '120', 'number', 'rfid', 'Seconds without heartbeat before reader status becomes warning'],
  ['reader_offline_threshold_sec', '300', 'number', 'rfid', 'Seconds without heartbeat before reader status becomes offline'],
  ['alerts_enabled', 'true', 'boolean', 'notifications', 'Enable automated threshold-based system alerts'],
  ['alert_reader_offline', 'true', 'boolean', 'notifications', 'Trigger alert when a configured live reader goes offline'],
  ['alert_unusual_volume', 'true', 'boolean', 'notifications', 'Trigger alert when hourly event volume exceeds baseline'],
  ['retention_raw_events_days', '180', 'number', 'retention', 'Days to retain raw RFID detection events'],
  ['retention_audit_logs_days', '365', 'number', 'retention', 'Days to retain security audit logs'],
  ['require_strong_passwords', 'true', 'boolean', 'security', 'Enforce uppercase, lowercase, and numeric complexity'],
];

const DRESS_CATALOG = [
  { sku: 'DRS-EVN-101', name: 'Velvet Aubergine Column Gown', type: 'Evening Gown', size: 'M', color: 'Aubergine', price: 480, storeIdx: 0, zoneKey: 'evening', weight: 16, imageUrl: '/images/dresses/drs-evn-101.jpg', desc: 'Floor-length bias-cut silk velvet gown with subtle cowl back.' },
  { sku: 'DRS-CKT-102', name: 'Rosewood Silk Satin Cocktail Dress', type: 'Cocktail Dress', size: 'S', color: 'Muted Rose', price: 325, storeIdx: 0, zoneKey: 'cocktail', weight: 14, imageUrl: '/images/dresses/drs-ckt-102.svg', desc: 'Draped midi cocktail silhouette in hammered mulberry silk.' },
  { sku: 'DRS-MID-103', name: 'Noir Tailored Crepe Midi Dress', type: 'Midi Dress', size: 'M', color: 'Midnight Black', price: 295, storeIdx: 0, zoneKey: 'cocktail', weight: 13, imageUrl: '/images/dresses/drs-mid-103.svg', desc: 'Structured Italian crepe midi with square neckline.' },
  { sku: 'DRS-WRP-104', name: 'Ivory Linen Belted Wrap Dress', type: 'Wrap Dress', size: 'S', color: 'Warm Ivory', price: 215, storeIdx: 0, zoneKey: 'daywear', weight: 9, imageUrl: '/images/dresses/drs-wrp-104.svg', desc: 'Breathable Belgian linen wrap dress with horn buckle belt.' },
  { sku: 'DRS-SLP-105', name: 'Champagne Charmeuse Slip Dress', type: 'Slip Dress', size: 'XS', color: 'Champagne', price: 260, storeIdx: 0, zoneKey: 'entrance', weight: 12, imageUrl: '/images/dresses/drs-slp-105.svg', desc: 'Bias-cut satin slip dress with adjustable delicate straps.' },
  { sku: 'DRS-EVN-106', name: 'Plum Pleated Chiffon Gala Dress', type: 'Evening Gown', size: 'L', color: 'Fashion Plum', price: 540, storeIdx: 0, zoneKey: 'evening', weight: 11, imageUrl: '/images/dresses/drs-evn-106.jpg', desc: 'Sunburst-pleated chiffon evening gown with cape sleeve.' },
  { sku: 'DRS-SHRT-107', name: 'Dusty Mauve Poplin Shirt Dress', type: 'Shirt Dress', size: 'M', color: 'Dusty Mauve', price: 195, storeIdx: 0, zoneKey: 'daywear', weight: 7, imageUrl: '/images/dresses/drs-shrt-107.svg', desc: 'Crisp organic cotton poplin midi shirt dress.' },
  { sku: 'DRS-MAX-108', name: 'Emerald Tiered Georgette Maxi', type: 'Maxi Dress', size: 'L', color: 'Emerald', price: 365, storeIdx: 0, zoneKey: 'fitting', weight: 0, imageUrl: '/images/dresses/drs-max-108.svg', desc: 'Flowing tiered georgette maxi ideal for occasionwear.' },
  { sku: 'DRS-CKT-201', name: 'Blush Organza Fit & Flare Dress', type: 'Cocktail Dress', size: 'S', color: 'Soft Rose', price: 345, storeIdx: 1, zoneKey: 'atrium', weight: 11, imageUrl: '/images/dresses/drs-ckt-201.svg', desc: 'Sculpted bodice with sheer silk organza skirt.' },
  { sku: 'DRS-MID-202', name: 'Espresso Rib-Knit Sculpt Midi', type: 'Midi Dress', size: 'M', color: 'Espresso', price: 240, storeIdx: 1, zoneKey: 'salon', weight: 9, imageUrl: '/images/dresses/drs-mid-202.svg', desc: 'Fine-gauge merino blend rib-knit midi dress.' },
  { sku: 'DRS-MAX-203', name: 'Ivory Broderie Resort Maxi', type: 'Maxi Dress', size: 'XL', color: 'Warm Ivory', price: 290, storeIdx: 1, zoneKey: 'resort', weight: 0, imageUrl: '/images/dresses/drs-max-203.jpg', desc: 'Embroidered eyelet cotton resort maxi.' },
  { sku: 'DRS-SLP-204', name: 'Ruby Satin Asymmetric Slip', type: 'Slip Dress', size: 'XS', color: 'Burgundy', price: 275, storeIdx: 1, zoneKey: 'salon', weight: 0, imageUrl: '/images/dresses/drs-slp-204.svg', desc: 'Asymmetric hem evening slip in heavyweight satin.' },
  { sku: 'DRS-MIN-109', name: 'Cobalt Bouclé Tweed Mini Dress', type: 'Mini Dress', size: 'S', color: 'Cobalt Blue', price: 265, storeIdx: 0, zoneKey: 'cocktail', weight: 13, imageUrl: '/images/dresses/drs-min-109.svg', desc: 'Tailored French-tweed mini dress with silver buttons and patch pockets.' },
  { sku: 'DRS-EVN-110', name: 'Midnight Sequin Halter Gown', type: 'Evening Gown', size: 'M', color: 'Midnight Blue', price: 590, storeIdx: 0, zoneKey: 'evening', weight: 15, imageUrl: '/images/dresses/drs-evn-110.svg', desc: 'Hand-embellished midnight navy sequin halter gown.' },
  { sku: 'DRS-CKT-111', name: 'Sage Draped Silk Cocktail Dress', type: 'Cocktail Dress', size: 'M', color: 'Sage Green', price: 340, storeIdx: 0, zoneKey: 'entrance', weight: 12, imageUrl: '/images/dresses/drs-ckt-111.svg', desc: 'Asymmetrical draped silk-crepe cocktail silhouette.' },
  { sku: 'DRS-WRP-112', name: 'Terracotta Cotton Poplin Wrap Dress', type: 'Wrap Dress', size: 'L', color: 'Terracotta', price: 225, storeIdx: 0, zoneKey: 'daywear', weight: 10, imageUrl: '/images/dresses/drs-wrp-112.svg', desc: 'Crisp organic cotton poplin wrap dress with waist sash.' },
  { sku: 'DRS-MIN-113', name: 'Powder Blue Jacquard Shift Mini', type: 'Mini Dress', size: 'XS', color: 'Powder Blue', price: 250, storeIdx: 0, zoneKey: 'entrance', weight: 11, imageUrl: '/images/dresses/drs-min-113.svg', desc: 'Botanical jacquard mini shift dress with tailored princess seams.' },
  { sku: 'DRS-MID-114', name: 'Charcoal Wool Belted Midi Dress', type: 'Midi Dress', size: 'XL', color: 'Charcoal Slate', price: 310, storeIdx: 0, zoneKey: 'fitting', weight: 8, imageUrl: '/images/dresses/drs-mid-114.svg', desc: 'Fine Italian virgin-wool midi dress with sleek leather-trim belt.' },
  { sku: 'DRS-MAX-205', name: 'Periwinkle Silk Chiffon Halter Maxi', type: 'Maxi Dress', size: 'S', color: 'Periwinkle', price: 385, storeIdx: 1, zoneKey: 'atrium', weight: 12, imageUrl: '/images/dresses/drs-max-205.svg', desc: 'Gossamer pleated silk chiffon halter maxi in soft periwinkle.' },
  { sku: 'DRS-SLP-206', name: 'Teal Hammered Satin Bias Slip', type: 'Slip Dress', size: 'M', color: 'Teal Satin', price: 285, storeIdx: 1, zoneKey: 'salon', weight: 10, imageUrl: '/images/dresses/drs-slp-206.svg', desc: 'Bias-cut hammered satin slip dress in deep ocean teal.' },
  { sku: 'DRS-SHRT-207', name: 'Crisp Sky Striped Poplin Shirt Dress', type: 'Shirt Dress', size: 'XXL', color: 'Sky Blue', price: 210, storeIdx: 1, zoneKey: 'resort', weight: 8, imageUrl: '/images/dresses/drs-shrt-207.svg', desc: 'Relaxed resort stripe poplin shirt dress with contrast collar.' },
  { sku: 'DRS-CKT-208', name: 'Crimson Velvet Ruched Cocktail Dress', type: 'Cocktail Dress', size: 'XXS', color: 'Crimson', price: 360, storeIdx: 1, zoneKey: 'salon', weight: 9, imageUrl: '/images/dresses/drs-ckt-208.svg', desc: 'Sculpted ruched silk-velvet cocktail dress in deep crimson.' },
  { sku: 'DRS-MIN-209', name: 'Pearl Ivory Lace A-Line Mini', type: 'Mini Dress', size: 'S', color: 'Pearl White', price: 295, storeIdx: 1, zoneKey: 'atrium', weight: 11, imageUrl: '/images/dresses/drs-min-209.svg', desc: 'Delicate corded floral lace A-line bridal & resort mini.' },
  { sku: 'DRS-WRP-210', name: 'Lavender Silk Jersey Draped Wrap', type: 'Wrap Dress', size: 'L', color: 'Lavender Mist', price: 270, storeIdx: 1, zoneKey: 'resort', weight: 0, imageUrl: '/images/dresses/drs-wrp-210.svg', desc: 'Soft silk-jersey draped wrap silhouette in pastel lavender.' },
];

export const DEPARTMENT_CATEGORIES = [
  // Men's Wear (12)
  ['men', 'Shirts', 'men-shirts', 'Formal, Oxford, linen, and casual tailored shirts for men', 10],
  ['men', 'T-Shirts', 'men-t-shirts', 'Crew neck, Supima, and graphic cotton tees for men', 20],
  ['men', 'Polo Shirts', 'men-polo-shirts', 'Classic pique knit and mercerized polos for men', 30],
  ['men', 'Trousers', 'men-trousers', 'Tailored wool, pleated, and chino trousers for men', 40],
  ['men', 'Jeans', 'men-jeans', 'Selvedge, slim, and tapered denim jeans for men', 50],
  ['men', 'Jackets', 'men-jackets', 'Bomber, suede overshirt, and outerwear jackets for men', 60],
  ['men', 'Blazers', 'men-blazers', 'Single-breasted and structured tailored blazers for men', 70],
  ['men', 'Suits', 'men-suits', 'Two-piece and three-piece formal suiting for men', 80],
  ['men', 'Traditional Wear', 'men-traditional-wear', 'Bandhgala, sherwani, and ceremonial menswear', 90],
  ['men', 'Ethnic Wear', 'men-ethnic-wear', 'Festive kurtas, handloom sets, and Nehru jackets for men', 100],
  ['men', 'Shorts', 'men-shorts', 'Tailored chino and resort shorts for men', 110],
  ['men', "Other Men's Clothing", 'men-other', 'Additional menswear essentials and seasonal capsules', 120],
  // Women's Wear (15 — preserving existing 'dresses' slug)
  ['women', 'Dresses', 'dresses', 'Signature cocktail, midi, maxi, wrap, slip, and mini dresses', 10],
  ['women', 'Gowns', 'women-gowns', 'Floor-length evening, bridal, and gala gowns for women', 20],
  ['women', 'Tops', 'women-tops', 'Silk blouses, camisoles, and statement tops for women', 30],
  ['women', 'Shirts', 'women-shirts', 'Tailored poplin and silk button-down shirts for women', 40],
  ['women', 'T-Shirts', 'women-t-shirts', 'Fine cotton and modal jersey t-shirts for women', 50],
  ['women', 'Trousers', 'women-trousers', 'Wide-leg tailored and crepe trousers for women', 60],
  ['women', 'Jeans', 'women-jeans', 'High-rise, straight, and wide-leg denim jeans for women', 70],
  ['women', 'Skirts', 'women-skirts', 'Pleated midi, satin bias, and A-line skirts for women', 80],
  ['women', 'Kurtis', 'women-kurtis', 'Embroidered Chikankari and contemporary kurtis for women', 90],
  ['women', 'Sarees', 'women-sarees', 'Kanjivaram, Banarasi silk, and handloom drapes for women', 100],
  ['women', 'Salwar Suits', 'women-salwar-suits', 'Anarkali, straight-cut, and festive salwar suit sets', 110],
  ['women', 'Jackets', 'women-jackets', 'Cropped tweed, leather, and tailored jackets for women', 120],
  ['women', 'Traditional Wear', 'women-traditional-wear', 'Lehengas, ceremonial ensembles, and heritage bridal wear', 130],
  ['women', 'Ethnic Wear', 'women-ethnic-wear', 'Festive ethnic separates, dupattas, and fusion sets', 140],
  ['women', "Other Women's Clothing", 'women-other', 'Additional womenswear essentials and seasonal capsules', 150],
];

const FASHION_EXPANSION_CATALOG = [
  // Men's Wear (12 products across flagship & Beverly Hills)
  { sku: 'MEN-SHT-301', department: 'men', categorySlug: 'men-shirts', subcategory: 'Oxford Button-Down', brand: 'Savile & Co.', material: '100% Egyptian Oxford Cotton', availableSizes: 'S, M, L, XL, XXL', name: 'Sky Oxford Tailored Dress Shirt', size: 'L', color: 'Sky Blue', price: 145, storeIdx: 0, zoneKey: 'menShirts', weight: 14, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-sht-301.svg', desc: 'Crisp yarn-dyed Egyptian cotton Oxford shirt with mother-of-pearl buttons.' },
  { sku: 'MEN-SHT-302', department: 'men', categorySlug: 'men-shirts', subcategory: 'Linen Casual Shirt', brand: 'Savile & Co.', material: 'Belgian Flax Linen', availableSizes: 'S, M, L, XL', name: 'Ivory Camp-Collar Linen Shirt', size: 'M', color: 'Warm Ivory', price: 135, storeIdx: 1, zoneKey: 'bhMen', weight: 10, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-sht-302.svg', desc: 'Airy washed Belgian linen resort shirt for effortless warm-weather tailoring.' },
  { sku: 'MEN-TEE-303', department: 'men', categorySlug: 'men-t-shirts', subcategory: 'Supima Crew Tee', brand: 'Atelier Essential', material: '240gsm Supima Cotton', availableSizes: 'XS, S, M, L, XL, XXL', name: 'Obsidian Heavyweight Crew T-Shirt', size: 'M', color: 'Obsidian Black', price: 68, storeIdx: 0, zoneKey: 'menCasual', weight: 12, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-tee-303.svg', desc: 'Dense combed Supima cotton jersey tee with clean ribbed crew neckline.' },
  { sku: 'MEN-PLO-304', department: 'men', categorySlug: 'men-polo-shirts', subcategory: 'Mercerized Pique Polo', brand: 'Savile & Co.', material: 'Mercerized Pima Pique', availableSizes: 'S, M, L, XL, XXL', name: 'Midnight Mercerized Knit Polo', size: 'L', color: 'Midnight Navy', price: 115, storeIdx: 0, zoneKey: 'menCasual', weight: 11, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-plo-304.svg', desc: 'Silk-touch mercerized pima polo with concealed tonal placket.' },
  { sku: 'MEN-TRS-305', department: 'men', categorySlug: 'men-trousers', subcategory: 'Pleated Wool Trousers', brand: 'Vance Menswear', material: 'Super 120s Virgin Wool', availableSizes: '30, 32, 34, 36', name: 'Charcoal Pleated Worsted Trousers', size: '32', color: 'Charcoal Slate', price: 245, storeIdx: 0, zoneKey: 'menShirts', weight: 11, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-trs-305.svg', desc: 'Single-pleat high-twist wool trousers with side waist adjusters.' },
  { sku: 'MEN-JNS-306', department: 'men', categorySlug: 'men-jeans', subcategory: 'Selvedge Tapered Jeans', brand: 'Atelier Denim', material: '13.5oz Japanese Selvedge Denim', availableSizes: '28, 30, 32, 34, 36', name: 'Raw Indigo Selvedge Tapered Jeans', size: '32', color: 'Deep Indigo', price: 210, storeIdx: 0, zoneKey: 'menCasual', weight: 13, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-jns-306.svg', desc: 'Rope-dyed red-line selvedge denim woven in Okayama with tapered leg.' },
  { sku: 'MEN-JKT-307', department: 'men', categorySlug: 'men-jackets', subcategory: 'Suede Bomber Jacket', brand: 'Vance Menswear', material: 'Italian Calf Suede', availableSizes: 'S, M, L, XL', name: 'Espresso Italian Suede Bomber', size: 'L', color: 'Espresso Brown', price: 690, storeIdx: 1, zoneKey: 'bhMen', weight: 10, stockStatus: 'low_stock', imageUrl: '/images/fashion/men-jkt-307.svg', desc: 'Supple matte calf suede bomber finished with brushed palladium hardware.' },
  { sku: 'MEN-BLZ-308', department: 'men', categorySlug: 'men-blazers', subcategory: 'Unstructured Blazer', brand: 'Savile & Co.', material: 'Wool-Silk-Linen Hopsack', availableSizes: '38, 40, 42, 44', name: 'Royal Cobalt Hopsack Blazer', size: '40', color: 'Cobalt Blue', price: 495, storeIdx: 0, zoneKey: 'menShirts', weight: 12, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-blz-308.svg', desc: 'Neapolitan shoulder single-breasted hopsack blazer with horn buttons.' },
  { sku: 'MEN-SUT-309', department: 'men', categorySlug: 'men-suits', subcategory: 'Two-Piece Wool Suit', brand: 'Vance Menswear', material: 'Super 130s Italian Wool', availableSizes: '38, 40, 42, 44', name: 'Anthracite Executive Two-Piece Suit', size: '42', color: 'Anthracite Grey', price: 980, storeIdx: 0, zoneKey: 'menShirts', weight: 9, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-sut-309.svg', desc: 'Half-canvas tailored peak-lapel two-piece suit with matching flat-front trousers.' },
  { sku: 'MEN-TRD-310', department: 'men', categorySlug: 'men-traditional-wear', subcategory: 'Bandhgala Achkan', brand: 'Heritage Looms', material: 'Handwoven Silk-Wool Jacquard', availableSizes: 'S, M, L, XL', name: 'Royal Ivory Textured Bandhgala', size: 'L', color: 'Royal Ivory', price: 620, storeIdx: 0, zoneKey: 'womenEthnic', weight: 8, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-trd-310.svg', desc: 'Ceremonial tonal silk jacquard Bandhgala jacket with metallic crest buttons.' },
  { sku: 'MEN-ETH-311', department: 'men', categorySlug: 'men-ethnic-wear', subcategory: 'Festive Kurta & Nehru Set', brand: 'Heritage Looms', material: 'Mulberry Raw Silk', availableSizes: 'S, M, L, XL, XXL', name: 'Emerald Silk Kurta & Nehru Set', size: 'M', color: 'Emerald Green', price: 295, storeIdx: 1, zoneKey: 'bhMen', weight: 9, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-eth-311.svg', desc: 'Lustrous raw silk long kurta paired with textured quilted Nehru waistcoat.' },
  { sku: 'MEN-SHR-312', department: 'men', categorySlug: 'men-shorts', subcategory: 'Tailored Chino Shorts', brand: 'Atelier Essential', material: 'Organic Twill Cotton', availableSizes: '28, 30, 32, 34', name: 'Sandstone 7-Inch Tailored Shorts', size: '32', color: 'Sandstone', price: 95, storeIdx: 1, zoneKey: 'bhMen', weight: 0, stockStatus: 'in_stock', imageUrl: '/images/fashion/men-shr-312.svg', desc: 'Peached cotton-twill resort shorts with clean slash pockets.' },

  // Women's Wear Beyond Dresses (6 products)
  { sku: 'WMN-SAR-401', department: 'women', categorySlug: 'women-sarees', subcategory: 'Banarasi Silk Saree', brand: 'Heritage Looms', material: 'Pure Katan Silk & Zari', availableSizes: 'Free Size', name: 'Royal Kanjivaram Silk & Zari Saree', size: 'Free Size', color: 'Crimson Gold', price: 640, storeIdx: 0, zoneKey: 'womenEthnic', weight: 15, stockStatus: 'in_stock', imageUrl: '/images/fashion/wmn-sar-401.svg', desc: 'Heirloom woven pure silk saree featuring antique gold zari temple border.' },
  { sku: 'WMN-KRT-402', department: 'women', categorySlug: 'women-kurtis', subcategory: 'Chikankari Kurti', brand: 'Heritage Looms', material: 'Chanderi Silk-Cotton', availableSizes: 'XS, S, M, L, XL', name: 'Pastel Blush Chikankari Kurti', size: 'M', color: 'Blush Rose', price: 165, storeIdx: 0, zoneKey: 'womenEthnic', weight: 12, stockStatus: 'in_stock', imageUrl: '/images/fashion/wmn-krt-402.svg', desc: 'Delicate tonal Chikankari embroidery over featherlight Chanderi weave.' },
  { sku: 'WMN-TOP-403', department: 'women', categorySlug: 'women-tops', subcategory: 'Silk Cowl Blouse', brand: 'RetailPulse Atelier', material: '19-Momme Silk Charmeuse', availableSizes: 'XS, S, M, L, XL', name: 'Pearl Silk Charmeuse Cowl Blouse', size: 'S', color: 'Pearl Ivory', price: 185, storeIdx: 0, zoneKey: 'daywear', weight: 11, stockStatus: 'in_stock', imageUrl: '/images/fashion/wmn-top-403.svg', desc: 'Fluid bias-cut silk blouse with sculpted cowl neckline and French cuffs.' },
  { sku: 'WMN-SKT-404', department: 'women', categorySlug: 'women-skirts', subcategory: 'Knife-Pleat Midi Skirt', brand: 'RetailPulse Atelier', material: 'Crepe de Chine', availableSizes: 'XS, S, M, L', name: 'Sapphire Knife-Pleat Midi Skirt', size: 'S', color: 'Sapphire Blue', price: 210, storeIdx: 1, zoneKey: 'atrium', weight: 10, stockStatus: 'in_stock', imageUrl: '/images/fashion/wmn-skt-404.svg', desc: 'Architectural sunburst-pleated midi skirt with concealed side zipper.' },
  { sku: 'WMN-SLW-405', department: 'women', categorySlug: 'women-salwar-suits', subcategory: 'Festive Anarkali Set', brand: 'Heritage Looms', material: 'Georgette & Gotapatti Organza', availableSizes: 'S, M, L, XL', name: 'Teal Mirror-Work Anarkali Suite', size: 'L', color: 'Peacock Teal', price: 390, storeIdx: 0, zoneKey: 'womenEthnic', weight: 11, stockStatus: 'in_stock', imageUrl: '/images/fashion/wmn-slw-405.svg', desc: 'Three-piece flared Anarkali kurta, churidar, and scalloped organza dupatta.' },
  { sku: 'WMN-JNS-406', department: 'women', categorySlug: 'women-jeans', subcategory: 'High-Rise Wide-Leg Jeans', brand: 'Atelier Denim', material: 'Organic Rigid-Touch Cotton Denim', availableSizes: '24, 26, 28, 30, 32', name: 'Azure High-Rise Wide-Leg Denim', size: '28', color: 'Classic Azure', price: 195, storeIdx: 1, zoneKey: 'resort', weight: 9, stockStatus: 'in_stock', imageUrl: '/images/fashion/wmn-jns-406.svg', desc: 'Clean high-waisted wide-leg silhouette crafted from low-water organic denim.' },
];

export function seedCoreAuthAndSettings(db, { bcryptRounds = 10 } = {}) {
  withTransaction(db, () => {
    const insertPerm = db.prepare(`
      INSERT OR IGNORE INTO permissions (code, module, action, description)
      VALUES (?, ?, ?, ?)
    `);
    for (const [code, mod, action, desc] of PERMISSIONS) {
      insertPerm.run(code, mod, action, desc);
    }

    const insertRole = db.prepare(`
      INSERT OR IGNORE INTO roles (name, slug, description, is_system)
      VALUES (?, ?, ?, 1)
    `);
    for (const r of ROLE_DEFS) {
      insertRole.run(r.name, r.slug, r.description);
    }

    const getRole = db.prepare('SELECT id FROM roles WHERE slug = ?');
    const getPerm = db.prepare('SELECT id FROM permissions WHERE code = ?');
    const linkRP = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)');

    for (const r of ROLE_DEFS) {
      const roleRow = getRole.get(r.slug);
      for (const permCode of r.permissions) {
        const permRow = getPerm.get(permCode);
        if (roleRow && permRow) {
          linkRP.run(roleRow.id, permRow.id);
        }
      }
    }

    const insertSetting = db.prepare(`
      INSERT OR IGNORE INTO system_settings (setting_key, setting_value, value_type, category, description)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const [k, v, t, c, d] of DEFAULT_SETTINGS) {
      insertSetting.run(k, v, t, c, d);
    }

    // Ensure complete Men's Wear & Women's Wear fashion category taxonomy exists
    const insertCat = db.prepare(`
      INSERT OR IGNORE INTO product_categories (department, name, slug, description, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const [dept, name, slug, desc, sortOrder] of DEPARTMENT_CATEGORIES) {
      insertCat.run(dept, name, slug, desc, sortOrder);
    }
    db.prepare(`
      UPDATE product_categories
      SET department = 'women'
      WHERE slug = 'dresses' AND (department IS NULL OR department = '')
    `).run();
  });
}

function generateDressSimulatedEvents(db, { tags, zoneToReader }) {
  const insertEvent = db.prepare(`
    INSERT INTO rfid_events (
      event_uid, rfid_tag_id, tag_epc, rfid_reader_id, reader_code,
      store_id, store_zone_id, product_id, rssi, antenna_port,
      event_timestamp, status, is_simulated, source_type, raw_payload
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processed', 1, 'simulator', ?)
  `);

  const now = Date.now();
  let seq = 1;
  let seed = 884422;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const peakHours = [10, 11, 12, 13, 14, 15, 16, 17, 17, 18, 18, 19, 20];
  const activeTags = tags.filter((t) => (t.weight || 0) > 0);
  const lowVelocityTags = tags.filter((t) => (t.weight || 0) === 0);
  const sampleTags = activeTags.length > 0 ? activeTags : tags;
  const totalW = sampleTags.reduce((acc, t) => acc + Math.max(1, t.weight || 1), 0);

  const emitSession = (tag, rdr, baseTs, pingCount, stepSec, fittingTransition) => {
    for (let k = 0; k < pingCount; k += 1) {
      const evTime = new Date(baseTs + k * stepSec * 1000).toISOString();
      const rssi = Number((-46 - rand() * 20).toFixed(1));
      const evUid = `SIM-DRS-${Date.now().toString(36)}-${tags.length}-${seq++}`;
      insertEvent.run(
        evUid,
        tag.tagId,
        tag.epc,
        rdr.id,
        rdr.code,
        tag.storeId,
        tag.zoneId,
        tag.productId,
        rssi,
        (k % 2) + 1,
        evTime,
        JSON.stringify({ simulated: true, domain: 'dresses', seq })
      );
    }

    if (fittingTransition && tag.fittingZoneId && tag.zoneId !== tag.fittingZoneId) {
      const fitRdr = zoneToReader[tag.fittingZoneId];
      const fitStart = baseTs + pingCount * stepSec * 1000 + 30000;
      if (fitRdr && fitStart < now - 30000) {
        for (let f = 0; f < 3; f += 1) {
          const evTime = new Date(fitStart + f * 24000).toISOString();
          const evUid = `SIM-DRS-${Date.now().toString(36)}-${tags.length}-${seq++}`;
          insertEvent.run(
            evUid,
            tag.tagId,
            tag.epc,
            fitRdr.id,
            fitRdr.code,
            tag.storeId,
            tag.fittingZoneId,
            tag.productId,
            Number((-48 - rand() * 14).toFixed(1)),
            1,
            evTime,
            JSON.stringify({ simulated: true, domain: 'dresses', fittingTransition: true })
          );
        }
      }
    }
  };

  // Generate 60 days of history so current (30d) & prior (30d) comparisons both hold real DB telemetry
  const currentUtcHour = new Date(now).getUTCHours();
  for (let dayOffset = 59; dayOffset >= 0; dayOffset -= 1) {
    const dayDate = new Date(now - dayOffset * 24 * 60 * 60 * 1000);
    const isWeekend = dayDate.getUTCDay() === 0 || dayDate.getUTCDay() === 6;
    const isPriorPeriod = dayOffset >= 30;
    const baseSessions = isWeekend ? 24 : 17;
    const sessionsToday = Math.max(
      6,
      Math.round((baseSessions + Math.floor(rand() * 7)) * (isPriorPeriod ? 0.86 : 1.0) * (dayOffset === 0 ? 0.65 : 1.0))
    );

    for (let s = 0; s < sessionsToday; s += 1) {
      let pick = rand() * totalW;
      let tag = sampleTags[0];
      for (const candidate of sampleTags) {
        pick -= Math.max(1, candidate.weight || 1);
        if (pick <= 0) {
          tag = candidate;
          break;
        }
      }
      const rdr = zoneToReader[tag.zoneId];
      if (!rdr) continue;

      let hour;
      if (dayOffset === 0) {
        // Ensure today's sessions land before current UTC timestamp
        const maxHr = Math.max(0, currentUtcHour);
        hour = maxHr === 0 ? 0 : Math.floor(rand() * (maxHr + 1));
      } else {
        hour = peakHours[Math.floor(rand() * peakHours.length)];
      }
      const minute = dayOffset === 0 && hour === currentUtcHour
        ? Math.floor(rand() * Math.max(1, new Date(now).getUTCMinutes() - 3))
        : Math.floor(rand() * 55);
      const baseTs = new Date(Date.UTC(
        dayDate.getUTCFullYear(),
        dayDate.getUTCMonth(),
        dayDate.getUTCDate(),
        hour,
        Math.max(0, minute),
        Math.floor(rand() * 45)
      )).getTime();

      if (baseTs > now - 60000) continue;

      const profileRoll = rand();
      const pingCount = profileRoll < 0.32 ? 2 : profileRoll < 0.74 ? 4 : 7;
      const stepSec = profileRoll < 0.32 ? 6 : profileRoll < 0.74 ? 12 : 18;
      emitSession(tag, rdr, baseTs, pingCount, stepSec, rand() > 0.6);
    }
  }

  // Emit exactly 1 session per low-velocity dress so Repeat Interaction Rate is realistic (< 100%)
  const seenLowProducts = new Set();
  lowVelocityTags.forEach((tag, idx) => {
    if (seenLowProducts.has(tag.productId)) return;
    seenLowProducts.add(tag.productId);
    const rdr = zoneToReader[tag.zoneId];
    if (!rdr) return;
    const baseTs = now - (4 + idx * 5) * 24 * 60 * 60 * 1000;
    emitSession(tag, rdr, baseTs, 3, 10, false);
  });

  db.exec(`
    UPDATE rfid_readers
    SET total_events = (
      SELECT COUNT(*) FROM rfid_events WHERE rfid_events.rfid_reader_id = rfid_readers.id
    );
  `);
}

function ensureFashionZonesAndReaders(db, s1, s2) {
  const insertZone = db.prepare(`
    INSERT OR IGNORE INTO store_zones (store_id, code, name, zone_type, floor_level, layout_x, layout_y, layout_w, layout_h, is_illustrative_layout, description)
    VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, 1, ?)
  `);
  // Women's & flagship zones
  insertZone.run(s1, 'Z-DRS-ENT', 'Entrance Lookbook Display', 'entrance', 0, 0, 2, 2, 'Seasonal dress and showcase arrivals at main entrance');
  insertZone.run(s1, 'Z-DRS-EVN', 'Evening & Gala Alcove', 'display', 2, 0, 2, 2, 'Floor-length evening gowns and formal silhouettes');
  insertZone.run(s1, 'Z-DRS-CKT', 'Cocktail & Midi Gallery', 'aisle', 4, 0, 2, 2, 'Signature cocktail, wrap, and midi dresses');
  insertZone.run(s1, 'Z-DRS-DAY', 'Daywear & Linen Studio', 'promotional', 0, 2, 2, 2, 'Casual day dresses, blouses, and warm-weather linen');
  insertZone.run(s1, 'Z-DRS-FIT', 'Private Fitting Suites', 'fitting_room', 2, 2, 2, 2, 'Try-on lounge with mirror RFID portals');
  insertZone.run(s1, 'Z-DRS-CHK', 'Boutique Concierge & Checkout', 'checkout', 4, 2, 2, 2, 'Gift wrap and checkout counter');

  // Men's & Ethnic Expansion Zones (Boutique 1)
  insertZone.run(s1, 'Z-MEN-SRT', "Men's Tailoring & Suiting", 'display', 0, 4, 3, 2, "Men's shirts, blazers, suits, and worsted trousers");
  insertZone.run(s1, 'Z-MEN-CAS', "Men's Casual & Denim Bar", 'aisle', 3, 4, 3, 2, "Men's polos, Supima tees, and selvedge denim");
  insertZone.run(s1, 'Z-WMN-ETH', 'Heritage & Ethnic Atelier', 'promotional', 6, 2, 2, 2, 'Sarees, Kurtis, Salwar Suits, and ceremonial traditional wear');

  // Boutique 2 (Beverly Hills)
  insertZone.run(s2, 'Z-BH-ATR', 'Rodeo Atrium Showcase', 'promotional', 0, 0, 3, 2, 'Featured womenswear silhouettes and resort showcase');
  insertZone.run(s2, 'Z-BH-SLK', 'Silk & Evening Salon', 'display', 3, 0, 3, 2, 'Silk satin, knit midi, and tailored womenswear');
  insertZone.run(s2, 'Z-BH-RST', 'Resort, Denim & Maxi Gallery', 'aisle', 0, 2, 3, 2, 'Resortwear, wide-leg denim, and maxi silhouettes');
  insertZone.run(s2, 'Z-BH-MEN', "Beverly Hills Men's Lounge", 'display', 3, 2, 3, 2, "Men's suede outerwear, linen shirts, shorts, and ethnic capsules");

  const getZoneId = (storeId, code) => db.prepare('SELECT id FROM store_zones WHERE store_id = ? AND code = ? AND deleted_at IS NULL').get(storeId, code)?.id;
  const zMap = {
    entrance: getZoneId(s1, 'Z-DRS-ENT'),
    evening: getZoneId(s1, 'Z-DRS-EVN'),
    cocktail: getZoneId(s1, 'Z-DRS-CKT'),
    daywear: getZoneId(s1, 'Z-DRS-DAY'),
    fitting: getZoneId(s1, 'Z-DRS-FIT'),
    checkout: getZoneId(s1, 'Z-DRS-CHK'),
    menShirts: getZoneId(s1, 'Z-MEN-SRT'),
    menCasual: getZoneId(s1, 'Z-MEN-CAS'),
    womenEthnic: getZoneId(s1, 'Z-WMN-ETH'),
    atrium: getZoneId(s2, 'Z-BH-ATR'),
    salon: getZoneId(s2, 'Z-BH-SLK'),
    resort: getZoneId(s2, 'Z-BH-RST'),
    bhMen: getZoneId(s2, 'Z-BH-MEN'),
  };

  db.prepare(`
    UPDATE store_zones
    SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), is_active = 0
    WHERE code NOT LIKE 'Z-DRS-%'
      AND code NOT LIKE 'Z-BH-%'
      AND code NOT LIKE 'Z-MEN-%'
      AND code NOT LIKE 'Z-WMN-%'
      AND deleted_at IS NULL
  `).run();

  const recentIso = new Date(Date.now() - 30 * 1000).toISOString();
  const warnIso = new Date(Date.now() - 180 * 1000).toISOString();
  const offIso = new Date(Date.now() - 900 * 1000).toISOString();

  const insertReader = db.prepare(`
    INSERT OR IGNORE INTO rfid_readers (
      reader_code, name, model, store_id, store_zone_id, ip_address, mac_address,
      integration_mode, is_live_hardware, status, last_heartbeat_at, last_event_at, total_events
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'simulator', 0, ?, ?, ?, 0)
  `);
  const readerSpecs = [
    ['RDR-DRS-01', 'Salon Entrance Pedestal', 'Impinj R700', s1, zMap.entrance, '10.18.1.10', '00:16:25:31:A1:01', 'online', recentIso, recentIso],
    ['RDR-DRS-02', 'Evening Alcove Overhead', 'Impinj R700', s1, zMap.evening, '10.18.1.11', '00:16:25:31:A1:02', 'online', recentIso, recentIso],
    ['RDR-DRS-03', 'Cocktail Gallery Rack', 'Zebra FX9600', s1, zMap.cocktail, '10.18.1.12', '00:16:25:31:A1:03', 'online', recentIso, recentIso],
    ['RDR-DRS-04', 'Daywear Studio Reader', 'Impinj R700', s1, zMap.daywear, '10.18.1.13', '00:16:25:31:A1:04', 'warning', warnIso, warnIso],
    ['RDR-DRS-05', 'Fitting Suites Portal', 'Impinj xArray', s1, zMap.fitting, '10.18.1.14', '00:16:25:31:A1:05', 'online', recentIso, recentIso],
    ['RDR-DRS-06', 'Boutique Checkout Counter', 'Zebra FX7500', s1, zMap.checkout, '10.18.1.15', '00:16:25:31:A1:06', 'offline', offIso, offIso],
    ['RDR-MEN-01', "Men's Tailoring Overhead", 'Impinj R700', s1, zMap.menShirts, '10.18.1.16', '00:16:25:31:A1:07', 'online', recentIso, recentIso],
    ['RDR-MEN-02', "Men's Casual & Denim Rack", 'Zebra FX9600', s1, zMap.menCasual, '10.18.1.17', '00:16:25:31:A1:08', 'online', recentIso, recentIso],
    ['RDR-ETH-01', 'Heritage & Ethnic Portal', 'Impinj R700', s1, zMap.womenEthnic, '10.18.1.18', '00:16:25:31:A1:09', 'online', recentIso, recentIso],
    ['RDR-BH-01', 'Rodeo Atrium Overhead', 'Impinj R700', s2, zMap.atrium, '10.24.1.10', '00:16:25:42:B2:01', 'online', recentIso, recentIso],
    ['RDR-BH-02', 'Silk & Evening Salon', 'Impinj R700', s2, zMap.salon, '10.24.1.11', '00:16:25:42:B2:02', 'online', recentIso, recentIso],
    ['RDR-BH-03', 'Resort Maxi & Denim Wall', 'Zebra FX9600', s2, zMap.resort, '10.24.1.12', '00:16:25:42:B2:03', 'online', recentIso, recentIso],
    ['RDR-BH-04', "Beverly Hills Men's Reader", 'Impinj R700', s2, zMap.bhMen, '10.24.1.13', '00:16:25:42:B2:04', 'online', recentIso, recentIso],
  ];
  for (const spec of readerSpecs) {
    if (!spec[4]) continue;
    insertReader.run(...spec);
    db.prepare(`
      UPDATE rfid_readers
      SET status = ?, last_heartbeat_at = ?, last_event_at = ?
      WHERE reader_code = ? AND integration_mode = 'simulator' AND is_live_hardware = 0
    `).run(spec[7], spec[8], spec[9], spec[0]);
  }

  db.prepare(`
    UPDATE rfid_readers
    SET is_active = 0, deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE reader_code NOT LIKE 'RDR-DRS-%'
      AND reader_code NOT LIKE 'RDR-BH-%'
      AND reader_code NOT LIKE 'RDR-MEN-%'
      AND reader_code NOT LIKE 'RDR-ETH-%'
      AND deleted_at IS NULL
  `).run();

  const zoneToReader = {};
  for (const [zKey, zId] of Object.entries(zMap)) {
    if (!zId) continue;
    const rRow = db.prepare('SELECT id, reader_code FROM rfid_readers WHERE store_zone_id = ? AND deleted_at IS NULL LIMIT 1').get(zId);
    if (rRow) zoneToReader[zId] = { id: rRow.id, code: rRow.reader_code, zKey };
  }

  return { zMap, zoneToReader };
}

function upsertCatalogProductsAndTags(db, { s1, s2, zMap, includeEvents, zoneToReader }) {
  const catRows = db.prepare('SELECT id, slug, department, name FROM product_categories').all();
  const catBySlug = Object.fromEntries(catRows.map((c) => [c.slug, c]));
  const dressCatId = catBySlug.dresses?.id;

  const findBySku = db.prepare('SELECT id, image_url, department, subcategory FROM products WHERE sku = ?');
  const backfillDressMeta = db.prepare(`
    UPDATE products
    SET image_url = CASE WHEN image_url IS NULL OR TRIM(image_url) = '' THEN ? ELSE image_url END,
        department = COALESCE(NULLIF(department, ''), 'women'),
        subcategory = COALESCE(NULLIF(subcategory, ''), ?),
        size = COALESCE(size, dress_size, ?),
        color = COALESCE(color, dress_color, ?),
        available_sizes = CASE WHEN TRIM(COALESCE(available_sizes, '')) = '' THEN 'XS, S, M, L, XL' ELSE available_sizes END,
        brand = CASE WHEN TRIM(COALESCE(brand, '')) = '' THEN 'RetailPulse Atelier' ELSE brand END,
        material = CASE WHEN TRIM(COALESCE(material, '')) = '' THEN 'Atelier Silk & Crepe Blend' ELSE material END,
        stock_status = COALESCE(NULLIF(stock_status, ''), 'in_stock')
    WHERE sku = ?
  `);

  const insertProduct = db.prepare(`
    INSERT INTO products (
      sku, name, category_id, department, subcategory, brand, material, available_sizes,
      store_id, default_zone_id, unit_price, description,
      dress_type, dress_size, dress_color, size, color, stock_status, image_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertTag = db.prepare(`
    INSERT OR IGNORE INTO rfid_tags (epc, product_id, store_id, status, notes, last_seen_at)
    VALUES (?, ?, ?, 'assigned', ?, ?)
  `);
  const getTagId = db.prepare('SELECT id FROM rfid_tags WHERE epc = ?');

  const addedTags = [];
  const nowIso = new Date().toISOString();

  DRESS_CATALOG.forEach((d, idx) => {
    const existing = findBySku.get(d.sku);
    if (existing) {
      backfillDressMeta.run(d.imageUrl || null, d.type, d.size, d.color, d.sku);
      return;
    }
    const storeId = d.storeIdx === 0 ? s1 : s2;
    const zoneId = zMap[d.zoneKey];
    const productId = Number(
      insertProduct.run(
        d.sku, d.name, dressCatId, 'women', d.type, 'RetailPulse Atelier', 'Atelier Silk & Crepe Blend',
        'XS, S, M, L, XL', storeId, zoneId, d.price, d.desc,
        d.type, d.size, d.color, d.size, d.color, 'in_stock', d.imageUrl || null
      ).lastInsertRowid
    );
    for (let copy = 1; copy <= 2; copy += 1) {
      const epc = `E28068940000400${String(idx + 1).padStart(2, '0')}D${copy}`;
      insertTag.run(epc, productId, storeId, `${d.name} (${d.size}, ${d.color}) #${copy}`, nowIso);
      const tagRow = getTagId.get(epc);
      if (tagRow) {
        addedTags.push({
          tagId: tagRow.id,
          epc,
          productId,
          storeId,
          zoneId,
          fittingZoneId: storeId === s1 ? zMap.fitting : null,
          weight: d.weight,
        });
      }
    }
  });

  FASHION_EXPANSION_CATALOG.forEach((item, idx) => {
    const existing = findBySku.get(item.sku);
    const cat = catBySlug[item.categorySlug];
    if (!cat) return;
    if (existing) {
      db.prepare(`
        UPDATE products
        SET image_url = CASE WHEN image_url IS NULL OR TRIM(image_url) = '' THEN ? ELSE image_url END,
            department = ?,
            category_id = ?,
            subcategory = ?,
            brand = ?,
            material = ?,
            available_sizes = ?,
            size = COALESCE(size, ?),
            color = COALESCE(color, ?),
            stock_status = COALESCE(stock_status, ?)
        WHERE sku = ?
      `).run(
        item.imageUrl, item.department, cat.id, item.subcategory, item.brand, item.material,
        item.availableSizes, item.size, item.color, item.stockStatus, item.sku
      );
      return;
    }

    const storeId = item.storeIdx === 0 ? s1 : s2;
    const zoneId = zMap[item.zoneKey] || (storeId === s1 ? zMap.entrance : zMap.atrium);
    const productId = Number(
      insertProduct.run(
        item.sku, item.name, cat.id, item.department, item.subcategory, item.brand, item.material,
        item.availableSizes, storeId, zoneId, item.price, item.desc,
        item.subcategory, item.size, item.color, item.size, item.color, item.stockStatus, item.imageUrl
      ).lastInsertRowid
    );
    for (let copy = 1; copy <= 2; copy += 1) {
      const epc = `E2806894000050${String(idx + 1).padStart(2, '0')}F${copy}`;
      insertTag.run(epc, productId, storeId, `${item.name} (${item.size}, ${item.color}) #${copy}`, nowIso);
      const tagRow = getTagId.get(epc);
      if (tagRow) {
        addedTags.push({
          tagId: tagRow.id,
          epc,
          productId,
          storeId,
          zoneId,
          fittingZoneId: storeId === s1 ? zMap.fitting : null,
          weight: item.weight,
        });
      }
    }
  });

  if (includeEvents && addedTags.length > 0) {
    generateDressSimulatedEvents(db, { tags: addedTags, zoneToReader });
  }

  return addedTags.length;
}

export function seedDemoRetailData(db, { bcryptRounds = 10, includeEvents = true } = {}) {
  seedCoreAuthAndSettings(db, { bcryptRounds });

  const existingStores = db.prepare('SELECT id, code FROM stores WHERE deleted_at IS NULL ORDER BY id ASC').all();
  const activeFashionCount = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE deleted_at IS NULL').get().cnt;

  if (existingStores.length > 0 && activeFashionCount > 0) {
    const s1 = existingStores[0].id;
    const s2 = existingStores[1]?.id || s1;
    let addedTagCount = 0;

    withTransaction(db, () => {
      db.prepare(`UPDATE stores SET name = 'Fifth Avenue Fashion Flagship', city = 'New York' WHERE id = ?`).run(s1);
      if (s2 !== s1) {
        db.prepare(`UPDATE stores SET name = 'Beverly Hills Fashion Boutique', city = 'Beverly Hills' WHERE id = ?`).run(s2);
      }
      const { zMap, zoneToReader } = ensureFashionZonesAndReaders(db, s1, s2);
      addedTagCount = upsertCatalogProductsAndTags(db, { s1, s2, zMap, includeEvents, zoneToReader });
    });

    const recalc = includeEvents && addedTagCount > 0 ? recalculateAllSessions(db) : null;
    return {
      seeded: addedTagCount > 0,
      addedProducts: Math.round(addedTagCount / 2),
      reason: addedTagCount > 0 ? 'added_fashion_expansion_catalog' : 'fashion_catalog_already_populated',
      sessionSummary: recalc,
    };
  }

  let s1;
  let s2;
  let addedTagCount = 0;

  withTransaction(db, () => {
    if (existingStores.length === 0) {
      const insertStore = db.prepare(`
        INSERT INTO stores (code, name, address, city, country, timezone, floor_area_sqm)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      s1 = Number(insertStore.run('BTQ-NYC-01', 'Fifth Avenue Fashion Flagship', '680 Fifth Avenue', 'New York', 'USA', 'America/New_York', 1280).lastInsertRowid);
      s2 = Number(insertStore.run('BTQ-BH-02', 'Beverly Hills Fashion Boutique', '412 N Rodeo Drive', 'Beverly Hills', 'USA', 'America/Los_Angeles', 940).lastInsertRowid);

      const insertUser = db.prepare(`
        INSERT INTO users (username, email, full_name, password_hash, status, assigned_store_id)
        VALUES (?, ?, ?, ?, 'active', ?)
      `);
      const assignRole = db.prepare(`
        INSERT OR IGNORE INTO user_roles (user_id, role_id)
        SELECT ?, id FROM roles WHERE slug = ?
      `);

      const uAdmin = Number(insertUser.run('superadmin', 'admin@retailpulse.io', 'Elena Vance', bcrypt.hashSync('Admin@1234', bcryptRounds), null).lastInsertRowid);
      assignRole.run(uAdmin, 'super_admin');

      const uMgr = Number(insertUser.run('storemanager', 'manager@retailpulse.io', 'Marcus Chen', bcrypt.hashSync('Manager@1234', bcryptRounds), s1).lastInsertRowid);
      assignRole.run(uMgr, 'store_manager');

      const uAnalyst = Number(insertUser.run('analyst', 'analyst@retailpulse.io', 'Priya Nair', bcrypt.hashSync('Analyst@1234', bcryptRounds), null).lastInsertRowid);
      assignRole.run(uAnalyst, 'analyst');

      const uStaff = Number(insertUser.run('staff', 'staff@retailpulse.io', 'Jordan Brooks', bcrypt.hashSync('Staff@1234', bcryptRounds), s1).lastInsertRowid);
      assignRole.run(uStaff, 'staff');
    } else {
      s1 = existingStores[0].id;
      s2 = existingStores[1]?.id || s1;
      db.prepare(`UPDATE stores SET name = 'Fifth Avenue Fashion Flagship', city = 'New York' WHERE id = ?`).run(s1);
      if (s2 !== s1) {
        db.prepare(`UPDATE stores SET name = 'Beverly Hills Fashion Boutique', city = 'Beverly Hills' WHERE id = ?`).run(s2);
      }
      db.prepare(`UPDATE rfid_tags SET status = 'retired', product_id = NULL WHERE product_id IN (SELECT id FROM products WHERE deleted_at IS NOT NULL)`).run();
      db.prepare(`DELETE FROM interaction_sessions WHERE is_simulated = 1`).run();
      db.prepare(`DELETE FROM rfid_events WHERE is_simulated = 1`).run();
    }

    const { zMap, zoneToReader } = ensureFashionZonesAndReaders(db, s1, s2);
    addedTagCount = upsertCatalogProductsAndTags(db, { s1, s2, zMap, includeEvents, zoneToReader });

    db.prepare(`
      INSERT INTO notifications (alert_type, severity, title, message, resource_type, is_read)
      VALUES ('engagement_anomaly', 'info', 'Men''s & Women''s Fashion Analytics Ready', 'RetailPulse Fashion Intelligence is active across Men''s Wear and Women''s Wear collections with RFID zone telemetry.', 'system', 0)
    `).run();
  });

  const recalc = includeEvents && addedTagCount > 0 ? recalculateAllSessions(db) : { sessionsCreated: 0 };
  return { seeded: true, domain: 'fashion', addedProducts: Math.round(addedTagCount / 2), sessionSummary: recalc };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const db = openDatabase(config.dbPath);
  runMigrations(db);
  const res = seedDemoRetailData(db);
  console.log('Seed complete:', JSON.stringify(res));
  db.close();
}

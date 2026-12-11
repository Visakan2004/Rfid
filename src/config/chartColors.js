/**
 * Centralized StyleHub Analytics Chart Colour Palette
 * Balanced enterprise multi-colour system designed for clear visual contrast,
 * zero duplicate colours within a single chart, and consistent category identity
 * across filters, date ranges, and dashboard views.
 */

export const ANALYTICS_COLORS = Object.freeze({
  primary: '#2864DD',
  secondary: '#5284E7',
  lightBlue: '#7CA4F1',
  slateBlue: '#758DAF',
  navyBlue: '#1E52B9',
  deepNavy: '#173F91',
  success: '#15986B',
  warning: '#DA911F',
  error: '#D64545',
  neutral: '#A1B1BE',
  smartMirror: '#0E91B2',
  indigo: '#6366F1',
  terracotta: '#E06D3B',
  berry: '#C2418A',
  plum: '#8B5CF6',
  olive: '#6B7F45',
  charcoal: '#7C8798',
  navyText: '#172B4D',
  gridLine: '#EEF2F7',
  border: '#E5EAF1',
});

export const CATEGORY_BAR_PALETTE = Object.freeze([
  ANALYTICS_COLORS.primary,   // Primary Blue: #2864DD
  ANALYTICS_COLORS.secondary, // Medium Blue:  #5284E7
  ANALYTICS_COLORS.lightBlue, // Light Blue:   #7CA4F1
  ANALYTICS_COLORS.slateBlue, // Slate Blue:   #758DAF
  ANALYTICS_COLORS.navyBlue,  // Navy Blue:    #1E52B9
  ANALYTICS_COLORS.warning,   // Amber:        #DA911F
  ANALYTICS_COLORS.success,   // Green:        #15986B
  ANALYTICS_COLORS.neutral,   // Cool Grey:    #A1B1BE
]);

export const MULTI_COLOR_PALETTE = Object.freeze([
  '#2864DD', // Cobalt Blue
  '#15986B', // Emerald Green
  '#DA911F', // Warm Amber
  '#0E91B2', // Teal Cyan
  '#6366F1', // Royal Indigo
  '#D64545', // Coral Crimson
  '#E06D3B', // Terracotta Orange
  '#C2418A', // Berry Rose
  '#6B7F45', // Olive Sage
  '#1E52B9', // Deep Navy Blue
  '#8B5CF6', // Amethyst Plum
  '#0D9488', // Deep Seafoam
  '#758DAF', // Slate Blue
  '#7C8798', // Cool Charcoal
]);

export const DONUT_COLOR_MAP = Object.freeze({
  black: '#1E52B9',
  lavender: '#2864DD',
  pink: '#5284E7',
  white: '#A1B1BE',
  navy: '#173F91',
  yellow: '#DA911F',
  'sky blue': '#7CA4F1',
  charcoal: '#7C8798',
  olive: '#6B7F45',
  red: '#D64545',
});

export const DONUT_ENGAGEMENT_PALETTE = Object.freeze([
  DONUT_COLOR_MAP.black,
  DONUT_COLOR_MAP.lavender,
  DONUT_COLOR_MAP.pink,
  DONUT_COLOR_MAP.white,
  DONUT_COLOR_MAP.navy,
  DONUT_COLOR_MAP.yellow,
  DONUT_COLOR_MAP['sky blue'],
  DONUT_COLOR_MAP.charcoal,
  DONUT_COLOR_MAP.olive,
  DONUT_COLOR_MAP.red,
]);

const DONUT_COLOR_ALIASES = Object.freeze({
  'midnight black': DONUT_COLOR_MAP.black,
  'jet black': DONUT_COLOR_MAP.black,
  'pearl white': DONUT_COLOR_MAP.white,
  'ivory white': DONUT_COLOR_MAP.white,
  'off white': DONUT_COLOR_MAP.white,
  ivory: DONUT_COLOR_MAP.white,
  cream: DONUT_COLOR_MAP.white,
  'baby pink': DONUT_COLOR_MAP.pink,
  'dusty rose': DONUT_COLOR_MAP.pink,
  blush: DONUT_COLOR_MAP.pink,
  'royal blue': DONUT_COLOR_MAP.lavender,
  'cobalt blue': DONUT_COLOR_MAP.lavender,
  purple: DONUT_COLOR_MAP.lavender,
  blue: DONUT_COLOR_MAP.lavender,
  'deep indigo': DONUT_COLOR_MAP.navy,
  'navy blue': DONUT_COLOR_MAP.navy,
  mustard: DONUT_COLOR_MAP.yellow,
  gold: DONUT_COLOR_MAP.yellow,
  amber: DONUT_COLOR_MAP.yellow,
  'charcoal slate': DONUT_COLOR_MAP.charcoal,
  grey: DONUT_COLOR_MAP.charcoal,
  gray: DONUT_COLOR_MAP.charcoal,
  silver: DONUT_COLOR_MAP.white,
  green: DONUT_COLOR_MAP.olive,
  mint: DONUT_COLOR_MAP.olive,
  sage: DONUT_COLOR_MAP.olive,
  maroon: DONUT_COLOR_MAP.red,
  wine: DONUT_COLOR_MAP.red,
  burgundy: DONUT_COLOR_MAP.red,
});

function stableHash(str) {
  let h = 2166136261;
  const text = String(str || '').trim().toLowerCase();
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Guarantees unique colours within a single chart series while keeping
 * deterministic preferred colours whenever available.
 */
function assignUniqueSeries(labels = [], resolverFn, palette = MULTI_COLOR_PALETTE) {
  const used = new Set();
  return labels.map((lbl, idx) => {
    const preferred = resolverFn ? resolverFn(lbl, idx) : palette[idx % palette.length];
    if (preferred && !used.has(preferred)) {
      used.add(preferred);
      return preferred;
    }
    const startIdx = stableHash(lbl || idx) % palette.length;
    for (let offset = 0; offset < palette.length; offset += 1) {
      const candidate = palette[(startIdx + offset) % palette.length];
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
    return palette[idx % palette.length];
  });
}

export function getEngagementColorHex(colorLabel, fallbackIdx = 0) {
  const key = String(colorLabel || '').trim().toLowerCase();
  if (DONUT_COLOR_MAP[key]) return DONUT_COLOR_MAP[key];
  if (DONUT_COLOR_ALIASES[key]) return DONUT_COLOR_ALIASES[key];
  for (const [baseName, hex] of Object.entries(DONUT_COLOR_MAP)) {
    if (key.includes(baseName)) return hex;
  }
  if (key) {
    return DONUT_ENGAGEMENT_PALETTE[stableHash(key) % DONUT_ENGAGEMENT_PALETTE.length];
  }
  return DONUT_ENGAGEMENT_PALETTE[fallbackIdx % DONUT_ENGAGEMENT_PALETTE.length];
}

export function getEngagementColorArray(labels = []) {
  return assignUniqueSeries(labels, getEngagementColorHex, [
    ...DONUT_ENGAGEMENT_PALETTE,
    '#0E91B2',
    '#6366F1',
    '#E06D3B',
    '#15986B',
  ]);
}

const KNOWN_CATEGORY_COLOR_MAP = Object.freeze({
  kurtis: CATEGORY_BAR_PALETTE[0],          // #2864DD Primary Blue
  dresses: CATEGORY_BAR_PALETTE[1],         // #5284E7 Medium Blue
  shirts: CATEGORY_BAR_PALETTE[2],          // #7CA4F1 Light Blue
  'casual shirts': CATEGORY_BAR_PALETTE[2], // #7CA4F1 Light Blue
  't-shirts': CATEGORY_BAR_PALETTE[3],      // #758DAF Slate Blue
  jeans: CATEGORY_BAR_PALETTE[4],           // #1E52B9 Navy Blue
  tops: CATEGORY_BAR_PALETTE[5],            // #DA911F Amber
  trousers: CATEGORY_BAR_PALETTE[6],        // #15986B Green
  sarees: CATEGORY_BAR_PALETTE[7],          // #A1B1BE Cool Grey
  kurtas: '#0E91B2',                        // Teal Cyan
  'ethnic sets': '#6366F1',                 // Royal Indigo
  'ethnic wear': '#E06D3B',                 // Terracotta
  'polo shirts': '#C2418A',                 // Berry Rose
  'formal shirts': '#6B7F45',               // Olive Sage
  skirts: '#8B5CF6',                        // Amethyst Plum
  leggings: '#D64545',                      // Coral Crimson
  jackets: '#0D9488',                       // Seafoam
  sweatshirts: '#15986B',                   // Green
  gowns: '#2864DD',                         // Primary Blue
  frocks: '#5284E7',                        // Medium Blue
  rompers: '#7CA4F1',                       // Light Blue
  onesies: '#DA911F',                       // Amber
  nightwear: '#7C8798',                     // Charcoal
  shorts: '#758DAF',                        // Slate Blue
  joggers: '#6B7F45',                       // Olive Sage
});

function normalizeCategoryKey(label) {
  let clean = String(label || '').trim().toLowerCase();
  clean = clean.replace(/^(men's|women's|kids'|boys'|girls'|baby)\s*[·•:\-]?\s*/i, '').trim();
  return clean;
}

export function getCategoryColorHex(categoryLabel, fallbackIdx = 0) {
  const key = normalizeCategoryKey(categoryLabel);
  if (!key) return CATEGORY_BAR_PALETTE[fallbackIdx % CATEGORY_BAR_PALETTE.length];
  if (KNOWN_CATEGORY_COLOR_MAP[key]) return KNOWN_CATEGORY_COLOR_MAP[key];
  return CATEGORY_BAR_PALETTE[stableHash(key) % CATEGORY_BAR_PALETTE.length];
}

export function getCategoryBarColors(labels = []) {
  return assignUniqueSeries(labels, getCategoryColorHex, MULTI_COLOR_PALETTE);
}

const KNOWN_ZONE_COLOR_MAP = Object.freeze({
  men: '#6366F1',
  "men's wear": '#6366F1',
  "men's section": '#6366F1',
  women: '#2864DD',
  "women's wear": '#2864DD',
  "women's section": '#2864DD',
  kids: '#DA911F',
  "kids' wear": '#DA911F',
  trial: '#0E91B2',
  'trial room': '#0E91B2',
  'fitting room': '#0E91B2',
  billing: '#15986B',
  'billing / checkout': '#15986B',
  'sales / billing': '#15986B',
  'sales & billing': '#15986B',
  'smart mirror': '#C2418A',
  'premium display': '#E06D3B',
});

export function getZoneColorHex(zoneLabel, fallbackIdx = 0) {
  const clean = String(zoneLabel || '')
    .replace(/^Z\d+\s*[·\-]?\s*/i, '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .trim()
    .toLowerCase();
  if (KNOWN_ZONE_COLOR_MAP[clean]) return KNOWN_ZONE_COLOR_MAP[clean];
  for (const [k, hex] of Object.entries(KNOWN_ZONE_COLOR_MAP)) {
    if (clean.includes(k)) return hex;
  }
  return MULTI_COLOR_PALETTE[(stableHash(clean) + fallbackIdx) % MULTI_COLOR_PALETTE.length];
}

export function getZoneBarColors(labels = []) {
  return assignUniqueSeries(labels, getZoneColorHex, MULTI_COLOR_PALETTE);
}

const KNOWN_SIZE_COLOR_MAP = Object.freeze({
  xxs: '#7CA4F1',
  xs: '#0E91B2',
  s: '#15986B',
  m: '#2864DD',
  l: '#6366F1',
  xl: '#DA911F',
  xxl: '#E06D3B',
  xxxl: '#C2418A',
  'free size': '#6B7F45',
});

export function getSizeColorHex(sizeLabel, fallbackIdx = 0) {
  const clean = String(sizeLabel || '').replace(/^size\s+/i, '').trim().toLowerCase();
  if (KNOWN_SIZE_COLOR_MAP[clean]) return KNOWN_SIZE_COLOR_MAP[clean];
  return MULTI_COLOR_PALETTE[(stableHash(clean) + fallbackIdx) % MULTI_COLOR_PALETTE.length];
}

export function getSizeBarColors(labels = []) {
  return assignUniqueSeries(labels, getSizeColorHex, MULTI_COLOR_PALETTE);
}

export function getDurationBandColors(labels = []) {
  return assignUniqueSeries(
    labels,
    (_, idx) => ['#0E91B2', '#2864DD', '#6366F1', '#DA911F', '#15986B', '#D64545'][idx % 6],
    MULTI_COLOR_PALETTE
  );
}

export function getDistinctSeriesColors(labels = []) {
  return assignUniqueSeries(labels, null, MULTI_COLOR_PALETTE);
}

export const DEPARTMENT_COLORS = Object.freeze({
  women: '#2864DD',      // Cobalt Blue
  men: '#6366F1',        // Royal Indigo
  kids: '#DA911F',       // Warm Amber
  boys: '#0E91B2',       // Teal Cyan
  girls: '#C2418A',      // Berry Rose
  baby: '#15986B',       // Emerald Green
});

export function getHourDaypartColor(hour) {
  if (hour >= 6 && hour < 12) return '#0E91B2'; // Morning: Teal Cyan
  if (hour >= 12 && hour < 17) return '#DA911F'; // Afternoon: Warm Amber
  if (hour >= 17 && hour < 23) return '#2864DD'; // Evening Peak: Cobalt Blue
  return ANALYTICS_COLORS.neutral; // Off-hours: Cool Grey
}

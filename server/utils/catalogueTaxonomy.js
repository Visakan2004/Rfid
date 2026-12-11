export const DEPARTMENT_LABELS = {
  men: "Men's Wear",
  women: "Women's Wear",
  kids: "Kids' Wear",
  boys: "Boys' Wear",
  girls: "Girls' Wear",
  baby: 'Baby Wear',
};

export const DEPARTMENT_SHORT_LABELS = {
  men: 'Men',
  women: 'Women',
  kids: 'Kids',
  boys: 'Boys',
  girls: 'Girls',
  baby: 'Baby',
};

export const DEPARTMENT_SIZES = {
  men: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'],
  women: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'],
  kids: ['2-3Y', '3-4Y', '4-5Y', '5-6Y', '7-8Y', '9-10Y', '11-12Y', '0-3M', '3-6M', '6-9M', '9-12M', '12-18M', '18-24M'],
  boys: ['2-3Y', '3-4Y', '4-5Y', '5-6Y', '7-8Y', '9-10Y', '11-12Y'],
  girls: ['2-3Y', '3-4Y', '4-5Y', '5-6Y', '7-8Y', '9-10Y', '11-12Y'],
  baby: ['0-3M', '3-6M', '6-9M', '9-12M', '12-18M', '18-24M'],
};

export function getMainDepartment(department) {
  const low = String(department || '').trim().toLowerCase();
  if (low === 'boys' || low === 'girls' || low === 'baby' || low === 'kids') return 'kids';
  return low || 'women';
}

export const CANONICAL_DEPARTMENT_CATEGORIES = {
  men: [
    { name: 'T-shirts', slug: 'men-t-shirts', sortOrder: 10 },
    { name: 'Polo shirts', slug: 'men-polo-shirts', sortOrder: 20 },
    { name: 'Casual shirts', slug: 'men-casual-shirts', sortOrder: 30 },
    { name: 'Formal shirts', slug: 'men-formal-shirts', sortOrder: 40 },
    { name: 'Jeans', slug: 'men-jeans', sortOrder: 50 },
    { name: 'Trousers', slug: 'men-trousers', sortOrder: 60 },
    { name: 'Shorts', slug: 'men-shorts', sortOrder: 70 },
    { name: 'Joggers', slug: 'men-joggers', sortOrder: 80 },
    { name: 'Kurtas', slug: 'men-kurtas', sortOrder: 90 },
    { name: 'Ethnic sets', slug: 'men-ethnic-sets', sortOrder: 100 },
    { name: 'Suits & Blazers', slug: 'men-suits-blazers', sortOrder: 105 },
    { name: 'Jackets', slug: 'men-jackets', sortOrder: 110 },
    { name: 'Sweatshirts', slug: 'men-sweatshirts', sortOrder: 120 },
    { name: 'Nightwear & Innerwear', slug: 'men-nightwear-innerwear', sortOrder: 130 },
  ],
  women: [
    { name: 'Kurtis', slug: 'women-kurtis', sortOrder: 10 },
    { name: 'Kurtas', slug: 'women-kurtas', sortOrder: 20 },
    { name: 'Tops', slug: 'women-tops', sortOrder: 30 },
    { name: 'Shirts', slug: 'women-shirts', sortOrder: 40 },
    { name: 'Dresses', slug: 'dresses', sortOrder: 50 },
    { name: 'Gowns', slug: 'women-gowns', sortOrder: 60 },
    { name: 'Sarees', slug: 'women-sarees', sortOrder: 70 },
    { name: 'Ethnic sets', slug: 'women-ethnic-sets', sortOrder: 80 },
    { name: 'Jeans', slug: 'women-jeans', sortOrder: 90 },
    { name: 'Trousers', slug: 'women-trousers', sortOrder: 100 },
    { name: 'Leggings', slug: 'women-leggings', sortOrder: 110 },
    { name: 'Skirts', slug: 'women-skirts', sortOrder: 120 },
    { name: 'Nightwear', slug: 'women-nightwear', sortOrder: 130 },
    { name: 'Jackets & Outerwear', slug: 'women-jackets', sortOrder: 140 },
  ],
  boys: [
    { name: 'T-shirts', slug: 'boys-t-shirts', sortOrder: 10 },
    { name: 'Shirts', slug: 'boys-shirts', sortOrder: 20 },
    { name: 'Jeans', slug: 'boys-jeans', sortOrder: 30 },
    { name: 'Trousers', slug: 'boys-trousers', sortOrder: 40 },
    { name: 'Shorts', slug: 'boys-shorts', sortOrder: 50 },
    { name: 'Joggers', slug: 'boys-joggers', sortOrder: 60 },
    { name: 'Ethnic wear', slug: 'boys-ethnic-wear', sortOrder: 70 },
    { name: 'Sweatshirts', slug: 'boys-sweatshirts', sortOrder: 80 },
    { name: 'Jackets', slug: 'boys-jackets', sortOrder: 90 },
    { name: 'Nightwear & Innerwear', slug: 'boys-nightwear-innerwear', sortOrder: 100 },
  ],
  girls: [
    { name: 'Frocks', slug: 'girls-frocks', sortOrder: 10 },
    { name: 'Dresses', slug: 'girls-dresses', sortOrder: 20 },
    { name: 'Tops', slug: 'girls-tops', sortOrder: 30 },
    { name: 'Shirts', slug: 'girls-shirts', sortOrder: 40 },
    { name: 'Skirts', slug: 'girls-skirts', sortOrder: 50 },
    { name: 'Leggings', slug: 'girls-leggings', sortOrder: 60 },
    { name: 'Jeans', slug: 'girls-jeans', sortOrder: 70 },
    { name: 'Ethnic wear', slug: 'girls-ethnic-wear', sortOrder: 80 },
    { name: 'Nightwear', slug: 'girls-nightwear', sortOrder: 90 },
    { name: 'Sweaters & Jackets', slug: 'girls-sweaters-jackets', sortOrder: 100 },
  ],
  baby: [
    { name: 'Rompers', slug: 'baby-rompers', sortOrder: 10 },
    { name: 'Onesies', slug: 'baby-onesies', sortOrder: 20 },
    { name: 'Baby suits', slug: 'baby-suits', sortOrder: 30 },
    { name: 'Baby frocks', slug: 'baby-frocks', sortOrder: 40 },
    { name: 'Bodysuits', slug: 'baby-bodysuits', sortOrder: 50 },
    { name: 'Sleepsuits', slug: 'baby-sleepsuits', sortOrder: 60 },
    { name: 'Baby T-shirts', slug: 'baby-t-shirts', sortOrder: 70 },
    { name: 'Baby leggings', slug: 'baby-leggings', sortOrder: 80 },
    { name: 'Baby Winterwear', slug: 'baby-winterwear', sortOrder: 90 },
  ],
};

export const COLOUR_PALETTE = [
  { name: 'Black', hex: '#111827' },
  { name: 'White', hex: '#F8FAFC', border: '#CBD5E1' },
  { name: 'Navy', hex: '#1E3A5F' },
  { name: 'Royal Blue', hex: '#2563EB' },
  { name: 'Sky Blue', hex: '#38BDF8' },
  { name: 'Red', hex: '#DC2626' },
  { name: 'Maroon', hex: '#7F1D1D' },
  { name: 'Wine', hex: '#722F37' },
  { name: 'Pink', hex: '#EC4899' },
  { name: 'Baby Pink', hex: '#F9A8D4' },
  { name: 'Lavender', hex: '#C4B5FD' },
  { name: 'Purple', hex: '#7C3AED' },
  { name: 'Green', hex: '#16A34A' },
  { name: 'Olive', hex: '#657D3B' },
  { name: 'Mint', hex: '#6EE7B7' },
  { name: 'Yellow', hex: '#FACC15' },
  { name: 'Mustard', hex: '#CA8A04' },
  { name: 'Orange', hex: '#EA580C' },
  { name: 'Peach', hex: '#FDBA74' },
  { name: 'Beige', hex: '#E5D3B3' },
  { name: 'Brown', hex: '#78350F' },
  { name: 'Chocolate', hex: '#4E2A1E' },
  { name: 'Grey', hex: '#9CA3AF' },
  { name: 'Charcoal', hex: '#374151' },
  { name: 'Teal', hex: '#0D9488' },
  { name: 'Indigo', hex: '#4338CA' },
  { name: 'Rust', hex: '#B45309' },
  { name: 'Gold', hex: '#D97706' },
];

export const COLOUR_HEX_MAP = Object.fromEntries(COLOUR_PALETTE.map((c) => [c.name.toLowerCase(), c]));

const LEGACY_COLOUR_ALIAS = {
  'midnight black': 'Black',
  'pearl white': 'White',
  'warm ivory': 'Beige',
  champagne: 'Beige',
  'cobalt blue': 'Royal Blue',
  'deep indigo': 'Indigo',
  'emerald green': 'Green',
  'sage green': 'Mint',
  'charcoal slate': 'Charcoal',
  'dusty rose': 'Baby Pink',
  aubergine: 'Purple',
  burgundy: 'Wine',
  terracotta: 'Rust',
  'espresso brown': 'Chocolate',
  'peacock teal': 'Teal',
  'marigold yellow': 'Yellow',
  'kasavu gold': 'Gold',
  'crimson red': 'Red',
  'classic navy': 'Navy',
  classic: 'Navy',
};

export function normalizeColourName(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'Navy';
  const low = s.toLowerCase();
  if (LEGACY_COLOUR_ALIAS[low]) return LEGACY_COLOUR_ALIAS[low];
  if (COLOUR_HEX_MAP[low]) return COLOUR_HEX_MAP[low].name;
  return s;
}

export function getColourSwatch(name) {
  const low = String(name || '').trim().toLowerCase();
  if (COLOUR_HEX_MAP[low]) return COLOUR_HEX_MAP[low];
  const alias = LEGACY_COLOUR_ALIAS[low];
  if (alias && COLOUR_HEX_MAP[alias.toLowerCase()]) {
    return COLOUR_HEX_MAP[alias.toLowerCase()];
  }
  return { name: name || 'Navy', hex: '#94A3B8' };
}

export function getDepartmentSizes(department) {
  return DEPARTMENT_SIZES[String(department || 'women').toLowerCase()] || DEPARTMENT_SIZES.women;
}

export function normalizeSizeForDepartment(rawSize, department, seedIdx = 0) {
  const dept = String(department || 'women').toLowerCase();
  const s = String(rawSize || '').trim();
  const allowed = getDepartmentSizes(dept);
  if (allowed.includes(s)) return s;

  if (dept === 'baby') {
    if (s === '6-12M') return seedIdx % 2 === 0 ? '6-9M' : '9-12M';
    return allowed[Math.abs(seedIdx) % allowed.length];
  }
  if (dept === 'boys' || dept === 'girls') {
    const map = {
      '6-7Y': '5-6Y',
      '8-9Y': '7-8Y',
      '10-11Y': '9-10Y',
      '12-13Y': '11-12Y',
    };
    if (map[s]) return map[s];
    return allowed[Math.abs(seedIdx) % allowed.length];
  }
  const adultMap = {
    XXS: 'XS',
    '30': 'S',
    '32': 'M',
    '34': 'L',
    '38': 'M',
    '40': 'L',
    '42': 'XL',
    '44': 'XXL',
    'Free Size': dept === 'women' ? (seedIdx % 2 === 0 ? 'M' : 'L') : 'L',
  };
  if (adultMap[s]) return adultMap[s];
  return allowed[Math.abs(seedIdx) % allowed.length] || 'M';
}

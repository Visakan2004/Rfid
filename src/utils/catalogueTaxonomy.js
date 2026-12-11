export const MAIN_DEPARTMENTS = [
  { value: 'men', label: "Men's Wear", shortLabel: 'Men' },
  { value: 'women', label: "Women's Wear", shortLabel: 'Women' },
  { value: 'kids', label: "Kids' Wear", shortLabel: 'Kids' },
];

export const KIDS_DEMOGRAPHICS = [
  { value: '', label: 'All Kids' },
  { value: 'boys', label: 'Boys' },
  { value: 'girls', label: 'Girls' },
  { value: 'baby', label: 'Baby' },
];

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

export function getDepartmentCategoryGroupName(department, categoryName) {
  const main = getMainDepartment(department);
  const name = String(categoryName || '').trim();
  const low = name.toLowerCase();
  if (main === 'kids') {
    if (low === 'frocks' || low === 'dresses') return 'Dresses & Frocks';
    if (low.includes('nightwear') || low.includes('innerwear')) return 'Nightwear & Innerwear';
    if (low === 'sweatshirts' || low === 'jackets' || low.includes('sweaters')) return 'Sweatshirts & Jackets';
    if (low === 'tops' || low === 'skirts') return 'Tops & Skirts';
    if (low === 'shorts' || low === 'joggers') return 'Shorts & Joggers';
    if (low.startsWith('baby') || ['rompers', 'onesies', 'bodysuits', 'sleepsuits'].includes(low)) return 'Baby Clothing';
    if (low.includes('ethnic')) return 'Ethnic Wear';
  }
  if (main === 'men') {
    if (low === 'casual shirts' || low === 'formal shirts') return 'Shirts';
    if (low === 't-shirts' || low === 'polo shirts') return 'T-shirts & Polos';
  }
  return name || 'Apparel';
}

export function groupCategoriesForDropdown(categories = [], department = '') {
  const map = new Map();
  for (const c of categories) {
    const cMain = getMainDepartment(c.department);
    if (department && department !== 'boys' && department !== 'girls' && department !== 'baby') {
      if (cMain !== getMainDepartment(department)) continue;
    } else if (department && c.department !== department) {
      continue;
    }
    const groupLabel = getDepartmentCategoryGroupName(c.department, c.name);
    const key = `${cMain}::${groupLabel.toLowerCase()}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: department ? groupLabel : `${DEPARTMENT_SHORT_LABELS[cMain] || cMain} · ${groupLabel}`,
        groupName: groupLabel,
        mainDepartment: cMain,
        ids: [],
        productCount: 0,
      });
    }
    const entry = map.get(key);
    entry.ids.push(c.id);
    entry.productCount += Number(c.product_count ?? c.count ?? 0);
  }
  return [...map.values()]
    .filter((g) => g.productCount > 0 || g.ids.length > 0)
    .sort((a, b) => a.label.localeCompare(b.label));
}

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

export function formatInrPrice(product) {
  const inr = Number(product?.selling_price_inr || product?.price_inr || (product?.currency === 'USD' ? Number(product?.unit_price || 0) * 84 : product?.unit_price) || 0);
  return `₹${Math.round(inr).toLocaleString('en-IN')}`;
}

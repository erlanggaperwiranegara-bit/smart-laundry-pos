import type { ServiceCategory88 } from '@/types/laundryPro88';

export const DEFAULT_SERVICE_CATEGORIES_88: ServiceCategory88[] = [
  { id: 'cat-01-kiloan', name: 'Kiloan', is_product: false, sort_order: 1, is_active: true },
  { id: 'cat-02-express', name: 'Express', is_product: false, sort_order: 2, is_active: true },
  { id: 'cat-03-satuan', name: 'Satuan', is_product: false, sort_order: 3, is_active: true },
  { id: 'cat-04-satuan-express', name: 'Satuan Express', is_product: false, sort_order: 4, is_active: true },
  { id: 'cat-05-dry-clean', name: 'Dry Clean', is_product: false, sort_order: 5, is_active: true },
  { id: 'cat-06-bedcover', name: 'Bedcover', is_product: false, sort_order: 6, is_active: true },
  { id: 'cat-07-hordeng', name: 'Hordeng', is_product: false, sort_order: 7, is_active: true },
  { id: 'cat-08-sepatu', name: 'Sepatu', is_product: false, sort_order: 8, is_active: true },
  { id: 'cat-09-tas', name: 'Tas', is_product: false, sort_order: 9, is_active: true },
  { id: 'cat-10-self-service', name: 'Self Service', is_product: false, skip_production: true, sort_order: 10, is_active: true },
  { id: 'cat-11-minuman', name: 'Minuman', is_product: true, skip_production: true, sort_order: 11, is_active: true },
];

export function normalizeCategoryKey(name?: string | null): string {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function findCategoryByName(
  categories: ServiceCategory88[],
  rawName?: string | null
): ServiceCategory88 | undefined {
  const key = normalizeCategoryKey(rawName);
  if (!key) return undefined;
  return categories.find((c) => normalizeCategoryKey(c.name) === key);
}

/**
 * Checks if a candidate category name duplicates an existing category
 * (case-insensitive & trimmed, optionally ignoring a specific id during rename).
 */
export function isDuplicateCategoryName(
  categories: ServiceCategory88[],
  candidateName: string,
  ignoreId?: string
): boolean {
  const key = normalizeCategoryKey(candidateName);
  if (!key) return false;
  return categories.some(
    (c) => c.id !== ignoreId && normalizeCategoryKey(c.name) === key
  );
}

/**
 * Maps a dynamic category name + is_product flag to the legacy Postgres `services.category` enum
 * so all existing SQL schemas & constraints remain 100% compatible.
 */
export function mapCategoryNameToLegacyEnum(
  categoryName: string,
  isProduct: boolean
):
  | 'wash'
  | 'dry'
  | 'special'
  | 'ironing'
  | 'folding'
  | 'detergent'
  | 'perfume'
  | 'softener'
  | 'other_goods' {
  const lower = normalizeCategoryKey(categoryName);
  if (isProduct) {
    if (lower.includes('deterjen') || lower.includes('sabun')) return 'detergent';
    if (lower.includes('parfum') || lower.includes('pewangi')) return 'perfume';
    if (lower.includes('pelembut') || lower.includes('softener')) return 'softener';
    return 'other_goods';
  }
  if (lower.includes('dry')) return 'dry';
  if (lower.includes('setrika') && !lower.includes('cuci')) return 'ironing';
  if (lower.includes('lipat')) return 'folding';
  if (lower === 'kiloan' || lower === 'express') return 'wash';
  return 'special';
}

/**
 * Resolves the display/grouping dynamic category name for any service row,
 * cleanly supporting both new dynamic `category_name` values AND legacy demo/DB services.
 */
export function resolveDynamicServiceCategoryName(
  svc: {
    name?: string | null;
    category?: string | null;
    category_name?: string | null;
    service_category_group?: string | null;
    item_type?: string | null;
    supports_kilo?: boolean | null;
  },
  categories: ServiceCategory88[] = DEFAULT_SERVICE_CATEGORIES_88
): string {
  // 1. Explicit dynamic category_name always wins
  const explicitRaw = (svc.category_name || svc.service_category_group || '').trim();
  if (explicitRaw) {
    const matched = findCategoryByName(categories, explicitRaw);
    if (matched) return matched.name;
    // Map legacy "Self-Service" hyphen variant cleanly to "Self Service" if present
    if (normalizeCategoryKey(explicitRaw) === 'self-service') {
      const ss = findCategoryByName(categories, 'Self Service');
      if (ss) return ss.name;
    }
    return explicitRaw;
  }

  // 2. Smart backward-compatible mapping for existing legacy/demo services
  const nameLower = String(svc.name || '').toLowerCase();
  const catLower = String(svc.category || '').toLowerCase();

  if (
    svc.item_type === 'product' ||
    ['detergent', 'perfume', 'softener', 'other_goods'].includes(catLower) ||
    /\b(minuman|kopi|teh|air mineral)\b/.test(nameLower)
  ) {
    return findCategoryByName(categories, 'Minuman')?.name || 'Minuman';
  }
  if (/\b(self[\s-]*service|kartu cuci|kartu pengering|koin)\b/.test(nameLower)) {
    return findCategoryByName(categories, 'Self Service')?.name || 'Self Service';
  }
  if (/\b(bed\s*cover|bedcover|selimut)\b/.test(nameLower)) {
    return findCategoryByName(categories, 'Bedcover')?.name || 'Bedcover';
  }
  if (/\b(hordeng|gorden|karpet)\b/.test(nameLower)) {
    return findCategoryByName(categories, 'Hordeng')?.name || 'Hordeng';
  }
  if (/\b(sepatu|sandal)\b/.test(nameLower)) {
    return findCategoryByName(categories, 'Sepatu')?.name || 'Sepatu';
  }
  if (/\btas\b/.test(nameLower)) {
    return findCategoryByName(categories, 'Tas')?.name || 'Tas';
  }
  if (catLower === 'dry' || /\b(dry\s*clean|jas|kebaya|gaun|jaket kulit|helm)\b/.test(nameLower)) {
    return findCategoryByName(categories, 'Dry Clean')?.name || 'Dry Clean';
  }
  if (/\b(ekspres|express|kilat)\b/.test(nameLower)) {
    if (!svc.supports_kilo && /\b(satuan|pcs)\b/.test(nameLower)) {
      return findCategoryByName(categories, 'Satuan Express')?.name || 'Satuan Express';
    }
    return findCategoryByName(categories, 'Express')?.name || 'Express';
  }
  if (
    svc.supports_kilo ||
    catLower === 'wash' ||
    catLower === 'ironing' ||
    catLower === 'folding' ||
    /\b(kiloan|\d+\s*kg)\b/.test(nameLower)
  ) {
    return findCategoryByName(categories, 'Kiloan')?.name || 'Kiloan';
  }

  return findCategoryByName(categories, 'Satuan')?.name || 'Satuan';
}

import type {
  IroningGroup88,
  IroningProductivityLog88,
  OrderItem88,
  ServiceCategoryGroup88,
} from '@/types/laundryPro88';

export type IroningBucketKind =
  | 'paket_4kg'
  | 'paket_7kg'
  | 'kiloan_lain'
  | 'satuan'
  | 'non_clothing';

export interface IroningVolumeItemDetail {
  serviceName: string;
  bucket: IroningBucketKind;
  kind: 'kilo' | 'unit';
  countOrWeight: number; // paket count for paket_4kg/paket_7kg, kg for kiloan_lain, pcs for satuan/non_clothing
  estimatedKg: number; // kg contribution (0 for satuan & non_clothing)
  unitLabel: 'paket' | 'kg' | 'pcs';
}

export interface IroningVolumeSummary {
  paket4KgCount: number;
  paket7KgCount: number;
  satuanPcsCount: number; // Clothing & Dry Clean satuan pcs
  nonClothingPcsCount: number; // Separate bucket for Sepatu / Tas / Sandal (never inflates Est. Total kg)
  kiloanLainKg: number;
  estimatedTotalKg: number;
  // Backward-compatible aliases
  totalKg: number;
  totalPcs: number;
  items: IroningVolumeItemDetail[];
  itemsSummaryText: string;
}

export interface ResolvedLogBreakdown {
  paket4KgCount: number;
  paket7KgCount: number;
  satuanPcsCount: number;
  nonClothingPcsCount: number;
  kiloanLainKg: number;
  estimatedTotalKg: number;
}

/**
 * Resolves any service (from DB, demo seed, or Excel import) into one of the 5 standard UI categories:
 * Kiloan | Satuan | Self-Service | Delivery | Ritel
 */
export function resolveServiceCategoryGroup(svc: {
  name?: string | null;
  category?: string | null;
  item_type?: string | null;
  supports_kilo?: boolean | null;
  service_category_group?: ServiceCategoryGroup88 | string | null;
}): ServiceCategoryGroup88 {
  const explicit = String(svc.service_category_group || '').trim().toLowerCase();
  if (explicit === 'kiloan') return 'Kiloan';
  if (explicit === 'satuan') return 'Satuan';
  if (explicit === 'self-service' || explicit === 'self service') return 'Self-Service';
  if (explicit === 'delivery') return 'Delivery';
  if (explicit === 'ritel' || explicit === 'retail' || explicit === 'produk') return 'Ritel';

  const nameLower = String(svc.name || '').toLowerCase();
  const catLower = String(svc.category || '').toLowerCase();

  if (
    svc.item_type === 'product' ||
    ['detergent', 'perfume', 'softener', 'other_goods'].includes(catLower) ||
    /\b(sabun|plastik|pewangi|minuman|deterjen|ritel|parfum botol)\b/.test(nameLower)
  ) {
    return 'Ritel';
  }

  if (/\b(delivery|antar|jemput|pickup)\b/.test(nameLower)) {
    return 'Delivery';
  }

  if (/\b(self[\s-]*service|kartu cuci|kartu pengering|koin|mesin mandiri)\b/.test(nameLower)) {
    return 'Self-Service';
  }

  if (
    svc.supports_kilo ||
    /\b(kiloan|\d+\s*kg|cuci reguler|cuci ekspres|cuci setrika|cuci lipat|setrika saja|setrika extra|setrika express)\b/.test(
      nameLower
    ) ||
    catLower === 'wash' ||
    catLower === 'ironing' ||
    catLower === 'folding'
  ) {
    // Keep non-kiloan satuan items like Hordeng Setrika / Bed Cover in Satuan
    if (
      /\b(bed\s*cover|bedcover|selimut|sprei|jas|kebaya|gaun|hordeng|gorden|sepatu|tas|sandal|keset|karpet|helm|boneka|jaket kulit|stroller)\b/.test(
        nameLower
      )
    ) {
      return 'Satuan';
    }
    return 'Kiloan';
  }

  return 'Satuan';
}

/**
 * Parses explicit Excel/metadata `Kelompok Setrika` values into normalized IroningGroup88.
 */
export function parseIroningGroupLabel(raw?: string | null): IroningGroup88 | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === '-') return null;
  if (s.includes('tidak') || s === 'none' || s === 'non' || s.includes('exclude')) return 'none';
  if (s.includes('4') && s.includes('kg')) return 'paket_4kg';
  if (s.includes('7') && s.includes('kg')) return 'paket_7kg';
  if (s.includes('satuan') || s.includes('pcs')) return 'satuan';
  if (s.includes('kilo') || s.includes('lain') || s.includes('extra')) return 'kiloan_lain';
  return null;
}

/**
 * Parses `Hitung Setrika` column (`Ya` / `Tidak` / `true` / `false`).
 */
export function parseCountIroningFlag(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (['ya', 'yes', 'y', 'true', '1', 'hitung'].includes(s)) return true;
  if (['tidak', 'no', 'n', 'false', '0', 'non', 'skip', '-'].includes(s)) return false;
  return null;
}

/**
 * Identifies the 9 non-clothing Direct-to-Setrika items (Sepatu, Tas, Sandal + variants)
 * that are tracked in their own separate `nonClothingPcsCount` column (never inflating clothing kg/pcs).
 */
export function isNonClothingSetrikaItem(
  item: Partial<OrderItem88> & {
    service_category_group?: ServiceCategoryGroup88 | string | null;
    skip_production?: boolean | null;
    skip_iron?: boolean | null;
    is_addon?: boolean | null;
  }
): boolean {
  if (item.skip_production === true || item.skip_iron === true || item.is_addon === true) {
    return false;
  }
  const groupRaw = String(item.service_category_group || '').trim().toLowerCase();
  if (groupRaw === 'sepatu' || groupRaw === 'tas') return true;
  const nameLower = String(item.service_name || '').toLowerCase();
  return /\b(sepatu|shoes|tas|bag|sandal)\b/.test(nameLower);
}

/**
 * Determines whether an item MUST be excluded from ironing productivity:
 * - Explicit `count_ironing === false` or `ironing_group === 'none'`
 * - Non-ironing categories: Self-Service, Delivery, Ritel, retail products
 * - Non-ironing services by SOP: 4KG/7KG CUCI LIPAT, sepatu, tas, sandal, keset,
 *   helm, karpet, boneka, stroller, and HORDENG (cuci saja / lipat — excluding HORDENG SETRIKA).
 */
export function isExcludedFromIroning(
  item: Partial<OrderItem88> & {
    service_category_group?: ServiceCategoryGroup88 | string | null;
    count_ironing?: boolean | null;
    ironing_group?: IroningGroup88 | string | null;
    skip_production?: boolean | null;
    skip_iron?: boolean | null;
    is_addon?: boolean | null;
  }
): boolean {
  if (item.skip_production === true || item.skip_iron === true || item.is_addon === true) return true;
  if (item.count_ironing === false) return true;
  const explicitGroup = parseIroningGroupLabel(item.ironing_group ?? undefined);
  if (explicitGroup === 'none') return true;
  // If explicitly marked `count_ironing === true`, honor it!
  if (item.count_ironing === true) return false;

  if (item.item_type === 'product') return true;

  const groupRaw = String(item.service_category_group || '').trim().toLowerCase();
  if (
    groupRaw === 'self-service' ||
    groupRaw === 'self service' ||
    groupRaw === 'delivery' ||
    groupRaw === 'ritel' ||
    groupRaw === 'minuman' ||
    groupRaw === 'sepatu' ||
    groupRaw === 'tas'
  ) {
    return true;
  }

  const nameLower = String(item.service_name || '').toLowerCase();
  const catLower = String(item.category || '').toLowerCase();

  // Retail / Self-service / Delivery keywords
  if (
    ['detergent', 'perfume', 'softener', 'other_goods', 'folding'].includes(catLower) ||
    /\b(cuci\s*lipat|lipat\s*saja|tanpa\s*setrika|self[\s-]*service|kartu\s*cuci|kartu\s*pengering|koin|delivery|pickup|antar|jemput|sabun|plastik|pewangi|minuman|deterjen|ritel)\b/.test(
      nameLower
    )
  ) {
    return true;
  }

  // Non-ironing satuan items (sepatu, shoes, tas, bag, sandal, keset, helm, karpet, boneka, stroller)
  if (/\b(sepatu|shoes|tas|bag|sandal|keset|helm|karpet|boneka|stroller)\b/.test(nameLower)) {
    return true;
  }

  // Hordeng / Gorden: excluded if cuci saja / lipat (ONLY counted if explicitly mentions setrika)
  if (/\b(hordeng|gorden)\b/.test(nameLower) && !/\bsetrika\b/.test(nameLower)) {
    return true;
  }

  return false;
}

/**
 * Extracts package weight (in kg) embedded in a service name, e.g.:
 * - "Paket Cuci Setrika 7 kg" -> 7
 * - "4KG CUCI SETRIKA" -> 4
 * - "Cuci Lipat 5,5 kg" -> 5.5
 */
export function parsePackageWeightKgFromName(serviceName?: string | null): number | null {
  if (!serviceName) return null;
  const match = serviceName.match(/(\d+(?:[.,]\d+)?)\s*kg\b/i);
  if (!match) return null;
  const parsed = Number(match[1].replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatKgNumber(value: number): string {
  const rounded = roundTo2(value);
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

export function formatCountNumber(value: number): string {
  const rounded = roundTo2(value);
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toLocaleString('id-ID', { maximumFractionDigits: 2 });
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return '-';
  const rounded = Math.round(minutes);
  if (rounded < 60) return `${rounded} mnt`;
  const hrs = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem > 0 ? `${hrs}j ${rem}m` : `${hrs} jam`;
}

/**
 * Resolves package count (anti-salah-lipat) for a known package size (e.g. 4 kg or 7 kg):
 * - For `4KG` / `7KG` packages with `qty = 1`, ALWAYS returns `1` paket (`4 kg` / `7 kg`), NOT `1 kg`.
 * - If stored weight-based (`qty = 4, weight_kg = 4` or `qty = 14, weight_kg = 14`), divides by package size.
 */
function resolvePackageCount(
  packageSizeKg: number,
  serviceType: string | undefined,
  qty: number,
  rawWeight: number | null
): number {
  const safeQty = Math.max(0, qty);
  const hasWeight = rawWeight != null && Number.isFinite(rawWeight) && rawWeight > 0;

  if (!hasWeight) {
    if (serviceType === 'kilo' && safeQty >= packageSizeKg && safeQty % packageSizeKg === 0) {
      return roundTo2(safeQty / packageSizeKg);
    }
    return roundTo2(safeQty > 0 ? safeQty : 1);
  }

  const weight = rawWeight as number;

  // Edge case: weight_kg accidentally mirrored package-count qty (e.g., qty=1, weight_kg=1 on 4KG/7KG package)
  if (safeQty > 0 && Math.abs(weight - safeQty) < 0.001 && safeQty < packageSizeKg) {
    return roundTo2(safeQty);
  }

  // Edge case: weight_kg holds per-package size (7) while qty holds package count (2)
  if (
    safeQty > 1 &&
    Math.abs(weight - packageSizeKg) < 0.001 &&
    Math.abs(safeQty - packageSizeKg) > 0.001
  ) {
    return roundTo2(safeQty);
  }

  return roundTo2(weight / packageSizeKg);
}

/**
 * Extracts ironing volume strictly from `order_items` (never from order header)
 * into 4 non-overlapping buckets, honoring `Hitung Setrika`, `Kelompok Setrika`,
 * `Berat Paket (kg)`, and SOP exclusion rules:
 * - paket4KgCount: count of 4 kg packages
 * - paket7KgCount: count of 7 kg packages
 * - satuanPcsCount: qty sum of all ironing-eligible unit/satuan services
 * - kiloanLainKg: fallback kg for kiloan ironing services outside 4 kg & 7 kg (e.g., 1KG SETRIKA EXTRA)
 * - estimatedTotalKg = (paket4KgCount * 4) + (paket7KgCount * 7) + kiloanLainKg
 */
export function extractOrderIroningVolume(
  orderItems:
    | Array<
        Partial<OrderItem88> & {
          package_weight_kg?: number | null;
          count_ironing?: boolean | null;
          ironing_group?: IroningGroup88 | string | null;
          service_category_group?: ServiceCategoryGroup88 | string | null;
        }
      >
    | null
    | undefined
): IroningVolumeSummary {
  const items: IroningVolumeItemDetail[] = [];

  let paket4KgCount = 0;
  let paket7KgCount = 0;
  let satuanPcsCount = 0;
  let nonClothingPcsCount = 0;
  let kiloanLainKg = 0;

  for (const item of orderItems || []) {
    if (!item) continue;

    // Track non-clothing Direct-to-Setrika items (Sepatu, Tas, Sandal) in their own column
    // so they never inflate Satuan Pakaian or Est. Total kg!
    if (isNonClothingSetrikaItem(item)) {
      const qty = Math.max(0, Math.round(Number(item.quantity ?? 0)));
      if (qty > 0) {
        nonClothingPcsCount += qty;
        items.push({
          serviceName: String(item.service_name || 'Non-Pakaian').trim(),
          bucket: 'non_clothing',
          kind: 'unit',
          countOrWeight: qty,
          estimatedKg: 0,
          unitLabel: 'pcs',
        });
      }
      continue;
    }

    if (isExcludedFromIroning(item)) continue;

    const serviceName = String(item.service_name || 'Layanan').trim();
    const qty = Math.max(0, Number(item.quantity ?? 0));
    const rawWeight = item.weight_kg != null ? Number(item.weight_kg) : null;
    const explicitGroup = parseIroningGroupLabel(item.ironing_group ?? undefined);
    const explicitPackageKg =
      item.package_weight_kg != null && Number(item.package_weight_kg) > 0
        ? Number(item.package_weight_kg)
        : parsePackageWeightKgFromName(serviceName);

    const isKiloByType =
      item.service_type === 'kilo' ||
      item.service_type === 'combined' ||
      (rawWeight != null && Number.isFinite(rawWeight) && rawWeight > 0);

    // 1. Paket 4 kg (explicit group or package weight 4 kg)
    if (explicitGroup === 'paket_4kg' || (!explicitGroup && explicitPackageKg === 4)) {
      const count = resolvePackageCount(4, item.service_type, qty, rawWeight);
      if (count > 0) {
        paket4KgCount += count;
        items.push({
          serviceName,
          bucket: 'paket_4kg',
          kind: 'kilo',
          countOrWeight: count,
          estimatedKg: roundTo2(count * 4),
          unitLabel: 'paket',
        });
      }
      continue;
    }

    // 2. Paket 7 kg (explicit group or package weight 7 kg)
    if (explicitGroup === 'paket_7kg' || (!explicitGroup && explicitPackageKg === 7)) {
      const count = resolvePackageCount(7, item.service_type, qty, rawWeight);
      if (count > 0) {
        paket7KgCount += count;
        items.push({
          serviceName,
          bucket: 'paket_7kg',
          kind: 'kilo',
          countOrWeight: count,
          estimatedKg: roundTo2(count * 7),
          unitLabel: 'paket',
        });
      }
      continue;
    }

    // 3. Explicit Satuan group
    if (explicitGroup === 'satuan') {
      if (qty > 0) {
        const pcs = Math.round(qty);
        satuanPcsCount += pcs;
        items.push({
          serviceName,
          bucket: 'satuan',
          kind: 'unit',
          countOrWeight: pcs,
          estimatedKg: 0,
          unitLabel: 'pcs',
        });
      }
      continue;
    }

    // 4. Other kiloan services (e.g., 1KG SETRIKA EXTRA, Paket 5 kg, Cuci Reguler Kiloan)
    if (explicitPackageKg != null) {
      const count = resolvePackageCount(explicitPackageKg, item.service_type, qty, rawWeight);
      const kg = roundTo2(count * explicitPackageKg);
      if (kg > 0) {
        kiloanLainKg += kg;
        items.push({
          serviceName,
          bucket: 'kiloan_lain',
          kind: 'kilo',
          countOrWeight: kg,
          estimatedKg: kg,
          unitLabel: 'kg',
        });
      }
      continue;
    }

    if (explicitGroup === 'kiloan_lain' || isKiloByType) {
      const kg = roundTo2(
        rawWeight != null && Number.isFinite(rawWeight) && rawWeight > 0 ? rawWeight : qty
      );
      if (kg > 0) {
        kiloanLainKg += kg;
        items.push({
          serviceName,
          bucket: 'kiloan_lain',
          kind: 'kilo',
          countOrWeight: kg,
          estimatedKg: kg,
          unitLabel: 'kg',
        });
      }
      continue;
    }

    // 5. Satuan / Unit ironing services (Bed Cover, Jas, Hordeng Setrika, dll)
    if (qty > 0) {
      const pcs = Math.round(qty);
      satuanPcsCount += pcs;
      items.push({
        serviceName,
        bucket: 'satuan',
        kind: 'unit',
        countOrWeight: pcs,
        estimatedKg: 0,
        unitLabel: 'pcs',
      });
    }
  }

  paket4KgCount = roundTo2(paket4KgCount);
  paket7KgCount = roundTo2(paket7KgCount);
  kiloanLainKg = roundTo2(kiloanLainKg);
  satuanPcsCount = Math.round(satuanPcsCount);
  nonClothingPcsCount = Math.round(nonClothingPcsCount);

  const estimatedTotalKg = roundTo2(paket4KgCount * 4 + paket7KgCount * 7 + kiloanLainKg);

  const parts = items.map((i) => {
    if (i.bucket === 'paket_4kg') return `${i.serviceName} (${formatCountNumber(i.countOrWeight)} pkt)`;
    if (i.bucket === 'paket_7kg') return `${i.serviceName} (${formatCountNumber(i.countOrWeight)} pkt)`;
    if (i.bucket === 'kiloan_lain') return `${i.serviceName} (${formatKgNumber(i.countOrWeight)} kg)`;
    if (i.bucket === 'non_clothing') return `${i.serviceName} (${i.countOrWeight} non-pakaian)`;
    return `${i.serviceName} (${i.countOrWeight} pcs)`;
  });

  return {
    paket4KgCount,
    paket7KgCount,
    satuanPcsCount,
    nonClothingPcsCount,
    kiloanLainKg,
    estimatedTotalKg,
    totalKg: estimatedTotalKg,
    totalPcs: satuanPcsCount,
    items,
    itemsSummaryText: parts.join(', '),
  };
}

/**
 * Safely resolves the 5-bucket breakdown from a persisted `IroningProductivityLog88`.
 */
export function resolveIroningLogBreakdown(
  log: Partial<IroningProductivityLog88>
): ResolvedLogBreakdown {
  const hasExplicit =
    log.paket_4kg_count != null ||
    log.paket_7kg_count != null ||
    log.satuan_pcs_count != null ||
    log.non_clothing_pcs_count != null ||
    log.kiloan_lain_kg != null;

  if (hasExplicit) {
    const p4 = roundTo2(Number(log.paket_4kg_count || 0));
    const p7 = roundTo2(Number(log.paket_7kg_count || 0));
    const satuan = Math.round(Number(log.satuan_pcs_count ?? log.total_pcs ?? 0));
    const nonClothing = Math.round(Number(log.non_clothing_pcs_count ?? 0));
    const lain = roundTo2(Number(log.kiloan_lain_kg || 0));
    const estimatedTotalKg = roundTo2(p4 * 4 + p7 * 7 + lain);
    return {
      paket4KgCount: p4,
      paket7KgCount: p7,
      satuanPcsCount: satuan,
      nonClothingPcsCount: nonClothing,
      kiloanLainKg: lain,
      estimatedTotalKg,
    };
  }

  const legacyKg = roundTo2(Number(log.total_kg || 0));
  const legacyPcs = Math.round(Number(log.total_pcs || 0));
  return {
    paket4KgCount: 0,
    paket7KgCount: 0,
    satuanPcsCount: legacyPcs,
    nonClothingPcsCount: 0,
    kiloanLainKg: legacyKg,
    estimatedTotalKg: legacyKg,
  };
}

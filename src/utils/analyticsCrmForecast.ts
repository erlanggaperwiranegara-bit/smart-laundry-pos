import type { LaundryOrder88 } from '@/types/laundryPro88';
import type { CrmFollowupLogRow } from '@/types/waveA';

const WIB_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

export function toWibDateParts(iso: string): {
  dateKey: string;
  monthKey: string;
  dayOfWeek: number; // 0 = Sun, 1 = Mon ... 6 = Sat
  hour: number;
} | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return {
    dateKey: `${y}-${m}-${day}`,
    monthKey: `${y}-${m}`,
    dayOfWeek: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
  };
}

export function isValidOrderForAnalytics(
  order: Pick<LaundryOrder88, 'execution_status'>
): boolean {
  return order.execution_status !== 'cancelled';
}

/* -------------------------------------------------------------------------- */
/* PACKAGE 1: Service Pareto 80/20, Dead Services, Upsell Ratio, & Peak Heatmap */
/* -------------------------------------------------------------------------- */

export interface ServiceRankingRow {
  serviceName: string;
  txCount: number;
  totalQty: number;
  totalRevenue: number;
  revenueSharePct: number;
  cumulativeSharePct: number;
  isParetoTop80: boolean;
}

export function computeServiceParetoRanking(
  orders: LaundryOrder88[],
  sortBy: 'revenue' | 'qty' = 'revenue',
  orderDir: 'desc' | 'asc' = 'desc'
): ServiceRankingRow[] {
  const map = new Map<
    string,
    { serviceName: string; orderIds: Set<string>; totalQty: number; totalRevenue: number }
  >();

  for (const order of orders) {
    if (!isValidOrderForAnalytics(order)) continue;
    for (const item of order.order_items || []) {
      const name = (item.service_name || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const existing = map.get(key) || {
        serviceName: name,
        orderIds: new Set<string>(),
        totalQty: 0,
        totalRevenue: 0,
      };
      existing.orderIds.add(order.id);
      existing.totalQty += Number(item.quantity || 1);
      existing.totalRevenue += Number((item as any).line_total ?? item.subtotal ?? 0);
      map.set(key, existing);
    }
  }

  const grandRevenue = Array.from(map.values()).reduce((s, r) => s + r.totalRevenue, 0);

  // Compute Pareto 80% flags on revenue descending first
  const revSorted = Array.from(map.values()).sort((a, b) => b.totalRevenue - a.totalRevenue);
  const paretoInfo = new Map<
    string,
    { share: number; cum: number; isTop80: boolean }
  >();
  let running = 0;
  for (const r of revSorted) {
    const prevCum = grandRevenue > 0 ? (running / grandRevenue) * 100 : 0;
    running += r.totalRevenue;
    const share = grandRevenue > 0 ? (r.totalRevenue / grandRevenue) * 100 : 0;
    const cum = grandRevenue > 0 ? (running / grandRevenue) * 100 : 0;
    paretoInfo.set(r.serviceName.toLowerCase(), {
      share,
      cum,
      isTop80: grandRevenue > 0 && prevCum < 80,
    });
  }

  const rows: ServiceRankingRow[] = Array.from(map.values()).map((r) => {
    const p = paretoInfo.get(r.serviceName.toLowerCase()) || {
      share: 0,
      cum: 0,
      isTop80: false,
    };
    return {
      serviceName: r.serviceName,
      txCount: r.orderIds.size,
      totalQty: Math.round(r.totalQty * 100) / 100,
      totalRevenue: Math.round(r.totalRevenue),
      revenueSharePct: Math.round(p.share * 10) / 10,
      cumulativeSharePct: Math.round(p.cum * 10) / 10,
      isParetoTop80: p.isTop80,
    };
  });

  rows.sort((a, b) => {
    const primary = sortBy === 'revenue' ? a.totalRevenue - b.totalRevenue : a.totalQty - b.totalQty;
    return orderDir === 'desc' ? -primary : primary;
  });

  return rows;
}

export interface DeadServiceRow {
  id: string;
  name: string;
  category: string;
  price: number;
  storeId: string;
}

export function findDeadServices(params: {
  activeServices: Array<{
    id: string;
    name: string;
    category?: string | null;
    unit_price?: number | null;
    kilo_price?: number | null;
    store_id: string;
    is_active?: boolean | null;
  }>;
  ordersInWindow: LaundryOrder88[];
  selectedStoreId: string; // 'ALL' or store UUID
}): DeadServiceRow[] {
  const usedKeys = new Set<string>();
  for (const o of params.ordersInWindow) {
    if (!isValidOrderForAnalytics(o)) continue;
    if (params.selectedStoreId !== 'ALL' && o.store_id !== params.selectedStoreId) continue;
    for (const item of o.order_items || []) {
      const norm = (item.service_name || '').trim().toLowerCase();
      if (norm) usedKeys.add(`${o.store_id}::${norm}`);
    }
  }

  const result: DeadServiceRow[] = [];
  for (const s of params.activeServices) {
    if (s.is_active === false) continue;
    if (params.selectedStoreId !== 'ALL' && s.store_id !== params.selectedStoreId) continue;
    const key = `${s.store_id}::${s.name.trim().toLowerCase()}`;
    if (!usedKeys.has(key)) {
      result.push({
        id: s.id,
        name: s.name,
        category: s.category || 'Umum',
        price: Number(s.unit_price || s.kilo_price || 0),
        storeId: s.store_id,
      });
    }
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export interface UpsellMetrics {
  totalValidOrders: number;
  expressOrders: number;
  expressRevenue: number;
  expressSharePct: number;
  deliveryOrders: number;
  deliveryRevenue: number;
  deliverySharePct: number;
  addonOrders: number;
  addonRevenue: number;
  addonSharePct: number;
  anyUpsellOrders: number;
  anyUpsellSharePct: number;
}

export function computeUpsellMetrics(orders: LaundryOrder88[]): UpsellMetrics {
  const valid = orders.filter(isValidOrderForAnalytics);
  let expressOrders = 0;
  let expressRevenue = 0;
  let deliveryOrders = 0;
  let deliveryRevenue = 0;
  let addonOrders = 0;
  let addonRevenue = 0;
  let anyUpsellOrders = 0;

  for (const o of valid) {
    let hasExpress = false;
    let hasDelivery = Boolean(o.is_delivery);
    let hasAddon = false;

    for (const item of o.order_items || []) {
      const name = (item.service_name || '').toLowerCase();
      const sub = Number((item as any).line_total ?? item.subtotal ?? 0);
      if (name.includes('express') || name.includes('ekspres') || name.includes('kilat')) {
        hasExpress = true;
        expressRevenue += sub;
      }
      if (name.includes('delivery') || name.includes('pickup') || name.includes('antar')) {
        hasDelivery = true;
        deliveryRevenue += sub;
      }
      if (item.is_addon) {
        hasAddon = true;
        addonRevenue += sub;
      }
    }

    if (hasExpress) expressOrders += 1;
    if (hasDelivery) deliveryOrders += 1;
    if (hasAddon) addonOrders += 1;
    if (hasExpress || hasDelivery || hasAddon) anyUpsellOrders += 1;
  }

  const total = valid.length;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 1000) / 10 : 0);

  return {
    totalValidOrders: total,
    expressOrders,
    expressRevenue: Math.round(expressRevenue),
    expressSharePct: pct(expressOrders),
    deliveryOrders,
    deliveryRevenue: Math.round(deliveryRevenue),
    deliverySharePct: pct(deliveryOrders),
    addonOrders,
    addonRevenue: Math.round(addonRevenue),
    addonSharePct: pct(addonOrders),
    anyUpsellOrders,
    anyUpsellSharePct: pct(anyUpsellOrders),
  };
}

export type TimeBlockKey = 'pagi' | 'siang' | 'sore' | 'malam';

export const TIME_BLOCKS: Array<{ key: TimeBlockKey; label: string; rangeLabel: string }> = [
  { key: 'pagi', label: 'Pagi', rangeLabel: '07–11' },
  { key: 'siang', label: 'Siang', rangeLabel: '11–15' },
  { key: 'sore', label: 'Sore', rangeLabel: '15–18' },
  { key: 'malam', label: 'Malam', rangeLabel: '18–22' },
];

export const DAYS_MON_TO_SUN = [
  { dow: 1, label: 'Senin' },
  { dow: 2, label: 'Selasa' },
  { dow: 3, label: 'Rabu' },
  { dow: 4, label: 'Kamis' },
  { dow: 5, label: 'Jumat' },
  { dow: 6, label: 'Sabtu' },
  { dow: 0, label: 'Minggu' },
];

export interface PeakHeatmapCell {
  orderCount: number;
  revenue: number;
}

export interface PeakHeatmapRow {
  dow: number;
  dayLabel: string;
  blocks: Record<TimeBlockKey, PeakHeatmapCell>;
  totalOrders: number;
  totalRevenue: number;
}

export function resolveWibTimeBlock(hour: number): TimeBlockKey {
  if (hour < 11) return 'pagi';
  if (hour < 15) return 'siang';
  if (hour < 18) return 'sore';
  return 'malam';
}

export function computePeakHoursHeatmap(orders: LaundryOrder88[]): {
  rows: PeakHeatmapRow[];
  maxCellOrders: number;
} {
  const rowMap = new Map<number, PeakHeatmapRow>();
  for (const d of DAYS_MON_TO_SUN) {
    rowMap.set(d.dow, {
      dow: d.dow,
      dayLabel: d.label,
      blocks: {
        pagi: { orderCount: 0, revenue: 0 },
        siang: { orderCount: 0, revenue: 0 },
        sore: { orderCount: 0, revenue: 0 },
        malam: { orderCount: 0, revenue: 0 },
      },
      totalOrders: 0,
      totalRevenue: 0,
    });
  }

  let maxCellOrders = 0;
  for (const o of orders) {
    if (!isValidOrderForAnalytics(o)) continue;
    const parts = toWibDateParts(o.order_date || o.created_at);
    if (!parts) continue;
    const row = rowMap.get(parts.dayOfWeek);
    if (!row) continue;
    const blockKey = resolveWibTimeBlock(parts.hour);
    const amt = Number(o.total_amount || 0);
    row.blocks[blockKey].orderCount += 1;
    row.blocks[blockKey].revenue += amt;
    row.totalOrders += 1;
    row.totalRevenue += amt;
    if (row.blocks[blockKey].orderCount > maxCellOrders) {
      maxCellOrders = row.blocks[blockKey].orderCount;
    }
  }

  return {
    rows: DAYS_MON_TO_SUN.map((d) => rowMap.get(d.dow)!),
    maxCellOrders,
  };
}

/* -------------------------------------------------------------------------- */
/* PACKAGE 2: CRM VIP Customers, New vs Repeat, & Churn Alert Radar           */
/* -------------------------------------------------------------------------- */

export interface CustomerCrmProfile {
  customerKey: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  lastStoreId: string;
  totalOrders: number;
  totalSpend: number;
  aov: number;
  avgCycleDays: number | null;
  firstOrderAt: string;
  lastOrderAt: string;
  daysSinceLastOrder: number;
  lastContactedAt?: string | null;
  lastContactNote?: string | null;
}

export function normalizeCustomerPhoneKey(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('62')) return `0${digits.slice(2)}`;
  return digits;
}

export function computeCrmAnalytics(params: {
  allHistoricalOrders: LaundryOrder88[];
  periodOrders: LaundryOrder88[];
  followupLogs: CrmFollowupLogRow[];
  selectedStoreId: string;
  minChurnOrders: number;
  churnDaysThreshold: number;
  now?: Date;
}): {
  vipCustomers: CustomerCrmProfile[];
  churnRadar: CustomerCrmProfile[];
  newCustomersCount: number;
  repeatCustomersCount: number;
  newCustomersRevenue: number;
  repeatCustomersRevenue: number;
} {
  const nowMs = (params.now || new Date()).getTime();
  const isAll = params.selectedStoreId === 'ALL';

  const latestContactByPhone = new Map<string, CrmFollowupLogRow>();
  for (const log of params.followupLogs) {
    const key = normalizeCustomerPhoneKey(log.customer_phone);
    const existing = latestContactByPhone.get(key);
    if (!existing || new Date(log.contacted_at).getTime() > new Date(existing.contacted_at).getTime()) {
      latestContactByPhone.set(key, log);
    }
  }

  // Track earliest ever order per customer across history (to classify New vs Repeat accurately)
  const earliestOrderMsByKey = new Map<string, number>();
  const historicalMap = new Map<
    string,
    {
      customerId: string | null;
      customerName: string;
      customerPhone: string;
      lastStoreId: string;
      timestamps: number[];
      totalSpend: number;
    }
  >();

  for (const o of params.allHistoricalOrders) {
    if (!isValidOrderForAnalytics(o)) continue;
    if (!isAll && o.store_id !== params.selectedStoreId) continue;
    const phoneKey = normalizeCustomerPhoneKey(o.customer_phone) || `name:${(o.customer_name || '').toLowerCase()}`;
    const ts = new Date(o.order_date || o.created_at).getTime();
    if (Number.isNaN(ts)) continue;

    const prevEarliest = earliestOrderMsByKey.get(phoneKey);
    if (prevEarliest === undefined || ts < prevEarliest) {
      earliestOrderMsByKey.set(phoneKey, ts);
    }

    const rec = historicalMap.get(phoneKey) || {
      customerId: o.customer_id || null,
      customerName: o.customer_name,
      customerPhone: o.customer_phone,
      lastStoreId: o.store_id,
      timestamps: [],
      totalSpend: 0,
    };
    const prevMaxTs = rec.timestamps.length > 0 ? Math.max(...rec.timestamps) : -1;
    if (ts >= prevMaxTs) {
      rec.customerName = o.customer_name;
      rec.customerPhone = o.customer_phone;
      rec.lastStoreId = o.store_id;
      if (o.customer_id) rec.customerId = o.customer_id;
    }
    rec.timestamps.push(ts);
    rec.totalSpend += Number(o.total_amount || 0);
    historicalMap.set(phoneKey, rec);
  }

  // Build period VIP list + New vs Repeat breakdown
  const periodMap = new Map<
    string,
    {
      customerId: string | null;
      customerName: string;
      customerPhone: string;
      lastStoreId: string;
      timestamps: number[];
      totalSpend: number;
    }
  >();
  let periodStartMs = Infinity;

  for (const o of params.periodOrders) {
    if (!isValidOrderForAnalytics(o)) continue;
    if (!isAll && o.store_id !== params.selectedStoreId) continue;
    const ts = new Date(o.order_date || o.created_at).getTime();
    if (Number.isNaN(ts)) continue;
    if (ts < periodStartMs) periodStartMs = ts;

    const phoneKey = normalizeCustomerPhoneKey(o.customer_phone) || `name:${(o.customer_name || '').toLowerCase()}`;
    const rec = periodMap.get(phoneKey) || {
      customerId: o.customer_id || null,
      customerName: o.customer_name,
      customerPhone: o.customer_phone,
      lastStoreId: o.store_id,
      timestamps: [],
      totalSpend: 0,
    };
    rec.timestamps.push(ts);
    rec.totalSpend += Number(o.total_amount || 0);
    rec.lastStoreId = o.store_id;
    periodMap.set(phoneKey, rec);
  }

  const toProfile = (
    key: string,
    rec: {
      customerId: string | null;
      customerName: string;
      customerPhone: string;
      lastStoreId: string;
      timestamps: number[];
      totalSpend: number;
    }
  ): CustomerCrmProfile => {
    const sorted = [...rec.timestamps].sort((a, b) => a - b);
    const firstTs = sorted[0];
    const lastTs = sorted[sorted.length - 1];
    let avgCycleDays: number | null = null;
    if (sorted.length >= 2) {
      const spanDays = (lastTs - firstTs) / DAY_MS;
      avgCycleDays = Math.round((spanDays / (sorted.length - 1)) * 10) / 10;
    }
    const contact = latestContactByPhone.get(normalizeCustomerPhoneKey(rec.customerPhone));
    return {
      customerKey: key,
      customerId: rec.customerId,
      customerName: rec.customerName,
      customerPhone: rec.customerPhone,
      lastStoreId: rec.lastStoreId,
      totalOrders: sorted.length,
      totalSpend: Math.round(rec.totalSpend),
      aov: sorted.length > 0 ? Math.round(rec.totalSpend / sorted.length) : 0,
      avgCycleDays,
      firstOrderAt: new Date(firstTs).toISOString(),
      lastOrderAt: new Date(lastTs).toISOString(),
      daysSinceLastOrder: Math.max(0, Math.floor((nowMs - lastTs) / DAY_MS)),
      lastContactedAt: contact?.contacted_at || null,
      lastContactNote: contact?.note || null,
    };
  };

  let newCustomersCount = 0;
  let repeatCustomersCount = 0;
  let newCustomersRevenue = 0;
  let repeatCustomersRevenue = 0;

  const vipCustomers: CustomerCrmProfile[] = [];
  for (const [key, rec] of periodMap.entries()) {
    const hist = historicalMap.get(key);
    const earliest = earliestOrderMsByKey.get(key) ?? Infinity;
    const isRepeat = (hist && hist.timestamps.length > rec.timestamps.length) || earliest < periodStartMs || rec.timestamps.length > 1;
    if (isRepeat) {
      repeatCustomersCount += 1;
      repeatCustomersRevenue += rec.totalSpend;
    } else {
      newCustomersCount += 1;
      newCustomersRevenue += rec.totalSpend;
    }
    vipCustomers.push(toProfile(key, rec));
  }
  vipCustomers.sort((a, b) => b.totalSpend - a.totalSpend || b.totalOrders - a.totalOrders);

  const churnRadar: CustomerCrmProfile[] = [];
  for (const [key, rec] of historicalMap.entries()) {
    const profile = toProfile(key, rec);
    if (
      profile.totalOrders >= Math.max(1, params.minChurnOrders) &&
      profile.daysSinceLastOrder >= Math.max(1, params.churnDaysThreshold)
    ) {
      churnRadar.push(profile);
    }
  }
  churnRadar.sort((a, b) => b.totalSpend - a.totalSpend || b.daysSinceLastOrder - a.daysSinceLastOrder);

  return {
    vipCustomers,
    churnRadar,
    newCustomersCount,
    repeatCustomersCount,
    newCustomersRevenue: Math.round(newCustomersRevenue),
    repeatCustomersRevenue: Math.round(repeatCustomersRevenue),
  };
}

export function renderCrmWaMessage(
  template: string,
  vars: { nama: string; cabang: string; hari: number }
): string {
  return String(template || '')
    .replace(/\{nama\}/gi, vars.nama)
    .replace(/\{cabang\}/gi, vars.cabang)
    .replace(/\{hari\}/gi, String(vars.hari));
}

/* -------------------------------------------------------------------------- */
/* PACKAGE 3: Weighted Run-Rate Forecasting, 3 Scenarios, & Break-Even Point  */
/* -------------------------------------------------------------------------- */

export interface ForecastAndBepResult {
  currentMonthKey: string;
  currentMonthActualRevenue: number;
  weekdayAvgDaily: number;
  weekendAvgDaily: number;
  remainingWeekdays: number;
  remainingWeekends: number;
  projectedMonthEndRevenue: number;
  nextMonthConservative: number;
  nextMonthModerate: number;
  nextMonthOptimistic: number;
  monthsOfHistoryAvailable: number;
  historyNote: string;
  // Break-Even Point
  monthlyFixedAndOpex: number;
  cogsRatioPct: number;
  bepMonthlyTarget: number;
  bepProgressPct: number | null;
  remainingToBep: number;
  remainingDaysInMonth: number;
  requiredDailyRevenueForBep: number;
}

function isWeekendDow(dow: number): boolean {
  // Friday (5), Saturday (6), Sunday (0)
  return dow === 0 || dow === 5 || dow === 6;
}

export function computeRevenueForecastAndBep(params: {
  allOrders: LaundryOrder88[];
  selectedStoreId: string;
  monthlyFixedCost: number;
  monthlyOpexEstimate: number;
  cogsRatioPct: number; // e.g., 8 (%)
  now?: Date;
}): ForecastAndBepResult {
  const now = params.now || new Date();
  const shifted = new Date(now.getTime() + WIB_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const todayDay = shifted.getUTCDate();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const currentMonthKey = `${year}-${String(month).padStart(2, '0')}`;

  const isAll = params.selectedStoreId === 'ALL';
  const validOrders = params.allOrders.filter(
    (o) => isValidOrderForAnalytics(o) && (isAll || o.store_id === params.selectedStoreId)
  );

  // Aggregate daily revenue (last 30 days) & monthly revenue
  const dailyMap = new Map<string, { dow: number; revenue: number }>();
  const monthlyMap = new Map<string, number>();
  let currentMonthActualRevenue = 0;

  const thirtyDaysAgoMs = now.getTime() - 30 * DAY_MS;

  for (const o of validOrders) {
    const rawTs = o.order_date || o.created_at;
    const ms = new Date(rawTs).getTime();
    const parts = toWibDateParts(rawTs);
    if (!parts || Number.isNaN(ms)) continue;

    const amt = Number(o.total_amount || 0);
    if (parts.monthKey === currentMonthKey) {
      currentMonthActualRevenue += amt;
    }
    monthlyMap.set(parts.monthKey, (monthlyMap.get(parts.monthKey) || 0) + amt);

    if (ms >= thirtyDaysAgoMs) {
      const prev = dailyMap.get(parts.dateKey) || { dow: parts.dayOfWeek, revenue: 0 };
      prev.revenue += amt;
      dailyMap.set(parts.dateKey, prev);
    }
  }

  // Weighted run-rate: average Weekday (Mon-Thu) vs Weekend (Fri-Sun)
  let weekdaySum = 0;
  let weekdayDays = 0;
  let weekendSum = 0;
  let weekendDays = 0;

  for (const entry of dailyMap.values()) {
    if (isWeekendDow(entry.dow)) {
      weekendSum += entry.revenue;
      weekendDays += 1;
    } else {
      weekdaySum += entry.revenue;
      weekdayDays += 1;
    }
  }

  const overallDailyAvg =
    dailyMap.size > 0
      ? (weekdaySum + weekendSum) / dailyMap.size
      : 0;
  const weekdayAvgDaily = weekdayDays > 0 ? weekdaySum / weekdayDays : overallDailyAvg;
  const weekendAvgDaily = weekendDays > 0 ? weekendSum / weekendDays : overallDailyAvg;

  let remainingWeekdays = 0;
  let remainingWeekends = 0;
  for (let d = todayDay + 1; d <= daysInMonth; d++) {
    const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    if (isWeekendDow(dow)) remainingWeekends += 1;
    else remainingWeekdays += 1;
  }

  const projectedMonthEndRevenue = Math.round(
    currentMonthActualRevenue +
      remainingWeekdays * weekdayAvgDaily +
      remainingWeekends * weekendAvgDaily
  );

  // Next month 3 scenarios (moving average of up to 3 months using projected current month)
  const monthKeysSorted = Array.from(monthlyMap.keys())
    .filter((k) => k < currentMonthKey)
    .sort()
    .slice(-2);

  const sampleMonths = [
    ...monthKeysSorted.map((k) => monthlyMap.get(k) || 0),
    projectedMonthEndRevenue,
  ].filter((v) => v > 0);

  const baselineModerate =
    sampleMonths.length > 0
      ? Math.round(sampleMonths.reduce((s, v) => s + v, 0) / sampleMonths.length)
      : 0;

  const monthsOfHistoryAvailable = monthKeysSorted.length + (currentMonthActualRevenue > 0 ? 1 : 0);
  const historyNote =
    monthsOfHistoryAvailable < 3
      ? `Data historis baru tersedia ${monthsOfHistoryAvailable} bulan (< 3 bulan) — proyeksi dihitung dari rata-rata berjalan hari kerja vs akhir pekan.`
      : `Proyeksi memakai rata-rata bergerak ${monthsOfHistoryAvailable} bulan terakhir.`;

  // Break-Even Point: Monthly Fixed + OPEX divided by Gross Margin Ratio (1 - COGS%)
  const monthlyFixedAndOpex = Math.max(0, Math.round(params.monthlyFixedCost + params.monthlyOpexEstimate));
  const clampedCogsPct = Math.max(0, Math.min(80, Number(params.cogsRatioPct || 0)));
  const grossMarginRatio = Math.max(0.2, 1 - clampedCogsPct / 100);
  const bepMonthlyTarget =
    monthlyFixedAndOpex > 0 ? Math.round(monthlyFixedAndOpex / grossMarginRatio) : 0;

  const bepProgressPct =
    bepMonthlyTarget > 0
      ? Math.round((currentMonthActualRevenue / bepMonthlyTarget) * 1000) / 10
      : null;

  const remainingToBep = Math.max(0, bepMonthlyTarget - currentMonthActualRevenue);
  const remainingDaysInMonth = Math.max(1, daysInMonth - todayDay + 1);
  const requiredDailyRevenueForBep =
    remainingToBep > 0 ? Math.ceil(remainingToBep / remainingDaysInMonth) : 0;

  return {
    currentMonthKey,
    currentMonthActualRevenue: Math.round(currentMonthActualRevenue),
    weekdayAvgDaily: Math.round(weekdayAvgDaily),
    weekendAvgDaily: Math.round(weekendAvgDaily),
    remainingWeekdays,
    remainingWeekends,
    projectedMonthEndRevenue,
    nextMonthConservative: Math.round(baselineModerate * 0.9),
    nextMonthModerate: baselineModerate,
    nextMonthOptimistic: Math.round(baselineModerate * 1.1),
    monthsOfHistoryAvailable,
    historyNote,
    monthlyFixedAndOpex,
    cogsRatioPct: clampedCogsPct,
    bepMonthlyTarget,
    bepProgressPct,
    remainingToBep: Math.round(remainingToBep),
    remainingDaysInMonth,
    requiredDailyRevenueForBep,
  };
}

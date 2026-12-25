import type { IroningProductivityLog88 } from '@/types/laundryPro88';
import { getBranchCodeByStore, getBranchNameById } from '@/types/laundryPro88';
import type {
  BranchProductionUnit,
  OwnerProductionUnitRow,
  OwnerStaffCommissionSummaryRow,
  ServiceCommissionType,
  StaffPersonalProductionSummary,
} from '@/types/productionUnits';
import { resolveIroningLogBreakdown } from '@/utils/ironingProductivity';

const WIB_OFFSET_MS = 7 * 3600 * 1000;

export function toWibDateKey(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function classifyUnitBucket(serviceName: string, categorySnapshot?: string | null): '7kg' | '4kg' | 'satuan' {
  const upper = String(serviceName || '').toUpperCase();
  if (/(^|[^0-9])7\s*KG/.test(upper)) return '7kg';
  if (/(^|[^0-9])4\s*KG/.test(upper)) return '4kg';
  if (categorySnapshot === 'Kiloan' && /7/.test(upper)) return '7kg';
  if (categorySnapshot === 'Kiloan' && /4/.test(upper)) return '4kg';
  return 'satuan';
}

export function resolveUnitDisplayCategory(
  unit: Pick<BranchProductionUnit, 'service_name_snapshot' | 'service_category_snapshot'>
): 'Kiloan' | 'Satuan' | 'Sepatu & Tas' {
  const snap = (unit.service_category_snapshot || '').trim();
  if (snap === 'Kiloan' || snap === 'Satuan' || snap === 'Sepatu & Tas') {
    return snap;
  }
  const upper = String(unit.service_name_snapshot || '').toUpperCase();
  if (/(SEPATU|SHOES|SANDAL|\bBAG\b|\bTAS\b|HELM)/.test(upper)) return 'Sepatu & Tas';
  if (/(^|[^0-9])(4|7)\s*KG/.test(upper)) return 'Kiloan';
  return 'Satuan';
}

export function formatUnitSlotBadge(
  unit: Pick<BranchProductionUnit, 'service_name_snapshot' | 'service_category_snapshot' | 'unit_index' | 'unit_total_in_item'>
): string {
  const cat = resolveUnitDisplayCategory(unit);
  const prefix = cat === 'Kiloan' ? 'Keranjang' : 'Unit';
  if (unit.unit_total_in_item <= 1) return `${prefix} 1/1`;
  return `${prefix} ${unit.unit_index}/${unit.unit_total_in_item}`;
}

/**
 * Pure formula matching SQL `private.compute_unit_commission_amount`:
 * - FIXED: commission_value
 * - PERCENTAGE: ROUND(normal_unit_price * commission_value / 100) — strictly BEFORE order discount!
 * - NONE: 0
 */
export function computeUnitCommissionAmount(
  commissionType: ServiceCommissionType | string,
  commissionValue: number,
  normalUnitPrice: number
): number {
  const type = String(commissionType || 'NONE').toUpperCase();
  const val = Math.max(0, Number(commissionValue || 0));
  const price = Math.max(0, Number(normalUnitPrice || 0));
  if (type === 'FIXED') return Math.round(val);
  if (type === 'PERCENTAGE') return Math.round((price * val) / 100);
  return 0;
}

/**
 * Returns the effective commission Rp for an Owner unit row:
 * adjusted_commission_amount (if Owner adjusted) overrides commission_amount_snapshot.
 */
export function getEffectiveUnitCommission(
  unit: Pick<
    OwnerProductionUnitRow,
    'commission_amount_snapshot' | 'adjusted_commission_amount'
  >
): number {
  if (
    unit.adjusted_commission_amount !== null &&
    unit.adjusted_commission_amount !== undefined &&
    Number.isFinite(Number(unit.adjusted_commission_amount))
  ) {
    return Math.round(Number(unit.adjusted_commission_amount));
  }
  return Math.round(Number(unit.commission_amount_snapshot || 0));
}

/**
 * Anti-hoarding check: staff cannot claim from a DIFFERENT order while already holding >= 2 IN_PROGRESS units
 * on other orders (exempt when claiming units within the SAME order).
 */
export function countOtherOrderActiveUnits(
  allUnits: BranchProductionUnit[],
  staffId: string,
  targetOrderId: string
): number {
  if (!staffId) return 0;
  return allUnits.filter(
    (u) =>
      u.status === 'IN_PROGRESS' &&
      u.assigned_staff_id === staffId &&
      u.order_id !== targetOrderId
  ).length;
}

/**
 * Resolves the shared parent rack reminder for an order if any earlier slot already completed with a rack.
 */
export function resolveOrderParentRack(
  orderUnits: BranchProductionUnit[],
  orderRackLocation?: string | null
): string | null {
  const fromCompleted = orderUnits.find(
    (u) => u.status === 'COMPLETED' && (u.rack_location || '').trim()
  )?.rack_location;
  const clean = (fromCompleted || orderRackLocation || '').trim();
  return clean || null;
}

/**
 * Aggregates NON-FINANCIAL personal achievements ("Capaian Kerja Saya") for the logged-in staff only.
 * Supports period toggle: 'today' | 'month'. Never computes or exposes Rp/commission.
 */
export function computePersonalProductionSummary(params: {
  units: BranchProductionUnit[];
  legacyLogs?: IroningProductivityLog88[];
  staffId: string;
  period: 'today' | 'month';
  now?: Date;
}): StaffPersonalProductionSummary {
  const todayKey = toWibDateKey((params.now || new Date()).toISOString());
  const monthKey = todayKey.slice(0, 7);

  const matchesPeriod = (iso?: string | null) => {
    const dk = toWibDateKey(iso);
    if (!dk) return false;
    return params.period === 'today' ? dk === todayKey : dk.startsWith(monthKey);
  };

  let paket7KgCount = 0;
  let paket4KgCount = 0;
  let satuanUnitCount = 0;
  let totalCompletedUnits = 0;

  const coveredOrderIds = new Set<string>();

  for (const u of params.units) {
    if (u.status !== 'COMPLETED') continue;
    if (u.assigned_staff_id !== params.staffId) continue;
    coveredOrderIds.add(u.order_id);
    if (!matchesPeriod(u.completed_at)) continue;

    const bucket = classifyUnitBucket(u.service_name_snapshot, u.service_category_snapshot);
    if (bucket === '7kg') paket7KgCount += 1;
    else if (bucket === '4kg') paket4KgCount += 1;
    else satuanUnitCount += 1;
    totalCompletedUnits += 1;
  }

  // Hybrid compatibility: include legacy ironing_productivity_logs for pre-slot orders
  for (const log of params.legacyLogs || []) {
    if (log.staff_id !== params.staffId) continue;
    if (coveredOrderIds.has(log.order_id)) continue;
    if (!matchesPeriod(log.completed_at)) continue;

    const b = resolveIroningLogBreakdown(log);
    const p7 = Math.round(b.paket7KgCount);
    const p4 = Math.round(b.paket4KgCount);
    const sat = Math.round(b.satuanPcsCount + b.nonClothingPcsCount);
    paket7KgCount += p7;
    paket4KgCount += p4;
    satuanUnitCount += sat;
    totalCompletedUnits += p7 + p4 + sat;
  }

  return {
    paket7KgCount,
    paket4KgCount,
    satuanUnitCount,
    totalCompletedUnits,
  };
}

/**
 * OWNER-ONLY Hybrid Commission Aggregator:
 * Combines COMPLETED `production_work_units` (excluding cancelled/VOID) with pre-slot
 * `ironing_productivity_logs` (using default rates for legacy 7kg/4kg so mid-month payroll isn't cut).
 */
export function buildOwnerStaffCommissionSummary(params: {
  units: OwnerProductionUnitRow[];
  legacyLogs: IroningProductivityLog88[];
  defaultRate7Kg: number;
  defaultRate4Kg: number;
  storeNameMap: Record<string, string>;
}): OwnerStaffCommissionSummaryRow[] {
  const map = new Map<string, OwnerStaffCommissionSummaryRow>();
  const coveredOrderIds = new Set<string>();

  const getOrCreate = (staffId: string, staffName: string, storeId: string) => {
    const key = `${storeId}::${staffId}`;
    let row = map.get(key);
    if (!row) {
      row = {
        key,
        staffId,
        staffName,
        storeId,
        branchCode: getBranchCodeByStore(storeId, params.storeNameMap[storeId]),
        branchName: params.storeNameMap[storeId] || getBranchNameById(storeId),
        paket7KgCount: 0,
        paket7KgCommission: 0,
        paket4KgCount: 0,
        paket4KgCommission: 0,
        satuanUnitCount: 0,
        satuanCommission: 0,
        totalCommission: 0,
        units: [],
        legacyLogsCount: 0,
      };
      map.set(key, row);
    }
    return row;
  };

  for (const u of params.units) {
    if (u.status !== 'COMPLETED') continue;
    if (u.order_execution_status === 'cancelled') continue;
    if (!u.assigned_staff_id) continue;

    coveredOrderIds.add(u.order_id);
    const row = getOrCreate(
      u.assigned_staff_id,
      u.assigned_staff_name || 'Staf',
      u.store_id
    );
    const effComm = getEffectiveUnitCommission(u);
    const bucket = classifyUnitBucket(u.service_name_snapshot, u.service_category_snapshot);

    if (bucket === '7kg') {
      row.paket7KgCount += 1;
      row.paket7KgCommission += effComm;
    } else if (bucket === '4kg') {
      row.paket4KgCount += 1;
      row.paket4KgCommission += effComm;
    } else {
      row.satuanUnitCount += 1;
      row.satuanCommission += effComm;
    }
    row.totalCommission += effComm;
    row.units.push(u);
  }

  // Hybrid merge for historical pre-slot logs
  for (const log of params.legacyLogs) {
    if (coveredOrderIds.has(log.order_id)) continue;
    const row = getOrCreate(log.staff_id, log.staff_name || 'Staf', log.store_id);
    const b = resolveIroningLogBreakdown(log);
    const p7 = Math.round(b.paket7KgCount);
    const p4 = Math.round(b.paket4KgCount);
    const sat = Math.round(b.satuanPcsCount + b.nonClothingPcsCount);
    const c7 = p7 * Math.round(params.defaultRate7Kg || 0);
    const c4 = p4 * Math.round(params.defaultRate4Kg || 0);

    row.paket7KgCount += p7;
    row.paket7KgCommission += c7;
    row.paket4KgCount += p4;
    row.paket4KgCommission += c4;
    row.satuanUnitCount += sat;
    row.totalCommission += c7 + c4;
    row.legacyLogsCount += 1;
  }

  return Array.from(map.values()).sort(
    (a, b) => b.totalCommission - a.totalCommission || a.staffName.localeCompare(b.staffName)
  );
}

/**
 * OWNER-ONLY Export Excel 2 Sheet:
 * Sheet 1: Rekap Jasa per Karyawan (ready for monthly payroll slip)
 * Sheet 2: Rincian Unit & Log Penyesuaian Owner (audit trail)
 */
export async function exportOwnerProductionCommissionToExcel(params: {
  periodLabel: string;
  branchLabel: string;
  summaryRows: OwnerStaffCommissionSummaryRow[];
  detailUnits: OwnerProductionUnitRow[];
  storeNameMap: Record<string, string>;
}): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Laundry Pro 88 POS';
  wb.created = new Date();

  // Sheet 1: Rekap Jasa per Karyawan
  const s1 = wb.addWorksheet('Rekap Jasa per Karyawan');
  s1.columns = [
    { header: 'Nama Karyawan', key: 'staff', width: 24 },
    { header: 'Cabang', key: 'branch', width: 22 },
    { header: 'Setrika 7 kg (Keranjang)', key: 'p7Qty', width: 20 },
    { header: 'Subtotal 7 kg (Rp)', key: 'p7Rp', width: 20 },
    { header: 'Setrika 4 kg (Keranjang)', key: 'p4Qty', width: 20 },
    { header: 'Subtotal 4 kg (Rp)', key: 'p4Rp', width: 20 },
    { header: 'Satuan (Unit)', key: 'satQty', width: 15 },
    { header: 'Subtotal Satuan (Rp)', key: 'satRp', width: 20 },
    { header: 'Total Jasa Produksi (Rp)', key: 'totalRp', width: 24 },
  ];

  s1.insertRow(1, [`REKAP JASA PRODUKSI KARYAWAN — LAUNDRY PRO 88 (${params.branchLabel} • ${params.periodLabel})`]);
  s1.insertRow(2, []);
  s1.getRow(1).font = { bold: true, size: 12 };
  s1.getRow(3).font = { bold: true };

  let g7Qty = 0;
  let g7Rp = 0;
  let g4Qty = 0;
  let g4Rp = 0;
  let gSatQty = 0;
  let gSatRp = 0;
  let gTotal = 0;

  for (const r of params.summaryRows) {
    g7Qty += r.paket7KgCount;
    g7Rp += r.paket7KgCommission;
    g4Qty += r.paket4KgCount;
    g4Rp += r.paket4KgCommission;
    gSatQty += r.satuanUnitCount;
    gSatRp += r.satuanCommission;
    gTotal += r.totalCommission;

    const added = s1.addRow({
      staff: r.staffName,
      branch: r.branchName,
      p7Qty: r.paket7KgCount,
      p7Rp: r.paket7KgCommission,
      p4Qty: r.paket4KgCount,
      p4Rp: r.paket4KgCommission,
      satQty: r.satuanUnitCount,
      satRp: r.satuanCommission,
      totalRp: r.totalCommission,
    });
    for (const col of ['p7Rp', 'p4Rp', 'satRp', 'totalRp']) {
      added.getCell(col).numFmt = '"Rp "#,##0';
    }
  }

  const totRow = s1.addRow({
    staff: 'TOTAL KESELURUHAN',
    branch: params.branchLabel,
    p7Qty: g7Qty,
    p7Rp: g7Rp,
    p4Qty: g4Qty,
    p4Rp: g4Rp,
    satQty: gSatQty,
    satRp: gSatRp,
    totalRp: gTotal,
  });
  totRow.font = { bold: true };
  for (const col of ['p7Rp', 'p4Rp', 'satRp', 'totalRp']) {
    totRow.getCell(col).numFmt = '"Rp "#,##0';
  }

  // Sheet 2: Rincian Unit & Log Penyesuaian Owner
  const s2 = wb.addWorksheet('Rincian Unit & Penyesuaian');
  s2.columns = [
    { header: 'Tgl Selesai', key: 'completedAt', width: 20 },
    { header: 'Cabang', key: 'branch', width: 20 },
    { header: 'Nomor Nota', key: 'orderCode', width: 15 },
    { header: 'Karyawan', key: 'staff', width: 20 },
    { header: 'Layanan & Slot', key: 'service', width: 32 },
    { header: 'Harga Katalog Normal', key: 'normalPrice', width: 20 },
    { header: 'Tarif Awal', key: 'baseRate', width: 18 },
    { header: 'Jasa Awal (Rp)', key: 'baseComm', width: 16 },
    { header: 'Disesuaikan Owner?', key: 'adjusted', width: 18 },
    { header: 'Jasa Akhir (Rp)', key: 'finalComm', width: 16 },
    { header: 'Catatan Penyesuaian Owner', key: 'adjNote', width: 30 },
    { header: 'Bantu Tutup', key: 'assisted', width: 24 },
  ];
  s2.getRow(1).font = { bold: true };

  for (const u of params.detailUnits) {
    const isAdj = u.adjusted_commission_amount !== null && u.adjusted_commission_amount !== undefined;
    const baseRateLabel =
      u.commission_type_snapshot === 'FIXED'
        ? `Tetap Rp ${Math.round(u.commission_value_snapshot).toLocaleString('id-ID')}`
        : u.commission_type_snapshot === 'PERCENTAGE'
          ? `${u.commission_value_snapshot}%`
          : 'Tanpa Jasa';

    const row = s2.addRow({
      completedAt: u.completed_at
        ? new Date(u.completed_at).toLocaleString('id-ID', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : '-',
      branch: params.storeNameMap[u.store_id] || getBranchNameById(u.store_id),
      orderCode: u.order_code || '-',
      staff: u.assigned_staff_name || '-',
      service: `${u.service_name_snapshot} (${formatUnitSlotBadge(u)})`,
      normalPrice: Number(u.normal_unit_price_snapshot || 0),
      baseRate: baseRateLabel,
      baseComm: Number(u.commission_amount_snapshot || 0),
      adjusted: isAdj ? 'Ya (Disesuaikan Owner)' : 'Tidak',
      finalComm: getEffectiveUnitCommission(u),
      adjNote: u.adjustment_note || '-',
      assisted: u.is_assisted_close
        ? `Dibantu tutup oleh ${u.completed_by_name || '-'}`
        : 'Mandiri',
    });
    for (const col of ['normalPrice', 'baseComm', 'finalComm']) {
      row.getCell(col).numFmt = '"Rp "#,##0';
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Rekap_Jasa_Produksi_${params.periodLabel.replace(/\s+/g, '_')}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

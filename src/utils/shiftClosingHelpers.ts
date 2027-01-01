import { supabase } from '@/integrations/supabase/client';
import { compressImageFile } from '@/utils/imageCompression';
import type { ShiftClosingReport88 } from '@/types/laundryPro88';

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

const ID_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

const ID_DAYS_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

/**
 * Returns the YYYY-MM-DD date string in Asia/Jakarta (WIB, UTC+7) for an ISO timestamp.
 */
export function getShiftWibDateStr(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  const yyyy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getTodayWibDateStr(now: Date = new Date()): string {
  return getShiftWibDateStr(now.toISOString());
}

/**
 * Returns YYYY-MM-DD shifted by `daysDelta` days in WIB calendar arithmetic.
 */
export function shiftWibDateStr(baseYmd: string, daysDelta: number): string {
  const d = new Date(`${baseYmd}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return baseYmd;
  d.setUTCDate(d.getUTCDate() + daysDelta);
  return d.toISOString().slice(0, 10);
}

/**
 * Returns true if the shift closing WIB date differs from the server record creation WIB date
 * (i.e. submitted retroactively on a later day as "Tutup Shift Susulan").
 */
export function isBackdatedShiftClosing(
  closedAtIso: string | null | undefined,
  createdAtIso: string | null | undefined
): boolean {
  if (!closedAtIso || !createdAtIso) return false;
  const closedDay = getShiftWibDateStr(closedAtIso);
  const createdDay = getShiftWibDateStr(createdAtIso);
  if (!closedDay || !createdDay) return false;
  return closedDay !== createdDay;
}

/**
 * Builds canonical WIB shift timestamps (08:00 – 21:00 WIB) for a backdated closing date YYYY-MM-DD.
 */
export function buildBackdatedShiftTimestamps(ymdWib: string): {
  clockInAt: string;
  closedAt: string;
} {
  return {
    clockInAt: new Date(`${ymdWib}T08:00:00+07:00`).toISOString(),
    closedAt: new Date(`${ymdWib}T21:00:00+07:00`).toISOString(),
  };
}

/**
 * Formats an ISO timestamp into readable WIB date e.g. "Rab, 30 Des 2026".
 */
export function formatShiftDateIndoWIB(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '-';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '-';
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  const dayName = ID_DAYS_SHORT[shifted.getUTCDay()];
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const mmm = ID_MONTHS_SHORT[shifted.getUTCMonth()];
  const yyyy = shifted.getUTCFullYear();
  return `${dayName}, ${dd} ${mmm} ${yyyy}`;
}

/**
 * Formats an ISO timestamp into HH.MM WIB e.g. "21.05".
 */
export function formatShiftTimeWIB(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '-';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '-';
  const shifted = new Date(d.getTime() + WIB_OFFSET_MS);
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${hh}.${mm}`;
}

export interface ShiftFilterParams {
  storeId?: string; // 'ALL' or specific store_id
  startDate?: string; // YYYY-MM-DD inclusive
  endDate?: string; // YYYY-MM-DD inclusive
  onlyWithDiff?: boolean;
}

export function filterShiftClosings(
  shifts: ShiftClosingReport88[],
  params: ShiftFilterParams
): ShiftClosingReport88[] {
  return shifts.filter((sc) => {
    if (params.storeId && params.storeId !== 'ALL' && sc.store_id !== params.storeId) {
      return false;
    }
    const wibDate = getShiftWibDateStr(sc.closed_at);
    if (params.startDate && wibDate && wibDate < params.startDate) {
      return false;
    }
    if (params.endDate && wibDate && wibDate > params.endDate) {
      return false;
    }
    if (params.onlyWithDiff && Number(sc.cash_diff || 0) === 0) {
      return false;
    }
    return true;
  });
}

export interface ShiftClosingSummary {
  shiftCount: number;
  withPhotoCount: number;
  mismatchCount: number;
  totalCashSales: number;
  totalCashDrawerExpenses: number;
  totalKasbonCashDrawer: number;
  totalCashRefunds: number;
  totalCashExpected: number;
  totalCashCounted: number;
  totalCashDiff: number;
  totalNetEnvelopeCash: number; // cash_counted - opening_cash (net uang amplop setoran)
  totalEdc: number;
  totalQris: number;
  totalTransfer: number;
  totalGrandRevenue: number;
}

export function summarizeShiftClosings(shifts: ShiftClosingReport88[]): ShiftClosingSummary {
  return shifts.reduce<ShiftClosingSummary>(
    (acc, sc) => {
      const opening = Number(sc.opening_cash || 0);
      const cashCounted = Number(sc.cash_counted || 0);
      const cashDiff = Number(sc.cash_diff || 0);
      acc.shiftCount += 1;
      if (sc.envelope_photo_url && sc.envelope_photo_url.trim().length > 0) {
        acc.withPhotoCount += 1;
      }
      if (cashDiff !== 0) {
        acc.mismatchCount += 1;
      }
      acc.totalCashSales += Number(sc.cash_sales ?? sc.cash_expected ?? 0);
      acc.totalCashDrawerExpenses += Number(sc.cash_drawer_expenses || 0);
      acc.totalKasbonCashDrawer += Number(sc.kasbon_cash_drawer || 0);
      acc.totalCashRefunds += Number(sc.cash_refunds || 0);
      acc.totalCashExpected += Number(sc.cash_expected || 0);
      acc.totalCashCounted += cashCounted;
      acc.totalCashDiff += cashDiff;
      acc.totalNetEnvelopeCash += Math.max(0, cashCounted - opening);
      acc.totalEdc += Number(sc.edc_total || 0);
      acc.totalQris += Number(sc.qris_total || 0);
      acc.totalTransfer += Number(sc.transfer_total || 0);
      acc.totalGrandRevenue += Number(sc.grand_total || 0);
      return acc;
    },
    {
      shiftCount: 0,
      withPhotoCount: 0,
      mismatchCount: 0,
      totalCashSales: 0,
      totalCashDrawerExpenses: 0,
      totalKasbonCashDrawer: 0,
      totalCashRefunds: 0,
      totalCashExpected: 0,
      totalCashCounted: 0,
      totalCashDiff: 0,
      totalNetEnvelopeCash: 0,
      totalEdc: 0,
      totalQris: 0,
      totalTransfer: 0,
      totalGrandRevenue: 0,
    }
  );
}

/**
 * Compresses (<= 200 KB JPEG) and uploads the mandatory cash-drawer envelope photo
 * to the `shift-proofs` Supabase Storage bucket.
 */
export async function uploadShiftEnvelopePhoto(
  file: File,
  storeId: string
): Promise<{ url: string; sizeKB: number }> {
  const compressed = await compressImageFile(file, {
    maxSizeKB: 200,
    maxWidth: 1200,
    maxHeight: 1600,
    mimeType: 'image/jpeg',
  });

  try {
    const res = await fetch(compressed.dataUrl);
    const blob = await res.blob();
    const safeStore = String(storeId || 'branch').replace(/[^a-zA-Z0-9_-]/g, '');
    const path = `envelopes/${safeStore}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await supabase.storage
      .from('shift-proofs')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (!error) {
      const { data } = supabase.storage.from('shift-proofs').getPublicUrl(path);
      if (data?.publicUrl) {
        return { url: data.publicUrl, sizeKB: compressed.compressedSizeKB };
      }
    }
  } catch {
    // Graceful fallback to compressed data URL so cashier closing is never blocked by transient storage errors
  }

  return { url: compressed.dataUrl, sizeKB: compressed.compressedSizeKB };
}

export async function exportDailyShiftClosingsToExcel(params: {
  periodLabel: string;
  shifts: ShiftClosingReport88[];
}): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tutup_Kasir_Harian');

  ws.columns = [
    { header: 'Tanggal Shift (WIB)', key: 'date', width: 20 },
    { header: 'Jam Shift', key: 'hours', width: 15 },
    { header: 'Cabang', key: 'branch', width: 24 },
    { header: 'Kasir', key: 'cashier', width: 18 },
    { header: 'Modal Awal (Rp)', key: 'opening', width: 16 },
    { header: 'Cash Masuk (Rp)', key: 'cash_sales', width: 16 },
    { header: 'Pengeluaran Laci (Rp)', key: 'drawer_exp', width: 20 },
    { header: 'Kasbon Laci (Rp)', key: 'kasbon_laci', width: 16 },
    { header: 'Refund Tunai (Rp)', key: 'cash_refunds', width: 17 },
    { header: 'Target Cash Fisik (Rp)', key: 'expected', width: 20 },
    { header: 'Cash Fisik Dihitung (Rp)', key: 'counted', width: 22 },
    { header: 'Selisih Laci (Rp)', key: 'diff', width: 16 },
    { header: 'Uang Amplop Bersih (Rp)', key: 'envelope_net', width: 22 },
    { header: 'EDC (Rp)', key: 'edc', width: 15 },
    { header: 'QRIS (Rp)', key: 'qris', width: 15 },
    { header: 'Transfer (Rp)', key: 'transfer', width: 15 },
    { header: 'Total Omzet Shift (Rp)', key: 'grand_total', width: 20 },
    { header: 'Status Foto Amplop', key: 'photo_status', width: 18 },
    { header: 'Link Foto Amplop', key: 'photo_url', width: 42 },
    { header: 'Catatan Shift', key: 'notes', width: 38 },
  ];

  ws.getRow(1).font = { bold: true };

  for (const sc of params.shifts) {
    const opening = Number(sc.opening_cash || 0);
    const counted = Number(sc.cash_counted || 0);
    const hasPhoto = Boolean(sc.envelope_photo_url && sc.envelope_photo_url.trim());
    ws.addRow({
      date: formatShiftDateIndoWIB(sc.closed_at),
      hours: `${formatShiftTimeWIB(sc.clock_in_at)} - ${formatShiftTimeWIB(sc.closed_at)}`,
      branch: `${sc.branch_code} - ${sc.branch_name}`,
      cashier: sc.cashier_name,
      opening,
      cash_sales: Number(sc.cash_sales ?? sc.cash_expected ?? 0),
      drawer_exp: Number(sc.cash_drawer_expenses || 0),
      kasbon_laci: Number(sc.kasbon_cash_drawer || 0),
      cash_refunds: Number(sc.cash_refunds || 0),
      expected: Number(sc.cash_expected || 0),
      counted,
      diff: Number(sc.cash_diff || 0),
      envelope_net: Math.max(0, counted - opening),
      edc: Number(sc.edc_total || 0),
      qris: Number(sc.qris_total || 0),
      transfer: Number(sc.transfer_total || 0),
      grand_total: Number(sc.grand_total || 0),
      photo_status: hasPhoto ? 'Ada Foto' : 'Shift Lama / Tanpa Foto',
      photo_url: hasPhoto && !sc.envelope_photo_url?.startsWith('data:') ? sc.envelope_photo_url : '-',
      notes: sc.notes || '-',
    });
  }

  const summary = summarizeShiftClosings(params.shifts);
  const totalRow = ws.addRow({
    date: `TOTAL (${summary.shiftCount} shift)`,
    hours: params.periodLabel,
    branch: '',
    cashier: '',
    opening: '',
    cash_sales: summary.totalCashSales,
    drawer_exp: summary.totalCashDrawerExpenses,
    kasbon_laci: summary.totalKasbonCashDrawer,
    cash_refunds: summary.totalCashRefunds,
    expected: summary.totalCashExpected,
    counted: summary.totalCashCounted,
    diff: summary.totalCashDiff,
    envelope_net: summary.totalNetEnvelopeCash,
    edc: summary.totalEdc,
    qris: summary.totalQris,
    transfer: summary.totalTransfer,
    grand_total: summary.totalGrandRevenue,
    photo_status: `${summary.withPhotoCount}/${summary.shiftCount} ada foto`,
    photo_url: '',
    notes: '',
  });
  totalRow.font = { bold: true };

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = params.periodLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
  a.download = `Tutup_Kasir_Harian_LP88_${safeName}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

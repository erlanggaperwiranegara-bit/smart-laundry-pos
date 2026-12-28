import type ExcelJS from 'exceljs';
import type {
  CustomBankDeposit,
  MonthlyReconciliationLiveRow,
} from '@/types/monthlyReconciliation';

export const MONTH_LABELS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export function getWibDateStrFromIso(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + 7 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getWibTodayStr(): string {
  return getWibDateStrFromIso(new Date());
}

/**
 * Mengembalikan true jika tanggal pembukuan (deposit_date) berbeda dari tanggal unggah asli server (created_at WIB).
 * Dipakai untuk menampilkan badge halus "Tanggal Mundur" bagi Owner/Buna saat cek mutasi m-Banking.
 */
export function isBackdatedDeposit(depositDate: string, createdAtIso: string): boolean {
  if (!depositDate || !createdAtIso) return false;
  const uploadedDateWib = getWibDateStrFromIso(createdAtIso);
  if (!uploadedDateWib) return false;
  return depositDate.slice(0, 10) !== uploadedDateWib;
}

export function formatUploadTimeWib(createdAtIso: string): string {
  const d = new Date(createdAtIso);
  if (Number.isNaN(d.getTime())) return '-';
  const datePart = d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Jakarta',
  });
  const timePart = d
    .toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Jakarta',
    })
    .replace(':', '.');
  return `${datePart}, ${timePart}`;
}

export function formatPeriodLabel(month: number, year: number): string {
  const idx = Math.max(0, Math.min(11, Math.trunc(month) - 1));
  return `${MONTH_LABELS_ID[idx]} ${year}`;
}

export function computeExpectedRemainingCash(params: {
  openingCashBalance: number;
  posCashIn: number;
  drawerExpenses: number;
  drawerKasbon: number;
  verifiedDeposits: number;
}): number {
  return Math.round(
    Number(params.openingCashBalance || 0) +
      Number(params.posCashIn || 0) -
      Number(params.drawerExpenses || 0) -
      Number(params.drawerKasbon || 0) -
      Number(params.verifiedDeposits || 0)
  );
}

export function computeCashVariance(
  actualPhysicalCash: number | null | undefined,
  expectedRemainingCash: number
): number | null {
  if (actualPhysicalCash === null || actualPhysicalCash === undefined || Number.isNaN(actualPhysicalCash)) {
    return null;
  }
  return Math.round(Number(actualPhysicalCash) - Number(expectedRemainingCash || 0));
}

export function computeQrisVariance(params: {
  posQrisIn: number;
  qrisBankSettled: number;
  qrisMdrFee: number;
  qrisPendingSettlement: number;
}): number {
  return Math.round(
    Number(params.qrisBankSettled || 0) +
      Number(params.qrisMdrFee || 0) +
      Number(params.qrisPendingSettlement || 0) -
      Number(params.posQrisIn || 0)
  );
}

/**
 * Estimasi cepat biaya MDR QRIS 0,7% (pembulatan ke Rupiah terdekat).
 */
export function estimateQrisMdrFee(posQrisAmount: number, ratePercent = 0.7): number {
  const base = Math.max(0, Number(posQrisAmount || 0));
  return Math.round((base * ratePercent) / 100);
}

export function formatVarianceText(variance: number | null | undefined): {
  label: string;
  tone: 'neutral' | 'match' | 'short' | 'over';
} {
  if (variance === null || variance === undefined || Number.isNaN(variance)) {
    return { label: 'Belum dihitung', tone: 'neutral' };
  }
  const v = Math.round(variance);
  if (v === 0) return { label: 'Klop (Rp 0)', tone: 'match' };
  if (v < 0) return { label: `Kurang -Rp ${Math.abs(v).toLocaleString('id-ID')}`, tone: 'short' };
  return { label: `Lebih +Rp ${v.toLocaleString('id-ID')}`, tone: 'over' };
}

async function loadExcelJS(): Promise<typeof ExcelJS> {
  const mod = await import('exceljs');
  return (mod.default || mod) as typeof ExcelJS;
}

function downloadWorkbookBuffer(buffer: ExcelJS.Buffer, filename: string) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function styleHeaderRow(row: ExcelJS.Row, fillArgb = 'FF0F172A') {
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10.5 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: fillArgb },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
  row.height = 24;
}

/**
 * Export Excel (.xlsx) 2 Sheet:
 * - Sheet 1: Ringkasan Tutup Buku & Selisih Tunai/QRIS per Cabang
 * - Sheet 2: Daftar Setoran Bank Verified Periode Ini (termasuk Tanggal Setoran & Waktu Unggah Asli)
 */
export async function exportMonthlyReconciliationToExcel(params: {
  month: number;
  year: number;
  rows: MonthlyReconciliationLiveRow[];
  verifiedDeposits: CustomBankDeposit[];
}): Promise<void> {
  const { month, year, rows, verifiedDeposits } = params;
  const Excel = await loadExcelJS();
  const workbook = new Excel.Workbook();
  workbook.creator = 'Laundry Pro 88 POS — Tutup Buku Bulanan';
  workbook.created = new Date();

  const periodText = formatPeriodLabel(month, year);
  const ym = `${year}-${String(month).padStart(2, '0')}`;
  const rpFmt = '#,##0;-#,##0;0';

  // SHEET 1: Ringkasan Tutup Buku & Selisih Tunai/QRIS per Cabang
  const s1 = workbook.addWorksheet('Tutup Buku & Selisih');
  s1.mergeCells('A1:O1');
  s1.getCell('A1').value = `TUTUP BUKU & SELISIH BULANAN (TUNAI & QRIS) — LAUNDRY PRO 88 (${periodText.toUpperCase()})`;
  s1.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
  s1.getRow(1).height = 24;

  const h1 = s1.addRow([
    'Cabang',
    'Status',
    'Saldo Awal Tunai',
    'Tunai POS',
    'Pengeluaran Laci',
    'Kasbon Laci',
    'Setoran Verified',
    'Sisa Tunai Seharusnya',
    'Fisik Sisa Amplop',
    'Selisih Tunai',
    'QRIS POS',
    'QRIS Cair Bank',
    'MDR QRIS',
    'Pending Cair',
    'Selisih QRIS',
  ]);
  styleHeaderRow(h1, 'FF1E3A8A');

  rows.forEach((r) => {
    const row = s1.addRow([
      `${r.branch_name.replace('Laundry Pro 88 - ', '')} (${r.branch_code})`,
      r.status,
      Number(r.opening_cash_balance || 0),
      Number(r.pos_cash_in_snapshot || 0),
      Number(r.drawer_expenses_snapshot || 0),
      Number(r.drawer_kasbon_snapshot || 0),
      Number(r.verified_deposits_snapshot || 0),
      Number(r.expected_remaining_cash || 0),
      r.actual_physical_cash !== null ? Number(r.actual_physical_cash) : null,
      r.cash_variance !== null ? Number(r.cash_variance) : null,
      Number(r.pos_qris_in_snapshot || 0),
      Number(r.qris_bank_settled || 0),
      Number(r.qris_mdr_fee || 0),
      Number(r.qris_pending_settlement || 0),
      Number(r.qris_variance || 0),
    ]);
    for (let c = 3; c <= 15; c++) {
      row.getCell(c).numFmt = rpFmt;
      row.getCell(c).alignment = { horizontal: 'right' };
    }
    if (r.cash_variance !== null) {
      row.getCell(10).font = {
        bold: true,
        color: { argb: r.cash_variance < 0 ? 'FFBE123C' : r.cash_variance > 0 ? 'FFB45309' : 'FF047857' },
      };
    }
    row.getCell(15).font = {
      bold: true,
      color: { argb: r.qris_variance < 0 ? 'FFBE123C' : r.qris_variance > 0 ? 'FFB45309' : 'FF047857' },
    };
  });

  s1.columns = [
    { width: 22 },
    { width: 10 },
    { width: 16 },
    { width: 15 },
    { width: 16 },
    { width: 15 },
    { width: 16 },
    { width: 20 },
    { width: 18 },
    { width: 16 },
    { width: 15 },
    { width: 16 },
    { width: 14 },
    { width: 15 },
    { width: 15 },
  ];

  // SHEET 2: Daftar Setoran Bank Verified Periode Ini
  const s2 = workbook.addWorksheet('Setoran Bank Verified');
  const h2 = s2.addRow([
    'Tanggal Setoran (Pembukuan)',
    'Waktu Unggah Asli (WIB)',
    'Tanggal Mundur?',
    'Cabang',
    'Nominal Cabang',
    'Total Struk ATM',
    'Penginput',
    'Diverifikasi Oleh',
    'Catatan',
    'URL Foto Struk',
  ]);
  styleHeaderRow(h2, 'FF065F46');

  for (const dep of verifiedDeposits) {
    const backdated = isBackdatedDeposit(dep.deposit_date, dep.created_at);
    const items = dep.items?.length ? dep.items : [{ branch_id: '', branch_code: '-', branch_name: '-', amount: dep.total_amount }];
    for (const it of items) {
      const row = s2.addRow([
        dep.deposit_date,
        formatUploadTimeWib(dep.created_at),
        backdated ? 'Ya (Tanggal Mundur)' : 'Tidak',
        `${(it.branch_name || '-').replace('Laundry Pro 88 - ', '')}${it.branch_code ? ` (${it.branch_code})` : ''}`,
        Number(it.amount || 0),
        Number(dep.total_amount || 0),
        dep.created_by_name,
        dep.verified_by_name || '-',
        dep.notes || '-',
        dep.receipt_image_url || '-',
      ]);
      row.getCell(5).numFmt = rpFmt;
      row.getCell(5).alignment = { horizontal: 'right' };
      row.getCell(6).numFmt = rpFmt;
      row.getCell(6).alignment = { horizontal: 'right' };
    }
  }

  s2.columns = [
    { width: 22 },
    { width: 20 },
    { width: 18 },
    { width: 20 },
    { width: 16 },
    { width: 16 },
    { width: 18 },
    { width: 18 },
    { width: 32 },
    { width: 34 },
  ];

  const buffer = await workbook.xlsx.writeBuffer();
  downloadWorkbookBuffer(buffer, `Tutup_Buku_Tunai_QRIS_LaundryPro88_${ym}.xlsx`);
}

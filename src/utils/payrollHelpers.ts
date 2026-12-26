import type {
  PayrollPeriod,
  PayrollSlip,
  PayrollSlipItem,
} from '@/types/payroll';

export const MONTH_NAMES_ID = [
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

export function formatPayrollRp(value: number): string {
  const num = Math.round(Number(value || 0));
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('id-ID');
  return num < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

export function formatSignedRp(value: number): string {
  const num = Math.round(Number(value || 0));
  if (num > 0) return `+Rp ${num.toLocaleString('id-ID')}`;
  if (num < 0) return `-Rp ${Math.abs(num).toLocaleString('id-ID')}`;
  return 'Rp 0';
}

export function formatPeriodMonthYear(month: number, year: number): string {
  const idx = Math.max(0, Math.min(11, Math.trunc(month) - 1));
  return `${MONTH_NAMES_ID[idx]} ${year}`;
}

export function formatDateIdShort(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '-';
  const d = isoOrDate.length === 10 ? new Date(`${isoOrDate}T00:00:00+07:00`) : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return String(isoOrDate);
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
}

export function getDefaultPeriodCutoff(
  month: number,
  year: number
): { startDate: string; endDate: string } {
  const m = Math.max(1, Math.min(12, Math.trunc(month)));
  const y = Math.trunc(year);
  const lastDay = new Date(y, m, 0).getDate();
  const mm = String(m).padStart(2, '0');
  const dd = String(lastDay).padStart(2, '0');
  return {
    startDate: `${y}-${mm}-01`,
    endDate: `${y}-${mm}-${dd}`,
  };
}

export function computeItemSubtotal(item: Pick<PayrollSlipItem, 'quantity' | 'unit_price' | 'subtotal' | 'source_type' | 'is_overridden_by_owner'>): number {
  if (item.source_type === 'AUTO_PRODUCTION' && !item.is_overridden_by_owner && Number.isFinite(Number(item.subtotal))) {
    return Math.max(0, Math.round(Number(item.subtotal) * 100) / 100);
  }
  const qty = Math.max(0, Number(item.quantity || 0));
  const price = Math.max(0, Number(item.unit_price || 0));
  return Math.round(qty * price * 100) / 100;
}

export interface ComputedSlipTotals {
  grossSalary: number;
  totalDeductions: number;
  netSalaryCalculated: number;
  roundedTakeHomePay: number;
  roundingDiff: number;
}

export function computeSlipTotals(
  items: PayrollSlipItem[],
  customRoundedPay?: number | null
): ComputedSlipTotals {
  let grossSalary = 0;
  let totalDeductions = 0;

  for (const item of items) {
    const sub = computeItemSubtotal(item);
    if (item.section === 'DEDUCTION') {
      totalDeductions += sub;
    } else {
      grossSalary += sub;
    }
  }

  grossSalary = Math.round(grossSalary * 100) / 100;
  totalDeductions = Math.round(totalDeductions * 100) / 100;
  const netSalaryCalculated = Math.round((grossSalary - totalDeductions) * 100) / 100;
  const roundedTakeHomePay =
    customRoundedPay !== undefined && customRoundedPay !== null && Number.isFinite(customRoundedPay)
      ? Math.round(customRoundedPay * 100) / 100
      : netSalaryCalculated;
  const roundingDiff = Math.round((roundedTakeHomePay - netSalaryCalculated) * 100) / 100;

  return {
    grossSalary,
    totalDeductions,
    netSalaryCalculated,
    roundedTakeHomePay,
    roundingDiff,
  };
}

/**
 * Bulatkan ke atas ke kelipatan step terdekat (mis. 10.000 atau 50.000).
 * Contoh: 1.493.500 -> step 10.000 -> 1.500.000 (selisih +Rp6.500).
 */
export function roundUpToStep(amount: number, step: number): number {
  const safeAmount = Number(amount || 0);
  if (safeAmount <= 0 || step <= 0) return Math.max(0, Math.round(safeAmount));
  return Math.ceil(safeAmount / step) * step;
}

export function filterPrintableItems(
  items: PayrollSlipItem[],
  hideZeroRows: boolean
): PayrollSlipItem[] {
  const sorted = [...items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  if (!hideZeroRows) return sorted;
  return sorted.filter((it) => computeItemSubtotal(it) > 0);
}

export interface SlipCategoryBreakdown {
  baseSalary: number;
  productionCommission: number;
  bonusAndOvertime: number;
  kasbonDeduction: number;
  otherDeductions: number;
}

export function summarizeSlipCategories(items: PayrollSlipItem[]): SlipCategoryBreakdown {
  let baseSalary = 0;
  let productionCommission = 0;
  let bonusAndOvertime = 0;
  let kasbonDeduction = 0;
  let otherDeductions = 0;

  for (const item of items) {
    const sub = computeItemSubtotal(item);
    if (item.section === 'EARNING') {
      if (item.item_code === 'BASE_SALARY') {
        baseSalary += sub;
      } else if (
        item.item_code === 'IRON_7KG' ||
        item.item_code === 'IRON_4KG' ||
        item.item_code === 'IRON_SATUAN' ||
        item.source_type === 'AUTO_PRODUCTION'
      ) {
        productionCommission += sub;
      } else {
        bonusAndOvertime += sub;
      }
    } else {
      if (item.item_code === 'DEDUCTION_KASBON' || item.source_type === 'AUTO_KASBON') {
        kasbonDeduction += sub;
      } else {
        otherDeductions += sub;
      }
    }
  }

  return {
    baseSalary,
    productionCommission,
    bonusAndOvertime,
    kasbonDeduction,
    otherDeductions,
  };
}

export function normalizeWaPhone(phone: string | null | undefined): string {
  const digits = String(phone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export function buildPayrollWhatsAppText(params: {
  slip: PayrollSlip;
  period: Pick<PayrollPeriod, 'period_month' | 'period_year' | 'start_date' | 'end_date'>;
  items: PayrollSlipItem[];
  hideZeroRows?: boolean;
}): string {
  const { slip, period, items, hideZeroRows = true } = params;
  const periodTitle = formatPeriodMonthYear(period.period_month, period.period_year).toUpperCase();
  const earnings = filterPrintableItems(
    items.filter((i) => i.section === 'EARNING'),
    hideZeroRows
  );
  const deductions = filterPrintableItems(
    items.filter((i) => i.section === 'DEDUCTION'),
    hideZeroRows
  );
  const totals = computeSlipTotals(items, slip.rounded_take_home_pay);

  const lines: string[] = [
    `*SLIP GAJI — LAUNDRY PRO 88*`,
    `GAJI BULAN: *${periodTitle}*`,
    `Periode Cut-off: ${formatDateIdShort(period.start_date)} s/d ${formatDateIdShort(period.end_date)}`,
    `--------------------------------`,
    `Pegawai: *${slip.employee_name_snapshot}*`,
    `Jabatan: ${slip.position_label_snapshot}`,
  ];
  if (slip.branch_name_snapshot) {
    lines.push(`Cabang: ${slip.branch_name_snapshot}`);
  }

  lines.push('', '*A. RINCIAN PENDAPATAN*');
  if (earnings.length === 0) {
    lines.push('- (Tidak ada komponen pendapatan)');
  } else {
    earnings.forEach((it, idx) => {
      const sub = computeItemSubtotal(it);
      const qtyStr = Number(it.quantity) === 1 ? '' : ` (${it.quantity} x ${formatPayrollRp(it.unit_price)})`;
      lines.push(`${idx + 1}. ${it.item_label}${qtyStr}: *${formatPayrollRp(sub)}*`);
    });
  }
  lines.push(`*Total Gaji:* ${formatPayrollRp(totals.grossSalary)}`);

  if (deductions.length > 0) {
    lines.push('', '*B. POTONGAN*');
    deductions.forEach((it, idx) => {
      const sub = computeItemSubtotal(it);
      lines.push(`${idx + 1}. ${it.item_label}: -${formatPayrollRp(sub)}`);
    });
    lines.push(`*Total Potongan:* -${formatPayrollRp(totals.totalDeductions)}`);
  }

  lines.push('--------------------------------');
  if (totals.roundingDiff !== 0) {
    lines.push(`Gaji Bersih: ${formatPayrollRp(totals.netSalaryCalculated)}`);
    lines.push(`Pembulatan: ${formatSignedRp(totals.roundingDiff)}`);
  }
  lines.push(`*JUMLAH DITERIMA (DIGENAPIN): ${formatPayrollRp(totals.roundedTakeHomePay)}*`);

  if (slip.owner_notes) {
    lines.push('', `Catatan: ${slip.owner_notes}`);
  }
  lines.push('', 'Terima kasih atas kerja kerasnya bersama Laundry Pro 88.');
  return lines.join('\n');
}

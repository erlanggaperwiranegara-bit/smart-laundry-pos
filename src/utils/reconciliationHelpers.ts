import { supabase } from '@/integrations/supabase/client';
import { compressImageFile } from '@/utils/imageCompression';
import type { ShiftClosingReport88 } from '@/types/laundryPro88';
import type {
  BankDepositBranchSubtotal,
  BankDepositRow,
  QrisSettlementRow,
} from '@/types/waveA';

/**
 * Computes physical net cash to deposit from a Shift Closing row:
 *   expected_cash_amount = cash_counted - opening_cash
 * And system expected net cash:
 *   system_expected_cash_amount = cash_expected - opening_cash
 * Plus transparent cash_diff (cash_counted - cash_expected).
 */
export function computeShiftDepositAmounts(
  shift: Pick<ShiftClosingReport88, 'opening_cash' | 'cash_expected' | 'cash_counted' | 'cash_diff'>
): {
  physicalDepositAmount: number;
  systemExpectedDepositAmount: number;
  cashDiff: number;
} {
  const opening = Number(shift.opening_cash || 0);
  const counted = Number(shift.cash_counted || 0);
  const expected = Number(shift.cash_expected || 0);
  return {
    physicalDepositAmount: Math.round(counted - opening),
    systemExpectedDepositAmount: Math.round(expected - opening),
    cashDiff: Math.round(Number(shift.cash_diff ?? counted - expected)),
  };
}

/**
 * Groups selected Shift Closing rows by branch (PKY, CMN, PTR, STM) with per-branch subtotals
 * and combined grand total before submitting a multi-day, multi-branch Bank Deposit.
 */
export function summarizeSelectedShiftsByBranch(
  shifts: Array<
    Pick<
      ShiftClosingReport88,
      'id' | 'store_id' | 'branch_code' | 'branch_name' | 'opening_cash' | 'cash_expected' | 'cash_counted' | 'cash_diff'
    >
  >
): {
  subtotals: BankDepositBranchSubtotal[];
  grandExpectedTotal: number;
  grandSystemExpectedTotal: number;
  grandCashDiff: number;
} {
  const map = new Map<string, BankDepositBranchSubtotal>();

  for (const sc of shifts) {
    const amts = computeShiftDepositAmounts(sc);
    const existing = map.get(sc.store_id) || {
      store_id: sc.store_id,
      branch_code: sc.branch_code,
      branch_name: sc.branch_name,
      shift_count: 0,
      expected_amount: 0,
      system_expected_amount: 0,
      total_cash_diff: 0,
    };
    existing.shift_count += 1;
    existing.expected_amount += amts.physicalDepositAmount;
    existing.system_expected_amount += amts.systemExpectedDepositAmount;
    existing.total_cash_diff += amts.cashDiff;
    map.set(sc.store_id, existing);
  }

  const subtotals = Array.from(map.values()).sort((a, b) =>
    a.branch_code.localeCompare(b.branch_code)
  );
  const grandExpectedTotal = subtotals.reduce((s, r) => s + r.expected_amount, 0);
  const grandSystemExpectedTotal = subtotals.reduce((s, r) => s + r.system_expected_amount, 0);
  const grandCashDiff = subtotals.reduce((s, r) => s + r.total_cash_diff, 0);

  return {
    subtotals,
    grandExpectedTotal,
    grandSystemExpectedTotal,
    grandCashDiff,
  };
}

/**
 * Computes QRIS/EDC MDR fee safely (always >= 0).
 */
export function computeQrisMdrFee(posGrossAmount: number, bankSettledAmount: number): number {
  return Math.max(0, Math.round(Number(posGrossAmount || 0) - Number(bankSettledAmount || 0)));
}

/**
 * Computes idempotent total VERIFIED MDR fee for a given YYYY-MM month and optional store scope.
 */
export function computeMonthlyVerifiedMdrTotal(
  settlements: QrisSettlementRow[],
  periodMonth: string,
  storeId: string | null = null
): number {
  let total = 0;
  for (const s of settlements) {
    if (s.status !== 'VERIFIED') continue;
    if ((s.period_end || '').slice(0, 7) !== periodMonth) continue;
    if (storeId && s.store_id !== storeId) continue;
    total += Number(s.mdr_fee_amount || 0);
  }
  return Math.round(total);
}

/**
 * Uploads an optional bank transfer proof photo (compressed <= 200KB) to `deposit-proofs` Storage bucket.
 */
export async function uploadDepositProofImage(
  file: File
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
    const path = `deposits/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await supabase.storage
      .from('deposit-proofs')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (!error) {
      const { data } = supabase.storage.from('deposit-proofs').getPublicUrl(path);
      if (data?.publicUrl) {
        return { url: data.publicUrl, sizeKB: compressed.compressedSizeKB };
      }
    }
  } catch {
    // Graceful fallback to compressed data URL
  }

  return { url: compressed.dataUrl, sizeKB: compressed.compressedSizeKB };
}

export async function exportBankDepositsToExcel(params: {
  periodLabel: string;
  deposits: BankDepositRow[];
}): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Rekap_Setoran_Bank');

  ws.columns = [
    { header: 'Kode Setoran', key: 'code', width: 18 },
    { header: 'Tanggal Setor', key: 'date', width: 15 },
    { header: 'Tujuan Rekening', key: 'bank', width: 22 },
    { header: 'Rincian Cabang', key: 'branches', width: 42 },
    { header: 'Total Wajib Setor (Rp)', key: 'expected', width: 22 },
    { header: 'Aktual Ditransfer (Rp)', key: 'actual', width: 22 },
    { header: 'Selisih (Rp)', key: 'variance', width: 16 },
    { header: 'Status', key: 'status', width: 16 },
    { header: 'Diajukan Oleh', key: 'sub', width: 20 },
    { header: 'Diverifikasi Oleh', key: 'ver', width: 20 },
    { header: 'Catatan', key: 'notes', width: 32 },
  ];

  ws.insertRow(1, [`REKAP SETORAN BANK — LAUNDRY PRO 88 (${params.periodLabel})`]);
  ws.insertRow(2, []);
  ws.getRow(1).font = { bold: true, size: 12 };
  ws.getRow(3).font = { bold: true };

  for (const d of params.deposits) {
    const subs = Array.isArray(d.branch_subtotals) ? d.branch_subtotals : [];
    const branchText = subs
      .map(
        (b) =>
          `${b.branch_code}: ${b.shift_count} shift (Rp ${Math.round(b.expected_amount).toLocaleString('id-ID')})`
      )
      .join(' | ');

    ws.addRow({
      code: d.deposit_code,
      date: d.deposit_date,
      bank: d.bank_destination,
      branches: branchText || '-',
      expected: Number(d.expected_total_amount || 0),
      actual: Number(d.actual_transferred_amount || 0),
      variance: Number(d.variance_amount || 0),
      status: d.status,
      sub: d.submitted_by_name,
      ver: d.verified_by_name || '-',
      notes: d.reject_reason ? `TOLAK: ${d.reject_reason}` : d.notes || '-',
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Rekap_Setoran_Bank_${params.periodLabel.replace(/\s+/g, '_')}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

import { supabase } from '@/integrations/supabase/client';
import { compressImageFile } from '@/utils/imageCompression';
import {
  DEFAULT_KASBON_SETTINGS,
  type KasbonChannel,
  type KasbonEmployeeRow,
  type KasbonRequestRow,
  type KasbonSettingsRow,
} from '@/types/kasbon';

const WIB_OFFSET_MS = 7 * 3600 * 1000;

export function getWibNowParts(now: Date = new Date()): {
  year: number;
  month: number; // 1-12
  day: number;
  lastDayOfMonth: number;
  period: string; // YYYY-MM
} {
  const shifted = new Date(now.getTime() + WIB_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const period = `${year}-${String(month).padStart(2, '0')}`;
  return { year, month, day, lastDayOfMonth, period };
}

export function evaluateKasbonCutoffWindow(
  settings: KasbonSettingsRow = DEFAULT_KASBON_SETTINGS,
  now: Date = new Date()
): {
  isOpen: boolean;
  day: number;
  startDay: number;
  effectiveEndDay: number;
  period: string;
} {
  const parts = getWibNowParts(now);
  const startDay = Math.max(1, Math.min(31, Number(settings.cutoff_start_day || 15)));
  const effectiveEndDay = Math.min(
    Math.max(1, Math.min(31, Number(settings.cutoff_end_day || 31))),
    parts.lastDayOfMonth
  );
  const isOpen = parts.day >= startDay && parts.day <= effectiveEndDay;
  return {
    isOpen,
    day: parts.day,
    startDay,
    effectiveEndDay,
    period: parts.period,
  };
}

export function resolveEmployeeKasbonCap(
  employee: Pick<KasbonEmployeeRow, 'app_role' | 'kasbon_cap_override'>,
  settings: KasbonSettingsRow = DEFAULT_KASBON_SETTINGS
): number {
  if (
    employee.kasbon_cap_override !== null &&
    employee.kasbon_cap_override !== undefined &&
    Number.isFinite(Number(employee.kasbon_cap_override))
  ) {
    return Math.max(0, Number(employee.kasbon_cap_override));
  }
  const role = String(employee.app_role || '').toLowerCase();
  if (role === 'manager' || role === 'kepala_cabang') {
    return Math.max(0, Number(settings.default_manager_cap ?? 750000));
  }
  return Math.max(0, Number(settings.default_staff_cap ?? 500000));
}

export function getKasbonEffectiveAmount(
  req: Pick<KasbonRequestRow, 'status' | 'requested_amount' | 'approved_amount'>
): number {
  if (req.status === 'PENDING' || req.status === 'CANCELLED' || req.status === 'REJECTED') {
    return Math.max(0, Number(req.requested_amount || 0));
  }
  return Math.max(0, Number(req.approved_amount ?? req.requested_amount ?? 0));
}

/**
 * Computes monthly kasbon usage across ALL 4 branches for an employee in a request_period.
 * Includes PENDING (requested_amount) + APPROVED / DISBURSED / DEDUCTED (approved_amount).
 */
export function computeEmployeePeriodUsage(
  requests: Array<
    Pick<
      KasbonRequestRow,
      'employee_id' | 'request_period' | 'status' | 'requested_amount' | 'approved_amount'
    >
  >,
  employeeId: string,
  period: string
): number {
  let total = 0;
  for (const r of requests) {
    if (r.employee_id !== employeeId) continue;
    if (r.request_period !== period) continue;
    if (r.status === 'PENDING') {
      total += Number(r.requested_amount || 0);
    } else if (
      r.status === 'APPROVED' ||
      r.status === 'DISBURSED' ||
      r.status === 'DEDUCTED'
    ) {
      total += Number(r.approved_amount ?? r.requested_amount ?? 0);
    }
  }
  return Math.round(total);
}

export function suggestKasbonChannel(
  amount: number,
  settings: KasbonSettingsRow = DEFAULT_KASBON_SETTINGS
): KasbonChannel {
  return Number(amount || 0) <= Number(settings.cash_drawer_max_amount ?? 150000)
    ? 'CASH_DRAWER'
    : 'HQ_TRANSFER';
}

export function checkDrawerReserveSufficiency(params: {
  estimatedDrawerCash: number;
  disburseAmount: number;
  minDrawerReserve: number;
}): { allowed: boolean; remainingAfter: number } {
  const remainingAfter =
    Number(params.estimatedDrawerCash || 0) - Number(params.disburseAmount || 0);
  return {
    allowed: remainingAfter >= Number(params.minDrawerReserve || 0),
    remainingAfter,
  };
}

export interface PayrollEmployeeGroup {
  employeeId: string;
  employeeName: string;
  employeeRole: string;
  homeBranchId: string | null;
  totalDisbursed: number;
  totalDeducted: number;
  disbursedIds: string[];
  records: KasbonRequestRow[];
}

export function groupKasbonForPayroll(
  requests: KasbonRequestRow[],
  payrollPeriod: string
): PayrollEmployeeGroup[] {
  const map = new Map<string, PayrollEmployeeGroup>();

  for (const r of requests) {
    if (r.payroll_period !== payrollPeriod) continue;
    if (r.status !== 'DISBURSED' && r.status !== 'DEDUCTED') continue;

    const existing = map.get(r.employee_id) || {
      employeeId: r.employee_id,
      employeeName: r.employee_name,
      employeeRole: r.employee_role,
      homeBranchId: r.home_branch_id,
      totalDisbursed: 0,
      totalDeducted: 0,
      disbursedIds: [],
      records: [],
    };

    const amt = getKasbonEffectiveAmount(r);
    if (r.status === 'DISBURSED') {
      existing.totalDisbursed += amt;
      existing.disbursedIds.push(r.id);
    } else if (r.status === 'DEDUCTED') {
      existing.totalDeducted += amt;
    }
    existing.records.push(r);
    map.set(r.employee_id, existing);
  }

  return Array.from(map.values()).sort(
    (a, b) => b.totalDisbursed - a.totalDisbursed || a.employeeName.localeCompare(b.employeeName)
  );
}

/**
 * Compresses an optional proof image (<= 200KB) and uploads it to Supabase Storage bucket
 * `kasbon-proofs`, gracefully falling back to compressed data URL if Storage upload fails.
 */
export async function uploadKasbonProofImage(
  file: File,
  folder: 'approval' | 'handover'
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
    const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await supabase.storage
      .from('kasbon-proofs')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (!error) {
      const { data } = supabase.storage.from('kasbon-proofs').getPublicUrl(path);
      if (data?.publicUrl) {
        return { url: data.publicUrl, sizeKB: compressed.compressedSizeKB };
      }
    }
  } catch {
    // Fallback cleanly to compressed JPEG data URL
  }

  return { url: compressed.dataUrl, sizeKB: compressed.compressedSizeKB };
}

export async function exportKasbonPayrollToExcel(params: {
  payrollPeriod: string;
  groups: PayrollEmployeeGroup[];
  resolveBranchLabel: (storeId?: string | null) => string;
}): Promise<void> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();

  const wsSum = wb.addWorksheet('Rekap_Potong_Gaji');
  wsSum.columns = [
    { header: 'Nama Karyawan', key: 'name', width: 26 },
    { header: 'Role', key: 'role', width: 14 },
    { header: 'Cabang Utama', key: 'branch', width: 20 },
    { header: 'Jml Kasbon', key: 'count', width: 13 },
    { header: 'Wajib Potong (DISBURSED)', key: 'disbursed', width: 24 },
    { header: 'Sudah Dipotong (DEDUCTED)', key: 'deducted', width: 24 },
    { header: 'Total Periode', key: 'total', width: 20 },
  ];
  wsSum.insertRow(1, [`REKAP POTONG GAJI KASBON KARYAWAN — LAUNDRY PRO 88 (Periode ${params.payrollPeriod})`]);
  wsSum.insertRow(2, []);
  wsSum.getRow(1).font = { bold: true, size: 12 };
  wsSum.getRow(3).font = { bold: true };

  for (const g of params.groups) {
    wsSum.addRow({
      name: g.employeeName,
      role: g.employeeRole,
      branch: params.resolveBranchLabel(g.homeBranchId),
      count: g.records.length,
      disbursed: g.totalDisbursed,
      deducted: g.totalDeducted,
      total: g.totalDisbursed + g.totalDeducted,
    });
  }

  const wsDet = wb.addWorksheet('Rincian_Pencairan');
  wsDet.columns = [
    { header: 'Tanggal Cair', key: 'date', width: 16 },
    { header: 'Karyawan', key: 'emp', width: 24 },
    { header: 'Cabang Cair', key: 'branch', width: 20 },
    { header: 'Jalur', key: 'channel', width: 16 },
    { header: 'Kasir / Pemberi', key: 'disburser', width: 22 },
    { header: 'Ajuan (Rp)', key: 'req', width: 15 },
    { header: 'Disetujui (Rp)', key: 'app', width: 15 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Alasan / Catatan', key: 'reason', width: 34 },
  ];
  wsDet.getRow(1).font = { bold: true };

  for (const g of params.groups) {
    for (const r of g.records) {
      wsDet.addRow({
        date: r.disbursed_at ? r.disbursed_at.slice(0, 10) : '-',
        emp: r.employee_name,
        branch: params.resolveBranchLabel(r.disburse_branch_id || r.home_branch_id),
        channel: r.channel === 'CASH_DRAWER' ? 'Laci Kasir' : 'Transfer Pusat',
        disburser: r.disbursed_by_name || '-',
        req: Number(r.requested_amount || 0),
        app: getKasbonEffectiveAmount(r),
        status: r.status,
        reason: r.reason,
      });
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Rekap_Potong_Gaji_Kasbon_${params.payrollPeriod}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

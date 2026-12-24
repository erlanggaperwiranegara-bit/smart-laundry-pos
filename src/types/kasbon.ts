export type KasbonChannel = 'CASH_DRAWER' | 'HQ_TRANSFER';

export type KasbonStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'DISBURSED'
  | 'DEDUCTED'
  | 'VOIDED';

export interface KasbonSettingsRow {
  id: number;
  cutoff_start_day: number;
  cutoff_end_day: number;
  default_staff_cap: number;
  default_manager_cap: number;
  cash_drawer_max_amount: number;
  min_drawer_reserve: number;
  timezone: string;
  updated_by?: string | null;
  updated_by_name?: string | null;
  updated_at?: string;
}

export interface KasbonEmployeeRow {
  id: string;
  full_name: string | null;
  email: string;
  role: string;
  app_role: string | null;
  store_id: string | null;
  is_active: boolean;
  kasbon_cap_override?: number | null;
  is_kasbon_eligible?: boolean;
}

export interface KasbonRequestRow {
  id: string;
  employee_id: string;
  employee_name: string;
  employee_role: string;
  home_branch_id: string | null;
  disburse_branch_id: string | null;
  request_period: string; // YYYY-MM
  payroll_period: string; // YYYY-MM
  requested_amount: number;
  approved_amount: number | null;
  reason: string;
  channel: KasbonChannel;
  status: KasbonStatus;
  is_emergency_override: boolean;
  override_reason: string | null;
  requested_by: string;
  requested_by_name: string;
  requested_at: string;
  approved_by?: string | null;
  approved_by_name?: string | null;
  approved_at?: string | null;
  approval_note?: string | null;
  approval_proof_url?: string | null;
  disbursed_by?: string | null;
  disbursed_by_name?: string | null;
  disbursed_at?: string | null;
  shift_id?: string | null;
  handover_proof_url?: string | null;
  deducted_by?: string | null;
  deducted_by_name?: string | null;
  deducted_at?: string | null;
  void_reason?: string | null;
  voided_by?: string | null;
  voided_by_name?: string | null;
  voided_at?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface KasbonVoidReturnRow {
  id: string;
  kasbon_id: string;
  store_id: string;
  employee_name: string;
  amount: number;
  reason: string;
  shift_id: string | null;
  created_by?: string | null;
  created_by_name: string;
  created_at: string;
}

export interface KasbonAuditLogRow {
  id: string;
  kasbon_id: string | null;
  action: string;
  actor_id: string | null;
  actor_name: string;
  role: string;
  before_value: Record<string, unknown> | null;
  after_value: Record<string, unknown> | null;
  reason: string | null;
  timestamp: string;
}

export const DEFAULT_KASBON_SETTINGS: KasbonSettingsRow = {
  id: 1,
  cutoff_start_day: 15,
  cutoff_end_day: 31,
  default_staff_cap: 500000,
  default_manager_cap: 750000,
  cash_drawer_max_amount: 150000,
  min_drawer_reserve: 200000,
  timezone: 'Asia/Jakarta',
};

export const KASBON_STATUS_META: Record<
  KasbonStatus,
  { label: string; colorClass: string }
> = {
  PENDING: {
    label: 'Menunggu ACC',
    colorClass: 'bg-amber-100 text-amber-950 border-amber-300',
  },
  APPROVED: {
    label: 'Disetujui (Siap Cair)',
    colorClass: 'bg-blue-100 text-blue-950 border-blue-300',
  },
  DISBURSED: {
    label: 'Sudah Cair',
    colorClass: 'bg-emerald-100 text-emerald-950 border-emerald-300',
  },
  DEDUCTED: {
    label: 'Sudah Dipotong Gaji',
    colorClass: 'bg-slate-800 text-white border-slate-900',
  },
  REJECTED: {
    label: 'Ditolak',
    colorClass: 'bg-rose-100 text-rose-950 border-rose-300',
  },
  CANCELLED: {
    label: 'Dibatalkan',
    colorClass: 'bg-slate-100 text-slate-600 border-slate-300',
  },
  VOIDED: {
    label: 'VOIDED',
    colorClass: 'bg-red-100 text-red-900 border-red-300',
  },
};

export const KASBON_CHANNEL_META: Record<
  KasbonChannel,
  { label: string; shortLabel: string; colorClass: string }
> = {
  CASH_DRAWER: {
    label: 'Laci Kasir Cabang',
    shortLabel: 'Laci Kasir',
    colorClass: 'bg-amber-50 text-amber-950 border-amber-300',
  },
  HQ_TRANSFER: {
    label: 'Transfer Pusat (Owner)',
    shortLabel: 'Transfer Pusat',
    colorClass: 'bg-indigo-50 text-indigo-950 border-indigo-300',
  },
};

export const KASBON_AUDIT_ACTION_META: Record<
  string,
  { label: string; colorClass: string }
> = {
  SUBMIT: { label: 'Ajukan Kasbon', colorClass: 'bg-sky-100 text-sky-900 border-sky-300' },
  SUBMIT_EMERGENCY_OVERRIDE: {
    label: 'Ajukan (Override Darurat)',
    colorClass: 'bg-orange-100 text-orange-950 border-orange-300',
  },
  CANCEL_PENDING: { label: 'Batal Pengajuan', colorClass: 'bg-slate-100 text-slate-700 border-slate-300' },
  APPROVE: { label: 'ACC Owner', colorClass: 'bg-blue-100 text-blue-900 border-blue-300' },
  APPROVE_ADJUSTED: {
    label: 'ACC + Adjust Nominal',
    colorClass: 'bg-indigo-100 text-indigo-950 border-indigo-300',
  },
  REJECT: { label: 'Tolak Owner', colorClass: 'bg-rose-100 text-rose-900 border-rose-300' },
  SWITCH_CHANNEL: { label: 'Alihkan Jalur Cair', colorClass: 'bg-cyan-100 text-cyan-900 border-cyan-300' },
  DISBURSE: { label: 'Pencairan Dana', colorClass: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
  MARK_DEDUCTED: { label: 'Potong Gaji (Terkunci)', colorClass: 'bg-slate-900 text-white border-slate-900' },
  VOID: { label: 'Void Kasbon', colorClass: 'bg-red-100 text-red-900 border-red-300' },
  UPDATE_SETTINGS: { label: 'Ubah Pengaturan', colorClass: 'bg-purple-100 text-purple-900 border-purple-300' },
  UPDATE_PAYROLL_PERIOD: { label: 'Ubah Periode Gaji', colorClass: 'bg-amber-100 text-amber-950 border-amber-300' },
  UPDATE_EMPLOYEE_CAP: { label: 'Ubah Plafon Karyawan', colorClass: 'bg-teal-100 text-teal-900 border-teal-300' },
};

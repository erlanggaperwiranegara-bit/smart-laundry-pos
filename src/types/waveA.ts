export type AnalyticsPeriodPreset = 'this_month' | 'last_30_days' | 'last_3_months' | 'custom';

export interface CrmSettingsRow {
  id: number;
  wa_followup_template: string;
  updated_by?: string | null;
  updated_by_name?: string | null;
  updated_at?: string;
}

export interface CrmFollowupLogRow {
  id: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  store_id: string | null;
  note: string | null;
  contacted_by: string | null;
  contacted_by_name: string;
  contacted_at: string;
}

export type BankDepositStatus = 'SUBMITTED' | 'VERIFIED' | 'REJECTED';

export interface BankDepositBranchSubtotal {
  store_id: string;
  branch_code: string;
  branch_name: string;
  shift_count: number;
  expected_amount: number;
  system_expected_amount: number;
  total_cash_diff: number;
}

export interface BankDepositRow {
  id: string;
  deposit_code: string;
  deposit_date: string; // YYYY-MM-DD
  bank_destination: string;
  expected_total_amount: number;
  system_expected_total_amount: number;
  actual_transferred_amount: number;
  variance_amount: number;
  branch_subtotals: BankDepositBranchSubtotal[];
  notes: string | null;
  proof_url: string | null;
  status: BankDepositStatus;
  submitted_by: string;
  submitted_by_name: string;
  submitted_role: string;
  submitted_at: string;
  verified_by?: string | null;
  verified_by_name?: string | null;
  verified_at?: string | null;
  reject_reason?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface BankDepositShiftRow {
  id: string;
  deposit_id: string;
  shift_id: string;
  store_id: string;
  branch_code: string;
  shift_closed_at: string;
  cashier_name: string;
  opening_cash: number;
  cash_expected: number;
  cash_counted: number;
  cash_diff: number;
  expected_cash_amount: number;
  system_expected_cash_amount: number;
  is_active: boolean;
}

export type NonCashChannel = 'QRIS' | 'EDC' | 'TRANSFER' | 'ALL_NON_CASH';

export interface QrisSettlementRow {
  id: string;
  period_start: string;
  period_end: string;
  store_id: string | null;
  payment_channel: NonCashChannel;
  pos_gross_amount: number;
  bank_settled_amount: number;
  mdr_fee_amount: number;
  status: 'VERIFIED' | 'VOIDED';
  notes: string | null;
  verified_by?: string | null;
  verified_by_name?: string | null;
  verified_at: string;
  created_at: string;
}

export const BANK_DEPOSIT_STATUS_META: Record<
  BankDepositStatus,
  { label: string; colorClass: string }
> = {
  SUBMITTED: {
    label: 'Menunggu Verifikasi',
    colorClass: 'bg-amber-100 text-amber-950 border-amber-300',
  },
  VERIFIED: {
    label: 'Cocok di Mutasi Bank',
    colorClass: 'bg-emerald-100 text-emerald-950 border-emerald-300',
  },
  REJECTED: {
    label: 'Ditolak / Perlu Revisi',
    colorClass: 'bg-rose-100 text-rose-950 border-rose-300',
  },
};

export const DEFAULT_CRM_WA_TEMPLATE =
  'Halo Kak {nama}, kami dari {cabang} kangen nih! Sudah {hari} hari sejak terakhir mencuci di tempat kami. Jika ada cucian menumpuk, yuk mampir atau hubungi kami — siap bantu bersih, wangi, & rapi!';

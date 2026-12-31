export type CustomDepositStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

export type ReconciliationPeriodStatus = 'OPEN' | 'CLOSED';

export type DepositKind = 'BRANCH_DEPOSIT' | 'ENVELOPE_SETTLEMENT';

export type EnvelopeUsageType = 'KASBON' | 'OPERASIONAL' | 'OWNER_CASH' | 'LAINNYA';

export const ENVELOPE_USAGE_LABELS: Record<EnvelopeUsageType, string> = {
  KASBON: 'Kasbon Karyawan',
  OPERASIONAL: 'Belanja / Operasional Mendadak',
  OWNER_CASH: 'Serah Tunai Langsung ke Owner',
  LAINNYA: 'Keperluan Lainnya',
};

export interface CustomBankDepositItem {
  id?: string;
  deposit_id?: string;
  branch_id: string;
  branch_code?: string;
  branch_name?: string;
  amount: number;
}

export interface CustomBankDeposit {
  id: string;
  deposit_date: string; // YYYY-MM-DD
  total_amount: number; // Subtotal uang diambil dari cabang (0 untuk ENVELOPE_SETTLEMENT)
  actual_bank_amount: number; // Nominal aktual masuk rekening BCA sesuai struk
  envelope_used_amount: number; // Opsional: nominal dipakai dari sisa amplop (Kasbon/Operasional/Owner Cash)
  envelope_usage_type: EnvelopeUsageType | null;
  envelope_usage_note: string | null;
  deposit_kind: DepositKind;
  receipt_image_url: string | null;
  notes: string | null;
  status: CustomDepositStatus;
  rejection_reason: string | null;
  created_by: string;
  created_by_name: string;
  created_at: string; // Immutable server upload timestamp
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  updated_at: string;
  items: CustomBankDepositItem[];
}

export interface DepositEnvelopeStaffRow {
  staff_name: string;
  verified_balance: number;
  pending_delta: number;
}

export interface DepositEnvelopeBalanceSummary {
  verified_balance: number;
  pending_delta: number;
  projected_balance: number;
  pending_usage_count: number;
  pending_usage_amount: number;
  pending_kasbon_count: number;
  pending_kasbon_amount: number;
  by_staff: DepositEnvelopeStaffRow[];
}

export interface MonthlyReconciliationLiveRow {
  reconciliation_id: string | null;
  branch_id: string;
  branch_code: string;
  branch_name: string;
  period_month: number;
  period_year: number;
  status: ReconciliationPeriodStatus;
  has_prev_month_balance: boolean;
  prev_month_actual_cash: number | null;
  // Tunai
  opening_cash_balance: number;
  pos_cash_in_snapshot: number;
  drawer_expenses_snapshot: number;
  drawer_kasbon_snapshot: number;
  verified_deposits_snapshot: number;
  pending_deposits_amount: number;
  expected_remaining_cash: number;
  actual_physical_cash: number | null;
  cash_variance: number | null;
  cash_notes: string | null;
  // QRIS
  pos_qris_in_snapshot: number;
  qris_tx_count_snapshot: number;
  qris_bank_settled: number;
  qris_mdr_fee: number;
  qris_pending_settlement: number;
  qris_variance: number;
  qris_notes: string | null;
  // Audit
  closed_by_name: string | null;
  closed_at: string | null;
}

export const CUSTOM_DEPOSIT_STATUS_META: Record<
  CustomDepositStatus,
  { label: string; badgeClass: string }
> = {
  PENDING: {
    label: 'Menunggu Verifikasi',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  VERIFIED: {
    label: 'Terverifikasi',
    badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  },
  REJECTED: {
    label: 'Ditolak',
    badgeClass: 'bg-rose-100 text-rose-900 border-rose-300',
  },
};

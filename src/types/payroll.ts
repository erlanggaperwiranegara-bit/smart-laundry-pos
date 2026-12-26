export type PayrollStatus = 'DRAFT' | 'FINALIZED' | 'PAID';

export type PayrollSlipSection = 'EARNING' | 'DEDUCTION';

export type PayrollItemSourceType =
  | 'AUTO_PRODUCTION'
  | 'AUTO_KASBON'
  | 'AUTO_REVENUE'
  | 'PROFILE_DEFAULT'
  | 'MANUAL';

export interface EmployeePayrollProfile {
  id?: string;
  user_id: string;
  position_label: string;
  base_salary: number;
  overtime_daily_rate: number;
  overtime_hourly_rate: number;
  delivery_pickup_rate: number;
  default_laundry_allowance: number;
  default_attendance_bonus: number;
  revenue_bonus_enabled: boolean;
  revenue_bonus_threshold: number;
  revenue_bonus_rates: Record<string, number>;
  updated_at?: string;
}

export interface PayrollEmployeeRow {
  user_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  app_role: string;
  store_id: string | null;
  store_name: string | null;
  branch_code: string | null;
  is_active: boolean;
  profile: EmployeePayrollProfile;
}

export interface PayrollPeriod {
  id: string;
  period_month: number;
  period_year: number;
  start_date: string;
  end_date: string;
  status: PayrollStatus;
  total_payroll_amount: number;
  created_by: string | null;
  finalized_at: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PayrollSlipItem {
  id?: string;
  payroll_slip_id?: string;
  section: PayrollSlipSection;
  item_code: string;
  item_label: string;
  sort_order: number;
  quantity: number;
  unit_price: number;
  subtotal: number;
  source_type: PayrollItemSourceType;
  is_overridden_by_owner: boolean;
}

export interface PayrollSlip {
  id: string;
  payroll_period_id: string;
  user_id: string;
  employee_name_snapshot: string;
  position_label_snapshot: string;
  branch_name_snapshot: string | null;
  gross_salary: number;
  total_deductions: number;
  net_salary_calculated: number;
  rounded_take_home_pay: number;
  rounding_diff: number;
  status: PayrollStatus;
  owner_notes: string | null;
  paid_at: string | null;
  recorded_expense_id: string | null;
  created_at: string;
  updated_at: string;
  items?: PayrollSlipItem[];
}

export interface PayrollSatuanAuditUnit {
  id: string;
  order_code: string | null;
  customer_name: string | null;
  branch_code: string | null;
  service_name: string;
  service_category: string | null;
  normal_price: number;
  commission_type: string;
  commission_value: number;
  final_commission: number;
  is_adjusted: boolean;
  adjustment_note: string | null;
  completed_at: string | null;
}

export interface PayrollKasbonAuditItem {
  id: string;
  status: string;
  channel: string;
  amount: number;
  reason: string;
  payroll_period: string;
  effective_date: string | null;
  linked_to_this_slip: boolean;
}

export interface PayrollBranchRevenueRow {
  store_id: string;
  branch_code: string;
  store_name: string;
  net_revenue: number;
}

export interface PayrollSlipAuditDetails {
  satuan_units: PayrollSatuanAuditUnit[];
  kasbon_items: PayrollKasbonAuditItem[];
  branch_revenues: PayrollBranchRevenueRow[];
}

export const PAYROLL_STATUS_LABELS: Record<PayrollStatus, string> = {
  DRAFT: 'Draft',
  FINALIZED: 'Final (Terkunci)',
  PAID: 'Sudah Dibayar',
};

export const PAYROLL_SOURCE_LABELS: Record<PayrollItemSourceType, string> = {
  AUTO_PRODUCTION: 'Otomatis Produksi',
  AUTO_KASBON: 'Otomatis Kasbon',
  AUTO_REVENUE: 'Otomatis Omzet',
  PROFILE_DEFAULT: 'Default Profil',
  MANUAL: 'Manual Owner',
};

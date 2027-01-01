export type ServiceCommissionType = 'NONE' | 'FIXED' | 'PERCENTAGE';
export type ProductionUnitStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'VOID';
export type ProductionCategoryFilter =
  | 'ALL'
  | 'Kiloan'
  | 'Satuan'
  | 'Sepatu & Tas'
  | 'DELIVERY'
  | 'MINE';

export const SERVICE_COMMISSION_TYPE_OPTIONS: Array<{
  value: ServiceCommissionType;
  label: string;
}> = [
  { value: 'FIXED', label: 'Nominal Tetap (Rp / unit)' },
  { value: 'PERCENTAGE', label: 'Persentase (% dari harga normal)' },
  { value: 'NONE', label: 'Tanpa Jasa (Non-Produksi)' },
];

/**
 * NON-FINANCIAL view returned to Staff / Kasir / Manager via RPC `get_branch_production_work_units`.
 * Deliberately excludes normal_unit_price_snapshot, commission_*, and adjusted_commission_*.
 */
export interface BranchProductionUnit {
  id: string;
  order_id: string;
  order_item_id: string;
  store_id: string;
  service_id: string | null;
  service_name_snapshot: string;
  service_category_snapshot: string | null;
  unit_index: number;
  unit_total_in_item: number;
  status: ProductionUnitStatus;
  assigned_staff_id: string | null;
  assigned_staff_name: string | null;
  started_at: string | null;
  completed_at: string | null;
  completed_by_user_id: string | null;
  completed_by_name: string | null;
  completed_by_role: string | null;
  is_assisted_close: boolean;
  pcs_count: number | null;
  rack_location: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * OWNER-ONLY full row from `public.production_work_units` including price & commission fields.
 */
export interface OwnerProductionUnitRow extends BranchProductionUnit {
  normal_unit_price_snapshot: number;
  commission_type_snapshot: ServiceCommissionType;
  commission_value_snapshot: number;
  commission_amount_snapshot: number;
  adjusted_commission_type: 'FIXED' | 'PERCENTAGE' | null;
  adjusted_commission_value: number | null;
  adjusted_commission_amount: number | null;
  adjustment_note: string | null;
  adjusted_by: string | null;
  adjusted_at: string | null;
  // Joined metadata from orders (for Owner commission report & drill-down)
  order_code?: string;
  customer_name?: string;
  order_execution_status?: string;
}

export interface StaffPersonalProductionSummary {
  paket7KgCount: number;
  paket4KgCount: number;
  satuanUnitCount: number;
  totalCompletedUnits: number;
}

export interface OwnerStaffCommissionSummaryRow {
  key: string;
  staffId: string;
  staffName: string;
  storeId: string;
  branchCode: string;
  branchName: string;
  paket7KgCount: number;
  paket7KgCommission: number;
  paket4KgCount: number;
  paket4KgCommission: number;
  satuanUnitCount: number;
  satuanCommission: number;
  totalCommission: number;
  units: OwnerProductionUnitRow[];
  legacyLogsCount: number;
}

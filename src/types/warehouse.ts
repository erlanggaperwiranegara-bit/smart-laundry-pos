export type WarehouseJournalType = 'IN' | 'OUT' | 'ADJUST' | 'VOID_REVERSAL';
export type WarehouseTxStatus = 'ACTIVE' | 'SHIPPED' | 'RECEIVED' | 'VOIDED';
export type WarehouseTargetRole = 'ALL' | 'KASIR' | 'SETRIKA';

export const WAREHOUSE_TARGET_ROLE_OPTIONS: Array<{
  value: WarehouseTargetRole;
  label: string;
}> = [
  { value: 'ALL', label: 'Semua Staf Cabang' },
  { value: 'KASIR', label: 'Kasir' },
  { value: 'SETRIKA', label: 'Bagian Setrika' },
];

export const WAREHOUSE_TARGET_ROLE_LABELS: Record<WarehouseTargetRole, string> = {
  ALL: 'Semua Staf Cabang',
  KASIR: 'Kasir',
  SETRIKA: 'Bagian Setrika',
};

export interface WarehouseBranchStaffOption {
  id: string;
  full_name: string;
  email?: string | null;
  app_role: string;
  can_iron?: boolean | null;
  store_id: string | null;
  is_active?: boolean | null;
}

export const WAREHOUSE_ITEM_CATEGORIES = [
  'Bahan Kimia',
  'Kemasan',
  'Peralatan',
  'ATK & Admin',
  'Elektronik',
  'Suku Cadang',
] as const;

export type WarehouseItemCategory = (typeof WAREHOUSE_ITEM_CATEGORIES)[number];

export interface WarehouseMasterItem {
  id: string;
  name: string;
  name_normalized: string;
  category?: string;
  unit: string;
  unit_price?: number;
  min_stock: number;
  current_stock: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface WarehouseTransactionRow {
  id: string;
  tx_type: 'in' | 'out';
  journal_type: WarehouseJournalType;
  status: WarehouseTxStatus;
  tx_date: string; // YYYY-MM-DD
  master_item_id?: string | null;
  item_name: string;
  category_unit: string;
  unit_snapshot: string | null;
  unit_price_snapshot?: number;
  quantity: number;
  supplier_or_source?: string | null;
  target_store_id?: string | null;
  target_role?: WarehouseTargetRole | string | null;
  target_user_id?: string | null;
  target_user_name?: string | null;
  receiver_name?: string | null;
  notes?: string | null;
  recorded_by_name?: string;
  funding_channel?: string | null;
  total_purchase_amount?: number | null;
  ref_tx_id?: string | null;
  void_reason?: string | null;
  voided_by?: string | null;
  voided_by_name?: string | null;
  voided_at?: string | null;
  received_by?: string | null;
  received_by_user_id?: string | null;
  received_by_role?: string | null;
  received_by_name?: string | null;
  received_at?: string | null;
  receive_notes?: string | null;
  received_note?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface WarehouseAuditLogRow {
  id: string;
  entity: 'master_item' | 'warehouse_transaction' | 'expense' | 'fixed_expense' | string;
  entity_id: string;
  action: string;
  actor_id: string | null;
  actor_name: string;
  role: string;
  before_value: Record<string, unknown> | null;
  after_value: Record<string, unknown> | null;
  reason: string | null;
  timestamp: string;
}

export interface WarehouseImportPreviewRow {
  rowNumber: number;
  name: string;
  nameNormalized: string;
  category: string;
  unit: string;
  unitPrice: number;
  minStock: number;
  initialStock: number;
  status: 'valid_new' | 'duplicate_db' | 'duplicate_file' | 'invalid';
  errorReason?: string;
  existingItem?: WarehouseMasterItem;
}

export type FundingChannel = 'LACI_KASIR' | 'PUSAT_TRANSFER' | 'SHOPEE';
export type ExpenseGroup = 'OPEX' | 'WAREHOUSE_PURCHASE' | 'FIXED_COST';

export interface UnifiedExpenseRow {
  id: string;
  store_id: string;
  expense_date: string;
  category: string;
  custom_category?: string | null;
  employee_name?: string | null;
  amount: number;
  description: string;
  funding_source: 'cash_drawer' | 'owner_transfer' | string;
  funding_channel?: FundingChannel | string;
  expense_group?: ExpenseGroup | string;
  opex_category?: string | null;
  vendor_name?: string | null;
  is_central_warehouse?: boolean;
  fixed_template_id?: string | null;
  period_month?: string | null;
  warehouse_tx_id?: string | null;
  status?: 'ACTIVE' | 'VOIDED' | string;
  void_reason?: string | null;
  voided_by_name?: string | null;
  voided_at?: string | null;
  receipt_photo_url?: string | null;
  recorded_by_user_id?: string | null;
  recorded_by_name?: string | null;
  created_at?: string;
}

export interface FixedExpenseTemplateRow {
  id: string;
  store_id: string;
  name: string;
  opex_category: string;
  amount: number;
  notes?: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export type PnlLineKey =
  | 'revenue'
  | 'cogs'
  | 'opex_salary'
  | 'opex_rent'
  | 'opex_utilities'
  | 'opex_maintenance_other'
  | 'opex_depreciation'
  | 'bank_interest'
  | 'tax';

export type PnlTaxMode = 'none' | 'pct_revenue' | 'pct_ebt' | 'manual';

export interface MonthlyPnlOverrideRow {
  id: string;
  store_id: string | null;
  scope_key: string;
  period_month: string;
  line_key: PnlLineKey | string;
  override_amount: number | null;
  tax_mode?: PnlTaxMode | null;
  tax_rate?: number | null;
  note?: string | null;
  is_active?: boolean;
  updated_by?: string | null;
  updated_by_name?: string | null;
  updated_at?: string;
}

export const OPEX_QUICK_CHIPS = [
  { label: 'Token Listrik', dbCategory: 'electricity' as const, iconKey: 'zap' as const },
  { label: 'Gas LPG', dbCategory: 'gas' as const, iconKey: 'flame' as const },
  { label: 'Air / Galon', dbCategory: 'other' as const, iconKey: 'droplets' as const },
  { label: 'WiFi / Internet', dbCategory: 'other' as const, iconKey: 'wifi' as const },
  { label: 'Iuran Sampah / Keamanan', dbCategory: 'other' as const, iconKey: 'shield' as const },
  { label: 'Servis / Perawatan', dbCategory: 'maintenance' as const, iconKey: 'wrench' as const },
  { label: 'Total Gaji Cabang', dbCategory: 'other' as const, iconKey: 'users' as const },
  { label: 'Belanja Darurat', dbCategory: 'other' as const, iconKey: 'shopping' as const },
  { label: 'Lainnya', dbCategory: 'other' as const, iconKey: 'more' as const },
] as const;

export const WAREHOUSE_PURCHASE_VENDORS = [
  'Shopee',
  'Tokopedia',
  'Supplier Offline',
  'Lainnya',
] as const;

export const WAREHOUSE_EDIT_WINDOW_DAYS = 7;

export const WAREHOUSE_STATUS_META: Record<
  WarehouseTxStatus,
  { label: string; colorClass: string }
> = {
  ACTIVE: {
    label: 'Aktif',
    colorClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  },
  SHIPPED: {
    label: 'Dikirim (SHIPPED)',
    colorClass: 'bg-amber-100 text-amber-950 border-amber-300',
  },
  RECEIVED: {
    label: 'Diterima (RECEIVED)',
    colorClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  },
  VOIDED: {
    label: 'VOIDED',
    colorClass: 'bg-rose-100 text-rose-900 border-rose-300',
  },
};

export const WAREHOUSE_AUDIT_ACTION_META: Record<
  string,
  { label: string; colorClass: string }
> = {
  CREATE_ITEM: { label: 'Tambah Master Barang', colorClass: 'bg-blue-100 text-blue-900 border-blue-300' },
  UPDATE_ITEM: { label: 'Edit Master Barang', colorClass: 'bg-indigo-100 text-indigo-900 border-indigo-300' },
  IMPORT_ITEM: { label: 'Import Master Barang', colorClass: 'bg-cyan-100 text-cyan-900 border-cyan-300' },
  STOCK_IN: { label: 'Barang Masuk', colorClass: 'bg-emerald-100 text-emerald-900 border-emerald-300' },
  STOCK_OUT: { label: 'Kirim ke Cabang', colorClass: 'bg-sky-100 text-sky-900 border-sky-300' },
  ADJUST: { label: 'Penyesuaian Stok', colorClass: 'bg-purple-100 text-purple-900 border-purple-300' },
  VOID: { label: 'Void Transaksi Stok', colorClass: 'bg-rose-100 text-rose-900 border-rose-300' },
  VOID_EXPENSE: { label: 'Void Pengeluaran', colorClass: 'bg-rose-100 text-rose-900 border-rose-300' },
  GENERATE_FIXED_COST: { label: 'Generate Biaya Tetap', colorClass: 'bg-violet-100 text-violet-900 border-violet-300' },
  EDIT_LIMITED: { label: 'Edit Terbatas (Owner)', colorClass: 'bg-amber-100 text-amber-950 border-amber-300' },
  CONFIRM_RECEIVED: { label: 'Konfirmasi Diterima', colorClass: 'bg-teal-100 text-teal-900 border-teal-300' },
};

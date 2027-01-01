import {
  computeEstimatedSessionWIB,
  formatDateTimeWIB,
  formatStoreHours,
} from '@/utils/estimatedSession';

export type AppRole =
  | 'owner'
  | 'kepala_cabang'
  | 'manager'
  | 'kasir'
  | 'operator'
  | 'setrika'
  | 'delivery';

export type ManagedEmployeeRole = 'owner' | 'kepala_cabang' | 'kasir' | 'setrika' | 'delivery';

export type ExpenseFundingSource = 'cash_drawer' | 'owner_transfer';

export type ExpenseCategory88 = 'detergent' | 'plastic' | 'gas' | 'electricity' | 'kasbon' | 'other';

export interface ExpenseRecord88 {
  id: string;
  store_id: string;
  expense_date: string; // YYYY-MM-DD
  category: ExpenseCategory88 | string;
  custom_category?: string | null;
  employee_name?: string | null;
  amount: number;
  description: string;
  funding_source: ExpenseFundingSource;
  receipt_photo_url?: string | null;
  recorded_by_user_id?: string | null;
  recorded_by_name?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface ManagerAuditLogEntry {
  id: string;
  actor_name: string;
  actor_role: string;
  action:
    | 'adjust_mismatch'
    | 'approve_revision'
    | 'reject_revision'
    | 'cancel_order'
    | 'reassign_ironing';
  action_label: string;
  reason: string;
  detail?: string;
  created_at: string;
}

export interface IroningProductivityLog88 {
  id: string;
  order_id: string;
  order_code: string;
  store_id: string;
  customer_name: string;
  staff_id: string;
  staff_name: string;
  started_at: string;
  completed_at: string;
  duration_minutes: number;
  paket_4kg_count: number;
  paket_7kg_count: number;
  satuan_pcs_count: number;
  non_clothing_pcs_count?: number | null;
  kiloan_lain_kg: number;
  total_kg: number; // Estimated total kg = (paket_4kg_count * 4) + (paket_7kg_count * 7) + kiloan_lain_kg
  total_pcs: number; // Alias of satuan_pcs_count
  items_summary?: string | null;
  created_at: string;
}

export interface WarehouseTransaction88 {
  id: string;
  tx_type: 'in' | 'out';
  tx_date: string; // YYYY-MM-DD
  item_name: string;
  category_unit: string;
  quantity: number;
  supplier_or_source?: string | null;
  target_store_id?: string | null;
  target_role?: string | null;
  target_user_id?: string | null;
  target_user_name?: string | null;
  receiver_name?: string | null;
  status?: string | null;
  received_by_user_id?: string | null;
  received_by_role?: string | null;
  received_by_name?: string | null;
  received_at?: string | null;
  received_note?: string | null;
  receive_notes?: string | null;
  notes?: string | null;
  recorded_by_name: string;
  created_at: string;
}

export interface WarehouseStockSummary88 {
  item_name: string;
  category_unit: string;
  total_in: number;
  total_out: number;
  remaining_stock: number;
  is_low_stock: boolean;
}

export interface MonthlyFinancialRow88 {
  store_id: string;
  month_key: string; // YYYY-MM
  month_label: string; // e.g., "Des 2026"
  cash_revenue: number;
  edc_revenue: number;
  qris_revenue: number;
  transfer_revenue: number;
  total_revenue: number;
  exp_detergent: number;
  exp_plastic: number;
  exp_gas: number;
  exp_electricity: number;
  exp_other: number;
  exp_cash_drawer: number;
  exp_owner_transfer: number;
  total_expenses: number;
  net_cash_flow: number;
}

export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  detergent: 'Deterjen',
  plastic: 'Plastik',
  gas: 'Gas',
  electricity: 'Listrik',
  kasbon: 'Kasbon',
  promo: 'Promo',
  maintenance: 'Perawatan',
  other: 'Lainnya',
};

export function getExpenseCategoryDisplay(
  exp: Pick<ExpenseRecord88, 'category' | 'custom_category' | 'employee_name'>
): string {
  if (exp.category === 'kasbon') {
    return exp.employee_name?.trim() ? `Kasbon (${exp.employee_name.trim()})` : 'Kasbon';
  }
  if (exp.category === 'other' && exp.custom_category?.trim()) {
    return `Lainnya: ${exp.custom_category.trim()}`;
  }
  return EXPENSE_CATEGORY_LABELS[exp.category] || exp.category;
}

export const EXPENSE_FUNDING_LABELS: Record<ExpenseFundingSource, string> = {
  cash_drawer: 'Laci Kasir',
  owner_transfer: 'Transfer / Dana Owner',
};

export const DEFAULT_RECEIPT_TERMS =
  '1. Berat & rincian item pada catatan sistem aplikasi saat serah terima adalah acuan akhir.\n' +
  '2. Cek saku! Barang tertinggal bukan tanggung jawab kami.\n' +
  '3. Bahan khusus/luntur/robek wajib info kasir di awal.\n' +
  '4. Bayar lunas di muka. Promo tidak dapat diuangkan/digabung.\n' +
  '5. Ambil cucian wajib tunjukkan nota fisik atau WA.\n' +
  '6. Batas simpan maks. 30 hari; lewat batas bukan tanggung jawab kami.\n' +
  '7. Komplain maks. 1×24 jam (wajib nota & foto/video).\n' +
  '8. Noda membandel tidak dijamin hilang 100%.';

export const COMPACT_RECEIPT_TERMS_3_POINTS = [
  '1. Cek saku & info bahan luntur/robek di awal.',
  '2. Simpan maks 30 hari; komplain maks 1x24 jam (nota+foto/vid).',
  '3. Ambil wajib tunjukkan nota/WA.',
];

export const SELF_SERVICE_TERMS_3_POINTS = [
  '1. Koin/produk yang sudah dibeli tidak dapat dikembalikan.',
  '2. Kendala mesin wajib lapor kasir saat itu juga.',
  '3. Pastikan saku kosong & tidak mencampur pakaian luntur.',
];

export interface WAStoreMeta88 {
  name: string;
  address?: string | null;
  phone?: string | null;
  open_hour?: string | null;
  close_hour?: string | null;
  instagram_handle?: string | null;
  google_review_url?: string | null;
  cashier_name?: string | null;
}

export type BranchCode = 'PKY' | 'CMN' | 'PTR' | 'STM';

export type ProductionStatus =
  | 'in_queue'
  | 'washer'
  | 'dryer_done'
  | 'ironing'
  | 'ready_for_pickup'
  | 'out_for_delivery'
  | 'completed'
  | 'held_mismatch'
  | 'cancelled';

export type PaymentMethod88 = 'cash' | 'qris' | 'edc' | 'transfer' | (string & {});

export interface PaymentMethodOption88 {
  id: string;
  label: string;
  is_active: boolean;
  is_cash?: boolean;
  ledger_bucket: 'cash' | 'qris' | 'edc' | 'transfer';
}

export interface OrderFormConfig88 {
  perfumes: string[];
  condition_presets: string[];
  payment_methods: PaymentMethodOption88[];
}

export type DiscountType = 'percent' | 'fixed';

export interface RevisionRequest {
  type: 'cancel' | 'weight_revision';
  reason: string;
  proposed_weight_kg?: number;
  proposed_total?: number;
  requested_by: string;
  requested_at: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by?: string;
  reviewed_at?: string;
  review_note?: string;
}

export interface OrderRefund88 {
  id: string;
  order_id: string;
  order_code: string;
  store_id: string;
  customer_name: string;
  original_paid_amount: number;
  refund_amount: number;
  original_payment_method?: string | null;
  refund_method: PaymentMethod88 | string;
  ledger_bucket: 'cash' | 'qris' | 'edc' | 'transfer';
  reason: string;
  executed_by_user_id?: string | null;
  executed_by_name: string;
  refunded_at: string;
  created_at?: string;
}

export interface PaymentEvent88 {
  id: string;
  order_id: string;
  order_code: string;
  store_id: string;
  customer_name: string;
  amount: number;
  method: PaymentMethod88;
  kind: 'full' | 'dp' | 'settlement';
  paid_at: string;
  cashier_name: string;
}

export interface ShiftClosingReport88 {
  id: string;
  store_id: string;
  branch_code: BranchCode;
  branch_name: string;
  cashier_name: string;
  clock_in_at: string;
  closed_at: string;
  opening_cash?: number;
  cash_sales?: number;
  cash_drawer_expenses?: number;
  kasbon_cash_drawer?: number;
  kasbon_void_returns?: number;
  cash_refunds?: number;
  non_cash_refunds?: number;
  cash_expected: number;
  cash_counted: number;
  cash_diff: number;
  edc_total: number;
  qris_total: number;
  transfer_total: number;
  grand_total: number;
  unpaid_receivables: number;
  notes?: string;
  envelope_photo_url?: string | null;
  created_at?: string;
}

export type ServiceCategoryGroup88 =
  | 'Kiloan'
  | 'Satuan'
  | 'Self-Service'
  | 'Delivery'
  | 'Ritel'
  | (string & {});

export const SERVICE_CATEGORY_GROUPS: string[] = [
  'Kiloan',
  'Express',
  'Satuan',
  'Satuan Express',
  'Dry Clean',
  'Bedcover',
  'Hordeng',
  'Sepatu',
  'Tas',
  'Self Service',
  'Minuman',
];

export interface ServiceCategory88 {
  id: string;
  name: string;
  is_product: boolean;
  skip_production?: boolean;
  sort_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export type IroningGroup88 = 'paket_4kg' | 'paket_7kg' | 'satuan' | 'kiloan_lain' | 'none';

export interface OrderItem88 {
  id?: string;
  order_id?: string;
  store_id?: string;
  service_name: string;
  service_price: number;
  quantity: number;
  line_total: number;
  estimated_completion?: string;
  service_type: 'unit' | 'kilo' | 'combined';
  weight_kg?: number | null;
  unit_items?: unknown;
  category?: string;
  item_type?: 'service' | 'product';
  service_category_group?: ServiceCategoryGroup88 | null;
  count_ironing?: boolean | null;
  ironing_group?: IroningGroup88 | null;
  package_weight_kg?: number | null;
  skip_production?: boolean | null;
  skip_washer?: boolean | null;
  skip_iron?: boolean | null;
  is_addon?: boolean | null;
  kasir_does_ironing?: boolean | null;
}

export interface LaundryOrder88 {
  id: string;
  order_code?: string;
  branch_code?: BranchCode | string;
  store_id: string;
  customer_id?: string | null;
  customer_name: string;
  customer_phone: string;
  customer_address?: string | null;
  subtotal: number;
  tax_amount: number;
  discount_type?: DiscountType;
  discount_value?: number;
  discount_amount?: number;
  points_redeemed?: number;
  points_earned?: number;
  total_amount: number;
  execution_status: ProductionStatus | string;
  payment_status: 'pending' | 'down_payment' | 'completed' | 'refunded' | string;
  payment_method?: PaymentMethod88 | string | null;
  payment_amount?: number | null;
  cash_received?: number | null;
  change_amount?: number | null;
  total_qty_pcs?: number | null;
  reprint_count?: number | null;
  payment_notes?: string | null;
  execution_notes?: string | null;
  perfume?: string | null;
  initial_condition_notes?: string | null;
  washer_pcs?: number | null;
  dryer_pcs?: number | null;
  ironing_pcs?: number | null;
  ironing_staff_id?: string | null;
  ironing_staff_name?: string | null;
  ironing_started_at?: string | null;
  ironing_completed_at?: string | null;
  ironing_snapshot_paket_4kg?: number | null;
  ironing_snapshot_paket_7kg?: number | null;
  ironing_snapshot_kiloan_lain_kg?: number | null;
  ironing_snapshot_kg?: number | null;
  ironing_snapshot_pcs?: number | null;
  ironing_snapshot_non_clothing_pcs?: number | null;
  mismatch_stage?: 'dryer' | 'ironing' | null;
  mismatch_note?: string | null;
  wa_washed_sent?: boolean;
  wa_ironing_sent?: boolean;
  ironing_wa_sent_at?: string | null;
  wa_ready_sent?: boolean;
  rack_location?: string | null;
  rack_stored_at?: string | null;
  is_delivery?: boolean;
  delivery_assigned_to?: string | null;
  revision_request?: RevisionRequest | null;
  manager_audit_logs?: ManagerAuditLogEntry[];
  refund_amount?: number | null;
  refund_method?: string | null;
  refunded_at?: string | null;
  cancelled_at?: string | null;
  cancelled_by_name?: string | null;
  cancel_reason?: string | null;
  is_instant_order?: boolean | null;
  completed_at?: string | null;
  skip_washer?: boolean | null;
  skip_iron?: boolean | null;
  kasir_does_ironing?: boolean | null;
  is_non_ironing_setrika?: boolean | null;
  order_date?: string;
  estimated_completion?: string | null;
  created_at: string;
  updated_at?: string;
  order_items: OrderItem88[];
}

export const BRANCH_DEFINITIONS: Array<{
  id: string;
  code: BranchCode;
  shortName: string;
  name: string;
  address: string;
  phone: string;
}> = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    code: 'PKY',
    shortName: 'Pekayon',
    name: 'Laundry Pro 88 - Pekayon',
    address: 'Jl. Raya Pekayon No. 88, Bekasi Selatan',
    phone: '081288010001',
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    code: 'CMN',
    shortName: 'Caman',
    name: 'Laundry Pro 88 - Caman',
    address: 'Jl. Caman Raya No. 88, Jatibening, Bekasi',
    phone: '081288010002',
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    code: 'PTR',
    shortName: 'Patriot',
    name: 'Laundry Pro 88 - Patriot',
    address: 'Jl. Patriot Raya No. 88, Bekasi Barat',
    phone: '081288010003',
  },
  {
    id: '20000000-0000-4000-8000-000000000004',
    code: 'STM',
    shortName: 'Setia Mekar',
    name: 'Laundry Pro 88 - Setia Mekar',
    address: 'Jl. Raya Setia Mekar No. 88, Tambun Selatan',
    phone: '081288010004',
  },
];

export const PERFUME_OPTIONS = [
  'Sakura Blossom',
  'Ocean Fresh',
  'Lavender Calming',
  'Snappy Clean',
  'Downy Mystique',
  'Tanpa Parfum',
] as const;

export const CONDITION_PRESETS = [
  'Ada Noda Membandel',
  'Rawan Luntur',
  'Ada Bagian Robek/Bolong',
  'Kancing/Resleting Longgar',
  'Pakaian Putih Dipisah',
] as const;

export const DEFAULT_PAYMENT_METHOD_OPTIONS: PaymentMethodOption88[] = [
  { id: 'cash', label: 'Cash', is_active: true, is_cash: true, ledger_bucket: 'cash' },
  { id: 'qris', label: 'QRIS', is_active: true, ledger_bucket: 'qris' },
  { id: 'edc', label: 'EDC', is_active: true, ledger_bucket: 'edc' },
  { id: 'transfer', label: 'Transfer', is_active: true, ledger_bucket: 'transfer' },
];

export const DEFAULT_ORDER_FORM_CONFIG: OrderFormConfig88 = {
  perfumes: [...PERFUME_OPTIONS],
  condition_presets: [...CONDITION_PRESETS],
  payment_methods: DEFAULT_PAYMENT_METHOD_OPTIONS.map((m) => ({ ...m })),
};

export function normalizeOrderFormConfig(raw?: Partial<OrderFormConfig88> | null): OrderFormConfig88 {
  const perfumes =
    Array.isArray(raw?.perfumes) && raw!.perfumes.length > 0
      ? raw!.perfumes.map((s) => String(s).trim()).filter(Boolean)
      : [...DEFAULT_ORDER_FORM_CONFIG.perfumes];

  const condition_presets =
    Array.isArray(raw?.condition_presets) && raw!.condition_presets.length > 0
      ? raw!.condition_presets.map((s) => String(s).trim()).filter(Boolean)
      : [...DEFAULT_ORDER_FORM_CONFIG.condition_presets];

  const payment_methods =
    Array.isArray(raw?.payment_methods) && raw!.payment_methods.length > 0
      ? raw!.payment_methods
          .filter((m) => m && m.id && m.label)
          .map((m) => ({
            id: String(m.id).trim(),
            label: String(m.label).trim(),
            is_active: m.is_active !== false,
            is_cash: Boolean(m.is_cash || m.id === 'cash'),
            ledger_bucket: (['cash', 'qris', 'edc', 'transfer'].includes(m.ledger_bucket)
              ? m.ledger_bucket
              : m.id === 'cash'
                ? 'cash'
                : m.id === 'qris'
                  ? 'qris'
                  : m.id === 'edc'
                    ? 'edc'
                    : 'transfer') as 'cash' | 'qris' | 'edc' | 'transfer',
          }))
      : DEFAULT_PAYMENT_METHOD_OPTIONS.map((m) => ({ ...m }));

  return { perfumes, condition_presets, payment_methods };
}

export const RACK_LOCATION_OPTIONS = [
  'Rak Bawah A1',
  'Rak Bawah A2',
  'Rak Bawah A3',
  'Rak Bawah B1',
  'Rak Bawah B2',
  'Rak Bawah B3',
  'Rak Bawah C1',
  'Rak Bawah C2',
  'Rak Bawah C3',
] as const;

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: 'Owner',
  kepala_cabang: 'Manager',
  manager: 'Manager',
  kasir: 'Kasir',
  operator: 'Setrika',
  setrika: 'Setrika',
  delivery: 'Delivery',
};

export const ROLE_DESCRIPTIONS: Record<AppRole, string> = {
  owner: 'Akses penuh 4 cabang, laporan keuangan 5 tahun, kinerja setrika, pengaturan toko, gudang & karyawan',
  kepala_cabang: 'Pantau operasional cabang, kinerja setrika (volume), layanan, gudang, eksekusi selisih/approval & pembatalan',
  manager: 'Pantau operasional cabang, kinerja setrika (volume), layanan, gudang, eksekusi selisih/approval & pembatalan',
  kasir: 'Input order, terima bayar, catat pengeluaran, Washer/Dryer & pengambilan',
  operator: 'Antrean setrika cabang sendiri (HP), mulai/selesai setrika & capaian kg/pcs pribadi',
  setrika: 'Antrean setrika cabang sendiri (HP), mulai/selesai setrika & capaian kg/pcs pribadi',
  delivery: 'Antar paket ke pelanggan & pelunasan di tempat',
};

export function isOwnerRole(appRole?: AppRole | string | null): boolean {
  return appRole === 'owner';
}

export function isBranchManagerRole(appRole?: AppRole | string | null): boolean {
  return appRole === 'kepala_cabang' || appRole === 'manager';
}

export function isAdminOrManagerRole(appRole?: AppRole | string | null): boolean {
  return appRole === 'owner' || appRole === 'kepala_cabang' || appRole === 'manager';
}

/**
 * Consistent color coding per SOP:
 * - Biru: Antrean / Proses Washer / Keranjang Bersih (Dryer)
 * - Ungu / Oranye: Proses Setrika (Ungu) / Sedang Diantar (Oranye)
 * - Hijau: Selesai (Di Rak) / Diambil / Lunas
 * - Merah: Tertahan (Selisih Potong) / Overdue
 */
export const STATUS_META: Record<
  string,
  { label: string; colorClass: string; stepIndex: number }
> = {
  in_queue: {
    label: 'Antrean',
    colorClass: 'bg-blue-50 text-blue-800 border-blue-300',
    stepIndex: 0,
  },
  washer: {
    label: 'Proses Washer',
    colorClass: 'bg-blue-100 text-blue-900 border-blue-400',
    stepIndex: 1,
  },
  dryer_done: {
    label: 'Keranjang Bersih',
    colorClass: 'bg-sky-100 text-sky-900 border-sky-400',
    stepIndex: 2,
  },
  ironing: {
    label: 'Proses Setrika',
    colorClass: 'bg-purple-100 text-purple-900 border-purple-400',
    stepIndex: 3,
  },
  ready_for_pickup: {
    label: 'Selesai (Di Rak)',
    colorClass: 'bg-emerald-100 text-emerald-900 border-emerald-400',
    stepIndex: 4,
  },
  out_for_delivery: {
    label: 'Sedang Diantar',
    colorClass: 'bg-orange-100 text-orange-900 border-orange-400',
    stepIndex: 4,
  },
  completed: {
    label: 'Diambil / Selesai Penuh',
    colorClass: 'bg-green-600 text-white border-green-700',
    stepIndex: 5,
  },
  held_mismatch: {
    label: 'Tertahan (Selisih Potong)',
    colorClass: 'bg-red-100 text-red-900 border-red-500',
    stepIndex: -1,
  },
  cancelled: {
    label: 'Dibatalkan',
    colorClass: 'bg-zinc-200 text-zinc-700 border-zinc-300',
    stepIndex: -2,
  },
};

export function getBranchCodeByStore(storeId?: string | null, storeName?: string | null): BranchCode {
  const byId = BRANCH_DEFINITIONS.find((b) => b.id === storeId);
  if (byId) return byId.code;
  const lower = (storeName || '').toLowerCase();
  if (lower.includes('caman')) return 'CMN';
  if (lower.includes('patriot')) return 'PTR';
  if (lower.includes('setia') || lower.includes('mekar')) return 'STM';
  return 'PKY';
}

export function getBranchNameById(storeId?: string | null): string {
  return BRANCH_DEFINITIONS.find((b) => b.id === storeId)?.name || 'Laundry Pro 88';
}

export function getBranchShortNameById(storeId?: string | null): string {
  return BRANCH_DEFINITIONS.find((b) => b.id === storeId)?.shortName || 'Cabang';
}

export function getLast4Phone(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '----';
  return digits.slice(-4).padStart(4, '0');
}

export function getOrderDisplayCode(order: Pick<LaundryOrder88, 'id' | 'order_code' | 'store_id'>): string {
  if (order.order_code) return order.order_code;
  const code = getBranchCodeByStore(order.store_id);
  return `${code}-${order.id.slice(-3).toUpperCase()}`;
}

export function getOrderFinalPcs(order: Pick<LaundryOrder88, 'ironing_pcs' | 'dryer_pcs' | 'washer_pcs'>): number | null {
  if (order.ironing_pcs != null) return order.ironing_pcs;
  if (order.dryer_pcs != null) return order.dryer_pcs;
  if (order.washer_pcs != null) return order.washer_pcs;
  return null;
}

export function getRemainingBalance(order: Pick<LaundryOrder88, 'total_amount' | 'payment_status' | 'payment_amount'>): number {
  if (order.payment_status === 'completed') return 0;
  const paid = order.payment_status === 'down_payment' ? Number(order.payment_amount || 0) : 0;
  return Math.max(0, Number(order.total_amount || 0) - paid);
}

export function formatRp(amount: number): string {
  return `Rp ${Math.round(amount || 0).toLocaleString('id-ID')}`;
}

export function formatPaymentMethodLabel(method?: string | null): string {
  switch ((method || '').toLowerCase()) {
    case 'cash':
      return 'Cash';
    case 'qris':
      return 'QRIS';
    case 'edc':
      return 'EDC';
    case 'transfer':
      return 'Transfer';
    default:
      return method ? method.toUpperCase() : '-';
  }
}

export function formatPaymentStatusLabel(status?: string | null): string {
  switch (status) {
    case 'completed':
      return 'LUNAS';
    case 'down_payment':
      return 'DP (Belum Lunas)';
    case 'pending':
      return 'Belum Bayar';
    case 'refunded':
      return 'Refund';
    default:
      return status || '-';
  }
}

export function formatDateTimeID(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTodayDateID(): string {
  return new Date().toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatTimeID(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

export function isSameLocalDay(iso?: string | null, reference = new Date()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === reference.getFullYear() &&
    d.getMonth() === reference.getMonth() &&
    d.getDate() === reference.getDate()
  );
}

export function normalizeWhatsAppPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  return `62${digits}`;
}

export function buildWhatsAppUrl(phone: string, message: string): string {
  const cleanPhone = normalizeWhatsAppPhone(phone);
  return `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(message)}`;
}

function resolveWAStoreMeta(storeOrName: string | WAStoreMeta88): Required<
  Pick<WAStoreMeta88, 'name' | 'open_hour' | 'close_hour' | 'instagram_handle'>
> &
  Pick<WAStoreMeta88, 'address' | 'phone' | 'google_review_url' | 'cashier_name'> {
  if (typeof storeOrName === 'string') {
    const matched = BRANCH_DEFINITIONS.find(
      (b) =>
        b.name.toLowerCase() === storeOrName.trim().toLowerCase() ||
        storeOrName.toLowerCase().includes(b.shortName.toLowerCase())
    );
    return {
      name: storeOrName || 'Laundry Pro 88',
      address: matched?.address || null,
      phone: matched?.phone || null,
      open_hour: '07:00',
      close_hour: '21:00',
      instagram_handle: '@laundrypro88',
      google_review_url: null,
      cashier_name: null,
    };
  }
  return {
    name: storeOrName.name || 'Laundry Pro 88',
    address: storeOrName.address ?? null,
    phone: storeOrName.phone ?? null,
    open_hour: storeOrName.open_hour || '07:00',
    close_hour: storeOrName.close_hour || '21:00',
    instagram_handle: storeOrName.instagram_handle || '@laundrypro88',
    google_review_url: storeOrName.google_review_url?.trim() || null,
    cashier_name: storeOrName.cashier_name ?? null,
  };
}

function extractShortBranchName(storeName: string): string {
  const clean = storeName.replace(/^Laundry Pro 88\s*[-–]\s*/i, '').trim();
  return clean || storeName || 'Outlet';
}

function resolveOrderCashBreakdown(order: LaundryOrder88): {
  paidAmount: number;
  hasCashDetails: boolean;
  cashReceived: number;
  changeAmount: number;
} {
  const paidAmount =
    order.payment_status === 'completed'
      ? Number(order.total_amount || 0)
      : order.payment_status === 'down_payment'
        ? Number(order.payment_amount || 0)
        : 0;
  const isCash = String(order.payment_method || '').toLowerCase() === 'cash';
  const rawCash = order.cash_received != null ? Number(order.cash_received) : null;
  const hasCashDetails = isCash && rawCash !== null && Number.isFinite(rawCash) && rawCash > 0;
  const cashReceived = hasCashDetails ? rawCash : 0;
  const changeAmount = hasCashDetails
    ? order.change_amount != null && Number.isFinite(Number(order.change_amount))
      ? Math.max(0, Number(order.change_amount))
      : Math.max(0, cashReceived - paidAmount)
    : 0;
  return { paidAmount, hasCashDetails, cashReceived, changeAmount };
}

function isOrderPureNonClothingWA(order: LaundryOrder88): boolean {
  if (order.is_non_ironing_setrika) return true;
  const items = (order.order_items || []).filter(
    (i) => !i.is_addon && !i.skip_iron && !i.skip_production && !(i.skip_washer && i.skip_iron)
  );
  if (items.length === 0) return false;
  return items.every(
    (i) =>
      i.count_ironing === false ||
      i.ironing_group === 'none' ||
      /\b(sepatu|shoes|sandal|tas|bag)\b/i.test(i.service_name || '')
  );
}

function isOrderPureDryCleanWA(order: LaundryOrder88): boolean {
  const items = (order.order_items || []).filter(
    (i) => !i.is_addon && !i.skip_production && !(i.skip_washer && i.skip_iron)
  );
  if (items.length === 0) return false;
  return items.every((i) => {
    const hay = `${i.service_name || ''} ${i.service_category_group || ''}`.toLowerCase();
    return i.category === 'dry' || hay.includes('dry clean');
  });
}

export function buildOrderCreatedWAMessage(
  order: LaundryOrder88,
  storeOrName: string | WAStoreMeta88
): string {
  const store = resolveWAStoreMeta(storeOrName);
  const shortBranch = extractShortBranchName(store.name);
  const code = getOrderDisplayCode(order);
  const last4 = getLast4Phone(order.customer_phone);
  const remaining = getRemainingBalance(order);
  const { paidAmount, hasCashDetails, cashReceived, changeAmount } = resolveOrderCashBreakdown(order);
  const hoursStr = formatStoreHours(store.open_hour, store.close_hour, '–');
  const entryStr = formatDateTimeWIB(order.order_date || order.created_at);
  const cashierSuffix = store.cashier_name ? ` | Kasir: ${store.cashier_name}` : '';

  const itemsLines = (order.order_items || [])
    .map((item) => {
      const qtyStr =
        item.service_type === 'kilo' && item.weight_kg
          ? `${item.weight_kg} kg`
          : `${item.quantity}x`;
      return `• ${item.service_name} (${qtyStr}) — ${formatRp(item.line_total)}`;
    })
    .join('\n');

  const statusBayarBadge =
    order.payment_status === 'completed'
      ? `✅ LUNAS (${formatPaymentMethodLabel(order.payment_method)})`
      : order.payment_status === 'down_payment'
        ? `⏳ BELUM LUNAS (DP)`
        : `⏳ BELUM LUNAS`;

  const discountLine =
    order.discount_amount && order.discount_amount > 0
      ? `Diskon: -${formatRp(order.discount_amount)}${
          order.discount_type === 'percent' && order.discount_value ? ` (${order.discount_value}%)` : ''
        }\n`
      : '';

  const cashLines = hasCashDetails
    ? `Uang Diterima (Cash): ${formatRp(cashReceived)}\nKembalian: ${formatRp(changeAmount)}\n`
    : '';

  const unpaidLines =
    remaining > 0
      ? (order.payment_status === 'down_payment' && paidAmount > 0
          ? `DP Dibayar (${formatPaymentMethodLabel(order.payment_method)}): ${formatRp(paidAmount)}\n`
          : '') + `*💰 SISA TAGIHAN: ${formatRp(remaining)}*\n`
      : '';

  const branchHeaderLines =
    (store.address ? `📍 ${store.address}\n` : '') +
    `📞 WA: ${store.phone || '-'} | 🕒 ${hoursStr}\n`;

  // Template B — Self Service / Minuman (Instan)
  if (order.is_instant_order) {
    return (
      `Halo Kak *${order.customer_name}*! 😊\n` +
      `Terima kasih telah berkunjung ke *Laundry Pro 88*. Berikut nota digital transaksi Anda:\n\n` +
      `🧾 *NOTA DIGITAL — SELF SERVICE*\n` +
      `Outlet: *Laundry Pro 88 (${shortBranch})*\n` +
      `${branchHeaderLines}\n` +
      `📌 Kode Order: *${code}*\n` +
      `📅 Masuk: ${entryStr}${cashierSuffix}\n` +
      `✨ Status Order: *SELESAI (Transaksi Instan)*\n\n` +
      `👤 Pelanggan: *Kak ${order.customer_name}* (••${last4})\n` +
      `💳 Status Bayar: *${statusBayarBadge}*\n` +
      `--------------------------------\n` +
      `🧺 *Rincian Pesanan:*\n` +
      `${itemsLines}\n` +
      `--------------------------------\n` +
      `Subtotal: ${formatRp(order.subtotal)}\n` +
      discountLine +
      `*Total Akhir: ${formatRp(order.total_amount)}*\n` +
      cashLines +
      unpaidLines +
      `\n📋 *Syarat & Ketentuan Self Service:*\n` +
      `${SELF_SERVICE_TERMS_3_POINTS.join('\n')}\n\n` +
      `Terima kasih banyak atas kunjungannya, Kak ${order.customer_name}! Sampai jumpa kembali 🙏💙\n` +
      `📸 IG: ${store.instagram_handle}`
    );
  }

  // Template A — Nota Digital Reguler
  const estSession = computeEstimatedSessionWIB({
    orderDate: order.order_date || order.created_at,
    estimatedCompletion: order.estimated_completion,
    closeHour: store.close_hour,
    isInstantOrder: false,
  });

  const perfumeLine =
    order.perfume && order.perfume.trim() && order.perfume.trim().toLowerCase() !== 'tanpa parfum'
      ? `🌸 Parfum: ${order.perfume.trim()}\n`
      : '';

  return (
    `Halo Kak *${order.customer_name}*! 😊\n` +
    `Terima kasih sudah mempercayakan cuciannya kepada *Laundry Pro 88*. Berikut nota digital pesanan Anda:\n\n` +
    `🧾 *NOTA DIGITAL — LAUNDRY PRO 88 (${shortBranch.toUpperCase()})*\n` +
    `${branchHeaderLines}\n` +
    `📌 Kode Order: *${code}*\n` +
    `📅 Masuk: ${entryStr}${cashierSuffix}\n` +
    `✨ Estimasi Selesai: *${estSession.display}*\n\n` +
    `👤 Pelanggan: *Kak ${order.customer_name}* (••${last4})\n` +
    `💳 Status Bayar: *${statusBayarBadge}*\n` +
    `--------------------------------\n` +
    `🧺 *Rincian Pesanan:*\n` +
    `${itemsLines}\n` +
    `--------------------------------\n` +
    perfumeLine +
    `Subtotal: ${formatRp(order.subtotal)}\n` +
    discountLine +
    `*Total Akhir: ${formatRp(order.total_amount)}*\n` +
    cashLines +
    unpaidLines +
    `\n📋 *Syarat & Ketentuan:*\n` +
    `${DEFAULT_RECEIPT_TERMS}\n\n` +
    `Kami akan segera mengabarkan saat pesanan sudah siap diambil. Semoga hari Kak ${order.customer_name} menyenangkan! 🙏💙\n` +
    `📸 IG: ${store.instagram_handle}`
  );
}

function formatBranchTitleForWA(storeName: string): string {
  const clean = storeName.replace(/^Laundry Pro 88\s*[-–]\s*/i, '').trim();
  return clean ? `Laundry Pro 88 (${clean})` : 'Laundry Pro 88';
}

export function buildWashingWAMessage(
  order: LaundryOrder88,
  storeOrName: string | WAStoreMeta88
): string {
  const store = resolveWAStoreMeta(storeOrName);
  const code = getOrderDisplayCode(order);
  const title = formatBranchTitleForWA(store.name);
  const kasirIroning =
    Boolean(order.kasir_does_ironing) ||
    (order.order_items || []).some(
      (i) =>
        Boolean(i.kasir_does_ironing) ||
        String(i.service_name || '').trim().toUpperCase() === 'HORDENG + SETRIKA'
    );

  if (order.skip_iron && kasirIroning) {
    return (
      `Halo Kak *${order.customer_name}*! 👋\n` +
      `Kabar baik dari *${title}*, pesanan *${code}* saat ini sedang *diproses (dicuci dan disetrika)* dengan penuh perhatian. ✨\n\n` +
      `Kami akan segera memberi kabar kembali setelah pesanan selesai dikemas dan siap diambil. Terima kasih ya, Kak! 😊`
    );
  }

  if (order.skip_iron) {
    return (
      `Halo Kak *${order.customer_name}*! 👋\n` +
      `Kabar baik dari *${title}*, pesanan *${code}* saat ini sedang dalam tahap *pencucian & pengeringan* agar bersih dan wangi. ✨\n\n` +
      `Kami akan segera memberi kabar kembali setelah pesanan selesai dikemas dan siap diambil. Terima kasih ya, Kak! 😊`
    );
  }

  return (
    `Halo Kak *${order.customer_name}*! 👋\n` +
    `Kabar baik dari *${title}*, pesanan *${code}* saat ini sedang dalam tahap *pencucian* agar bersih dan segar. ✨\n\n` +
    `Kami akan segera memberi kabar kembali saat pesanan masuk ke tahap penyetrikaan. Terima kasih ya, Kak! 😊`
  );
}

// Template C — Update Proses (Setrika / Non-Pakaian Sepatu-Tas-Sandal / Dry Clean)
export function buildIroningWAMessage(
  order: LaundryOrder88,
  _storeOrName: string | WAStoreMeta88
): string {
  const code = getOrderDisplayCode(order);

  if (isOrderPureNonClothingWA(order)) {
    return (
      `Halo Kak *${order.customer_name}*! 👋\n` +
      `Kabar baik, pesanan *${code}* saat ini sedang dalam proses *perawatan & pembersihan* agar kembali bersih dan terawat saat tiba di tangan Kakak. ✨\n\n` +
      `Kami akan langsung memberi kabar begitu pesanan sudah dikemas dan siap diambil. Terima kasih sudah menunggu dengan sabar! 😊`
    );
  }

  if (isOrderPureDryCleanWA(order)) {
    return (
      `Halo Kak *${order.customer_name}*! 👋\n` +
      `Kabar baik, pesanan *${code}* saat ini sedang dalam proses *dry clean* dengan penanganan khusus agar tetap rapi dan terjaga. ✨\n\n` +
      `Kami akan langsung memberi kabar begitu pesanan sudah dikemas dan siap diambil. Terima kasih sudah menunggu dengan sabar! 😊`
    );
  }

  return (
    `Halo Kak *${order.customer_name}*! 👋\n` +
    `Kabar baik, pesanan *${code}* saat ini sedang dirapikan dalam tahap *penyetrikaan* agar wangi dan rapi saat tiba di tangan Kakak. ✨\n\n` +
    `Kami akan langsung memberi kabar begitu pesanan sudah dikemas dan siap diambil. Terima kasih sudah menunggu dengan sabar! 😊`
  );
}

// Template D — Siap Diambil (Hangat, TANPA lokasi rak, TANPA pcs, Google Review kondisional)
export function buildReadyPickupWAMessage(
  order: LaundryOrder88,
  storeOrName: string | WAStoreMeta88
): string {
  const store = resolveWAStoreMeta(storeOrName);
  const shortBranch = extractShortBranchName(store.name);
  const code = getOrderDisplayCode(order);
  const remaining = getRemainingBalance(order);
  const hoursStr = formatStoreHours(store.open_hour, store.close_hour, '–');
  const serviceNames = (order.order_items || [])
    .map((item) => item.service_name?.trim())
    .filter(Boolean);
  const serviceLine = serviceNames.length > 0 ? `🧺 Layanan: ${serviceNames.join(', ')}\n` : '';

  const kasirIroning =
    Boolean(order.kasir_does_ironing) ||
    (order.order_items || []).some(
      (i) =>
        Boolean(i.kasir_does_ironing) ||
        String(i.service_name || '').trim().toUpperCase() === 'HORDENG + SETRIKA'
    );

  let readyHeadline: string;
  if (order.skip_iron && kasirIroning) {
    readyHeadline = `Kabar gembira, pesanan Kakak di *Laundry Pro 88 (${shortBranch})* sudah selesai dicuci dan disetrika, dan *SIAP DIAMBIL*! ✨`;
  } else if (order.skip_iron) {
    readyHeadline = `Kabar gembira, cucian Kakak di *Laundry Pro 88 (${shortBranch})* sudah bersih, wangi, rapi, dan *SIAP DIAMBIL*! ✨`;
  } else if (isOrderPureNonClothingWA(order)) {
    readyHeadline = `Kabar gembira, pesanan Kakak di *Laundry Pro 88 (${shortBranch})* sudah bersih, terawat, dan *SIAP DIAMBIL*! ✨`;
  } else {
    readyHeadline = `Kabar gembira, cucian Kakak di *Laundry Pro 88 (${shortBranch})* sudah bersih, wangi, dan *SIAP DIAMBIL*! ✨`;
  }

  const paymentStatusBadge = remaining > 0 ? '⏳ BELUM LUNAS' : '✅ LUNAS';
  const remainingLine = remaining > 0 ? `*💰 SISA TAGIHAN: ${formatRp(remaining)}*\n` : '';
  const reviewBlock = store.google_review_url
    ? `\nJika Kak ${order.customer_name} puas dengan hasil layanan kami, kami sangat berterima kasih atas ulasan singkatnya di Google:\n⭐ ${store.google_review_url}\n`
    : '';

  return (
    `Halo Kak *${order.customer_name}*! 🎉\n` +
    `${readyHeadline}\n\n` +
    `📌 Kode Order: *${code}*\n` +
    `${serviceLine}` +
    `💳 Status Bayar: *${paymentStatusBadge}*\n` +
    `${remainingLine}\n` +
    `Silakan tunjukkan kode order ini kepada kasir saat pengambilan ya, Kak.\n` +
    `🕒 Jam Buka: Setiap hari, ${hoursStr}\n` +
    `${reviewBlock}\n` +
    `Sampai jumpa di outlet, Kak ${order.customer_name}! 🙏💙\n` +
    `📸 IG: ${store.instagram_handle}`
  );
}

export function buildOutForDeliveryWAMessage(
  order: LaundryOrder88,
  storeOrName: string | WAStoreMeta88,
  _driverName?: string
): string {
  const store = resolveWAStoreMeta(storeOrName);
  const shortBranch = extractShortBranchName(store.name);
  const code = getOrderDisplayCode(order);
  const remaining = getRemainingBalance(order);
  const billingLine =
    remaining > 0
      ? `\n*💰 SISA TAGIHAN: ${formatRp(remaining)}* (Cash / QRIS / EDC / Transfer).\n`
      : '\n';

  return (
    `Halo Kak *${order.customer_name}*! 🛵\n` +
    `Pesanan Kakak di *Laundry Pro 88 (${shortBranch})* dengan kode *${code}* saat ini *sedang dalam proses pengantaran* ke alamat:\n` +
    `📍 ${order.customer_address || '-'}` +
    `${billingLine}` +
    `Mohon pastikan ada penerima di lokasi ya, Kak. Terima kasih! 🙏💙`
  );
}

export type ThermalPrintMode = 'both' | 'receipt_only' | 'label_only';

export function buildShiftClosingWAMessage(params: {
  storeName: string;
  dateLabel: string;
  cashierName: string;
  todayOrderTurnover?: number;
  unpaidReceivablesToday?: number;
  previousOrdersSettledToday?: number;
  cashSales: number;
  grossCashSales?: number;
  cashRefunds?: number;
  nonCashRefunds?: number;
  totalRefunds?: number;
  edcTotal: number;
  qrisTotal: number;
  transferTotal: number;
  grandTotal: number;
  grossGrandTotal?: number;
  expenses: ExpenseRecord88[];
  totalExpenses: number;
  cashDrawerExpenses: number;
  openingCash: number;
  targetCashFisik: number;
  cashCounted: number;
  cashDiff: number;
  notes?: string;
}): string {
  const expenseLines =
    params.expenses.length === 0
      ? '- Tidak ada pengeluaran hari ini'
      : params.expenses
          .map((e, i) => {
            const cat = getExpenseCategoryDisplay(e);
            const src = e.funding_source === 'owner_transfer' ? 'Dana Owner' : 'Laci Kasir';
            const note = e.description ? ` (${e.description})` : '';
            return `${i + 1}. ${cat}${note} — ${formatRp(e.amount)} [${src}]`;
          })
          .join('\n');

  const diffText =
    params.cashDiff === 0
      ? 'Rp 0 (Cocok 100%)'
      : params.cashDiff > 0
        ? `+${formatRp(params.cashDiff)} (Lebih)`
        : `-${formatRp(Math.abs(params.cashDiff))} (Kurang)`;

  const turnoverLines =
    params.todayOrderTurnover !== undefined
      ? `*OMZET ORDER VS UANG MASUK*\n` +
        `• Omzet Order Valid Hari Ini: ${formatRp(params.todayOrderTurnover)}\n` +
        `• Belum Bayar / Sisa Piutang Hari Ini: ${formatRp(params.unpaidReceivablesToday || 0)}\n` +
        `• Pelunasan Order Hari Sebelumnya: ${formatRp(params.previousOrdersSettledToday || 0)}\n` +
        `────────────────────\n`
      : '';

  const cashRefundAmt = Number(params.cashRefunds || 0);
  const nonCashRefundAmt = Number(params.nonCashRefunds || 0);
  const totalRefundAmt = Number(params.totalRefunds ?? cashRefundAmt + nonCashRefundAmt);
  const refundLines =
    totalRefundAmt > 0
      ? `*PENGEMBALIAN DANA (REFUND BATAL)*\n` +
        `• Refund Tunai (Potong Laci): -${formatRp(cashRefundAmt)}\n` +
        `• Refund Non-Tunai (Transfer/QRIS): -${formatRp(nonCashRefundAmt)}\n` +
        `*Total Refund Hari Ini: -${formatRp(totalRefundAmt)}*\n` +
        `────────────────────\n`
      : '';

  const grossCashVal = params.grossCashSales ?? params.cashSales + cashRefundAmt;

  return (
    `*LAPORAN TUTUP SHIFT — ${params.storeName.toUpperCase()}*\n` +
    `Tanggal: ${params.dateLabel}\n` +
    `Petugas/Kasir: *${params.cashierName}*\n` +
    `────────────────────\n` +
    `${turnoverLines}` +
    `*PENDAPATAN DITERIMA BERSIH HARI INI*\n` +
    (totalRefundAmt > 0 && params.grossGrandTotal !== undefined
      ? `• Pembayaran Masuk Kotor: ${formatRp(params.grossGrandTotal)}\n` +
        `• Dikurangi Total Refund: -${formatRp(totalRefundAmt)}\n`
      : '') +
    `• Cash (Bersih): ${formatRp(params.cashSales)}\n` +
    `• EDC (Bersih): ${formatRp(params.edcTotal)}\n` +
    `• QRIS (Bersih): ${formatRp(params.qrisTotal)}\n` +
    `• Transfer (Bersih): ${formatRp(params.transferTotal)}\n` +
    `*Total Pendapatan Bersih Hari Ini: ${formatRp(params.grandTotal)}*\n` +
    `────────────────────\n` +
    `${refundLines}` +
    `*RINCIAN PENGELUARAN HARI INI*\n` +
    `${expenseLines}\n` +
    `*Total Pengeluaran: ${formatRp(params.totalExpenses)}*\n` +
    `(Dari Laci Kasir: ${formatRp(params.cashDrawerExpenses)})\n` +
    `────────────────────\n` +
    `*PERHITUNGAN LACI KASIR*\n` +
    `• Modal Awal: ${formatRp(params.openingCash)}\n` +
    `• Pembayaran Tunai Masuk: +${formatRp(grossCashVal)}\n` +
    `• Pengeluaran Laci Kasir: -${formatRp(params.cashDrawerExpenses)}\n` +
    (cashRefundAmt > 0 ? `• Refund Tunai (Batal): -${formatRp(cashRefundAmt)}\n` : '') +
    `• Target Cash Fisik: *${formatRp(params.targetCashFisik)}*\n` +
    `• Uang Fisik Dihitung: *${formatRp(params.cashCounted)}*\n` +
    `• Selisih Kas: *${diffText}*\n` +
    `• Catatan Shift: ${params.notes?.trim() || '-'}`
  );
}

export function buildWarehouseRecapWAMessage(params: {
  txType: 'in' | 'out';
  periodLabel: string;
  rows: WarehouseTransaction88[];
  storeNameMap?: Record<string, string>;
}): string {
  const title =
    params.txType === 'in'
      ? 'REKAP GUDANG — BARANG MASUK'
      : 'REKAP GUDANG — BARANG KELUAR KE CABANG';
  const lines =
    params.rows.length === 0
      ? '- Belum ada transaksi pada periode ini.'
      : params.rows
          .map((r, i) => {
            if (params.txType === 'in') {
              return `${i + 1}. [${r.tx_date}] *${r.item_name}* — ${r.quantity} ${r.category_unit} (Supplier: ${r.supplier_or_source || '-'})${r.notes ? ` • ${r.notes}` : ''}`;
            }
            const branch =
              (r.target_store_id && params.storeNameMap?.[r.target_store_id]) ||
              getBranchShortNameById(r.target_store_id);
            const roleMap: Record<string, string> = {
              ALL: 'Semua Staf Cabang',
              KASIR: 'Kasir',
              SETRIKA: 'Bagian Setrika',
            };
            const targetRoleKey = String(r.target_role || '').toUpperCase();
            const targetRoleLabel = roleMap[targetRoleKey] || 'Semua Staf Cabang';
            const targetLabel = r.target_user_name
              ? targetRoleKey === 'ALL' || !targetRoleKey
                ? `Semua Staf Cabang • ${r.target_user_name}`
                : `${targetRoleLabel} • ${r.target_user_name}`
              : !r.target_role && r.status === 'SHIPPED' && r.receiver_name
                ? r.receiver_name
                : targetRoleLabel;

            const isReceived = r.status === 'RECEIVED';
            const actualName = r.received_by_name || (isReceived ? r.receiver_name : null);
            const roleHumanMap: Record<string, string> = {
              kasir: 'Kasir',
              setrika: 'Bagian Setrika',
              operator: 'Bagian Setrika',
              manager: 'Manager',
              kepala_cabang: 'Manager',
              owner: 'Owner',
            };
            const actualRole = r.received_by_role
              ? roleHumanMap[r.received_by_role.toLowerCase()] || r.received_by_role
              : null;
            const statusText = isReceived
              ? `Diterima: ${actualName || '-'}${actualRole ? ` (${actualRole})` : ''}`
              : 'Status: Menunggu Konfirmasi (SHIPPED)';
            const recNote = r.received_note || r.receive_notes;
            const noteParts = [
              r.notes ? `Kirim: ${r.notes}` : null,
              recNote ? `Terima: ${recNote}` : null,
            ].filter(Boolean);

            return `${i + 1}. [${r.tx_date}] *${r.item_name}* — ${r.quantity} ${r.category_unit} → *${branch}* | Target: ${targetLabel} | ${statusText}${noteParts.length > 0 ? ` • ${noteParts.join(' / ')}` : ''}`;
          })
          .join('\n');

  const totalQty = params.rows.reduce((sum, r) => sum + Number(r.quantity || 0), 0);

  return (
    `*${title}*\n` +
    `Laundry Pro 88\n` +
    `Periode: ${params.periodLabel}\n` +
    `────────────────────\n` +
    `${lines}\n` +
    `────────────────────\n` +
    `Total Transaksi: *${params.rows.length}* | Total Qty: *${totalQty}*`
  );
}

export function buildOverdueRackReminderWAMessage(
  order: LaundryOrder88,
  storeOrName: string | WAStoreMeta88,
  daysStored: number
): string {
  const store = resolveWAStoreMeta(storeOrName);
  const shortBranch = extractShortBranchName(store.name);
  const code = getOrderDisplayCode(order);
  const remaining = getRemainingBalance(order);
  const hoursStr = formatStoreHours(store.open_hour, store.close_hour, '–');
  const paymentLine =
    remaining > 0
      ? `*💰 SISA TAGIHAN: ${formatRp(remaining)}*\n`
      : `💳 Status Bayar: *✅ LUNAS*\n`;

  return (
    `Halo Kak *${order.customer_name}*! 😊\n` +
    `Sekadar mengingatkan dengan ramah, pesanan Kakak di *Laundry Pro 88 (${shortBranch})* dengan kode *${code}* sudah selesai & siap diambil selama *${daysStored} hari*.\n\n` +
    `${paymentLine}` +
    `🕒 Jam Buka: Setiap hari, ${hoursStr}\n\n` +
    `Silakan diambil di outlet atau balas pesan ini jika ingin dijadwalkan pengantaran ya, Kak. Terima kasih! 🙏💙\n` +
    `📸 IG: ${store.instagram_handle}`
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateThermalPrintBundleHtml(
  order: LaundryOrder88,
  store: {
    name: string;
    address?: string;
    phone?: string;
    logo_url?: string | null;
    receipt_terms?: string | null;
    open_hour?: string | null;
    close_hour?: string | null;
    instagram_handle?: string | null;
  },
  paperWidthMm: 58 | 80 = 58,
  mode: ThermalPrintMode = 'receipt_only',
  cashierName?: string | null,
  includeFullTerms = false
): string {
  const code = getOrderDisplayCode(order);
  const last4 = getLast4Phone(order.customer_phone);
  const remaining = getRemainingBalance(order);
  const { paidAmount, hasCashDetails, cashReceived, changeAmount } = resolveOrderCashBreakdown(order);
  const shortBranch = extractShortBranchName(store.name).toUpperCase();
  const hoursStr = formatStoreHours(store.open_hour, store.close_hour, '-');
  const igHandle = store.instagram_handle || '@laundrypro88';
  const entryStr = formatDateTimeWIB(order.order_date || order.created_at);
  const estSession = computeEstimatedSessionWIB({
    orderDate: order.order_date || order.created_at,
    estimatedCompletion: order.estimated_completion,
    closeHour: store.close_hour,
    isInstantOrder: Boolean(order.is_instant_order),
  });

  const paymentBadge =
    order.payment_status === 'completed'
      ? `LUNAS (${formatPaymentMethodLabel(order.payment_method)})`
      : order.payment_status === 'down_payment'
        ? `BELUM LUNAS (DP)`
        : 'BELUM LUNAS';

  const statusFinalLine = order.is_instant_order
    ? order.payment_status === 'completed'
      ? 'LUNAS / SELESAI'
      : 'BELUM LUNAS'
    : order.payment_status === 'completed'
      ? 'LUNAS'
      : 'BELUM LUNAS';

  const termsLines = order.is_instant_order
    ? SELF_SERVICE_TERMS_3_POINTS
    : includeFullTerms
      ? (store.receipt_terms || DEFAULT_RECEIPT_TERMS).trim().split('\n')
      : [...COMPACT_RECEIPT_TERMS_3_POINTS, '*S&K lengkap 8 poin ada di WA.'];
  const termsHtml = termsLines.map((l) => escapeHtml(l.replace(/×/g, 'x'))).join('<br/>');

  const itemsHtml = (order.order_items || [])
    .map((item) => {
      const qtyLabel =
        item.service_type === 'kilo' && item.weight_kg
          ? `${item.weight_kg} kg x @ ${formatRp(item.service_price)}`
          : `${item.quantity} x @ ${formatRp(item.service_price)}`;
      return `
        <div class="item">
          <div class="item-name">${escapeHtml(item.service_name)}</div>
          <div class="row"><span>${qtyLabel}</span><span>${formatRp(item.line_total)}</span></div>
        </div>
      `;
    })
    .join('');

  const receiptSection = `
  <section class="section-block">
    <div class="center bold title-store">LAUNDRY PRO 88</div>
    <div class="center bold small">CAB. ${escapeHtml(shortBranch)}</div>
    ${store.address ? `<div class="center small">${escapeHtml(store.address)}</div>` : ''}
    <div class="center small">WA: ${escapeHtml(store.phone || '-')} | ${escapeHtml(hoursStr)}</div>
    <div class="divider"></div>
    <div class="center code">${escapeHtml(code)}</div>
    <div class="small">Masuk : ${escapeHtml(entryStr)}</div>
    ${cashierName ? `<div class="small">Kasir : <b>${escapeHtml(cashierName)}</b></div>` : ''}
    ${
      order.is_instant_order
        ? `<div class="small bold">Tipe  : SELF SERVICE (INSTAN)</div>`
        : `<div class="small">Est.  : <b>${escapeHtml(estSession.display)}</b></div>`
    }
    <div class="divider"></div>
    <div class="customer-big">${escapeHtml(order.customer_name)} (..${escapeHtml(last4)})</div>
    <div class="payment-big">BAYAR: ${escapeHtml(paymentBadge)}</div>
    <div class="divider"></div>
    ${itemsHtml}
    ${
      order.is_instant_order
        ? ''
        : order.perfume && order.perfume.trim().toLowerCase() !== 'tanpa parfum'
          ? `<div class="divider"></div><div class="small">Parfum: <b>${escapeHtml(order.perfume)}</b></div>`
          : ''
    }
    <div class="divider"></div>
    <div class="row"><span>Subtotal</span><span>${formatRp(order.subtotal)}</span></div>
    ${
      order.discount_amount && order.discount_amount > 0
        ? `<div class="row"><span>Diskon${order.discount_type === 'percent' && order.discount_value ? ` (${order.discount_value}%)` : ''}</span><span>-${formatRp(order.discount_amount)}</span></div>`
        : ''
    }
    <div class="row bold total-row"><span>TOTAL</span><span>${formatRp(order.total_amount)}</span></div>
    ${
      hasCashDetails
        ? `<div class="row"><span>Bayar (Cash)</span><span>${formatRp(cashReceived)}</span></div>
           <div class="row"><span>Kembalian</span><span>${formatRp(changeAmount)}</span></div>`
        : ''
    }
    ${
      remaining > 0
        ? `${
            order.payment_status === 'down_payment' && paidAmount > 0
              ? `<div class="row"><span>DP Dibayar</span><span>${formatRp(paidAmount)}</span></div>`
              : ''
          }<div class="row bold total-row"><span>SISA TAGIHAN</span><span>${formatRp(remaining)}</span></div>`
        : ''
    }
    <div class="row bold"><span>Status</span><span>${escapeHtml(statusFinalLine)}</span></div>
    <div class="divider"></div>
    <div class="small terms">${termsHtml}</div>
    <div class="divider"></div>
    <div class="center small bold">Terima Kasih - Laundry Pro 88</div>
    <div class="center small">IG: ${escapeHtml(igHandle)}</div>
  </section>`;

  const contentWidthMm = paperWidthMm === 58 ? 52 : 72;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Struk Thermal ${escapeHtml(code)} (${paperWidthMm}mm)</title>
<style>
  * { box-sizing: border-box; }
  @page {
    size: ${paperWidthMm}mm auto;
    margin: 0;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    color: #000;
  }
  body {
    font-family: 'Courier New', Courier, monospace;
    width: ${contentWidthMm}mm;
    max-width: ${contentWidthMm}mm;
    margin: 0 auto;
    padding: 2mm 1.5mm;
    font-size: ${paperWidthMm === 58 ? '10.5px' : '12px'};
    line-height: 1.35;
    word-wrap: break-word;
    overflow-wrap: break-word;
  }
  .section-block { page-break-inside: avoid; break-inside: avoid; }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  .title-store { font-size: ${paperWidthMm === 58 ? '14px' : '16px'}; letter-spacing: 0.5px; }
  .code { font-size: ${paperWidthMm === 58 ? '18px' : '22px'}; font-weight: 900; letter-spacing: 1px; margin: 3px 0; }
  .customer-big { font-size: ${paperWidthMm === 58 ? '13px' : '15px'}; font-weight: 900; margin-bottom: 2px; }
  .payment-big { font-size: ${paperWidthMm === 58 ? '11.5px' : '13px'}; font-weight: 900; border: 1.5px solid #000; padding: 2px 4px; text-align: center; }
  .divider { border-top: 1px dashed #000; margin: 5px 0; }
  .row { display: flex; justify-content: space-between; gap: 4px; }
  .total-row { font-size: ${paperWidthMm === 58 ? '13px' : '15px'}; margin-top: 2px; }
  .item { margin-bottom: 4px; }
  .item-name { font-weight: 700; }
  .small { font-size: ${paperWidthMm === 58 ? '9.5px' : '11px'}; }
  .terms { text-align: left; line-height: 1.32; }
  @media print {
    html, body { width: ${contentWidthMm}mm; margin: 0; padding: 0; }
    body { padding: 1.5mm 1mm; }
  }
</style>
</head>
<body>
  ${mode === 'label_only' ? '' : receiptSection}
</body>
</html>`;
}

export function generateThermalReceiptHtml(
  order: LaundryOrder88,
  store: {
    name: string;
    address?: string;
    phone?: string;
    logo_url?: string | null;
    receipt_terms?: string | null;
  },
  paperWidthMm: 58 | 80 = 58
): string {
  return generateThermalPrintBundleHtml(order, store, paperWidthMm, 'receipt_only');
}

export function generateProductionStickerHtml(
  order: LaundryOrder88,
  storeName: string
): string {
  const code = getOrderDisplayCode(order);
  const last4 = getLast4Phone(order.customer_phone);
  const servicesSummary = (order.order_items || [])
    .map((item) => {
      const qtyStr = item.service_type === 'kilo' && item.weight_kg ? `${item.weight_kg} kg` : `${item.quantity}x`;
      return `${item.service_name} (${qtyStr})`;
    })
    .join(', ');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Stiker Produksi ${code}</title>
<style>
  @page { size: 80mm 100mm; margin: 2mm; }
  body {
    font-family: Arial, Helvetica, sans-serif;
    width: 74mm;
    margin: 0 auto;
    padding: 6px;
    border: 2px solid #000;
    color: #000;
    font-size: 11px;
  }
  .header { text-align: center; font-size: 10px; font-weight: bold; text-transform: uppercase; border-bottom: 1.5px solid #000; padding-bottom: 3px; }
  .order-code { text-align: center; font-size: 32px; font-weight: 900; letter-spacing: 2px; padding: 6px 0; border-bottom: 2px solid #000; }
  .customer { padding: 5px 0; border-bottom: 1px dashed #000; }
  .customer-name { font-size: 15px; font-weight: 800; }
  .phone-tag { display: inline-block; background: #000; color: #fff; font-weight: 900; padding: 1px 6px; font-size: 13px; border-radius: 3px; margin-left: 4px; }
  .section { padding: 5px 0; border-bottom: 1px dashed #000; }
  .label { font-size: 9px; text-transform: uppercase; font-weight: bold; color: #333; }
  .checklist { padding-top: 6px; }
  .check-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; font-size: 11px; font-weight: 600; }
  .box { display: inline-block; width: 13px; height: 13px; border: 1.5px solid #000; margin-right: 6px; vertical-align: middle; }
  .blank { display: inline-block; border-bottom: 1.5px solid #000; width: 32px; text-align: center; }
  .arrow { text-align: center; font-size: 10px; font-weight: bold; margin: -4px 0 3px; }
</style>
</head>
<body>
  <div class="header">STIKER LABEL PRODUKSI • ${storeName}</div>
  <div class="order-code">${code}</div>
  <div class="customer">
    <div class="label">Pelanggan (4 Lapis Anti-Tertukar)</div>
    <div>
      <span class="customer-name">${order.customer_name}</span>
      <span class="phone-tag">• ${last4}</span>
    </div>
  </div>
  <div class="section">
    <div class="label">Layanan & Catatan</div>
    <div><b>${servicesSummary || '-'}</b></div>
    <div style="margin-top: 3px;"><b>Parfum:</b> ${order.perfume || 'Standar'}</div>
    <div><b>Kondisi Awal:</b> ${order.initial_condition_notes || 'Tidak ada catatan khusus'}</div>
    <div><b>Est. Selesai:</b> ${formatDateTimeID(order.estimated_completion)}</div>
  </div>
  <div class="checklist">
    <div class="label" style="margin-bottom: 5px;">Checklist Produksi (Hitung Per-Pieces)</div>
    <div class="check-row">
      <span><span class="box"></span>Washer</span>
      <span>(Jml: <span class="blank">${order.washer_pcs ?? ''}</span> pcs)</span>
    </div>
    <div class="arrow">↓</div>
    <div class="check-row">
      <span><span class="box"></span>Dryer</span>
      <span>(Jml: <span class="blank">${order.dryer_pcs ?? ''}</span> pcs)</span>
    </div>
    <div class="arrow">↓</div>
    <div class="check-row">
      <span><span class="box"></span>Setrika</span>
      <span>(Jml: <span class="blank">${order.ironing_pcs ?? ''}</span> pcs)</span>
    </div>
    <div class="arrow">↓</div>
    <div class="check-row">
      <span><span class="box"></span>Packing</span>
      <span>Rak: <span class="blank" style="width: 68px;">${order.rack_location ?? ''}</span></span>
    </div>
  </div>
</body>
</html>`;
}

export function openPrintHtmlWindow(html: string): boolean {
  const win = window.open('', '_blank', 'width=420,height=680');
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => {
    win.print();
  }, 250);
  return true;
}

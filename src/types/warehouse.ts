export type WarehouseJournalType = 'IN' | 'OUT' | 'ADJUST' | 'VOID_REVERSAL';
export type WarehouseTxStatus = 'ACTIVE' | 'SHIPPED' | 'RECEIVED' | 'VOIDED';

export interface WarehouseMasterItem {
  id: string;
  name: string;
  name_normalized: string;
  unit: string;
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
  master_item_id: string | null;
  item_name: string;
  category_unit: string;
  unit_snapshot: string | null;
  quantity: number;
  supplier_or_source?: string | null;
  target_store_id?: string | null;
  receiver_name?: string | null;
  notes?: string | null;
  recorded_by_name: string;
  ref_tx_id?: string | null;
  void_reason?: string | null;
  voided_by?: string | null;
  voided_by_name?: string | null;
  voided_at?: string | null;
  received_by?: string | null;
  received_by_name?: string | null;
  received_at?: string | null;
  receive_notes?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface WarehouseAuditLogRow {
  id: string;
  entity: 'master_item' | 'warehouse_transaction' | string;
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
  unit: string;
  minStock: number;
  initialStock: number;
  status: 'valid_new' | 'duplicate_db' | 'duplicate_file' | 'invalid';
  errorReason?: string;
  existingItem?: WarehouseMasterItem;
}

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
  VOID: { label: 'Void Transaksi', colorClass: 'bg-rose-100 text-rose-900 border-rose-300' },
  EDIT_LIMITED: { label: 'Edit Terbatas (Owner)', colorClass: 'bg-amber-100 text-amber-950 border-amber-300' },
  CONFIRM_RECEIVED: { label: 'Konfirmasi Diterima', colorClass: 'bg-teal-100 text-teal-900 border-teal-300' },
};

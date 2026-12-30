import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Ban,
  Boxes,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardEdit,
  Edit2,
  FileSpreadsheet,
  History,
  MessageCircle,
  Package,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { exportWarehouseToExcel } from '@/utils/excelExport';
import {
  BRANCH_DEFINITIONS,
  buildWarehouseRecapWAMessage,
  buildWhatsAppUrl,
  formatRp,
  getBranchCodeByStore,
  getBranchShortNameById,
  isOwnerRole,
  type WarehouseStockSummary88,
  type WarehouseTransaction88,
} from '@/types/laundryPro88';
import {
  WAREHOUSE_STATUS_META,
  WAREHOUSE_TARGET_ROLE_OPTIONS,
  type WarehouseAuditLogRow,
  type WarehouseBranchStaffOption,
  type WarehouseMasterItem,
  type WarehouseTargetRole,
  type WarehouseTransactionRow,
} from '@/types/warehouse';
import {
  canOwnerEditWarehouseTx,
  computeWarehouseKpiMetrics,
  extractWarehouseErrorMessage,
  filterBranchStaffByTargetRole,
  formatDateIndoShort,
  formatDateTimeIndoShort,
  formatQtyNumber,
  formatWarehouseTargetSummary,
  isMasterItemLowStock,
  resolveWarehouseActualReceiver,
} from '@/utils/warehouseHelpers';
import { WarehouseItemCombobox } from '@/components/warehouse/WarehouseItemCombobox';
import { MasterItemsTab } from '@/components/warehouse/MasterItemsTab';
import {
  WarehouseAuditLogModal,
  WarehouseConfirmReceiptModal,
  WarehouseLimitedEditModal,
  WarehouseVoidModal,
} from '@/components/warehouse/WarehouseActionModals';

type FilterMode = 'daily' | 'monthly' | 'custom';
type WarehouseTab = 'in' | 'out' | 'stock' | 'adjust' | 'master';
type AdjustInputMode = 'add' | 'subtract' | 'set_physical';

const toLocalDateStr = (d = new Date()) => {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const toMonthStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

function autoResizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.max(46, el.scrollHeight)}px`;
}

export const WarehousePage: React.FC = () => {
  usePageTitle('Gudang & Distribusi — Laundry Pro 88');
  const { appRole, actionPermissions } = useAuth();
  const { currentStore, userStores } = useStore();
  const queryClient = useQueryClient();
  const isOwner = isOwnerRole(appRole);

  const [activeTab, setActiveTab] = useState<WarehouseTab>('in');
  const [quickAddMasterOpen, setQuickAddMasterOpen] = useState(false);

  // Filter state (shared across Masuk & Keluar views)
  const [filterMode, setFilterMode] = useState<FilterMode>('monthly');
  const [filterDay, setFilterDay] = useState<string>(() => toLocalDateStr());
  const [filterMonth, setFilterMonth] = useState<string>(() => toMonthStr());
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date();
    d.setDate(1);
    return toLocalDateStr(d);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => toLocalDateStr());

  // Form 1: Barang Masuk (Master Item dropdown + read-only unit)
  const [inDate, setInDate] = useState<string>(() => toLocalDateStr());
  const [inItemId, setInItemId] = useState('');
  const [inQty, setInQty] = useState('');
  const [inSupplier, setInSupplier] = useState('');
  const [inNotes, setInNotes] = useState('');
  const [savingIn, setSavingIn] = useState(false);
  const inNotesRef = useRef<HTMLTextAreaElement>(null);

  // Form 2: Barang Keluar ke Cabang (default empty target branch -> mandatory select!)
  const [outDate, setOutDate] = useState<string>(() => toLocalDateStr());
  const [outBranchId, setOutBranchId] = useState<string>('');
  const [outItemId, setOutItemId] = useState('');
  const [outQty, setOutQty] = useState('');
  const [outTargetRole, setOutTargetRole] = useState<WarehouseTargetRole>('ALL');
  const [outTargetUserId, setOutTargetUserId] = useState<string>('');
  const [outNotes, setOutNotes] = useState('');
  const [savingOut, setSavingOut] = useState(false);
  const outNotesRef = useRef<HTMLTextAreaElement>(null);

  // Form 3: Penyesuaian Stok (ADJUST — saldo awal / stok opname)
  const [adjDate, setAdjDate] = useState<string>(() => toLocalDateStr());
  const [adjItemId, setAdjItemId] = useState('');
  const [adjMode, setAdjMode] = useState<AdjustInputMode>('add');
  const [adjValue, setAdjValue] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [savingAdj, setSavingAdj] = useState(false);
  const adjReasonRef = useRef<HTMLTextAreaElement>(null);

  // Modals
  const [voidTarget, setVoidTarget] = useState<WarehouseTransactionRow | null>(null);
  const [editTarget, setEditTarget] = useState<WarehouseTransactionRow | null>(null);
  const [confirmReceiptTarget, setConfirmReceiptTarget] = useState<WarehouseTransactionRow | null>(
    null
  );
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Active destination branches (strictly exclude archived branches like STM unless explicitly needed)
  const activeBranches = useMemo(() => {
    const activeFromStores = userStores.filter((s) => s.is_active !== false);
    if (activeFromStores.length > 0) {
      return activeFromStores.map((s) => ({
        id: s.store_id,
        shortName: s.store_name.replace(/^Laundry Pro 88\s*[-–]\s*/i, '').trim(),
        code: getBranchCodeByStore(s.store_id, s.store_name),
        label: `${s.store_name.replace(/^Laundry Pro 88\s*[-–]\s*/i, '').trim()} (${getBranchCodeByStore(s.store_id, s.store_name)})`,
      }));
    }
    return BRANCH_DEFINITIONS.map((b) => ({
      id: b.id,
      shortName: b.shortName,
      code: b.code,
      label: `${b.shortName} (${b.code})`,
    }));
  }, [userStores]);

  const accessibleStoreIdSet = useMemo(
    () => new Set(userStores.map((s) => s.store_id)),
    [userStores]
  );

  const storeNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    BRANCH_DEFINITIONS.forEach((b) => {
      map[b.id] = b.name;
    });
    userStores.forEach((s) => {
      map[s.store_id] = s.store_name;
    });
    return map;
  }, [userStores]);

  const ownerWaNumber = useMemo(() => {
    const fromCurrent = currentStore?.store_owner_whatsapp?.trim();
    if (fromCurrent) return fromCurrent;
    const fromAny = userStores
      .find((s) => s.store_owner_whatsapp?.trim())
      ?.store_owner_whatsapp?.trim();
    return fromAny || '';
  }, [currentStore, userStores]);

  // 1. Fetch Master Barang
  const {
    data: masterItems = [],
    isLoading: loadingItems,
    refetch: refetchItems,
    isRefetching: refetchingItems,
  } = useQuery({
    queryKey: ['warehouse-master-items'],
    queryFn: async (): Promise<WarehouseMasterItem[]> => {
      const { data, error } = await (supabase as any)
        .from('master_items')
        .select('*')
        .order('name', { ascending: true });
      if (error) throw error;
      return ((data || []) as any[]).map((r) => ({
        ...r,
        min_stock: Number(r.min_stock ?? 0),
        current_stock: Number(r.current_stock ?? 0),
      }));
    },
  });

  // 2. Fetch Warehouse Transactions
  const {
    data: transactions = [],
    isLoading: loadingTx,
    refetch: refetchTx,
    isRefetching: refetchingTx,
  } = useQuery({
    queryKey: ['warehouse-transactions'],
    queryFn: async (): Promise<WarehouseTransactionRow[]> => {
      const { data, error } = await (supabase as any)
        .from('warehouse_transactions')
        .select('*')
        .order('tx_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) throw error;
      return ((data || []) as any[]).map((r) => ({
        ...r,
        quantity: Number(r.quantity ?? 0),
        journal_type: r.journal_type || (r.tx_type === 'out' ? 'OUT' : 'IN'),
        status: r.status || (r.tx_type === 'out' ? 'SHIPPED' : 'ACTIVE'),
      }));
    },
  });

  // 3. Fetch Active Branch Staff for dynamic "Ditujukan ke Staf (Opsional)" dropdown
  const { data: branchStaffList = [] } = useQuery({
    queryKey: ['warehouse-branch-staff'],
    queryFn: async (): Promise<WarehouseBranchStaffOption[]> => {
      const { data, error } = await (supabase as any)
        .from('users')
        .select('id, full_name, email, app_role, can_iron, store_id, is_active')
        .eq('is_active', true)
        .order('full_name', { ascending: true });
      if (error) return [];
      return ((data || []) as any[]).map((u) => ({
        id: u.id,
        full_name: u.full_name || u.email || 'Staf',
        email: u.email,
        app_role: u.app_role || 'kasir',
        can_iron: Boolean(u.can_iron),
        store_id: u.store_id || null,
        is_active: u.is_active !== false,
      }));
    },
  });

  const eligibleOutStaff = useMemo(
    () => filterBranchStaffByTargetRole(branchStaffList, outBranchId, outTargetRole),
    [branchStaffList, outBranchId, outTargetRole]
  );

  // 4. Fetch Warehouse Audit Logs (on demand when modal opens)
  const {
    data: auditLogs = [],
    isLoading: loadingAudit,
    refetch: refetchAudit,
  } = useQuery({
    queryKey: ['warehouse-audit-logs'],
    enabled: auditModalOpen,
    queryFn: async (): Promise<WarehouseAuditLogRow[]> => {
      const { data, error } = await (supabase as any)
        .from('warehouse_audit_logs')
        .select('*')
        .order('timestamp', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data || []) as WarehouseAuditLogRow[];
    },
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['warehouse-master-items'] });
    queryClient.invalidateQueries({ queryKey: ['warehouse-transactions'] });
    queryClient.invalidateQueries({ queryKey: ['warehouse-audit-logs'] });
    void refetchItems();
    void refetchTx();
    if (auditModalOpen) void refetchAudit();
  };

  const selectedInItem = useMemo(
    () => masterItems.find((m) => m.id === inItemId) || null,
    [masterItems, inItemId]
  );
  const selectedOutItem = useMemo(
    () => masterItems.find((m) => m.id === outItemId) || null,
    [masterItems, outItemId]
  );
  const selectedAdjItem = useMemo(
    () => masterItems.find((m) => m.id === adjItemId) || null,
    [masterItems, adjItemId]
  );

  // Stock Out live validation preview
  const outQtyNum = Number(outQty);
  const isOutStockInsufficient =
    selectedOutItem !== null &&
    Number.isFinite(outQtyNum) &&
    outQtyNum > 0 &&
    selectedOutItem.current_stock < outQtyNum;

  // Adjustment delta computation
  const computedAdjDelta = useMemo(() => {
    const val = Number(adjValue);
    if (!selectedAdjItem || adjValue.trim() === '' || !Number.isFinite(val)) return 0;
    if (adjMode === 'add') return val > 0 ? val : 0;
    if (adjMode === 'subtract') return val > 0 ? -val : 0;
    // set_physical: delta = desiredPhysical - current_stock
    return val >= 0 ? val - selectedAdjItem.current_stock : 0;
  }, [selectedAdjItem, adjMode, adjValue]);

  const filterLabel = useMemo(() => {
    if (filterMode === 'daily') return `Harian (${formatDateIndoShort(filterDay)})`;
    if (filterMode === 'monthly') return `Bulanan (${filterMonth})`;
    return `Custom (${formatDateIndoShort(customStart)} s/d ${formatDateIndoShort(customEnd)})`;
  }, [filterMode, filterDay, filterMonth, customStart, customEnd]);

  const matchesDateFilter = (txDate: string) => {
    if (filterMode === 'daily') return txDate === filterDay;
    if (filterMode === 'monthly') return txDate.startsWith(filterMonth);
    return txDate >= customStart && txDate <= customEnd;
  };

  // Filtered table datasets (VOIDED rows stay visible with strikethrough; VOID_REVERSAL & ADJUST live in Penyesuaian tab)
  const filteredIn = useMemo(
    () =>
      transactions.filter(
        (t) => t.journal_type === 'IN' && matchesDateFilter(t.tx_date)
      ),
    [transactions, filterMode, filterDay, filterMonth, customStart, customEnd]
  );

  const filteredOut = useMemo(
    () =>
      transactions.filter(
        (t) => t.journal_type === 'OUT' && matchesDateFilter(t.tx_date)
      ),
    [transactions, filterMode, filterDay, filterMonth, customStart, customEnd]
  );

  const adjustAndReversalRows = useMemo(
    () =>
      transactions.filter(
        (t) => t.journal_type === 'ADJUST' || t.journal_type === 'VOID_REVERSAL'
      ),
    [transactions]
  );

  // Clean KPI metrics (excludes VOIDED, VOID_REVERSAL, and ADJUST from supplier/distribution counts)
  const kpi = useMemo(
    () =>
      computeWarehouseKpiMetrics({
        masterItems,
        transactions,
        matchesPeriod: matchesDateFilter,
      }),
    [masterItems, transactions, filterMode, filterDay, filterMonth, customStart, customEnd]
  );

  // Per-item automatic stock ledger summary (anchored on master_items + active non-voided IN/OUT totals)
  const stockOverviewRows = useMemo(() => {
    const totalsByItem = new Map<string, { totalIn: number; totalOut: number; totalAdjust: number }>();
    for (const tx of transactions) {
      if (tx.status === 'VOIDED' || tx.journal_type === 'VOID_REVERSAL') continue;
      if (!tx.master_item_id) continue;
      const cur = totalsByItem.get(tx.master_item_id) || { totalIn: 0, totalOut: 0, totalAdjust: 0 };
      const q = Number(tx.quantity || 0);
      if (tx.journal_type === 'IN') cur.totalIn += q;
      else if (tx.journal_type === 'OUT') cur.totalOut += q;
      else if (tx.journal_type === 'ADJUST') cur.totalAdjust += tx.tx_type === 'in' ? q : -q;
      totalsByItem.set(tx.master_item_id, cur);
    }

    return masterItems
      .filter((m) => m.is_active)
      .map((item) => {
        const agg = totalsByItem.get(item.id) || { totalIn: 0, totalOut: 0, totalAdjust: 0 };
        const low = isMasterItemLowStock(item);
        return {
          item,
          totalIn: agg.totalIn,
          totalOut: agg.totalOut,
          totalAdjust: agg.totalAdjust,
          isLow: low,
        };
      })
      .sort((a, b) => Number(b.isLow) - Number(a.isLow) || a.item.current_stock - b.item.current_stock);
  }, [masterItems, transactions]);

  const handleAddStockIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(inQty);
    if (!inItemId || !selectedInItem) {
      toast.error('Pilih Nama Barang dari Master Barang terlebih dahulu.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error('Jumlah (Qty) barang masuk harus lebih dari 0.');
      return;
    }

    setSavingIn(true);
    try {
      const { error } = await (supabase as any).rpc('warehouse_record_stock_in', {
        p_master_item_id: inItemId,
        p_tx_date: inDate,
        p_quantity: qty,
        p_supplier: inSupplier.trim() || null,
        p_notes: inNotes.trim() || null,
      });
      if (error) throw error;

      toast.success(
        `Barang masuk "${selectedInItem.name}" (+${formatQtyNumber(qty)} ${selectedInItem.unit}) berhasil dicatat!`
      );
      setInItemId('');
      setInQty('');
      setInSupplier('');
      setInNotes('');
      if (inNotesRef.current) inNotesRef.current.style.height = '46px';
      refreshAll();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal mencatat barang masuk'));
    } finally {
      setSavingIn(false);
    }
  };

  const handleAddStockOut = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(outQty);
    if (!outBranchId) {
      toast.error('Cabang Tujuan wajib dipilih terlebih dahulu.');
      return;
    }
    if (!outItemId || !selectedOutItem) {
      toast.error('Pilih Nama Barang dari Master Barang terlebih dahulu.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error('Jumlah (Qty) barang keluar harus lebih dari 0.');
      return;
    }
    if (selectedOutItem.current_stock < qty) {
      toast.error(
        `Stok "${selectedOutItem.name}" tidak mencukupi (tersedia: ${formatQtyNumber(selectedOutItem.current_stock)} ${selectedOutItem.unit}). Silakan isi saldo awal di tab "Penyesuaian Stok".`
      );
      return;
    }

    setSavingOut(true);
    try {
      const { error } = await (supabase as any).rpc('warehouse_record_stock_out_v2', {
        p_master_item_id: outItemId,
        p_target_store_id: outBranchId,
        p_tx_date: outDate,
        p_quantity: qty,
        p_target_role: outTargetRole,
        p_target_user_id: outTargetUserId || null,
        p_notes: outNotes.trim() || null,
      });
      if (error) throw error;

      toast.success(
        `Pengiriman "${selectedOutItem.name}" (-${formatQtyNumber(qty)} ${selectedOutItem.unit}) ke Cabang ${getBranchShortNameById(outBranchId)} tercatat (Status: SHIPPED).`
      );
      setOutBranchId('');
      setOutItemId('');
      setOutQty('');
      setOutTargetRole('ALL');
      setOutTargetUserId('');
      setOutNotes('');
      if (outNotesRef.current) outNotesRef.current.style.height = '46px';
      refreshAll();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal mencatat barang keluar'));
    } finally {
      setSavingOut(false);
    }
  };

  const handleAddAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjItemId || !selectedAdjItem) {
      toast.error('Pilih barang yang ingin disesuaikan stoknya.');
      return;
    }
    if (computedAdjDelta === 0) {
      toast.error('Selisih penyesuaian stok tidak boleh 0.');
      return;
    }
    if (adjReason.trim().length < 3) {
      toast.error('Alasan / catatan penyesuaian stok wajib diisi (minimal 3 karakter).');
      return;
    }

    setSavingAdj(true);
    try {
      const { error } = await (supabase as any).rpc('warehouse_record_adjustment', {
        p_master_item_id: adjItemId,
        p_tx_date: adjDate,
        p_delta: computedAdjDelta,
        p_reason: adjReason.trim(),
      });
      if (error) throw error;

      toast.success(
        `Penyesuaian stok "${selectedAdjItem.name}" (${computedAdjDelta > 0 ? '+' : ''}${formatQtyNumber(computedAdjDelta)} ${selectedAdjItem.unit}) tersimpan!`
      );
      setAdjItemId('');
      setAdjValue('');
      setAdjReason('');
      if (adjReasonRef.current) adjReasonRef.current.style.height = '46px';
      refreshAll();
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal menyimpan penyesuaian stok'));
    } finally {
      setSavingAdj(false);
    }
  };

  const handleSendRecapWA = (txType: 'in' | 'out') => {
    if (!ownerWaNumber) {
      toast.error(
        'Nomor WA Owner belum diatur! Owner dapat mengisinya di menu Cabang → Pengaturan Toko.'
      );
      return;
    }
    // Only send non-voided transactions in WA recap
    const rows = (txType === 'in' ? filteredIn : filteredOut)
      .filter((r) => r.status !== 'VOIDED')
      .map((r) => ({
        ...r,
        category_unit: r.unit_snapshot || r.category_unit,
      })) as unknown as WarehouseTransaction88[];

    const msg = buildWarehouseRecapWAMessage({
      txType,
      periodLabel: filterLabel,
      rows,
      storeNameMap,
    });
    window.open(buildWhatsAppUrl(ownerWaNumber, msg), '_blank', 'noopener,noreferrer');
    toast.success(`Membuka WhatsApp Owner (${ownerWaNumber}) dengan rekap Gudang!`);
  };

  const handleExportExcel = async (txType: 'in' | 'out') => {
    setExporting(true);
    try {
      const rows = (txType === 'in' ? filteredIn : filteredOut)
        .filter((r) => r.status !== 'VOIDED')
        .map((r) => ({
          ...r,
          category_unit: r.unit_snapshot || r.category_unit,
        })) as unknown as WarehouseTransaction88[];

      const stockSummary: WarehouseStockSummary88[] = stockOverviewRows.map((s) => ({
        item_name: s.item.name,
        category_unit: s.item.unit,
        total_in: s.totalIn,
        total_out: s.totalOut,
        remaining_stock: s.item.current_stock,
        is_low_stock: s.isLow,
      }));

      await exportWarehouseToExcel({
        txType,
        periodLabel: filterLabel,
        rows,
        stockSummary,
        storeNameMap,
      });
      toast.success('File Excel rekap Gudang (.xlsx) berhasil diunduh!');
    } catch (err) {
      toast.error(extractWarehouseErrorMessage(err, 'Gagal export Excel gudang'));
    } finally {
      setExporting(false);
    }
  };

  const canConfirmReceiptForRow = (row: WarehouseTransactionRow) => {
    if (row.journal_type !== 'OUT' || row.status !== 'SHIPPED') return false;
    if (isOwner) return true;
    return Boolean(row.target_store_id && accessibleStoreIdSet.has(row.target_store_id));
  };

  const renderFilterAndActionsBar = (txType: 'in' | 'out') => (
    <div className="rounded-xl border bg-slate-50/80 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-extrabold uppercase text-slate-500 flex items-center gap-1">
          <Calendar className="h-4 w-4 text-blue-600" />
          Filter:
        </span>
        {(
          [
            { id: 'daily', label: 'Harian' },
            { id: 'monthly', label: 'Bulanan' },
            { id: 'custom', label: 'Custom Tanggal' },
          ] as Array<{ id: FilterMode; label: string }>
        ).map((m) => (
          <Button
            key={m.id}
            type="button"
            size="sm"
            variant={filterMode === m.id ? 'default' : 'outline'}
            onClick={() => setFilterMode(m.id)}
            className="h-9 font-bold text-xs"
          >
            {m.label}
          </Button>
        ))}

        {filterMode === 'daily' && (
          <Input
            type="date"
            value={filterDay}
            onChange={(e) => setFilterDay(e.target.value)}
            className="h-9 w-40 bg-white text-xs"
          />
        )}
        {filterMode === 'monthly' && (
          <Input
            type="month"
            value={filterMonth}
            onChange={(e) => setFilterMonth(e.target.value)}
            className="h-9 w-40 bg-white text-xs"
          />
        )}
        {filterMode === 'custom' && (
          <div className="flex items-center gap-1.5">
            <Input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="h-9 w-36 bg-white text-xs"
            />
            <span className="text-xs font-bold text-slate-500">s/d</span>
            <Input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="h-9 w-36 bg-white text-xs"
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          onClick={() => handleSendRecapWA(txType)}
          className="h-10 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl whitespace-nowrap"
        >
          <MessageCircle className="h-4 w-4 mr-1.5" />
          Kirim Rekap ke WA
        </Button>
        {actionPermissions.can_export_excel && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={exporting}
            onClick={() => void handleExportExcel(txType)}
            className="h-10 px-3.5 border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50 font-bold text-xs rounded-xl whitespace-nowrap"
          >
            <FileSpreadsheet className="h-4 w-4 mr-1.5" />
            Export Excel (.xlsx)
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-5 pb-8">
      {/* Page Header — Clear "Gudang Pusat" context badge (Paket 4) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
              <Boxes className="h-6 w-6 text-blue-600" />
              Gudang &amp; Distribusi Cabang
            </h1>
            <Badge className="bg-slate-900 text-white font-extrabold text-xs px-2.5 py-0.5 gap-1">
              <Building2 className="h-3.5 w-3.5" />
              Gudang Pusat
            </Badge>
          </div>
          <p className="text-sm text-slate-600 mt-0.5">
            Kelola Master Barang, stok masuk supplier, distribusi &amp; konfirmasi terima cabang, penyesuaian opname, serta audit log gudang.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setAuditModalOpen(true)}
            className="h-11 px-4 font-bold rounded-xl border-slate-300 bg-white"
          >
            <History className="h-4 w-4 mr-1.5 text-blue-600" />
            Audit Gudang
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={refetchingItems || refetchingTx}
            onClick={refreshAll}
            className="h-11 px-4 font-bold rounded-xl"
          >
            <RefreshCw
              className={`h-4 w-4 mr-1.5 ${refetchingItems || refetchingTx ? 'animate-spin' : ''}`}
            />
            Segarkan
          </Button>
        </div>
      </div>

      {/* Clean KPI Summary Cards (Strictly excludes VOIDED, VOID_REVERSAL, & ADJUST from Masuk/Keluar) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="border-slate-200 rounded-2xl">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-slate-500">Master Barang Aktif</p>
              <p className="text-2xl font-black text-slate-900 mt-0.5">{kpi.activeItemsCount}</p>
              <p className="text-[11px] text-slate-500">Terdaftar di Gudang Pusat</p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Package className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-emerald-200 bg-emerald-50/40 rounded-2xl">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-emerald-700">Masuk / Keluar Aktif</p>
              <p className="text-2xl font-black text-emerald-900 mt-0.5">
                {kpi.supplierInCount + kpi.branchOutCount}
              </p>
              <p className="text-[11px] text-emerald-800">
                Masuk: <b>{kpi.supplierInCount}</b> • Keluar: <b>{kpi.branchOutCount}</b> (non-void)
              </p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Boxes className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card
          className={`rounded-2xl ${
            kpi.pendingReceiptCount > 0 ? 'border-amber-300 bg-amber-50/60' : 'border-slate-200'
          }`}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-amber-800">Menunggu Konfirmasi</p>
              <p className="text-2xl font-black text-amber-900 mt-0.5">{kpi.pendingReceiptCount}</p>
              <p className="text-[11px] text-amber-800">
                {kpi.pendingReceiptCount > 0
                  ? 'Kiriman SHIPPED belum diterima'
                  : 'Semua kiriman sudah diterima'}
              </p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Truck className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>

        <Card
          className={`rounded-2xl ${
            kpi.lowStockCount > 0 ? 'border-red-300 bg-red-50/60' : 'border-slate-200'
          }`}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-red-700">Stok Menipis (&le; Min)</p>
              <p className="text-2xl font-black text-red-700 mt-0.5">{kpi.lowStockCount}</p>
              <p className="text-[11px] text-red-800">
                {kpi.lowStockCount > 0
                  ? 'Stok <= batas minimal barang'
                  : 'Semua stok di atas batas minimal'}
              </p>
            </div>
            <div className="h-11 w-11 rounded-xl bg-red-100 text-red-600 flex items-center justify-center">
              <AlertTriangle className="h-6 w-6" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 5 Main Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as WarehouseTab)}
        className="space-y-4"
      >
        <TabsList className="h-auto p-1 bg-white border rounded-xl flex flex-wrap gap-1 w-full">
          <TabsTrigger value="in" className="h-10 px-3.5 font-bold rounded-lg gap-1.5 text-xs sm:text-sm">
            <ArrowDownToLine className="h-4 w-4 text-emerald-600" />
            Barang Masuk
          </TabsTrigger>
          <TabsTrigger value="out" className="h-10 px-3.5 font-bold rounded-lg gap-1.5 text-xs sm:text-sm">
            <ArrowUpFromLine className="h-4 w-4 text-blue-600" />
            Barang Keluar ke Cabang
            {kpi.pendingReceiptCount > 0 && (
              <Badge className="ml-1 bg-amber-500 text-white text-[10px] px-1.5">
                {kpi.pendingReceiptCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="stock" className="h-10 px-3.5 font-bold rounded-lg gap-1.5 text-xs sm:text-sm">
            <Boxes className="h-4 w-4 text-purple-600" />
            Sisa Stok Otomatis
            {kpi.lowStockCount > 0 && (
              <Badge variant="destructive" className="ml-1 text-[10px] px-1.5">
                {kpi.lowStockCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="adjust" className="h-10 px-3.5 font-bold rounded-lg gap-1.5 text-xs sm:text-sm">
            <SlidersHorizontal className="h-4 w-4 text-indigo-600" />
            Penyesuaian Stok
          </TabsTrigger>
          <TabsTrigger value="master" className="h-10 px-3.5 font-bold rounded-lg gap-1.5 text-xs sm:text-sm">
            <Package className="h-4 w-4 text-slate-700" />
            Master Barang
            <Badge variant="secondary" className="ml-1 text-[10px] px-1.5">
              {masterItems.length}
            </Badge>
          </TabsTrigger>
        </TabsList>

        {/* ================= TAB 1: BARANG MASUK ================= */}
        <TabsContent value="in" className="space-y-4">
          <Card className="border-emerald-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-emerald-50/40">
              <CardTitle className="text-base font-extrabold text-emerald-950 flex items-center gap-2">
                <Plus className="h-5 w-5 text-emerald-600" />
                Input Barang Masuk — Gudang Pusat
              </CardTitle>
              <CardDescription>
                Catat penerimaan stok dari supplier. Pilih barang dari <b>Master Barang</b> (satuan terisi otomatis).
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleAddStockIn} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
                  <div className="md:col-span-3 space-y-1">
                    <Label className="text-xs font-bold flex items-center justify-between">
                      <span>Tanggal *</span>
                      <span className="text-[11px] font-semibold text-emerald-700">
                        {formatDateIndoShort(inDate)}
                      </span>
                    </Label>
                    <Input
                      type="date"
                      value={inDate}
                      onChange={(e) => setInDate(e.target.value)}
                      className="h-11"
                      required
                    />
                  </div>

                  <div className="md:col-span-5 space-y-1">
                    <Label className="text-xs font-bold">Nama Barang (Master Barang) *</Label>
                    <WarehouseItemCombobox
                      items={masterItems}
                      value={inItemId}
                      onChange={setInItemId}
                      placeholder="Pilih atau cari Nama Barang..."
                      isOwner={isOwner}
                      onQuickAddNew={() => setQuickAddMasterOpen(true)}
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-xs font-bold">Satuan &amp; Acuan (Auto)</Label>
                    <Input
                      value={
                        selectedInItem
                          ? `${selectedInItem.unit} • ${formatRp(selectedInItem.unit_price ?? 0)}`
                          : ''
                      }
                      readOnly
                      placeholder="Otomatis"
                      className="h-11 bg-slate-100 font-semibold text-xs text-slate-700 cursor-not-allowed"
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-xs font-bold">Qty Masuk *</Label>
                    <Input
                      type="number"
                      min={0.5}
                      step="0.5"
                      value={inQty}
                      onChange={(e) => setInQty(e.target.value)}
                      placeholder="10"
                      className="h-11 font-bold"
                      required
                    />
                  </div>

                  <div className="md:col-span-5 space-y-1">
                    <Label className="text-xs font-bold">Supplier / Sumber (Opsional)</Label>
                    <Input
                      value={inSupplier}
                      onChange={(e) => setInSupplier(e.target.value)}
                      placeholder="Contoh: CV Bersih Makmur Supplier"
                      className="h-11"
                    />
                  </div>

                  <div className="md:col-span-7 space-y-1">
                    <Label className="text-xs font-bold">Catatan (Opsional)</Label>
                    <Textarea
                      ref={inNotesRef}
                      rows={1}
                      value={inNotes}
                      onChange={(e) => {
                        setInNotes(e.target.value);
                        autoResizeTextarea(e.target);
                      }}
                      placeholder="Catatan batch, no. faktur, atau kondisi barang..."
                      className="min-h-[46px] resize-none overflow-hidden py-2.5"
                    />
                  </div>
                </div>

                {/* Full-width responsive submit button */}
                <Button
                  type="submit"
                  disabled={savingIn || !inItemId}
                  className="w-full h-12 px-6 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm rounded-xl whitespace-nowrap"
                >
                  {savingIn ? 'Menyimpan Barang Masuk...' : 'Simpan Barang Masuk ke Gudang Pusat'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 space-y-3">
              <CardTitle className="text-base font-extrabold text-slate-900">
                Riwayat Barang Masuk ({filteredIn.length})
              </CardTitle>
              {renderFilterAndActionsBar('in')}
            </CardHeader>
            <CardContent className="p-0">
              {loadingTx ? (
                <p className="py-8 text-center text-sm text-slate-500">Memuat data gudang...</p>
              ) : filteredIn.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Belum ada catatan barang masuk pada periode {filterLabel}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-bold">Tanggal</TableHead>
                        <TableHead className="font-bold">Nama Barang</TableHead>
                        <TableHead className="font-bold">Satuan</TableHead>
                        <TableHead className="font-bold text-center">Qty</TableHead>
                        <TableHead className="font-bold">Supplier</TableHead>
                        <TableHead className="font-bold">Status</TableHead>
                        <TableHead className="font-bold">Catatan / Petugas</TableHead>
                        <TableHead className="font-bold text-right">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredIn.map((row) => {
                        const isVoided = row.status === 'VOIDED';
                        const statusMeta = WAREHOUSE_STATUS_META[row.status];
                        const canEdit = canOwnerEditWarehouseTx(row, isOwner);
                        return (
                          <TableRow
                            key={row.id}
                            className={isVoided ? 'opacity-60 bg-rose-50/30' : ''}
                          >
                            <TableCell className="text-xs font-semibold whitespace-nowrap">
                              {formatDateIndoShort(row.tx_date)}
                            </TableCell>
                            <TableCell
                              className={`font-bold text-slate-900 ${isVoided ? 'line-through text-slate-500' : ''}`}
                            >
                              {row.item_name}
                            </TableCell>
                            <TableCell className="text-xs">
                              {row.unit_snapshot || row.category_unit}
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge
                                className={
                                  isVoided
                                    ? 'bg-slate-200 text-slate-600 line-through font-bold'
                                    : 'bg-emerald-100 text-emerald-900 font-extrabold'
                                }
                              >
                                +{formatQtyNumber(row.quantity)}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs">{row.supplier_or_source || '-'}</TableCell>
                            <TableCell>
                              <Badge className={`border text-[11px] font-bold ${statusMeta.colorClass}`}>
                                {statusMeta.label}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs text-slate-600 max-w-[240px]">
                              <p>{row.notes || '-'}</p>
                              <p className="text-[11px] text-slate-400">
                                Oleh: {row.recorded_by_name}
                              </p>
                              {isVoided && row.void_reason && (
                                <p className="text-[11px] font-bold text-rose-700 mt-0.5">
                                  Void: &ldquo;{row.void_reason}&rdquo; ({row.voided_by_name})
                                </p>
                              )}
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              {!isVoided && (
                                <div className="inline-flex items-center gap-1.5">
                                  {canEdit && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => setEditTarget(row)}
                                      className="h-8 px-2.5 text-xs font-bold border-amber-300 text-amber-900 hover:bg-amber-50"
                                    >
                                      <Edit2 className="h-3.5 w-3.5 mr-1" />
                                      Edit
                                    </Button>
                                  )}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setVoidTarget(row)}
                                    className="h-8 px-2.5 text-xs font-bold border-rose-300 text-rose-700 hover:bg-rose-50"
                                  >
                                    <Ban className="h-3.5 w-3.5 mr-1" />
                                    Void
                                  </Button>
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= TAB 2: BARANG KELUAR KE CABANG ================= */}
        <TabsContent value="out" className="space-y-4">
          <Card className="border-blue-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-blue-50/40">
              <CardTitle className="text-base font-extrabold text-blue-950 flex items-center gap-2">
                <ArrowUpFromLine className="h-5 w-5 text-blue-600" />
                Input Distribusi: Gudang Pusat &rarr; Cabang Tujuan
              </CardTitle>
              <CardDescription>
                Memotong stok Gudang Pusat secara atomik dengan status <b>SHIPPED</b>. Penerima resmi tercatat otomatis saat cabang mengklik <b>Konfirmasi Diterima</b>.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleAddStockOut} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
                  <div className="md:col-span-3 space-y-1">
                    <Label className="text-xs font-bold flex items-center justify-between">
                      <span>Tanggal Kirim *</span>
                      <span className="text-[11px] font-semibold text-blue-700">
                        {formatDateIndoShort(outDate)}
                      </span>
                    </Label>
                    <Input
                      type="date"
                      value={outDate}
                      onChange={(e) => setOutDate(e.target.value)}
                      className="h-11"
                      required
                    />
                  </div>

                  <div className="md:col-span-3 space-y-1">
                    <Label className="text-xs font-bold">Cabang Tujuan *</Label>
                    <Select
                      value={outBranchId}
                      onValueChange={(nextStoreId) => {
                        setOutBranchId(nextStoreId);
                        setOutTargetUserId('');
                      }}
                    >
                      <SelectTrigger className="h-11 font-bold bg-white">
                        <SelectValue placeholder="Pilih Cabang Tujuan..." />
                      </SelectTrigger>
                      <SelectContent>
                        {activeBranches.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="md:col-span-6 space-y-1">
                    <Label className="text-xs font-bold">Nama Barang (Master Barang) *</Label>
                    <WarehouseItemCombobox
                      items={masterItems}
                      value={outItemId}
                      onChange={setOutItemId}
                      placeholder="Pilih atau cari Nama Barang..."
                      isOwner={isOwner}
                      onQuickAddNew={() => setQuickAddMasterOpen(true)}
                    />
                  </div>

                  <div className="md:col-span-3 space-y-1">
                    <Label className="text-xs font-bold">Satuan &amp; Harga Acuan (Auto)</Label>
                    <Input
                      value={
                        selectedOutItem
                          ? `${selectedOutItem.unit} • ${formatRp(selectedOutItem.unit_price ?? 0)}`
                          : ''
                      }
                      readOnly
                      placeholder="Otomatis"
                      className="h-11 bg-slate-100 font-semibold text-xs text-slate-700 cursor-not-allowed"
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-xs font-bold">
                      Qty Kirim *
                      {selectedOutItem && outQtyNum > 0 && (selectedOutItem.unit_price ?? 0) > 0 && (
                        <span className="ml-1 text-[10px] text-blue-700">
                          ({formatRp(outQtyNum * (selectedOutItem.unit_price ?? 0))})
                        </span>
                      )}
                    </Label>
                    <Input
                      type="number"
                      min={0.5}
                      step="0.5"
                      value={outQty}
                      onChange={(e) => setOutQty(e.target.value)}
                      placeholder="2"
                      className="h-11 font-bold"
                      required
                    />
                  </div>

                  <div className="md:col-span-3 space-y-1">
                    <Label className="text-xs font-bold">Target Penerima / Divisi</Label>
                    <Select
                      value={outTargetRole}
                      onValueChange={(v) => {
                        setOutTargetRole(v as WarehouseTargetRole);
                        setOutTargetUserId('');
                      }}
                    >
                      <SelectTrigger className="h-11 font-semibold bg-white">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {WAREHOUSE_TARGET_ROLE_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="md:col-span-4 space-y-1">
                    <Label className="text-xs font-bold">
                      Ditujukan ke Staf <span className="font-normal text-slate-500">(Opsional)</span>
                    </Label>
                    <Select
                      disabled={!outBranchId}
                      value={outTargetUserId || '__ALL_STAFF__'}
                      onValueChange={(v) => setOutTargetUserId(v === '__ALL_STAFF__' ? '' : v)}
                    >
                      <SelectTrigger className="h-11 bg-white disabled:bg-slate-100">
                        <SelectValue
                          placeholder={
                            outBranchId
                              ? 'Semua staf sesuai divisi'
                              : 'Pilih cabang tujuan dulu'
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__ALL_STAFF__">
                          {outBranchId ? 'Semua staf sesuai divisi' : 'Pilih cabang tujuan dulu'}
                        </SelectItem>
                        {eligibleOutStaff.map((st) => (
                          <SelectItem key={st.id} value={st.id}>
                            {st.full_name} (
                            {st.app_role === 'kasir' && st.can_iron
                              ? 'Kasir • Setrika'
                              : st.app_role === 'kasir'
                                ? 'Kasir'
                                : 'Bagian Setrika'}
                            )
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="md:col-span-12 space-y-1">
                    <Label className="text-xs font-bold">Catatan Pengiriman (Opsional)</Label>
                    <Textarea
                      ref={outNotesRef}
                      rows={1}
                      value={outNotes}
                      onChange={(e) => {
                        setOutNotes(e.target.value);
                        autoResizeTextarea(e.target);
                      }}
                      placeholder="Catatan pengiriman atau kurir (opsional)..."
                      className="min-h-[46px] resize-none overflow-hidden py-2.5"
                    />
                  </div>
                </div>

                {isOutStockInsufficient && selectedOutItem && (
                  <div className="rounded-xl border-2 border-rose-300 bg-rose-50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-950">
                    <span className="font-bold flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                      Stok &ldquo;{selectedOutItem.name}&rdquo; tidak mencukupi (tersedia:{' '}
                      {formatQtyNumber(selectedOutItem.current_stock)} {selectedOutItem.unit}, diminta:{' '}
                      {formatQtyNumber(outQtyNum)} {selectedOutItem.unit}). Isi saldo awal dulu di tab Penyesuaian Stok!
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAdjItemId(selectedOutItem.id);
                        setAdjMode('add');
                        setActiveTab('adjust');
                      }}
                      className="h-8 bg-white border-rose-300 text-rose-800 font-bold text-xs"
                    >
                      Buka Penyesuaian Stok
                    </Button>
                  </div>
                )}

                {/* Full-width responsive submit button with whitespace-nowrap */}
                <Button
                  type="submit"
                  disabled={savingOut || !outBranchId || !outItemId || isOutStockInsufficient}
                  className="w-full h-12 px-6 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm rounded-xl whitespace-nowrap"
                >
                  {savingOut ? 'Memproses Pengiriman...' : 'Kirim ke Cabang (Status: SHIPPED)'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 space-y-3">
              <CardTitle className="text-base font-extrabold text-slate-900">
                Riwayat Barang Keluar ke Cabang ({filteredOut.length})
              </CardTitle>
              {renderFilterAndActionsBar('out')}
            </CardHeader>
            <CardContent className="p-0">
              {loadingTx ? (
                <p className="py-8 text-center text-sm text-slate-500">Memuat data distribusi...</p>
              ) : filteredOut.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Belum ada catatan distribusi cabang pada periode {filterLabel}.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-bold">Tanggal</TableHead>
                        <TableHead className="font-bold">Cabang Tujuan</TableHead>
                        <TableHead className="font-bold">Nama Barang</TableHead>
                        <TableHead className="font-bold">Satuan</TableHead>
                        <TableHead className="font-bold text-center">Qty</TableHead>
                        <TableHead className="font-bold text-right">Nilai (Snapshot)</TableHead>
                        <TableHead className="font-bold">Status</TableHead>
                        <TableHead className="font-bold">Penerima &amp; Catatan</TableHead>
                        <TableHead className="font-bold text-right">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredOut.map((row) => {
                        const isVoided = row.status === 'VOIDED';
                        const code = getBranchCodeByStore(row.target_store_id);
                        const statusMeta = WAREHOUSE_STATUS_META[row.status];
                        const canConfirm = canConfirmReceiptForRow(row);
                        const canEdit = canOwnerEditWarehouseTx(row, isOwner);

                        return (
                          <TableRow
                            key={row.id}
                            className={isVoided ? 'opacity-60 bg-rose-50/30' : ''}
                          >
                            <TableCell className="text-xs font-semibold whitespace-nowrap">
                              {formatDateIndoShort(row.tx_date)}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <Badge className="bg-blue-100 text-blue-900 font-bold text-xs">
                                {getBranchShortNameById(row.target_store_id)} ({code})
                              </Badge>
                            </TableCell>
                            <TableCell
                              className={`font-bold text-slate-900 ${isVoided ? 'line-through text-slate-500' : ''}`}
                            >
                              {row.item_name}
                            </TableCell>
                            <TableCell className="text-xs">
                              {row.unit_snapshot || row.category_unit}
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge
                                className={
                                  isVoided
                                    ? 'bg-slate-200 text-slate-600 line-through font-bold'
                                    : 'bg-blue-600 text-white font-extrabold'
                                }
                              >
                                -{formatQtyNumber(row.quantity)}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right text-xs whitespace-nowrap">
                              <p className={`font-extrabold ${isVoided ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                                {formatRp(Number(row.quantity || 0) * Number(row.unit_price_snapshot ?? 0))}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                @{formatRp(row.unit_price_snapshot ?? 0)}
                              </p>
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <Badge className={`border text-[11px] font-bold ${statusMeta.colorClass}`}>
                                {statusMeta.label}
                              </Badge>
                              {row.status === 'RECEIVED' && row.received_at && (
                                <p className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                                  {formatDateTimeIndoShort(row.received_at)}
                                </p>
                              )}
                            </TableCell>
                            <TableCell className="text-xs text-slate-700 max-w-[280px] space-y-0.5">
                              {(() => {
                                const targetLabel = formatWarehouseTargetSummary(row);
                                const actual = resolveWarehouseActualReceiver(row);
                                return (
                                  <>
                                    <p className="font-semibold text-slate-800">
                                      Target: <span className="font-bold">{targetLabel}</span>
                                    </p>
                                    {row.status === 'RECEIVED' && actual.receiverName && (
                                      <p className="font-bold text-emerald-800">
                                        Diterima: {actual.receiverName}
                                        {actual.receiverRoleLabel ? ` • ${actual.receiverRoleLabel}` : ''}
                                      </p>
                                    )}
                                    {row.status === 'RECEIVED' && actual.isDifferentFromTarget && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] font-semibold border-amber-300 bg-amber-50 text-amber-900 px-1.5 py-0"
                                      >
                                        Diterima staf/divisi lain
                                      </Badge>
                                    )}
                                    {row.notes && (
                                      <p className="text-slate-500">Kirim: {row.notes}</p>
                                    )}
                                    {actual.receivedNote && (
                                      <p className="text-[11px] text-emerald-800 font-semibold">
                                        Terima: &ldquo;{actual.receivedNote}&rdquo;
                                      </p>
                                    )}
                                    {isVoided && row.void_reason && (
                                      <p className="text-[11px] font-bold text-rose-700">
                                        Void: &ldquo;{row.void_reason}&rdquo; ({row.voided_by_name})
                                      </p>
                                    )}
                                  </>
                                );
                              })()}
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap">
                              {!isVoided && (
                                <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                                  {canConfirm && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      onClick={() => setConfirmReceiptTarget(row)}
                                      className="h-8 px-2.5 text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                                      Konfirmasi Diterima
                                    </Button>
                                  )}
                                  {canEdit && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() => setEditTarget(row)}
                                      className="h-8 px-2.5 text-xs font-bold border-amber-300 text-amber-900 hover:bg-amber-50"
                                    >
                                      <Edit2 className="h-3.5 w-3.5 mr-1" />
                                      Edit
                                    </Button>
                                  )}
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setVoidTarget(row)}
                                    className="h-8 px-2.5 text-xs font-bold border-rose-300 text-rose-700 hover:bg-rose-50"
                                  >
                                    <Ban className="h-3.5 w-3.5 mr-1" />
                                    Void
                                  </Button>
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= TAB 3: SISA STOK OTOMATIS ================= */}
        <TabsContent value="stock">
          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-slate-50/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base font-extrabold text-slate-900">
                    Sisa Stok Gudang Pusat (Berdasarkan Master Barang &amp; Jurnal Aktif)
                  </CardTitle>
                  <CardDescription>
                    Status menipis menggunakan batas <b>Stok Berjalan &le; Stok Minimal</b> masing-masing barang.
                  </CardDescription>
                </div>
                {actionPermissions.can_export_excel && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={exporting}
                    onClick={() => void handleExportExcel('out')}
                    className="h-10 border-emerald-300 text-emerald-800 font-bold whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-4 w-4 mr-1.5" />
                    Export Stok + Distribusi (.xlsx)
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {stockOverviewRows.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Belum ada barang aktif di Master Barang.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-bold">Nama Barang</TableHead>
                        <TableHead className="font-bold">Satuan</TableHead>
                        <TableHead className="font-bold text-center">Masuk Supplier</TableHead>
                        <TableHead className="font-bold text-center">Keluar Cabang</TableHead>
                        <TableHead className="font-bold text-center">Penyesuaian</TableHead>
                        <TableHead className="font-bold text-center">Batas Min</TableHead>
                        <TableHead className="font-bold text-center">Sisa Stok</TableHead>
                        <TableHead className="font-bold text-center">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {stockOverviewRows.map(({ item, totalIn, totalOut, totalAdjust, isLow }) => (
                        <TableRow key={item.id} className={isLow ? 'bg-red-50/70' : ''}>
                          <TableCell className="font-extrabold text-slate-900">
                            {item.name}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">{item.unit}</TableCell>
                          <TableCell className="text-center font-bold text-emerald-700">
                            +{formatQtyNumber(totalIn)}
                          </TableCell>
                          <TableCell className="text-center font-bold text-blue-700">
                            -{formatQtyNumber(totalOut)}
                          </TableCell>
                          <TableCell className="text-center font-semibold text-purple-700">
                            {totalAdjust > 0
                              ? `+${formatQtyNumber(totalAdjust)}`
                              : formatQtyNumber(totalAdjust)}
                          </TableCell>
                          <TableCell className="text-center text-xs font-bold text-slate-600">
                            {formatQtyNumber(item.min_stock)}
                          </TableCell>
                          <TableCell className="text-center">
                            <span
                              className={`text-lg font-black ${
                                isLow ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {formatQtyNumber(item.current_stock)}
                            </span>
                          </TableCell>
                          <TableCell className="text-center whitespace-nowrap">
                            {isLow ? (
                              <Badge variant="destructive" className="font-bold text-xs">
                                <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                                Menipis (&le; {formatQtyNumber(item.min_stock)})
                              </Badge>
                            ) : (
                              <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-xs">
                                Stok Aman
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= TAB 4: PENYESUAIAN STOK (ADJUST & VOID_REVERSAL) ================= */}
        <TabsContent value="adjust" className="space-y-4">
          <Card className="border-purple-200 rounded-2xl bg-white">
            <CardHeader className="pb-3 border-b bg-purple-50/40">
              <CardTitle className="text-base font-extrabold text-purple-950 flex items-center gap-2">
                <ClipboardEdit className="h-5 w-5 text-purple-600" />
                Input Penyesuaian Stok / Saldo Awal / Stok Opname (ADJUST)
              </CardTitle>
              <CardDescription>
                Gunakan untuk mengisi saldo awal barang lama (mis. <b>Plastik 50</b>) atau menyamakan stok sistem dengan hasil hitung fisik opname. Tidak dicampur ke metrik pembelian supplier.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4">
              <form onSubmit={handleAddAdjustment} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
                  <div className="md:col-span-3 space-y-1">
                    <Label className="text-xs font-bold flex items-center justify-between">
                      <span>Tanggal Opname *</span>
                      <span className="text-[11px] font-semibold text-purple-700">
                        {formatDateIndoShort(adjDate)}
                      </span>
                    </Label>
                    <Input
                      type="date"
                      value={adjDate}
                      onChange={(e) => setAdjDate(e.target.value)}
                      className="h-11"
                      required
                    />
                  </div>

                  <div className="md:col-span-5 space-y-1">
                    <Label className="text-xs font-bold">Nama Barang *</Label>
                    <WarehouseItemCombobox
                      items={masterItems}
                      value={adjItemId}
                      onChange={setAdjItemId}
                      placeholder="Pilih barang untuk penyesuaian stok..."
                      isOwner={isOwner}
                      onQuickAddNew={() => setQuickAddMasterOpen(true)}
                      includeInactive
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-xs font-bold">Mode Penyesuaian</Label>
                    <Select
                      value={adjMode}
                      onValueChange={(v) => setAdjMode(v as AdjustInputMode)}
                    >
                      <SelectTrigger className="h-11 bg-white font-semibold">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="add">Tambah Stok (+)</SelectItem>
                        <SelectItem value="subtract">Kurangi Stok (-)</SelectItem>
                        <SelectItem value="set_physical">Set Stok Fisik</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-xs font-bold">
                      {adjMode === 'set_physical' ? 'Stok Fisik Baru *' : 'Jumlah Selisih *'}
                    </Label>
                    <Input
                      type="number"
                      min={adjMode === 'set_physical' ? 0 : 0.5}
                      step="0.5"
                      value={adjValue}
                      onChange={(e) => setAdjValue(e.target.value)}
                      placeholder="Contoh: 20"
                      className="h-11 font-bold"
                      required
                    />
                  </div>

                  <div className="md:col-span-12 space-y-1">
                    <Label className="text-xs font-bold">Alasan / Catatan Penyesuaian (Wajib) *</Label>
                    <Textarea
                      ref={adjReasonRef}
                      rows={1}
                      value={adjReason}
                      onChange={(e) => {
                        setAdjReason(e.target.value);
                        autoResizeTextarea(e.target);
                      }}
                      placeholder="Contoh: Input saldo awal gudang / hasil stok opname akhir bulan..."
                      className="min-h-[46px] resize-none overflow-hidden py-2.5"
                      required
                    />
                  </div>
                </div>

                {selectedAdjItem && computedAdjDelta !== 0 && (
                  <div className="rounded-xl border border-purple-200 bg-purple-50/70 p-3 text-xs text-purple-950 font-semibold">
                    Pratinjau Stok <b>{selectedAdjItem.name}</b>:{' '}
                    <b>
                      {formatQtyNumber(selectedAdjItem.current_stock)} {selectedAdjItem.unit}
                    </b>{' '}
                    &rarr;{' '}
                    <b className="text-purple-800">
                      {formatQtyNumber(selectedAdjItem.current_stock + computedAdjDelta)}{' '}
                      {selectedAdjItem.unit}
                    </b>{' '}
                    (Selisih: {computedAdjDelta > 0 ? '+' : ''}
                    {formatQtyNumber(computedAdjDelta)})
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={savingAdj || !adjItemId || computedAdjDelta === 0 || adjReason.trim().length < 3}
                  className="w-full h-12 px-6 bg-purple-600 hover:bg-purple-700 text-white font-extrabold text-sm rounded-xl whitespace-nowrap"
                >
                  {savingAdj ? 'Menyimpan Penyesuaian...' : 'Simpan Penyesuaian Stok (ADJUST)'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card className="border-slate-200 rounded-2xl bg-white">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-extrabold text-slate-900">
                Riwayat Penyesuaian (ADJUST) &amp; Jurnal Balik Void ({adjustAndReversalRows.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {adjustAndReversalRows.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Belum ada catatan penyesuaian stok atau jurnal balik void.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-slate-50">
                        <TableHead className="font-bold">Tanggal</TableHead>
                        <TableHead className="font-bold">Jenis Jurnal</TableHead>
                        <TableHead className="font-bold">Nama Barang</TableHead>
                        <TableHead className="font-bold text-center">Perubahan</TableHead>
                        <TableHead className="font-bold">Petugas</TableHead>
                        <TableHead className="font-bold">Alasan / Catatan</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {adjustAndReversalRows.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell className="text-xs font-semibold whitespace-nowrap">
                            {formatDateIndoShort(row.tx_date)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Badge
                              className={
                                row.journal_type === 'VOID_REVERSAL'
                                  ? 'bg-rose-100 text-rose-900 border border-rose-300 text-[11px] font-bold'
                                  : 'bg-purple-100 text-purple-900 border border-purple-300 text-[11px] font-bold'
                              }
                            >
                              {row.journal_type}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-bold text-slate-900">
                            {row.item_name} ({row.unit_snapshot || row.category_unit})
                          </TableCell>
                          <TableCell className="text-center">
                            <Badge
                              className={
                                row.tx_type === 'in'
                                  ? 'bg-emerald-100 text-emerald-900 font-extrabold'
                                  : 'bg-amber-100 text-amber-950 font-extrabold'
                              }
                            >
                              {row.tx_type === 'in' ? '+' : '-'}
                              {formatQtyNumber(row.quantity)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">{row.recorded_by_name}</TableCell>
                          <TableCell className="text-xs text-slate-700">{row.notes || '-'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= TAB 5: MASTER BARANG ================= */}
        <TabsContent value="master">
          <MasterItemsTab
            items={masterItems}
            isLoading={loadingItems}
            isOwner={isOwner}
            onChanged={refreshAll}
            externalAddOpen={quickAddMasterOpen}
            onExternalAddOpenChange={setQuickAddMasterOpen}
          />
        </TabsContent>
      </Tabs>

      {/* Keep MasterItemsTab Add Modal accessible even when user clicks "+ Tambah Barang Baru" from Tab 1/2/4 */}
      {activeTab !== 'master' && quickAddMasterOpen && (
        <div className="hidden">
          <MasterItemsTab
            items={masterItems}
            isLoading={loadingItems}
            isOwner={isOwner}
            onChanged={refreshAll}
            externalAddOpen={quickAddMasterOpen}
            onExternalAddOpenChange={setQuickAddMasterOpen}
          />
        </div>
      )}

      {/* Action Modals */}
      <WarehouseVoidModal
        open={!!voidTarget}
        onOpenChange={(o) => !o && setVoidTarget(null)}
        tx={voidTarget}
        onSuccess={refreshAll}
      />

      <WarehouseLimitedEditModal
        open={!!editTarget}
        onOpenChange={(o) => !o && setEditTarget(null)}
        tx={editTarget}
        branchOptions={activeBranches.map((b) => ({ id: b.id, label: b.label }))}
        branchStaff={branchStaffList}
        onSuccess={refreshAll}
      />

      <WarehouseConfirmReceiptModal
        open={!!confirmReceiptTarget}
        onOpenChange={(o) => !o && setConfirmReceiptTarget(null)}
        tx={confirmReceiptTarget}
        branchLabel={
          confirmReceiptTarget?.target_store_id
            ? `${getBranchShortNameById(confirmReceiptTarget.target_store_id)} (${getBranchCodeByStore(confirmReceiptTarget.target_store_id)})`
            : '-'
        }
        onSuccess={refreshAll}
      />

      <WarehouseAuditLogModal
        open={auditModalOpen}
        onOpenChange={setAuditModalOpen}
        logs={auditLogs}
        isLoading={loadingAudit}
      />
    </div>
  );
};

export default WarehousePage;

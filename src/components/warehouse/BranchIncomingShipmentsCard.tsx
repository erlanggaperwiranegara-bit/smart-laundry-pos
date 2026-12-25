import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Package,
  RefreshCw,
  Truck,
  UserCheck,
  Users,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { WarehouseConfirmReceiptModal } from '@/components/warehouse/WarehouseActionModals';
import { getBranchCodeByStore, getBranchShortNameById } from '@/types/laundryPro88';
import type { WarehouseTransactionRow } from '@/types/warehouse';
import {
  evaluateShipmentTargetHighlight,
  formatDateIndoShort,
  formatQtyNumber,
  formatWarehouseTargetSummary,
} from '@/utils/warehouseHelpers';

interface BranchIncomingShipmentsCardProps {
  compact?: boolean;
}

/**
 * Displays pending warehouse distributions (status = 'SHIPPED') targeted to the
 * logged-in branch staff's active store. Automatically hides itself when there
 * are 0 pending shipments so POS / Setrika screens stay distraction-free.
 */
export const BranchIncomingShipmentsCard: React.FC<BranchIncomingShipmentsCardProps> = ({
  compact = false,
}) => {
  const { user, appRole, canIron } = useAuth();
  const { currentStore } = useStore();
  const queryClient = useQueryClient();

  const storeId = currentStore?.store_id || user?.store_id || '';
  const branchCode = getBranchCodeByStore(storeId, currentStore?.store_name);
  const branchLabel = storeId
    ? `${getBranchShortNameById(storeId)} (${branchCode})`
    : currentStore?.store_name || 'Cabang';

  const [confirmTarget, setConfirmTarget] = useState<WarehouseTransactionRow | null>(null);

  const {
    data: shipments = [],
    refetch,
    isRefetching,
  } = useQuery({
    queryKey: ['warehouse-branch-incoming', storeId],
    enabled: Boolean(storeId),
    refetchInterval: 20000,
    queryFn: async (): Promise<WarehouseTransactionRow[]> => {
      const { data, error } = await (supabase as any)
        .from('warehouse_transactions')
        .select('*')
        .eq('journal_type', 'OUT')
        .eq('status', 'SHIPPED')
        .eq('target_store_id', storeId)
        .order('tx_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) {
        return [];
      }
      return ((data || []) as any[]).map((r) => ({
        ...r,
        quantity: Number(r.quantity ?? 0),
      })) as WarehouseTransactionRow[];
    },
  });

  // Realtime updates for this branch's incoming shipments
  useEffect(() => {
    if (!storeId || typeof (supabase as any).channel !== 'function') return;
    const channel = (supabase as any)
      .channel(`branch-warehouse-shipments-${storeId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'warehouse_transactions',
          filter: `target_store_id=eq.${storeId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['warehouse-branch-incoming', storeId] });
          void queryClient.invalidateQueries({ queryKey: ['warehouse-transactions'] });
          void refetch();
        }
      )
      .subscribe();

    return () => {
      try {
        void (supabase as any).removeChannel?.(channel);
      } catch {
        // ignore channel cleanup errors
      }
    };
  }, [storeId, queryClient, refetch]);

  // Empty State: hide completely when no pending shipments so POS/Setrika stays clean
  if (!storeId || shipments.length === 0) {
    return null;
  }

  const handleConfirmSuccess = () => {
    queryClient.invalidateQueries({ queryKey: ['warehouse-branch-incoming', storeId] });
    queryClient.invalidateQueries({ queryKey: ['warehouse-transactions'] });
    void refetch();
  };

  return (
    <>
      <Card className="border-2 border-amber-300 bg-amber-50/70 shadow-sm rounded-2xl overflow-hidden">
        <CardContent className={compact ? 'p-3.5 space-y-3' : 'p-4 sm:p-5 space-y-3.5'}>
          {/* Header */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="h-9 w-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Truck className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm sm:text-base font-black text-amber-950">
                    Kiriman Gudang Menunggu Konfirmasi ({shipments.length})
                  </h2>
                </div>
                <p className="text-[11px] sm:text-xs text-amber-900/90">
                  Cek fisik barang dari Gudang Pusat untuk <b>{branchLabel}</b>, lalu klik konfirmasi.
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isRefetching}
              onClick={() => void refetch()}
              className="h-9 px-3 bg-white border-amber-300 text-amber-900 font-bold text-xs rounded-xl"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
              Muat Ulang
            </Button>
          </div>

          {/* Pending Shipment Items */}
          <div className="space-y-2.5">
            {shipments.map((item) => {
              const unit = item.unit_snapshot || item.category_unit || '';
              const qtyLabel = `${formatQtyNumber(Math.abs(Number(item.quantity || 0)))} ${unit}`.trim();
              const targetSummary = formatWarehouseTargetSummary(item);
              const highlight = evaluateShipmentTargetHighlight(item, {
                id: user?.id,
                appRole,
                canIron,
              });

              return (
                <div
                  key={item.id}
                  className={`rounded-xl border bg-white p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-shadow ${
                    highlight === 'user'
                      ? 'border-purple-400 ring-2 ring-purple-200/80 shadow-sm'
                      : highlight === 'division'
                        ? 'border-blue-300 ring-1 ring-blue-200/70'
                        : 'border-amber-200'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Package className="h-4 w-4 text-amber-600 shrink-0" />
                      <span className="font-extrabold text-sm sm:text-base text-slate-900">
                        {item.item_name}
                      </span>
                      <Badge className="bg-blue-600 text-white font-black text-xs px-2 py-0.5">
                        {qtyLabel}
                      </Badge>
                      {highlight === 'user' && (
                        <Badge className="bg-purple-600 text-white font-extrabold text-[11px] px-2 py-0.5 gap-1">
                          <UserCheck className="h-3 w-3" />
                          Ditujukan ke Anda
                        </Badge>
                      )}
                      {highlight === 'division' && (
                        <Badge className="bg-indigo-100 text-indigo-900 border border-indigo-300 font-extrabold text-[11px] px-2 py-0.5 gap-1">
                          <Users className="h-3 w-3" />
                          Untuk Divisi Anda
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
                      <span>
                        Tgl Kirim: <b className="text-slate-800">{formatDateIndoShort(item.tx_date)}</b>
                      </span>
                      <span>•</span>
                      <span>
                        Target: <b className="text-slate-900">{targetSummary}</b>
                      </span>
                    </div>

                    {item.notes && (
                      <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 mt-1">
                        Catatan Gudang: <span className="font-medium text-slate-800">{item.notes}</span>
                      </p>
                    )}
                  </div>

                  <Button
                    type="button"
                    onClick={() => setConfirmTarget(item)}
                    className="h-11 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm rounded-xl shrink-0 shadow-sm whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-4 w-4 mr-1.5" />
                    Accept / Konfirmasi Diterima
                  </Button>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <WarehouseConfirmReceiptModal
        open={Boolean(confirmTarget)}
        onOpenChange={(open) => !open && setConfirmTarget(null)}
        tx={confirmTarget}
        branchLabel={branchLabel}
        onSuccess={handleConfirmSuccess}
      />
    </>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  MapPin,
  MessageCircle,
  Navigation,
  PackageCheck,
  Phone,
  RefreshCw,
  Search,
  Shirt,
  Truck,
  X,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { recordPaymentEvent } from '@/hooks/useDailyRevenueLedger';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { HandoverVerificationModal } from '@/components/orders/ProductionActionModals';
import { AppHeader } from '@/components/layout/AppHeader';
import { isOrderDelivery } from '@/utils/orderRouting';
import { computeEstimatedSessionWIB } from '@/utils/estimatedSession';
import {
  STATUS_META,
  buildOutForDeliveryWAMessage,
  buildWhatsAppUrl,
  formatPaymentStatusLabel,
  formatRp,
  formatTimeID,
  formatTodayDateID,
  getLast4Phone,
  getOrderDisplayCode,
  getOrderFinalPcs,
  getRemainingBalance,
  isSameLocalDay,
  type LaundryOrder88,
  type PaymentMethod88,
} from '@/types/laundryPro88';

type DeliveryTab = 'delivering' | 'ready' | 'processing' | 'done';
type ReadyFilterMode = 'delivery_only' | 'all_rack';

const IN_PROCESS_STATUSES = new Set([
  'in_queue',
  'washer',
  'dryer',
  'dryer_done',
  'ironing',
  'held_mismatch',
]);

export const DeliveryHomeView: React.FC = () => {
  const { user, clockInAt } = useAuth();
  const { currentStore } = useStore();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<DeliveryTab>('delivering');
  const [readyFilter, setReadyFilter] = useState<ReadyFilterMode>('all_rack');
  const [searchTerm, setSearchTerm] = useState('');
  const [handoverTarget, setHandoverTarget] = useState<LaundryOrder88 | null>(null);

  const storeId = currentStore?.store_id || '';
  const driverName = user?.full_name || 'Kurir Delivery';

  const { data: orders = [], refetch, isRefetching } = useQuery({
    queryKey: ['orders', 'delivery-home', storeId],
    enabled: !!storeId,
    queryFn: async (): Promise<LaundryOrder88[]> => {
      const { data, error } = await supabase
        .from('orders')
        .select('*, order_items(*)')
        .eq('store_id', storeId)
        .eq('order_items.store_id', storeId)
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return (data || []) as unknown as LaundryOrder88[];
    },
  });

  // Realtime auto-refresh so new Delivery Pick-Up orders & rack arrivals appear immediately
  useEffect(() => {
    if (!storeId) return;
    const channel = supabase
      .channel(`delivery-orders-${storeId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `store_id=eq.${storeId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ['orders', 'delivery-home', storeId] });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [storeId, queryClient]);

  const outForDelivery = useMemo(
    () => orders.filter((o) => o.execution_status === 'out_for_delivery'),
    [orders]
  );

  // Ready at rack: pin Delivery Pick-Up orders to the very top so they are never buried under walk-in orders
  const readyAll = useMemo(() => {
    const list = orders.filter((o) => o.execution_status === 'ready_for_pickup');
    return [...list].sort((a, b) => {
      const aDel = isOrderDelivery(a) ? 1 : 0;
      const bDel = isOrderDelivery(b) ? 1 : 0;
      if (aDel !== bDel) return bDel - aDel;
      return (
        new Date(b.updated_at || b.created_at).getTime() -
        new Date(a.updated_at || a.created_at).getTime()
      );
    });
  }, [orders]);

  const readyDeliveryOnly = useMemo(
    () => readyAll.filter((o) => isOrderDelivery(o)),
    [readyAll]
  );

  // Active Delivery Pick-Up orders still being washed / dried / ironed (so driver sees all Delivery customers right away)
  const processingDelivery = useMemo(
    () =>
      orders.filter(
        (o) =>
          IN_PROCESS_STATUSES.has(o.execution_status) &&
          !o.is_instant_order &&
          isOrderDelivery(o)
      ),
    [orders]
  );

  // Completed today (prioritize Delivery Pick-Up orders first)
  const deliveredToday = useMemo(() => {
    const list = orders.filter(
      (o) =>
        o.execution_status === 'completed' &&
        !o.is_instant_order &&
        isSameLocalDay(o.completed_at || o.updated_at || o.created_at)
    );
    return [...list].sort((a, b) => {
      const aDel = isOrderDelivery(a) ? 1 : 0;
      const bDel = isOrderDelivery(b) ? 1 : 0;
      if (aDel !== bDel) return bDel - aDel;
      return (
        new Date(b.completed_at || b.updated_at || b.created_at).getTime() -
        new Date(a.completed_at || a.updated_at || a.created_at).getTime()
      );
    });
  }, [orders]);

  const baseList = useMemo(() => {
    if (activeTab === 'delivering') return outForDelivery;
    if (activeTab === 'ready') {
      return readyFilter === 'delivery_only' ? readyDeliveryOnly : readyAll;
    }
    if (activeTab === 'processing') return processingDelivery;
    return deliveredToday;
  }, [activeTab, readyFilter, outForDelivery, readyDeliveryOnly, readyAll, processingDelivery, deliveredToday]);

  const displayed = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return baseList;
    return baseList.filter((o) => {
      const code = getOrderDisplayCode(o).toLowerCase();
      const name = String(o.customer_name || '').toLowerCase();
      const phone = String(o.customer_phone || '').toLowerCase();
      const addr = String(o.customer_address || '').toLowerCase();
      return code.includes(q) || name.includes(q) || phone.includes(q) || addr.includes(q);
    });
  }, [baseList, searchTerm]);

  const updateOrder = async (order: LaundryOrder88, patch: Record<string, unknown>) => {
    const { error } = await supabase
      .from('orders')
      .update(patch)
      .eq('id', order.id)
      .eq('store_id', storeId);
    if (error) throw error;
    queryClient.invalidateQueries({ queryKey: ['orders'] });
    queryClient.invalidateQueries({ queryKey: ['payment-events'] });
    void refetch();
  };

  const handleStartDelivery = async (order: LaundryOrder88) => {
    const nowIso = new Date().toISOString();
    await updateOrder(order, {
      execution_status: 'out_for_delivery',
      is_delivery: true,
      delivery_assigned_to: driverName,
      updated_at: nowIso,
    });
    setActiveTab('delivering');
    toast.success(`${getOrderDisplayCode(order)} diubah ke status "Sedang Diantar"!`);
  };

  const handleSendDeliveryWA = (order: LaundryOrder88) => {
    const msg = buildOutForDeliveryWAMessage(
      order,
      {
        name: currentStore?.store_name || 'Laundry Pro 88',
        address: currentStore?.store_address ?? null,
        phone: currentStore?.store_phone ?? null,
        open_hour: currentStore?.store_open_hour ?? null,
        close_hour: currentStore?.store_close_hour ?? null,
        instagram_handle: currentStore?.store_instagram_handle ?? null,
        google_review_url: currentStore?.store_google_review_url ?? null,
      },
      driverName
    );
    window.open(buildWhatsAppUrl(order.customer_phone, msg), '_blank', 'noopener,noreferrer');
    toast.success(`Membuka WA info pengantaran ke ${order.customer_name}`);
  };

  const handleConfirmHandover = async (
    order: LaundryOrder88,
    settlement?: { paymentMethod: PaymentMethod88; cashReceived?: number }
  ) => {
    const remainingBefore = getRemainingBalance(order);
    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      execution_status: 'completed',
      is_delivery: true,
      delivery_assigned_to: driverName,
      completed_at: nowIso,
      updated_at: nowIso,
    };
    if (settlement && remainingBefore > 0) {
      patch.payment_status = 'completed';
      patch.payment_method = settlement.paymentMethod;
      patch.payment_amount = order.total_amount;
      if (settlement.cashReceived !== undefined) {
        patch.cash_received = settlement.cashReceived;
      }
      await recordPaymentEvent({
        order,
        amount: remainingBefore,
        method: settlement.paymentMethod,
        kind: 'settlement',
        cashierName: `${driverName} (Delivery)`,
      });
    }
    await updateOrder(order, patch);
    toast.success(
      settlement && remainingBefore > 0
        ? `Pelunasan ${formatRp(remainingBefore)} diterima di tempat & ${getOrderDisplayCode(order)} selesai diantar!`
        : `${getOrderDisplayCode(order)} selesai diserahkan ke pelanggan!`
    );
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Focused Header for Delivery (Terpusat via AppHeader + src/lib/permissions.ts) */}
      <AppHeader
        variant="workspace"
        accentColor="orange"
        title={`Pengantaran & Serah Terima — ${currentStore?.store_name || 'Laundry Pro 88'}`}
        subtitle={
          <>
            Kurir: <b>{driverName}</b>
            {clockInAt ? ` (Masuk ${formatTimeID(clockInAt)})` : ''} • {formatTodayDateID()}
          </>
        }
        extraActions={
          <Button
            type="button"
            variant="outline"
            onClick={() => void refetch()}
            disabled={isRefetching}
            className="h-12 px-4 font-bold rounded-xl"
          >
            <RefreshCw className={`h-4 w-4 mr-1.5 ${isRefetching ? 'animate-spin' : ''}`} />
            Segarkan
          </Button>
        }
      />

      {/* 4 Delivery Tabs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => setActiveTab('delivering')}
          className={`min-h-[56px] rounded-xl border-2 px-3 py-3 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'delivering'
              ? 'bg-orange-600 text-white border-orange-700 shadow-sm'
              : 'bg-white text-orange-900 border-orange-200 hover:bg-orange-50'
          }`}
        >
          <Truck className="h-5 w-5 shrink-0" />
          <span>Sedang Diantar ({outForDelivery.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ready')}
          className={`min-h-[56px] rounded-xl border-2 px-3 py-3 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'ready'
              ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
              : 'bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-50'
          }`}
        >
          <MapPin className="h-5 w-5 shrink-0" />
          <span>
            Siap di Rak ({readyDeliveryOnly.length > 0 ? `${readyDeliveryOnly.length} Del / ` : ''}
            {readyAll.length})
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('processing')}
          className={`min-h-[56px] rounded-xl border-2 px-3 py-3 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'processing'
              ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
              : 'bg-white text-blue-900 border-blue-200 hover:bg-blue-50'
          }`}
        >
          <Clock className="h-5 w-5 shrink-0" />
          <span>Proses Laundry ({processingDelivery.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('done')}
          className={`min-h-[56px] rounded-xl border-2 px-3 py-3 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'done'
              ? 'bg-green-700 text-white border-green-800 shadow-sm'
              : 'bg-white text-green-900 border-green-200 hover:bg-green-50'
          }`}
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>Selesai Hari Ini ({deliveredToday.length})</span>
        </button>
      </div>

      {/* Search & Quick Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Cari nama pelanggan, kode order (mis. PKY-283), no. HP, atau alamat..."
            className="h-11 pl-10 pr-9 rounded-xl bg-white"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              aria-label="Hapus pencarian"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {activeTab === 'ready' && (
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setReadyFilter('delivery_only')}
              className={`h-9 px-3 rounded-lg text-xs font-extrabold transition-colors ${
                readyFilter === 'delivery_only'
                  ? 'bg-orange-600 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              Khusus Delivery ({readyDeliveryOnly.length})
            </button>
            <button
              type="button"
              onClick={() => setReadyFilter('all_rack')}
              className={`h-9 px-3 rounded-lg text-xs font-extrabold transition-colors ${
                readyFilter === 'all_rack'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              Semua di Rak ({readyAll.length})
            </button>
          </div>
        )}
      </div>

      {activeTab === 'processing' && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs sm:text-sm text-blue-950">
          Daftar ini menampilkan seluruh customer <b>Delivery Pick-Up</b> yang cuciannya masih
          dalam tahap pencucian / pengeringan / setrika. Begitu selesai masuk rak, paket otomatis
          berpindah ke tab <b>Siap di Rak</b> untuk mulai diantar.
        </div>
      )}

      {/* Cards */}
      {displayed.length === 0 ? (
        <Card className="rounded-2xl">
          <CardContent className="py-14 text-center text-base text-slate-500">
            {searchTerm.trim()
              ? `Tidak ditemukan paket dengan kata kunci "${searchTerm.trim()}".`
              : activeTab === 'ready' && readyFilter === 'delivery_only'
                ? 'Belum ada paket khusus Delivery Pick-Up di rak saat ini. Cek tab "Proses Laundry" untuk paket Delivery yang sedang dikerjakan, atau pilih "Semua di Rak".'
                : 'Tidak ada paket di daftar ini saat ini.'}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3.5">
          {displayed.map((order) => {
            const code = getOrderDisplayCode(order);
            const last4 = getLast4Phone(order.customer_phone);
            const pcs = getOrderFinalPcs(order);
            const remaining = getRemainingBalance(order);
            const deliveryFlag = isOrderDelivery(order);
            const meta = STATUS_META[order.execution_status] || {
              label: order.execution_status,
              colorClass: 'bg-slate-100 text-slate-800',
            };
            const estSession = computeEstimatedSessionWIB({
              orderDate: order.order_date || order.created_at,
              estimatedCompletion: order.estimated_completion,
              closeHour: currentStore?.store_close_hour,
              isInstantOrder: order.is_instant_order,
            });
            const itemsSummary = (order.order_items || [])
              .map((it) => `${it.service_name} (${it.quantity}x)`)
              .join(', ');

            return (
              <Card
                key={order.id}
                className={`rounded-2xl border-2 bg-white ${
                  deliveryFlag ? 'border-orange-300 shadow-sm' : 'border-slate-200'
                }`}
              >
                <CardContent className="p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-2xl font-black text-blue-700 bg-blue-50 border border-blue-200 px-3 py-0.5 rounded-lg">
                          {code}
                        </span>
                        <span className="text-lg font-extrabold text-slate-900">
                          {order.customer_name} • {last4}
                        </span>
                        {deliveryFlag && (
                          <Badge className="bg-orange-600 text-white border border-orange-700 font-extrabold gap-1">
                            <Truck className="h-3.5 w-3.5" />
                            Delivery Pick-Up
                          </Badge>
                        )}
                        <Badge variant="outline" className={`font-bold ${meta.colorClass}`}>
                          {meta.label}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                        <Badge variant="secondary" className="gap-1 font-bold">
                          <Shirt className="h-3.5 w-3.5" />
                          {pcs != null ? `${pcs} pcs` : '-'}
                        </Badge>
                        {order.rack_location && (
                          <Badge className="bg-emerald-700 text-white gap-1 font-bold">
                            <MapPin className="h-3.5 w-3.5" />
                            {order.rack_location}
                          </Badge>
                        )}
                        <Badge
                          variant={remaining > 0 ? 'destructive' : 'default'}
                          className="font-bold"
                        >
                          {remaining > 0
                            ? `Tagih di Tempat: ${formatRp(remaining)}`
                            : formatPaymentStatusLabel(order.payment_status)}
                        </Badge>
                        <span className="text-xs text-slate-600 inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5" />
                          Est: <b>{estSession.display}</b>
                        </span>
                        {order.execution_status === 'completed' && order.delivery_assigned_to && (
                          <Badge
                            variant="outline"
                            className="bg-green-50 text-green-800 border-green-300 font-bold"
                          >
                            Diantar: {order.delivery_assigned_to}
                          </Badge>
                        )}
                      </div>

                      {itemsSummary && (
                        <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                          <b>Layanan:</b> {itemsSummary}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Delivery Address Box */}
                  <div className="rounded-xl bg-orange-50/60 border border-orange-200 p-3.5 text-sm space-y-1">
                    <p className="font-bold text-slate-900 flex items-center gap-1.5">
                      <Navigation className="h-4 w-4 text-orange-600" />
                      Alamat Pengantaran:
                    </p>
                    <p className="text-slate-700">
                      {order.customer_address || 'Alamat belum tercantum (hubungi pelanggan)'}
                    </p>
                    <p className="text-xs text-slate-600 flex items-center gap-1">
                      <Phone className="h-3.5 w-3.5" />
                      {order.customer_phone}
                    </p>
                  </div>

                  {/* Actions */}
                  {(order.execution_status === 'ready_for_pickup' ||
                    order.execution_status === 'out_for_delivery') && (
                    <div className="flex flex-wrap gap-2.5 pt-2 border-t">
                      {order.execution_status === 'ready_for_pickup' && (
                        <Button
                          type="button"
                          onClick={() => void handleStartDelivery(order)}
                          className="h-14 px-6 text-base font-extrabold bg-orange-600 hover:bg-orange-700 text-white rounded-xl"
                        >
                          <Truck className="h-5 w-5 mr-2" />
                          Ambil dari Rak &amp; Mulai Antar (Sedang Diantar)
                        </Button>
                      )}

                      {order.execution_status === 'out_for_delivery' && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleSendDeliveryWA(order)}
                            className="h-14 px-5 text-base font-bold border-emerald-400 text-emerald-800 hover:bg-emerald-50 rounded-xl"
                          >
                            <MessageCircle className="h-5 w-5 mr-2" />
                            Kirim WA: Kurir Menuju Lokasi
                          </Button>
                          <Button
                            type="button"
                            onClick={() => setHandoverTarget(order)}
                            className="h-14 px-6 text-base font-extrabold bg-green-700 hover:bg-green-800 text-white rounded-xl"
                          >
                            <PackageCheck className="h-5 w-5 mr-2" />
                            Serahkan ke Pelanggan {remaining > 0 ? '& Terima Pelunasan' : ''}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <HandoverVerificationModal
        open={!!handoverTarget}
        onOpenChange={(o) => !o && setHandoverTarget(null)}
        order={handoverTarget}
        onConfirmHandover={handleConfirmHandover}
      />
    </div>
  );
};

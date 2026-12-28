import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  LogOut,
  MapPin,
  MessageCircle,
  Navigation,
  PackageCheck,
  Phone,
  RefreshCw,
  Shirt,
  Sparkles,
  Truck,
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { recordPaymentEvent } from '@/hooks/useDailyRevenueLedger';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { HandoverVerificationModal } from '@/components/orders/ProductionActionModals';
import {
  STATUS_META,
  buildOutForDeliveryWAMessage,
  buildWhatsAppUrl,
  formatPaymentStatusLabel,
  formatRp,
  formatTimeID,
  formatTodayDateID,
  getBranchCodeByStore,
  getLast4Phone,
  getOrderDisplayCode,
  getOrderFinalPcs,
  getRemainingBalance,
  isSameLocalDay,
  type LaundryOrder88,
  type PaymentMethod88,
} from '@/types/laundryPro88';

type DeliveryTab = 'ready' | 'delivering' | 'done';

export const DeliveryHomeView: React.FC = () => {
  const { user, canIron, clockInAt, signOut } = useAuth();
  const { currentStore } = useStore();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<DeliveryTab>('delivering');
  const [handoverTarget, setHandoverTarget] = useState<LaundryOrder88 | null>(null);

  const storeId = currentStore?.store_id || '';
  const branchCode = getBranchCodeByStore(storeId, currentStore?.store_name);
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

  const readyToDeliver = useMemo(
    () => orders.filter((o) => o.execution_status === 'ready_for_pickup'),
    [orders]
  );

  const outForDelivery = useMemo(
    () => orders.filter((o) => o.execution_status === 'out_for_delivery'),
    [orders]
  );

  const deliveredToday = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.execution_status === 'completed' &&
          !o.is_instant_order &&
          isSameLocalDay(o.updated_at || o.created_at)
      ),
    [orders]
  );

  const displayed =
    activeTab === 'ready'
      ? readyToDeliver
      : activeTab === 'delivering'
        ? outForDelivery
        : deliveredToday;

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
    await updateOrder(order, {
      execution_status: 'out_for_delivery',
      delivery_assigned_to: driverName,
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
    const patch: Record<string, unknown> = {
      execution_status: 'completed',
      delivery_assigned_to: driverName,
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

  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Focused Header for Delivery */}
      <Card className="border-orange-200 shadow-sm rounded-2xl bg-white">
        <CardContent className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="h-12 w-12 rounded-xl bg-orange-600 text-white flex items-center justify-center font-black text-lg">
              {branchCode}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black text-slate-900">
                  Pengantaran & Serah Terima — {currentStore?.store_name}
                </h1>
                <Badge className="bg-orange-100 text-orange-900 border border-orange-300 font-bold">
                  Peran: Delivery
                </Badge>
                {canIron && (
                  <Badge className="bg-purple-100 text-purple-900 border border-purple-300 font-bold">
                    Rangkap Setrika
                  </Badge>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-600">
                Kurir: <b>{driverName}</b>
                {clockInAt ? ` (Masuk ${formatTimeID(clockInAt)})` : ''} • {formatTodayDateID()}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canIron && (
              <Button
                type="button"
                onClick={() => navigate('/setrika')}
                className="h-12 px-4 text-sm font-extrabold bg-purple-600 hover:bg-purple-700 text-white rounded-xl shadow-sm"
              >
                <Sparkles className="h-5 w-5 mr-2" />
                Setrika
              </Button>
            )}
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
            <Button
              type="button"
              variant="outline"
              onClick={handleLogout}
              className="h-12 px-4 font-bold border-rose-200 text-rose-700 hover:bg-rose-50 rounded-xl"
            >
              <LogOut className="h-5 w-5 mr-1.5" />
              Logout
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 3 Delivery Tabs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => setActiveTab('delivering')}
          className={`min-h-[56px] rounded-xl border-2 px-4 py-3 text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'delivering'
              ? 'bg-orange-600 text-white border-orange-700 shadow-sm'
              : 'bg-white text-orange-900 border-orange-200 hover:bg-orange-50'
          }`}
        >
          <Truck className="h-5 w-5" />
          <span>Sedang Diantar ({outForDelivery.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('ready')}
          className={`min-h-[56px] rounded-xl border-2 px-4 py-3 text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'ready'
              ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
              : 'bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-50'
          }`}
        >
          <MapPin className="h-5 w-5" />
          <span>Siap Diambil di Rak ({readyToDeliver.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('done')}
          className={`min-h-[56px] rounded-xl border-2 px-4 py-3 text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'done'
              ? 'bg-green-700 text-white border-green-800 shadow-sm'
              : 'bg-white text-green-900 border-green-200 hover:bg-green-50'
          }`}
        >
          <CheckCircle2 className="h-5 w-5" />
          <span>Selesai Hari Ini ({deliveredToday.length})</span>
        </button>
      </div>

      {/* Cards */}
      {displayed.length === 0 ? (
        <Card className="rounded-2xl">
          <CardContent className="py-14 text-center text-base text-slate-500">
            Tidak ada paket di daftar ini saat ini.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3.5">
          {displayed.map((order) => {
            const code = getOrderDisplayCode(order);
            const last4 = getLast4Phone(order.customer_phone);
            const pcs = getOrderFinalPcs(order);
            const remaining = getRemainingBalance(order);
            const meta = STATUS_META[order.execution_status] || {
              label: order.execution_status,
              colorClass: 'bg-slate-100 text-slate-800',
            };

            return (
              <Card key={order.id} className="rounded-2xl border-2 border-slate-200 bg-white">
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
                        <Badge variant="outline" className={`font-bold ${meta.colorClass}`}>
                          {meta.label}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                        <Badge variant="secondary" className="gap-1 font-bold">
                          <Shirt className="h-3.5 w-3.5" />
                          {pcs != null ? `${pcs} pcs` : '-'}
                        </Badge>
                        <Badge className="bg-emerald-700 text-white gap-1 font-bold">
                          <MapPin className="h-3.5 w-3.5" />
                          {order.rack_location || 'Rak Bawah'}
                        </Badge>
                        <Badge variant={remaining > 0 ? 'destructive' : 'default'} className="font-bold">
                          {remaining > 0
                            ? `Tagih di Tempat: ${formatRp(remaining)}`
                            : formatPaymentStatusLabel(order.payment_status)}
                        </Badge>
                      </div>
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
                  {order.execution_status !== 'completed' && (
                    <div className="flex flex-wrap gap-2.5 pt-2 border-t">
                      {order.execution_status === 'ready_for_pickup' && (
                        <Button
                          type="button"
                          onClick={() => void handleStartDelivery(order)}
                          className="h-14 px-6 text-base font-extrabold bg-orange-600 hover:bg-orange-700 text-white rounded-xl"
                        >
                          <Truck className="h-5 w-5 mr-2" />
                          Ambil dari Rak & Mulai Antar (Sedang Diantar)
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

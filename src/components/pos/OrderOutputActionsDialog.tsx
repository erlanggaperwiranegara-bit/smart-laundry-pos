import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  MessageCircle,
  Printer,
  Scissors,
  Settings,
  Tag,
  Copy,
  ExternalLink,
  PlusCircle,
  Zap,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { useThermalPrinter } from '@/contexts/ThermalPrinterContext';
import { PrinterSettingsModal } from '@/components/thermal/PrinterSettingsModal';
import {
  PRINT_METHOD_LABELS,
  buildOrderReceiptEscPosBytes,
} from '@/utils/thermalEscPos';
import {
  DEFAULT_RECEIPT_TERMS,
  buildOrderCreatedWAMessage,
  buildWhatsAppUrl,
  formatDateTimeID,
  formatPaymentMethodLabel,
  formatPaymentStatusLabel,
  formatRp,
  generateProductionStickerHtml,
  generateThermalPrintBundleHtml,
  getLast4Phone,
  getOrderDisplayCode,
  getOrderFinalPcs,
  getRemainingBalance,
  openPrintHtmlWindow,
  type LaundryOrder88,
  type ThermalPrintMode,
} from '@/types/laundryPro88';

interface OrderOutputActionsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: LaundryOrder88 | null;
  store: {
    name: string;
    address?: string;
    phone?: string;
    logo_url?: string | null;
    receipt_terms?: string | null;
  };
  title?: string;
  onNewOrder?: () => void;
  onReturnHome?: () => void;
}

export const OrderOutputActionsDialog: React.FC<OrderOutputActionsDialogProps> = ({
  open,
  onOpenChange,
  order,
  store,
  title = 'Pesanan & Pembayaran Berhasil!',
  onNewOrder,
  onReturnHome,
}) => {
  const [activeTab, setActiveTab] = useState<'actions' | 'wa' | 'thermal' | 'sticker'>('actions');
  const [printMode, setPrintMode] = useState<ThermalPrintMode>('both');
  const [printerSettingsOpen, setPrinterSettingsOpen] = useState(false);
  const { user } = useAuth();
  const { userStores, currentStore } = useStore();
  const {
    settings: printerSettings,
    setPaperWidth,
    connectionStatus,
    connectedDeviceName,
    isPrinting,
    printEscPos,
  } = useThermalPrinter();

  const paperWidth = printerSettings.paperWidth;
  const cashierName = user?.full_name || user?.email || undefined;
  const isInstantOrder = Boolean(order?.is_instant_order);

  useEffect(() => {
    setPrintMode(order?.is_instant_order ? 'receipt_only' : 'both');
    setActiveTab('actions');
  }, [order?.id, order?.is_instant_order]);

  if (!order) return null;

  // Dynamically resolve branch branding & receipt terms by the order's store_id
  const matchedStore =
    userStores.find((s) => s.store_id === order.store_id) ||
    (currentStore?.store_id === order.store_id ? currentStore : null);

  const resolvedStore = {
    name: matchedStore?.store_name || store.name,
    address: matchedStore?.store_address ?? store.address,
    phone: matchedStore?.store_phone ?? store.phone,
    logo_url: matchedStore?.store_logo_url ?? store.logo_url ?? null,
    receipt_terms: matchedStore?.store_receipt_terms ?? store.receipt_terms ?? DEFAULT_RECEIPT_TERMS,
  };

  const orderCode = getOrderDisplayCode(order);
  const last4 = getLast4Phone(order.customer_phone);
  const remaining = getRemainingBalance(order);
  const finalPcs = getOrderFinalPcs(order);
  const waMessage = buildOrderCreatedWAMessage(order, resolvedStore.name);
  const waUrl = buildWhatsAppUrl(order.customer_phone, waMessage);

  const handlePrintBundle = async (mode: ThermalPrintMode = printMode) => {
    const modeLabel =
      mode === 'both'
        ? 'Nota + Label'
        : mode === 'receipt_only'
          ? 'Nota Pelanggan'
          : 'Label Produksi';
    const html = generateThermalPrintBundleHtml(
      order,
      resolvedStore,
      paperWidth,
      mode,
      cashierName
    );
    const escPosBytes = buildOrderReceiptEscPosBytes(order, resolvedStore, {
      paperWidth,
      mode,
      cashierName,
    });
    await printEscPos(escPosBytes, html, `${modeLabel} (${orderCode})`);
  };

  const handleSendWA = () => {
    window.open(waUrl, '_blank', 'noopener,noreferrer');
    toast.success(`Membuka WhatsApp Nota untuk ${order.customer_name} (${orderCode})`);
  };

  const handleCopyWA = async () => {
    try {
      await navigator.clipboard.writeText(waMessage);
      toast.success('Teks nota WA disalin ke clipboard');
    } catch {
      toast.error('Gagal menyalin teks');
    }
  };

  const handlePrintThermal = () => {
    void handlePrintBundle(printMode);
  };

  const handlePrintSticker = () => {
    const html = generateProductionStickerHtml(order, resolvedStore.name);
    const ok = openPrintHtmlWindow(html);
    if (!ok) {
      toast.error('Popup cetak diblokir browser. Izinkan popup untuk mencetak stiker.');
    } else {
      toast.success(`Menyiapkan Stiker Label Produksi (${orderCode})`);
    }
  };

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setActiveTab('actions');
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2 text-emerald-700">
            <CheckCircle2 className="h-6 w-6 flex-shrink-0" />
            <DialogTitle className="text-xl">{title}</DialogTitle>
          </div>
          <DialogDescription>
            Identitas Anti-Tertukar:{' '}
            <span className="font-bold text-slate-900">{orderCode}</span> •{' '}
            <span className="font-semibold text-slate-900">
              {order.customer_name} (••{last4})
            </span>{' '}
            • Total <span className="font-bold text-slate-900">{formatRp(order.total_amount)}</span>
            {remaining > 0 && (
              <span className="text-amber-700 font-semibold"> • Sisa {formatRp(remaining)}</span>
            )}
          </DialogDescription>
        </DialogHeader>

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
          <TabsList className={`grid w-full ${isInstantOrder ? 'grid-cols-3' : 'grid-cols-4'}`}>
            <TabsTrigger value="actions">{isInstantOrder ? 'Aksi Utama' : '3 Aksi Utama'}</TabsTrigger>
            <TabsTrigger value="wa">Preview WA</TabsTrigger>
            <TabsTrigger value="thermal">Struk Thermal</TabsTrigger>
            {!isInstantOrder && <TabsTrigger value="sticker">Stiker Label</TabsTrigger>}
          </TabsList>

          {/* Main Action Buttons */}
          <TabsContent value="actions" className="space-y-3 pt-3">
            <div className="rounded-xl border bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs text-slate-500 uppercase font-semibold">Kode Order</p>
                <div className="flex items-center gap-2">
                  <p className="text-3xl font-black tracking-wider text-blue-700">{orderCode}</p>
                  {isInstantOrder && (
                    <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold">
                      <Zap className="h-3.5 w-3.5 mr-1" />
                      Self Service / Instan
                    </Badge>
                  )}
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-bold text-slate-900">
                  {order.customer_name}{' '}
                  <Badge variant="secondary" className="ml-1 font-mono">
                    ••{last4}
                  </Badge>
                </div>
                <p className="text-xs text-slate-600">
                  {formatPaymentStatusLabel(order.payment_status)}
                  {order.payment_method ? ` • ${formatPaymentMethodLabel(order.payment_method)}` : ''}
                </p>
                <p className="text-xs text-slate-500">
                  {isInstantOrder
                    ? 'Status: SELESAI (Transaksi Instan)'
                    : `Est. Selesai: ${formatDateTimeID(order.estimated_completion)}`}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3">
              {/* Action 1: Kirim Nota ke WA */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-xl border-2 border-emerald-200 bg-emerald-50/60 p-3">
                <div className="flex-1">
                  <p className="font-bold text-emerald-900 text-sm">
                    1. Kirim Nota ke WA {isInstantOrder ? '(Opsional)' : ''}
                  </p>
                  <p className="text-xs text-emerald-800/80">
                    {isInstantOrder
                      ? 'Kirim nota digital transaksi instan (rincian item, total, dan status LUNAS) ke WhatsApp pelanggan.'
                      : 'Kirim rincian Kode Order, layanan/kg, diskon, status bayar/sisa tagihan & estimasi selesai ke WhatsApp pelanggan.'}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setActiveTab('wa')}
                  >
                    Lihat Pesan
                  </Button>
                  <Button
                    type="button"
                    className="h-12 px-4 text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                    onClick={handleSendWA}
                  >
                    <MessageCircle className="h-5 w-5 mr-1.5" />
                    Kirim Nota ke WA
                  </Button>
                </div>
              </div>

              {/* Action 2: 1-Printer Thermal Print (RawBT / Web Bluetooth / Browser 58mm & 80mm) */}
              <div className="rounded-xl border-2 border-blue-200 bg-blue-50/60 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-blue-900 text-sm flex flex-wrap items-center gap-1.5">
                      <span>2. Cetak Struk Thermal ({paperWidth}mm)</span>
                      <Badge variant="secondary" className="text-[10px] font-bold">
                        {PRINT_METHOD_LABELS[printerSettings.printMethod]}
                        {printerSettings.printMethod === 'web_bluetooth'
                          ? connectionStatus === 'connected'
                            ? ` • ${connectedDeviceName || 'Terhubung'}`
                            : ' • Belum Terhubung'
                          : ''}
                      </Badge>
                    </p>
                    <p className="text-xs text-blue-800/80">
                      {isInstantOrder
                        ? 'Cetak struk transaksi instan untuk pelanggan (tanpa label produksi).'
                        : 'Cetak Nota Pelanggan + Label Produksi keranjang sekaligus dengan garis potong, atau cetak salah satu.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={paperWidth === 58 ? 'default' : 'outline'}
                      className="h-8 text-xs font-bold"
                      onClick={() => setPaperWidth(58)}
                    >
                      58mm
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={paperWidth === 80 ? 'default' : 'outline'}
                      className="h-8 text-xs font-bold"
                      onClick={() => setPaperWidth(80)}
                    >
                      80mm
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs font-bold bg-white"
                      onClick={() => setActiveTab('thermal')}
                    >
                      Preview
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs font-bold bg-white border-blue-300 text-blue-900"
                      onClick={() => setPrinterSettingsOpen(true)}
                    >
                      <Settings className="h-3.5 w-3.5 mr-1" />
                      Atur Printer
                    </Button>
                  </div>
                </div>

                {isInstantOrder ? (
                  <Button
                    type="button"
                    disabled={isPrinting}
                    className="w-full h-12 px-4 text-sm font-extrabold bg-blue-600 hover:bg-blue-700 text-white"
                    onClick={() => {
                      setPrintMode('receipt_only');
                      void handlePrintBundle('receipt_only');
                    }}
                  >
                    <Printer className="h-4 w-4 mr-2 shrink-0" />
                    Cetak Struk ({paperWidth}mm)
                  </Button>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Button
                      type="button"
                      disabled={isPrinting}
                      className="h-12 px-3 text-xs font-extrabold bg-blue-600 hover:bg-blue-700 text-white"
                      onClick={() => {
                        setPrintMode('both');
                        void handlePrintBundle('both');
                      }}
                    >
                      <Printer className="h-4 w-4 mr-1.5 shrink-0" />
                      Cetak Nota + Label (Sekaligus)
                    </Button>
                    <Button
                      type="button"
                      disabled={isPrinting}
                      variant="outline"
                      className="h-12 px-3 text-xs font-bold bg-white border-blue-300 text-blue-900 hover:bg-blue-100"
                      onClick={() => {
                        setPrintMode('receipt_only');
                        void handlePrintBundle('receipt_only');
                      }}
                    >
                      <Printer className="h-4 w-4 mr-1.5 shrink-0" />
                      Hanya Nota
                    </Button>
                    <Button
                      type="button"
                      disabled={isPrinting}
                      variant="outline"
                      className="h-12 px-3 text-xs font-bold bg-white border-amber-300 text-amber-900 hover:bg-amber-50"
                      onClick={() => {
                        setPrintMode('label_only');
                        void handlePrintBundle('label_only');
                      }}
                    >
                      <Tag className="h-4 w-4 mr-1.5 shrink-0" />
                      Hanya Label
                    </Button>
                  </div>
                )}
              </div>

              {/* Action 3: Print Stiker Label Produksi (Omitted for Instant Orders) */}
              {!isInstantOrder && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-xl border-2 border-amber-300 bg-amber-50/70 p-3">
                  <div className="flex-1">
                    <p className="font-bold text-amber-950 text-sm">3. Print Stiker Label Produksi</p>
                    <p className="text-xs text-amber-900/80">
                      Tempel di keranjang/plastik: Kode Order besar, Nama + 4 digit akhir HP, Parfum/Noda & Checklist fisik Washer → Dryer → Setrika → Packing.
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setActiveTab('sticker')}
                    >
                      Preview
                    </Button>
                    <Button
                      type="button"
                      className="h-12 px-4 text-sm font-bold bg-amber-600 hover:bg-amber-700 text-white"
                      onClick={handlePrintSticker}
                    >
                      <Tag className="h-5 w-5 mr-1.5" />
                      Print Stiker Label Produksi
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </TabsContent>

          {/* WA Preview Tab */}
          <TabsContent value="wa" className="space-y-3 pt-3">
            <pre className="whitespace-pre-wrap rounded-xl border bg-emerald-50/50 p-4 text-xs font-mono text-slate-800 leading-relaxed">
              {waMessage}
            </pre>
            <div className="flex flex-wrap gap-2 justify-end">
              <Button type="button" variant="outline" onClick={handleCopyWA}>
                <Copy className="h-4 w-4 mr-1.5" />
                Salin Teks
              </Button>
              <Button
                type="button"
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleSendWA}
              >
                <ExternalLink className="h-4 w-4 mr-1.5" />
                Buka & Kirim di WhatsApp
              </Button>
            </div>
          </TabsContent>

          {/* Thermal Receipt + Label Preview Tab */}
          <TabsContent value="thermal" className="space-y-3 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">Kertas:</span>
                <Button
                  type="button"
                  size="sm"
                  variant={paperWidth === 58 ? 'default' : 'outline'}
                  onClick={() => setPaperWidth(58)}
                >
                  58mm
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={paperWidth === 80 ? 'default' : 'outline'}
                  onClick={() => setPaperWidth(80)}
                >
                  80mm
                </Button>
                {!isInstantOrder && (
                  <>
                    <span className="text-xs font-semibold text-slate-600 ml-1">Mode:</span>
                    {(
                      [
                        { id: 'both', label: 'Nota + Label' },
                        { id: 'receipt_only', label: 'Hanya Nota' },
                        { id: 'label_only', label: 'Hanya Label' },
                      ] as Array<{ id: ThermalPrintMode; label: string }>
                    ).map((m) => (
                      <Button
                        key={m.id}
                        type="button"
                        size="sm"
                        variant={printMode === m.id ? 'default' : 'outline'}
                        onClick={() => setPrintMode(m.id)}
                      >
                        {m.label}
                      </Button>
                    ))}
                  </>
                )}
              </div>
              <Button type="button" onClick={handlePrintThermal} className="bg-blue-600 hover:bg-blue-700">
                <Printer className="h-4 w-4 mr-1.5" />
                Cetak ({paperWidth}mm)
              </Button>
            </div>

            <div className="flex justify-center bg-slate-100 rounded-xl p-4">
              <div
                className="bg-white border shadow-sm p-3.5 font-mono text-xs text-slate-900 space-y-2"
                style={{ width: paperWidth === 58 ? '240px' : '320px' }}
              >
                {printMode !== 'label_only' && (
                  <div className="space-y-1.5">
                    {resolvedStore.logo_url && (
                      <div className="flex justify-center pb-1">
                        <img
                          src={resolvedStore.logo_url}
                          alt={`Logo ${resolvedStore.name}`}
                          className="max-h-12 max-w-[150px] object-contain"
                        />
                      </div>
                    )}
                    <div className="text-center font-bold">{resolvedStore.name}</div>
                    <div className="text-center text-[10px] text-slate-600">
                      {resolvedStore.address}
                    </div>
                    <div className="text-center text-[10px] text-slate-600">
                      WA: {resolvedStore.phone || '-'}
                    </div>
                    <div className="border-t border-dashed border-slate-400 my-1" />
                    <div className="text-center text-lg font-black tracking-wider">{orderCode}</div>
                    <div className="text-[11px]">
                      Pelanggan: <b>{order.customer_name} • {last4}</b>
                    </div>
                    <div className="text-[10px]">
                      {isInstantOrder ? (
                        <>Status: <b>SELESAI (Transaksi Instan)</b></>
                      ) : (
                        <>Est. Selesai: <b>{formatDateTimeID(order.estimated_completion)}</b></>
                      )}
                    </div>
                    <div className="border-t border-dashed border-slate-400 my-1" />
                    {order.order_items.map((item, idx) => (
                      <div key={idx} className="space-y-0.5">
                        <div className="font-bold">{item.service_name}</div>
                        <div className="flex justify-between text-[11px]">
                          <span>
                            {item.service_type === 'kilo' && item.weight_kg
                              ? `${item.weight_kg} kg`
                              : `${item.quantity}x`}{' '}
                            @ {formatRp(item.service_price)}
                          </span>
                          <span>{formatRp(item.line_total)}</span>
                        </div>
                      </div>
                    ))}
                    {!isInstantOrder && (
                      <>
                        <div className="border-t border-dashed border-slate-400 my-1" />
                        <div className="text-[10px]">
                          Parfum: <b>{order.perfume || 'Standar'}</b>
                        </div>
                        {order.initial_condition_notes && (
                          <div className="text-[10px]">Catatan: {order.initial_condition_notes}</div>
                        )}
                      </>
                    )}
                    <div className="border-t border-dashed border-slate-400 my-1" />
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>{formatRp(order.subtotal)}</span>
                    </div>
                    {order.discount_amount && order.discount_amount > 0 ? (
                      <div className="flex justify-between text-rose-700">
                        <span>Diskon</span>
                        <span>-{formatRp(order.discount_amount)}</span>
                      </div>
                    ) : null}
                    <div className="flex justify-between font-bold text-sm">
                      <span>TOTAL</span>
                      <span>{formatRp(order.total_amount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Status</span>
                      <span className="font-bold">
                        {order.payment_status === 'completed'
                          ? 'LUNAS'
                          : order.payment_status === 'down_payment'
                            ? 'DP'
                            : 'BELUM BAYAR'}
                      </span>
                    </div>
                    {remaining > 0 && (
                      <div className="flex justify-between font-bold text-amber-800">
                        <span>SISA TAGIHAN</span>
                        <span>{formatRp(remaining)}</span>
                      </div>
                    )}
                    <div className="border-t border-dashed border-slate-400 my-1.5" />
                    <div className="text-[10px] whitespace-pre-line leading-snug text-slate-700">
                      {resolvedStore.receipt_terms}
                    </div>
                    <div className="text-center text-[10px] font-bold pt-1">
                      Terima Kasih - {resolvedStore.name}
                    </div>
                  </div>
                )}

                {printMode === 'both' && (
                  <div className="my-2 py-1.5 border-y-2 border-dashed border-slate-800 text-center text-[10px] font-black tracking-wider flex items-center justify-center gap-1">
                    <Scissors className="h-3 w-3" />
                    <span>- - - - POTONG DI SINI - - - -</span>
                  </div>
                )}

                {printMode !== 'receipt_only' && (
                  <div className="border-2 border-slate-900 p-2.5 font-sans space-y-1.5">
                    <div className="text-center text-[9px] font-extrabold uppercase border-b border-slate-900 pb-1">
                      LABEL PRODUKSI • {resolvedStore.name}
                    </div>
                    <div className="text-center text-2xl font-black tracking-wider border-b-2 border-slate-900 py-1">
                      {orderCode}
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-slate-700 pb-1">
                      <span className="text-sm font-black leading-tight">
                        {order.customer_name}
                      </span>
                      <span className="bg-slate-900 text-white font-mono text-xs font-black px-1.5 py-0.5 rounded">
                        ••{last4}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-b border-dashed border-slate-700 pb-1 text-xs font-extrabold">
                      <span>JUMLAH PCS:</span>
                      <span className="text-base font-black">
                        {finalPcs !== null ? `${finalPcs} PCS` : '____ PCS'}
                      </span>
                    </div>
                    <div className="text-[11px] space-y-0.5 leading-snug">
                      <div>
                        <b>Layanan:</b>{' '}
                        {order.order_items
                          .map((i) =>
                            i.service_type === 'kilo' && i.weight_kg
                              ? `${i.service_name} (${i.weight_kg} kg)`
                              : `${i.service_name} (${i.quantity}x)`
                          )
                          .join(', ')}
                      </div>
                      <div>
                        <b>Parfum:</b> {order.perfume || 'Standar'}
                      </div>
                      <div>
                        <b>Est. Selesai:</b> {formatDateTimeID(order.estimated_completion)}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </TabsContent>

          {/* Production Sticker Label Preview Tab */}
          <TabsContent value="sticker" className="space-y-3 pt-3">
            <div className="flex justify-end">
              <Button
                type="button"
                className="bg-amber-600 hover:bg-amber-700 text-white"
                onClick={handlePrintSticker}
              >
                <Tag className="h-4 w-4 mr-1.5" />
                Cetak Stiker Label Produksi
              </Button>
            </div>

            <div className="flex justify-center bg-slate-100 rounded-xl p-4">
              <div className="w-[310px] bg-white border-2 border-slate-900 p-4 text-slate-900 space-y-2 shadow">
                <div className="text-center text-[10px] font-bold uppercase tracking-wide border-b-2 border-slate-900 pb-1">
                  STIKER LABEL PRODUKSI • {resolvedStore.name}
                </div>
                <div className="text-center text-4xl font-black tracking-widest border-b-2 border-slate-900 py-2">
                  {orderCode}
                </div>
                <div className="border-b border-dashed border-slate-700 pb-2">
                  <div className="text-[10px] uppercase font-bold text-slate-500">
                    Pelanggan (Anti-Tertukar)
                  </div>
                  <div className="flex items-center justify-between mt-0.5">
                    <span className="text-base font-extrabold">{order.customer_name}</span>
                    <span className="bg-slate-900 text-white font-mono font-bold text-sm px-2 py-0.5 rounded">
                      ••{last4}
                    </span>
                  </div>
                </div>
                <div className="border-b border-dashed border-slate-700 pb-2 text-xs space-y-1">
                  <div>
                    <span className="font-bold">Layanan:</span>{' '}
                    {order.order_items
                      .map((i) =>
                        i.service_type === 'kilo' && i.weight_kg
                          ? `${i.service_name} (${i.weight_kg} kg)`
                          : `${i.service_name} (${i.quantity}x)`
                      )
                      .join(', ')}
                  </div>
                  <div>
                    <span className="font-bold">Parfum:</span> {order.perfume || 'Standar'}
                  </div>
                  <div>
                    <span className="font-bold">Catatan/Noda:</span>{' '}
                    {order.initial_condition_notes || 'Tidak ada catatan khusus'}
                  </div>
                </div>
                <div className="space-y-1.5 pt-1 text-xs font-semibold">
                  <div className="text-[10px] uppercase font-bold text-slate-600">
                    Checklist Produksi Fisik
                  </div>
                  <div className="flex justify-between items-center">
                    <span>☐ Washer</span>
                    <span>(Jml: {order.washer_pcs ?? '____'} pcs)</span>
                  </div>
                  <div className="text-center text-[10px] text-slate-500 -my-1">↓</div>
                  <div className="flex justify-between items-center">
                    <span>☐ Dryer</span>
                    <span>(Jml: {order.dryer_pcs ?? '____'} pcs)</span>
                  </div>
                  <div className="text-center text-[10px] text-slate-500 -my-1">↓</div>
                  <div className="flex justify-between items-center">
                    <span>☐ Setrika</span>
                    <span>(Jml: {order.ironing_pcs ?? '____'} pcs)</span>
                  </div>
                  <div className="text-center text-[10px] text-slate-500 -my-1">↓</div>
                  <div className="flex justify-between items-center">
                    <span>☐ Packing</span>
                    <span>Rak: {order.rack_location || '________'}</span>
                  </div>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        {(onReturnHome || onNewOrder) && (
          <div className="pt-3 border-t flex flex-col sm:flex-row gap-2.5 justify-end">
            {onNewOrder && (
              <Button
                type="button"
                variant="outline"
                onClick={onNewOrder}
                className="h-14 px-5 font-bold text-sm rounded-xl"
              >
                <PlusCircle className="h-4 w-4 mr-1.5" />
                Buat Pesanan Lagi
              </Button>
            )}
            {onReturnHome && (
              <Button
                type="button"
                onClick={onReturnHome}
                className="h-14 px-6 text-base font-extrabold bg-slate-900 hover:bg-slate-800 text-white flex-1 sm:flex-initial rounded-xl"
              >
                <CheckCircle2 className="h-5 w-5 mr-2" />
                Selesai & Kembali ke Beranda Kasir
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
    <PrinterSettingsModal
      open={printerSettingsOpen}
      onOpenChange={setPrinterSettingsOpen}
    />
    </>
  );
};

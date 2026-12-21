import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  MessageCircle,
  Printer,
  Settings,
  Tag,
  Copy,
  ExternalLink,
  PlusCircle,
  Zap,
  FileText,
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
import { recordReceiptReprint } from '@/services/auditLogService';
import { PrinterSettingsModal } from '@/components/thermal/PrinterSettingsModal';
import {
  PRINT_METHOD_LABELS,
  buildOrderReceiptEscPosBytes,
  buildProductionBagsEscPosBytes,
} from '@/utils/thermalEscPos';
import {
  COMPACT_RECEIPT_TERMS_3_POINTS,
  DEFAULT_RECEIPT_TERMS,
  SELF_SERVICE_TERMS_3_POINTS,
  buildOrderCreatedWAMessage,
  buildWhatsAppUrl,
  formatPaymentMethodLabel,
  formatPaymentStatusLabel,
  formatRp,
  generateThermalPrintBundleHtml,
  getLast4Phone,
  getOrderDisplayCode,
  getRemainingBalance,
  type LaundryOrder88,
  type WAStoreMeta88,
} from '@/types/laundryPro88';
import {
  computeEstimatedSessionWIB,
  formatDateTimeWIB,
  formatStoreHours,
} from '@/utils/estimatedSession';
import {
  buildProductionBags,
  generateProductionBagsHtml,
  type ProductionBag,
} from '@/utils/productionBags';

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
    open_hour?: string | null;
    close_hour?: string | null;
    instagram_handle?: string | null;
    google_review_url?: string | null;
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
  // Default tab is ALWAYS Preview WA (Nota Digital WA) per SOP Part C
  const [activeTab, setActiveTab] = useState<'wa' | 'thermal' | 'sticker'>('wa');
  const [previewFullTerms, setPreviewFullTerms] = useState(false);
  const [printerSettingsOpen, setPrinterSettingsOpen] = useState(false);
  const [reprintCount, setReprintCount] = useState<number>(0);
  const { user, actionPermissions } = useAuth();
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
    setActiveTab('wa');
    setPreviewFullTerms(false);
    setReprintCount(Number(order?.reprint_count || 0));
  }, [order?.id, order?.reprint_count, open]);

  // Dynamically resolve branch metadata by order.store_id
  const matchedStore = order
    ? userStores.find((s) => s.store_id === order.store_id) ||
      (currentStore?.store_id === order.store_id ? currentStore : null)
    : null;

  const resolvedStore = useMemo(
    () => ({
      name: matchedStore?.store_name || store.name || 'Laundry Pro 88',
      address: matchedStore?.store_address ?? store.address,
      phone: matchedStore?.store_phone ?? store.phone,
      logo_url: matchedStore?.store_logo_url ?? store.logo_url ?? null,
      receipt_terms: matchedStore?.store_receipt_terms ?? store.receipt_terms ?? DEFAULT_RECEIPT_TERMS,
      open_hour: matchedStore?.store_open_hour ?? store.open_hour ?? '07:00',
      close_hour: matchedStore?.store_close_hour ?? store.close_hour ?? '21:00',
      instagram_handle:
        matchedStore?.store_instagram_handle ?? store.instagram_handle ?? '@laundrypro88',
      google_review_url: matchedStore?.store_google_review_url ?? store.google_review_url ?? null,
    }),
    [matchedStore, store]
  );

  const productionBags = useMemo(
    () => (order ? buildProductionBags(order, { closeHour: resolvedStore.close_hour }) : []),
    [order, resolvedStore.close_hour]
  );

  if (!order) return null;

  const orderCode = getOrderDisplayCode(order);
  const last4 = getLast4Phone(order.customer_phone);
  const remaining = getRemainingBalance(order);
  const shortBranch =
    resolvedStore.name.replace(/^Laundry Pro 88\s*[-–]\s*/i, '').trim().toUpperCase() || 'OUTLET';
  const hoursDash = formatStoreHours(resolvedStore.open_hour, resolvedStore.close_hour, '-');
  const entryDisplay = formatDateTimeWIB(order.order_date || order.created_at);
  const estSession = computeEstimatedSessionWIB({
    orderDate: order.order_date || order.created_at,
    estimatedCompletion: order.estimated_completion,
    closeHour: resolvedStore.close_hour,
    isInstantOrder,
  });

  const paidAmount =
    order.payment_status === 'completed'
      ? Number(order.total_amount || 0)
      : order.payment_status === 'down_payment'
        ? Number(order.payment_amount || 0)
        : 0;
  const isCash = String(order.payment_method || '').toLowerCase() === 'cash';
  const rawCash = order.cash_received != null ? Number(order.cash_received) : null;
  const hasCashDetails = isCash && rawCash !== null && Number.isFinite(rawCash) && rawCash > 0;
  const changeAmount = hasCashDetails
    ? order.change_amount != null && Number.isFinite(Number(order.change_amount))
      ? Math.max(0, Number(order.change_amount))
      : Math.max(0, rawCash - paidAmount)
    : 0;

  const waStoreMeta: WAStoreMeta88 = {
    name: resolvedStore.name,
    address: resolvedStore.address,
    phone: resolvedStore.phone,
    open_hour: resolvedStore.open_hour,
    close_hour: resolvedStore.close_hour,
    instagram_handle: resolvedStore.instagram_handle,
    google_review_url: resolvedStore.google_review_url,
    cashier_name: cashierName || null,
  };

  const waMessage = buildOrderCreatedWAMessage(order, waStoreMeta);
  const waUrl = buildWhatsAppUrl(order.customer_phone, waMessage);

  const handleSendWA = () => {
    window.open(waUrl, '_blank', 'noopener,noreferrer');
    toast.success(`Membuka WhatsApp Nota Digital untuk Kak ${order.customer_name} (${orderCode})`);
  };

  const handleCopyWA = async () => {
    try {
      await navigator.clipboard.writeText(waMessage);
      toast.success('Teks nota WA disalin ke clipboard');
    } catch {
      toast.error('Gagal menyalin teks');
    }
  };

  const isReprintBlocked = reprintCount >= 1 && !actionPermissions.can_reprint_receipt;

  const handlePrintReceipt = async (includeFullTerms = false) => {
    if (isReprintBlocked) {
      toast.error('Otoritas ditolak: akun Anda tidak diizinkan mencetak ulang struk.');
      return;
    }
    try {
      const nextCount = await recordReceiptReprint(
        order.id,
        includeFullTerms ? 'receipt_full_terms' : 'receipt_compact'
      );
      setReprintCount(nextCount);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memvalidasi izin cetak ulang');
      return;
    }
    const html = generateThermalPrintBundleHtml(
      order,
      resolvedStore,
      paperWidth,
      'receipt_only',
      cashierName,
      includeFullTerms
    );
    const escPosBytes = buildOrderReceiptEscPosBytes(order, resolvedStore, {
      paperWidth,
      mode: 'receipt_only',
      cashierName,
      includeFullTerms,
    });
    const label = includeFullTerms
      ? `Struk + S&K Lengkap (${orderCode})`
      : `Struk Thermal (${orderCode})`;
    await printEscPos(escPosBytes, html, label);
  };

  const handlePrintBags = async (bagsToPrint: ProductionBag[], titleLabel: string) => {
    if (bagsToPrint.length === 0) return;
    const html = generateProductionBagsHtml(bagsToPrint, resolvedStore.name, paperWidth);
    const escPosBytes = buildProductionBagsEscPosBytes(
      bagsToPrint,
      resolvedStore.name,
      paperWidth
    );
    await printEscPos(escPosBytes, html, titleLabel);
  };

  const hasLabelTab = !isInstantOrder && productionBags.length > 0;
  const previewTermsLines = isInstantOrder
    ? SELF_SERVICE_TERMS_3_POINTS
    : previewFullTerms
      ? (resolvedStore.receipt_terms || DEFAULT_RECEIPT_TERMS).trim().split('\n')
      : [...COMPACT_RECEIPT_TERMS_3_POINTS, '*S&K lengkap 8 poin ada di WA.'];

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) setActiveTab('wa');
          onOpenChange(next);
        }}
      >
        <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-2 text-emerald-700">
              <CheckCircle2 className="h-6 w-6 flex-shrink-0" />
              <DialogTitle className="text-xl">{title}</DialogTitle>
            </div>
            <DialogDescription className="flex flex-wrap items-center gap-1.5">
              <span>Kode Order:</span>
              <span className="font-bold text-slate-900">{orderCode}</span>
              <span>•</span>
              <span className="font-semibold text-slate-900">
                Kak {order.customer_name} (..{last4})
              </span>
              <span>•</span>
              <span className="font-bold text-slate-900">{formatRp(order.total_amount)}</span>
              {remaining > 0 && (
                <span className="text-amber-700 font-bold">• Sisa {formatRp(remaining)}</span>
              )}
              {isInstantOrder && (
                <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-bold">
                  <Zap className="h-3 w-3 mr-0.5" />
                  Self Service / Instan
                </Badge>
              )}
            </DialogDescription>
          </DialogHeader>

          {/* Compact Order Identity Summary */}
          <div className="rounded-xl border bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] text-slate-500 uppercase font-semibold">Kode Order</p>
              <p className="text-2xl font-black tracking-wider text-blue-700">{orderCode}</p>
            </div>
            <div className="text-right text-xs space-y-0.5">
              <p className="font-bold text-slate-900">
                {formatPaymentStatusLabel(order.payment_status)}
                {order.payment_method ? ` • ${formatPaymentMethodLabel(order.payment_method)}` : ''}
              </p>
              <p className="text-slate-600 font-semibold">
                {isInstantOrder
                  ? 'SELESAI (Transaksi Instan)'
                  : `Target: ${estSession.display}`}
              </p>
            </div>
          </div>

          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
            <TabsList className={`grid w-full ${hasLabelTab ? 'grid-cols-3' : 'grid-cols-2'}`}>
              <TabsTrigger value="wa" className="font-bold gap-1.5">
                <MessageCircle className="h-4 w-4 text-emerald-600" />
                Preview WA (Utama)
              </TabsTrigger>
              <TabsTrigger value="thermal" className="font-bold gap-1.5">
                <Printer className="h-4 w-4 text-blue-600" />
                Struk Thermal ({paperWidth}mm)
              </TabsTrigger>
              {hasLabelTab && (
                <TabsTrigger value="sticker" className="font-bold gap-1.5">
                  <Tag className="h-4 w-4 text-amber-600" />
                  Stiker Label ({productionBags.length})
                </TabsTrigger>
              )}
            </TabsList>

            {/* TAB 1 (DEFAULT): PREVIEW WA — NOTA DIGITAL WA */}
            <TabsContent value="wa" className="space-y-3 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-600">
                  Nota Digital WA siap kirim ke <b>{order.customer_phone}</b> (emoji aman, tanpa pcs internal, tanpa lokasi rak).
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={handleCopyWA}>
                    <Copy className="h-4 w-4 mr-1.5" />
                    Salin Teks
                  </Button>
                  <Button
                    type="button"
                    className="h-11 px-4 font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white"
                    onClick={handleSendWA}
                  >
                    <ExternalLink className="h-4 w-4 mr-1.5" />
                    Kirim Nota ke WA
                  </Button>
                </div>
              </div>

              <pre className="whitespace-pre-wrap rounded-xl border-2 border-emerald-200 bg-emerald-50/40 p-4 text-xs font-mono text-slate-900 leading-relaxed max-h-[44vh] overflow-y-auto">
                {waMessage}
              </pre>
            </TabsContent>

            {/* TAB 2: STRUK THERMAL 58MM (OPSIONAL) */}
            <TabsContent value="thermal" className="space-y-3 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary" className="text-[10px] font-bold">
                    {PRINT_METHOD_LABELS[printerSettings.printMethod]}
                    {printerSettings.printMethod === 'web_bluetooth'
                      ? connectionStatus === 'connected'
                        ? ` • ${connectedDeviceName || 'Terhubung'}`
                        : ' • Belum Terhubung'
                      : ''}
                  </Badge>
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
                    className="h-8 text-xs font-bold"
                    onClick={() => setPrinterSettingsOpen(true)}
                  >
                    <Settings className="h-3.5 w-3.5 mr-1" />
                    Atur Printer
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {reprintCount > 0 && (
                    <Badge variant="outline" className="text-[11px] font-bold bg-slate-50 text-slate-700">
                      Sudah dicetak {reprintCount}x
                    </Badge>
                  )}
                  <Button
                    type="button"
                    disabled={isPrinting || isReprintBlocked}
                    className="h-10 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs"
                    onClick={() => {
                      setPreviewFullTerms(false);
                      void handlePrintReceipt(false);
                    }}
                  >
                    <Printer className="h-4 w-4 mr-1.5" />
                    {isReprintBlocked
                      ? 'Cetak Ulang Dibatasi'
                      : reprintCount >= 1
                        ? `Cetak Ulang Struk (${paperWidth}mm)`
                        : `Cetak Struk (${paperWidth}mm)`}
                  </Button>
                  {!isInstantOrder && (
                    <Button
                      type="button"
                      disabled={isPrinting || isReprintBlocked}
                      variant="outline"
                      className="h-10 border-blue-300 text-blue-900 hover:bg-blue-50 font-bold text-xs"
                      onClick={() => {
                        setPreviewFullTerms(true);
                        void handlePrintReceipt(true);
                      }}
                    >
                      <FileText className="h-4 w-4 mr-1.5" />
                      Cetak + S&amp;K Lengkap (8 Poin)
                    </Button>
                  )}
                </div>
              </div>

              {/* Plain White 58mm Receipt Preview (No heavy blue header, no QR, ASCII "..") */}
              <div className="flex justify-center bg-slate-100 rounded-xl p-4">
                <div
                  className="bg-white border border-slate-300 shadow-sm p-3.5 font-mono text-[11px] text-black space-y-1.5"
                  style={{ width: paperWidth === 58 ? '248px' : '328px' }}
                >
                  <div className="text-center font-black text-sm tracking-wide">LAUNDRY PRO 88</div>
                  <div className="text-center font-bold text-[11px]">CAB. {shortBranch}</div>
                  {resolvedStore.address && (
                    <div className="text-center text-[10px] leading-tight">
                      {resolvedStore.address}
                    </div>
                  )}
                  <div className="text-center text-[10px]">
                    WA: {resolvedStore.phone || '-'} | {hoursDash}
                  </div>
                  <div className="border-t border-dashed border-black my-1" />
                  <div className="text-center text-lg font-black tracking-wider">{orderCode}</div>
                  <div className="text-[10px]">Masuk : {entryDisplay}</div>
                  {cashierName && (
                    <div className="text-[10px]">
                      Kasir : <b>{cashierName}</b>
                    </div>
                  )}
                  <div className="text-[10px] font-bold">
                    {isInstantOrder
                      ? 'Tipe  : SELF SERVICE (INSTAN)'
                      : `Est.  : ${estSession.display}`}
                  </div>
                  <div className="border-t border-dashed border-black my-1" />
                  <div className="text-[13px] font-black">
                    {order.customer_name} (..{last4})
                  </div>
                  <div className="text-center text-[11px] font-black border border-black py-0.5">
                    BAYAR:{' '}
                    {order.payment_status === 'completed'
                      ? `LUNAS (${formatPaymentMethodLabel(order.payment_method)})`
                      : order.payment_status === 'down_payment'
                        ? 'BELUM LUNAS (DP)'
                        : 'BELUM LUNAS'}
                  </div>
                  <div className="border-t border-dashed border-black my-1" />
                  {order.order_items.map((item, idx) => (
                    <div key={idx} className="space-y-0.5">
                      <div className="font-bold">{item.service_name}</div>
                      <div className="flex justify-between text-[10.5px]">
                        <span>
                          {item.service_type === 'kilo' && item.weight_kg
                            ? `${item.weight_kg} kg`
                            : `${item.quantity}`} x @ {formatRp(item.service_price)}
                        </span>
                        <span>{formatRp(item.line_total)}</span>
                      </div>
                    </div>
                  ))}
                  {!isInstantOrder &&
                    order.perfume &&
                    order.perfume.trim().toLowerCase() !== 'tanpa parfum' && (
                      <>
                        <div className="border-t border-dashed border-black my-1" />
                        <div className="text-[10px]">
                          Parfum: <b>{order.perfume}</b>
                        </div>
                      </>
                    )}
                  <div className="border-t border-dashed border-black my-1" />
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>{formatRp(order.subtotal)}</span>
                  </div>
                  {order.discount_amount && order.discount_amount > 0 ? (
                    <div className="flex justify-between">
                      <span>Diskon</span>
                      <span>-{formatRp(order.discount_amount)}</span>
                    </div>
                  ) : null}
                  <div className="flex justify-between font-black text-sm">
                    <span>TOTAL</span>
                    <span>{formatRp(order.total_amount)}</span>
                  </div>
                  {hasCashDetails && rawCash !== null && (
                    <>
                      <div className="flex justify-between">
                        <span>Bayar (Cash)</span>
                        <span>{formatRp(rawCash)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Kembalian</span>
                        <span>{formatRp(changeAmount)}</span>
                      </div>
                    </>
                  )}
                  {remaining > 0 && (
                    <>
                      {order.payment_status === 'down_payment' && paidAmount > 0 && (
                        <div className="flex justify-between">
                          <span>DP Dibayar</span>
                          <span>{formatRp(paidAmount)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-black text-sm">
                        <span>SISA TAGIHAN</span>
                        <span>{formatRp(remaining)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between font-bold">
                    <span>Status</span>
                    <span>
                      {isInstantOrder
                        ? order.payment_status === 'completed'
                          ? 'LUNAS / SELESAI'
                          : 'BELUM LUNAS'
                        : order.payment_status === 'completed'
                          ? 'LUNAS'
                          : 'BELUM LUNAS'}
                    </span>
                  </div>
                  <div className="border-t border-dashed border-black my-1" />
                  <div className="text-[9.5px] leading-snug space-y-0.5">
                    {previewTermsLines.map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </div>
                  <div className="border-t border-dashed border-black my-1" />
                  <div className="text-center text-[10px] font-bold">
                    Terima Kasih - Laundry Pro 88
                  </div>
                  <div className="text-center text-[10px]">
                    IG: {resolvedStore.instagram_handle}
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* TAB 3: STIKER LABEL PRODUKSI OPSI 2 (1 STIKER = 1 KERANJANG) */}
            {hasLabelTab && (
              <TabsContent value="sticker" className="space-y-3 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-600">
                    <b>Opsi 2 (1 Stiker = 1 Keranjang):</b> {productionBags.length} stiker siap
                    cetak ({paperWidth}mm). Checklist <code>(Jml: ___ pcs)</code> kosong untuk QC
                    hitung ulang.
                  </div>
                  <Button
                    type="button"
                    disabled={isPrinting}
                    className="h-11 px-4 bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs"
                    onClick={() =>
                      void handlePrintBags(
                        productionBags,
                        `Semua Stiker Label (${orderCode} • ${productionBags.length} bag)`
                      )
                    }
                  >
                    <Printer className="h-4 w-4 mr-1.5" />
                    Cetak Semua Stiker ({productionBags.length})
                  </Button>
                </div>

                <div className="flex flex-col items-center gap-3 bg-slate-100 rounded-xl p-4 max-h-[52vh] overflow-y-auto">
                  {productionBags.map((bag, idx) => (
                    <React.Fragment key={bag.bagIndex}>
                      <div className="w-full max-w-[270px] space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Badge variant="outline" className="font-mono text-[10px] bg-white">
                            Keranjang {bag.bagIndex} dari {bag.totalBags}
                          </Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isPrinting}
                            className="h-7 text-[11px] font-bold bg-white border-amber-300 text-amber-900 hover:bg-amber-50"
                            onClick={() =>
                              void handlePrintBags(
                                [bag],
                                `Cetak Ulang Stiker ${bag.codeWithBag}`
                              )
                            }
                          >
                            <Printer className="h-3 w-3 mr-1" />
                            Cetak Ulang
                          </Button>
                        </div>

                        <div className="bg-white border-2 border-black p-3 font-mono text-[11px] text-black space-y-1.5 shadow-sm">
                          <div className="text-center font-black text-[10px] border-b border-black pb-1">
                            LABEL PRODUKSI - {shortBranch}
                          </div>
                          <div className="text-center text-xl font-black tracking-wide">
                            {bag.codeWithBag}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <div
                              className={`text-center font-black text-xs py-1 border-2 border-black ${
                                bag.isExpress ? 'bg-black text-white' : 'bg-white text-black'
                              }`}
                            >
                              {bag.urgencyLabel}
                            </div>
                            <div
                              className={`text-center font-black text-xs py-1 border-2 border-black ${
                                bag.isPaidFull ? 'bg-white text-black' : 'bg-black text-white'
                              }`}
                            >
                              {bag.paymentBannerLabel}
                            </div>
                          </div>
                          <div className="border-y border-dashed border-black py-1 text-[10px] space-y-0.5">
                            <div>
                              Masuk : <b>{bag.entryDisplay}</b>
                            </div>
                            <div>
                              Target: <b>{bag.targetSessionDisplay}</b>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 border-b border-dashed border-black pb-1">
                            <span className="text-sm font-black leading-tight">
                              {bag.customerName}
                            </span>
                            <span className="font-black text-xs whitespace-nowrap">
                              [..{bag.phoneLast4}]
                            </span>
                          </div>
                          {bag.totalQtyPcs != null && (
                            <div className="text-[10.5px] font-black border-b border-dashed border-black pb-1">
                              {bag.totalBags > 1
                                ? `Total Order (${bag.totalBags} bag): ${bag.totalQtyPcs} pcs`
                                : `Total Order: ${bag.totalQtyPcs} pcs`}
                            </div>
                          )}
                          {bag.routeBanner && (
                            <div className="text-center font-black text-[10px] border border-black py-0.5">
                              {bag.routeBanner}
                              {bag.routeSubNote && <div>{bag.routeSubNote}</div>}
                            </div>
                          )}
                          <div className="border-b border-dashed border-black pb-1 space-y-0.5">
                            {bag.items.map((it, i) => (
                              <div key={i} className="font-bold text-[11px]">
                                - {it.serviceName} ({it.qtyLabel})
                              </div>
                            ))}
                            {bag.hasDeliveryAddon && (
                              <div className="text-[10px] font-bold">(+ Delivery Pickup)</div>
                            )}
                          </div>
                          <div className="border-b border-dashed border-black pb-1 text-[10px]">
                            <div>
                              <b>Parfum:</b> {bag.perfume}
                            </div>
                            {bag.conditionNotes && (
                              <div>
                                <b>Catatan:</b> {bag.conditionNotes}
                              </div>
                            )}
                          </div>
                          <div className="space-y-1 text-[10px] font-bold pt-0.5">
                            {bag.checklistStages.map((stage) => (
                              <div key={stage} className="flex justify-between">
                                <span>[ ] {stage}</span>
                                <span>(Jml: ____ pcs)</span>
                              </div>
                            ))}
                            <div className="flex justify-between">
                              <span>[ ] Packing / Rak:</span>
                              <span>__________</span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {idx < productionBags.length - 1 && (
                        <div className="text-[10px] font-mono font-bold text-slate-500 tracking-widest">
                          - - - - POTONG DI SINI - - - -
                        </div>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              </TabsContent>
            )}
          </Tabs>

          {/* Footer Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t">
            {onNewOrder && (
              <Button type="button" variant="outline" onClick={onNewOrder} className="h-11 font-bold">
                <PlusCircle className="h-4 w-4 mr-1.5" />
                Input Pesanan Lagi
              </Button>
            )}
            <Button
              type="button"
              onClick={() => {
                if (onReturnHome) {
                  onReturnHome();
                } else {
                  onOpenChange(false);
                }
              }}
              className="h-11 px-5 ml-auto bg-slate-900 hover:bg-slate-800 text-white font-extrabold"
            >
              {onReturnHome ? 'Selesai & Kembali ke Beranda' : 'Tutup'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <PrinterSettingsModal
        open={printerSettingsOpen}
        onOpenChange={setPrinterSettingsOpen}
        storeName={resolvedStore.name}
      />
    </>
  );
};

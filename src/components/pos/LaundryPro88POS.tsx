import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  UserPlus,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  Percent,
  Banknote,
  QrCode,
  CreditCard,
  Building2,
  Sparkles,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Zap,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useStore } from '@/contexts/StoreContext';
import { useCustomers, type Customer } from '@/hooks/useCustomers';
import { useServices, type ServiceData } from '@/hooks/useServices';
import { useServiceCategories } from '@/hooks/useServiceCategories';
import { useOrderFormConfig } from '@/hooks/useOrderFormConfig';
import { recordPaymentEvent } from '@/hooks/useDailyRevenueLedger';
import { AddCustomerDialog } from '@/components/pos/AddCustomerDialog';
import { OrderOutputActionsDialog } from '@/components/pos/OrderOutputActionsDialog';
import {
  CONDITION_PRESETS,
  PERFUME_OPTIONS,
  formatRp,
  getBranchCodeByStore,
  getLast4Phone,
  type DiscountType,
  type LaundryOrder88,
  type OrderItem88,
  type PaymentMethod88,
} from '@/types/laundryPro88';
import { parsePackageWeightKgFromName } from '@/utils/ironingProductivity';
import {
  isServiceInstant,
  validateCustomerPhonePOS,
} from '@/utils/instantOrder';
import {
  resolveCartRouting,
  resolveServiceRoutingFlags,
} from '@/utils/orderRouting';
import { computeEstimatedSessionWIB } from '@/utils/estimatedSession';
import {
  normalizeCategoryKey,
  resolveDynamicServiceCategoryName,
} from '@/utils/serviceCategories';
import {
  formatPhoneForUser,
  validateDiscountByPermissions,
} from '@/utils/homePermissions';
import { logAuditEvent } from '@/services/auditLogService';

interface CartLine {
  key: string;
  service: ServiceData;
  mode: 'kilo' | 'unit';
  qty: number; // kg if mode === 'kilo', count if mode === 'unit'
  customPrice?: number | null; // only usable when actionPermissions.can_edit_price === true
}

const toLocalDatetimeInput = (date: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
};

export const LaundryPro88POS: React.FC = () => {
  const { currentStore } = useStore();
  const { user, actionPermissions } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { customers, searchCustomers, getAllCustomers } = useCustomers();
  const { data: services = [], isLoading: servicesLoading } = useServices();
  const { categories: allCategories, activeCategories } = useServiceCategories();
  const { config: orderFormConfig } = useOrderFormConfig(currentStore?.store_id);

  const dynamicPerfumes = orderFormConfig.perfumes;
  const dynamicConditions = orderFormConfig.condition_presets;
  const activePaymentMethods = useMemo(
    () => orderFormConfig.payment_methods.filter((m) => m.is_active),
    [orderFormConfig.payment_methods]
  );

  // Step 1: Customer
  const [customerSearch, setCustomerSearch] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);

  // Step 2: Services, perfume, estimated completion, initial condition notes
  const [cart, setCart] = useState<CartLine[]>([]);
  const [activeServiceCat, setActiveServiceCat] = useState<string>('ALL');
  const [serviceSearch, setServiceSearch] = useState('');
  const [perfume, setPerfume] = useState<string>(PERFUME_OPTIONS[0]);
  const [estimatedCompletion, setEstimatedCompletion] = useState<string>(() =>
    toLocalDatetimeInput(new Date(Date.now() + 48 * 3600 * 1000))
  );
  const [conditionFlags, setConditionFlags] = useState<string[]>([]);
  const [customConditionNote, setCustomConditionNote] = useState('');
  const [totalQtyPcsInput, setTotalQtyPcsInput] = useState<string>('');

  // Step 3: Discount (% or Rp)
  const [discountType, setDiscountType] = useState<DiscountType>('percent');
  const [discountInput, setDiscountInput] = useState<string>('');

  // Step 4: Payment status & method
  const [paymentStatus, setPaymentStatus] = useState<'completed' | 'down_payment' | 'pending'>(
    'completed'
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod88>('cash');
  const [dpAmountInput, setDpAmountInput] = useState<string>('');
  const [cashReceivedInput, setCashReceivedInput] = useState<string>('');

  // Keep selected perfume & payment method valid when Owner updates Form Order settings
  useEffect(() => {
    if (dynamicPerfumes.length > 0 && !dynamicPerfumes.includes(perfume)) {
      setPerfume(dynamicPerfumes[0]);
    }
  }, [dynamicPerfumes, perfume]);

  useEffect(() => {
    if (
      activePaymentMethods.length > 0 &&
      !activePaymentMethods.some((m) => m.id === paymentMethod)
    ) {
      setPaymentMethod(activePaymentMethods[0].id);
    }
  }, [activePaymentMethods, paymentMethod]);

  const selectedPayOption = activePaymentMethods.find((m) => m.id === paymentMethod);
  const isCashPayment = Boolean(selectedPayOption?.is_cash || paymentMethod === 'cash');

  // Dynamic 5-group operational routing (no hardcoded service names)
  const cartRouting = useMemo(
    () =>
      resolveCartRouting(
        cart.map((l) => l.service),
        allCategories
      ),
    [cart, allCategories]
  );
  const isPureInstantCart = cartRouting.routeKind === 'instant';
  const isAddonOnlyInvalid = cartRouting.routeKind === 'addon_only_invalid';
  const isInstantWithDelivery = cartRouting.routeKind === 'instant_with_delivery';
  const isMixedCart = cartRouting.hasInstantOrAddonItems && cartRouting.hasLaundryItems;

  const estimatedSessionPreview = useMemo(() => {
    if (isPureInstantCart) return 'SELESAI (Transaksi Instan)';
    return computeEstimatedSessionWIB({
      orderDate: new Date(),
      estimatedCompletion: new Date(estimatedCompletion),
      closeHour: currentStore?.store_close_hour,
      isInstantOrder: false,
    }).display;
  }, [isPureInstantCart, estimatedCompletion, currentStore?.store_close_hour]);

  const trimmedTotalQtyPcs = totalQtyPcsInput.trim();
  const parsedTotalQtyPcs = parseInt(trimmedTotalQtyPcs, 10);
  const hasInvalidTotalQtyPcs =
    cartRouting.requiresPcs &&
    trimmedTotalQtyPcs !== '' &&
    !(Number.isInteger(parsedTotalQtyPcs) && parsedTotalQtyPcs > 0);

  // Pure instant cart always defaults directly to Lunas (completed)
  useEffect(() => {
    if (!discountValidation.allowed) {
      toast.error(discountValidation.reason || 'Diskon melebihi batas otoritas akun Anda.');
      return;
    }
    if (isPureInstantCart && paymentStatus !== 'completed') {
      setPaymentStatus('completed');
      setDpAmountInput('');
    }
  }, [isPureInstantCart, paymentStatus]);

  // Submission & output dialog
  const [submitting, setSubmitting] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<LaundryOrder88 | null>(null);
  const [showOutputDialog, setShowOutputDialog] = useState(false);

  const branchCode = getBranchCodeByStore(currentStore?.store_id, currentStore?.store_name);

  const posCategoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    services.forEach((svc) => {
      const catName = resolveDynamicServiceCategoryName(svc, allCategories);
      const key = normalizeCategoryKey(catName);
      counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }, [services, allCategories]);

  // Dynamic category tabs ordered strictly by sort_order
  const posDisplayCategories = useMemo(() => {
    const list: string[] = activeCategories.map((c) => c.name);
    const seen = new Set(list.map((n) => normalizeCategoryKey(n)));
    services.forEach((svc) => {
      const catName = resolveDynamicServiceCategoryName(svc, allCategories);
      const key = normalizeCategoryKey(catName);
      if (catName && !seen.has(key)) {
        seen.add(key);
        list.push(catName);
      }
    });
    return list;
  }, [activeCategories, allCategories, services]);

  const filteredPosServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    return services.filter((svc) => {
      if (activeServiceCat !== 'ALL') {
        const svcCat = resolveDynamicServiceCategoryName(svc, allCategories);
        if (normalizeCategoryKey(svcCat) !== normalizeCategoryKey(activeServiceCat)) {
          return false;
        }
      }
      if (!q) return true;
      return (
        svc.name.toLowerCase().includes(q) ||
        (svc.description || '').toLowerCase().includes(q)
      );
    });
  }, [services, allCategories, activeServiceCat, serviceSearch]);

  // Load customers on search focus/input
  const handleCustomerSearchChange = (value: string) => {
    setCustomerSearch(value);
    setShowDropdown(true);
    if (value.trim().length > 0) {
      void searchCustomers(value.trim());
    } else {
      void getAllCustomers();
    }
  };

  const recomputeEstimatedFromCart = (nextCart: CartLine[]) => {
    if (nextCart.length === 0) return;
    const laundryLines = nextCart.filter((l) => !isServiceInstant(l.service, allCategories));
    if (laundryLines.length === 0) return;
    let maxHours = 6;
    for (const line of laundryLines) {
      const hours =
        line.service.duration_unit === 'days'
          ? line.service.duration_value * 24
          : line.service.duration_value;
      if (hours > maxHours) maxHours = hours;
    }
    setEstimatedCompletion(toLocalDatetimeInput(new Date(Date.now() + maxHours * 3600 * 1000)));
  };

  const addServiceToCart = (service: ServiceData) => {
    // Safeguard for fixed 4 kg / 7 kg kiloan packages: keep safe as 1 paket (harga per unit), NOT multiplied by 4/7!
    const pkgKg = service.package_weight_kg ?? parsePackageWeightKgFromName(service.name);
    const isFixedPackage = (pkgKg === 4 || pkgKg === 7) && (service.supports_unit || !service.supports_kilo);
    const mode: 'kilo' | 'unit' = isFixedPackage
      ? 'unit'
      : service.supports_kilo
        ? 'kilo'
        : 'unit';
    const defaultQty = isFixedPackage
      ? 1
      : mode === 'kilo' && service.name.toLowerCase().includes('7 kg')
        ? 7
        : mode === 'kilo'
          ? 3
          : 1;
    const key = `${service.id}:${mode}`;
    setCart((prev) => {
      const existing = prev.find((l) => l.key === key);
      const next = existing
        ? prev.map((l) => (l.key === key ? { ...l, qty: l.qty + 1 } : l))
        : [...prev, { key, service, mode, qty: defaultQty }];
      recomputeEstimatedFromCart(next);
      return next;
    });
  };

  const updateCartQty = (key: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((l) => l.key !== key));
      return;
    }
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, qty } : l)));
  };

  const updateCartPrice = (key: string, nextPrice: number) => {
    if (!actionPermissions.can_edit_price) return;
    if (!Number.isFinite(nextPrice) || nextPrice < 0) return;
    setCart((prev) =>
      prev.map((l) => (l.key === key ? { ...l, customPrice: Math.round(nextPrice) } : l))
    );
  };

  const getLineUnitPrice = (line: CartLine): number => {
    const basePrice =
      line.mode === 'kilo'
        ? Number(line.service.kilo_price || line.service.unit_price || 0)
        : Number(line.service.unit_price || line.service.kilo_price || 0);
    if (
      actionPermissions.can_edit_price &&
      typeof line.customPrice === 'number' &&
      Number.isFinite(line.customPrice) &&
      line.customPrice >= 0
    ) {
      return line.customPrice;
    }
    return basePrice;
  };

  const toggleConditionFlag = (flag: string) => {
    setConditionFlags((prev) =>
      prev.includes(flag) ? prev.filter((f) => f !== flag) : [...prev, flag]
    );
  };

  // Calculations
  const subtotal = useMemo(() => {
    return cart.reduce((sum, line) => sum + getLineUnitPrice(line) * line.qty, 0);
  }, [cart, actionPermissions.can_edit_price]);

  const discountValueNum = actionPermissions.can_give_discount
    ? Math.max(0, Number(discountInput) || 0)
    : 0;
  const discountAmount = useMemo(() => {
    if (!actionPermissions.can_give_discount || subtotal <= 0 || discountValueNum <= 0) return 0;
    if (discountType === 'percent') {
      const clampedPct = Math.min(100, discountValueNum);
      return Math.round((subtotal * clampedPct) / 100);
    }
    return Math.min(subtotal, Math.round(discountValueNum));
  }, [actionPermissions.can_give_discount, subtotal, discountType, discountValueNum]);

  const discountValidation = useMemo(
    () => validateDiscountByPermissions(subtotal, discountAmount, actionPermissions),
    [subtotal, discountAmount, actionPermissions]
  );

  const totalAmount = Math.max(0, subtotal - discountAmount);

  const dpAmount =
    paymentStatus === 'down_payment'
      ? Math.min(totalAmount, Math.max(0, Number(dpAmountInput) || 0))
      : 0;

  const amountDueNow =
    paymentStatus === 'completed'
      ? totalAmount
      : paymentStatus === 'down_payment'
        ? dpAmount
        : 0;

  const remainingBalance = Math.max(0, totalAmount - amountDueNow);

  const cashReceivedNum = Math.max(0, Number(cashReceivedInput) || 0);
  const cashChange = Math.max(0, cashReceivedNum - amountDueNow);
  const isCashShort =
    paymentStatus !== 'pending' &&
    isCashPayment &&
    amountDueNow > 0 &&
    cashReceivedNum < amountDueNow;

  const combinedConditionNotes = useMemo(() => {
    const parts = [...conditionFlags];
    if (customConditionNote.trim()) parts.push(customConditionNote.trim());
    return parts.join('; ');
  }, [conditionFlags, customConditionNote]);

  const resetForm = () => {
    setSelectedCustomer(null);
    setCustomerSearch('');
    setCart([]);
    setPerfume(dynamicPerfumes[0] || PERFUME_OPTIONS[0]);
    setConditionFlags([]);
    setCustomConditionNote('');
    setTotalQtyPcsInput('');
    setDiscountInput('');
    setPaymentStatus('completed');
    setPaymentMethod(activePaymentMethods[0]?.id || 'cash');
    setDpAmountInput('');
    setCashReceivedInput('');
    setShowOutputDialog(false);
    setCreatedOrder(null);
  };

  const handleSubmitOrder = async () => {
    if (!currentStore?.store_id) {
      toast.error('Cabang belum dipilih');
      return;
    }
    if (!selectedCustomer || !selectedCustomer.name?.trim()) {
      toast.error('Nama dan No. WhatsApp pelanggan wajib diisi untuk semua transaksi');
      return;
    }
    const phoneCheck = validateCustomerPhonePOS(selectedCustomer.phone || '');
    if (!phoneCheck.valid) {
      toast.error(
        `No. WhatsApp pelanggan "${selectedCustomer.name}" tidak valid: ${phoneCheck.error}`
      );
      return;
    }
    if (cart.length === 0) {
      toast.error('Pilih minimal satu layanan atau produk');
      return;
    }
    if (isAddonOnlyInvalid) {
      toast.error(
        'Order tidak boleh hanya berisi item Add-on / Ongkir (Delivery Pickup). Tambahkan minimal 1 layanan inti atau produk instan.'
      );
      return;
    }
    if (hasInvalidTotalQtyPcs) {
      toast.error('Jumlah Total Potong Pakaian (pcs) harus berupa angka bulat minimal 1 pcs (atau kosongkan jika belum dihitung).');
      return;
    }
    if (!discountValidation.allowed) {
      toast.error(discountValidation.reason || 'Diskon melebihi batas otoritas akun Anda.');
      return;
    }
    if (isPureInstantCart && paymentStatus !== 'completed') {
      toast.error('Transaksi Instan (Self Service / Minuman) wajib dibayar Lunas');
      return;
    }
    if (paymentStatus === 'down_payment' && (dpAmount <= 0 || dpAmount >= totalAmount)) {
      toast.error('Nominal DP harus lebih dari Rp 0 dan kurang dari Total Akhir');
      return;
    }
    if (isCashShort) {
      toast.error('Jumlah uang tunai yang diberikan pelanggan kurang dari tagihan');
      return;
    }

    setSubmitting(true);
    try {
      const storeId = currentStore.store_id;
      const nowIso = new Date().toISOString();
      const estimatedIso = isPureInstantCart ? null : new Date(estimatedCompletion).toISOString();
      const instantPaidComplete = isPureInstantCart && paymentStatus === 'completed';
      const initialExecStatus = instantPaidComplete
        ? 'completed'
        : isInstantWithDelivery
          ? 'ready_for_pickup'
          : cartRouting.routeKind === 'direct_setrika'
            ? 'dryer_done'
            : 'in_queue';
      const resolvedTotalQtyPcs =
        cartRouting.requiresPcs &&
        trimmedTotalQtyPcs !== '' &&
        Number.isInteger(parsedTotalQtyPcs) &&
        parsedTotalQtyPcs > 0
          ? parsedTotalQtyPcs
          : null;
      const recordedCashReceived =
        paymentStatus !== 'pending' && isCashPayment && cashReceivedNum > 0
          ? cashReceivedNum
          : null;
      const recordedChangeAmount =
        recordedCashReceived !== null ? Math.max(0, recordedCashReceived - amountDueNow) : null;

      const { data: insertedOrder, error: orderError } = await supabase
        .from('orders')
        .insert({
          store_id: storeId,
          customer_id: selectedCustomer.id,
          customer_name: selectedCustomer.name.trim(),
          customer_phone: phoneCheck.normalized,
          customer_address: selectedCustomer.address || null,
          subtotal,
          tax_amount: 0,
          discount_type: discountType,
          discount_value: discountValueNum,
          discount_amount: discountAmount,
          points_redeemed: 0,
          total_amount: totalAmount,
          execution_status: initialExecStatus,
          is_delivery: cartRouting.hasDeliveryAddon,
          is_instant_order: isPureInstantCart,
          completed_at: instantPaidComplete ? nowIso : null,
          skip_washer: cartRouting.skipWasher,
          skip_iron: cartRouting.skipIron,
          kasir_does_ironing: cartRouting.kasirDoesIroning,
          is_non_ironing_setrika: cartRouting.isNonIroningSetrika,
          total_qty_pcs: resolvedTotalQtyPcs,
          payment_status: paymentStatus,
          payment_method: paymentStatus === 'pending' ? null : paymentMethod,
          payment_amount: amountDueNow,
          cash_received: recordedCashReceived,
          change_amount: recordedChangeAmount,
          perfume: isPureInstantCart ? null : perfume,
          initial_condition_notes: isPureInstantCart ? null : combinedConditionNotes || null,
          washer_pcs: null,
          dryer_pcs: null,
          ironing_pcs: null,
          wa_washed_sent: false,
          wa_ironing_sent: false,
          wa_ready_sent: false,
          rack_location: null,
          rack_stored_at: null,
          revision_request: null,
          order_date: nowIso,
          estimated_completion: estimatedIso,
        })
        .select()
        .single();

      if (orderError || !insertedOrder) {
        throw orderError || new Error('Gagal menyimpan order');
      }

      const itemsPayload: OrderItem88[] = cart.map((line) => {
        const unitPrice = getLineUnitPrice(line);
        const lineFlags = resolveServiceRoutingFlags(line.service, allCategories);
        const excludeIroning =
          lineFlags.skip_production || lineFlags.skip_iron || lineFlags.is_addon;
        return {
          order_id: insertedOrder.id,
          store_id: storeId,
          service_name: line.service.name,
          service_price: unitPrice,
          quantity: Math.ceil(line.qty),
          weight_kg: line.mode === 'kilo' ? line.qty : null,
          line_total: Math.round(unitPrice * line.qty),
          service_type: line.mode,
          category: line.service.category,
          item_type: line.service.item_type || 'service',
          service_category_group:
            line.service.category_name ||
            line.service.service_category_group ||
            resolveDynamicServiceCategoryName(line.service, allCategories),
          skip_production: lineFlags.skip_production,
          skip_washer: lineFlags.skip_washer,
          skip_iron: lineFlags.skip_iron,
          is_addon: lineFlags.is_addon,
          kasir_does_ironing: lineFlags.kasir_does_ironing,
          count_ironing: excludeIroning ? false : (line.service.count_ironing ?? null),
          ironing_group: excludeIroning ? 'none' : (line.service.ironing_group ?? null),
          package_weight_kg:
            line.service.package_weight_kg ?? parsePackageWeightKgFromName(line.service.name),
          estimated_completion: isPureInstantCart || lineFlags.skip_production ? undefined : estimatedIso || undefined,
        };
      });

      const { error: itemsError } = await supabase.from('order_items').insert(itemsPayload);
      if (itemsError) throw itemsError;

      // Record cash-basis payment event immediately for Lunas or DP (NOT for Belum Bayar!)
      if (paymentStatus !== 'pending' && amountDueNow > 0) {
        await recordPaymentEvent({
          order: insertedOrder as unknown as LaundryOrder88,
          amount: amountDueNow,
          method: paymentMethod,
          ledgerBucket: selectedPayOption?.ledger_bucket,
          kind: paymentStatus === 'completed' ? 'full' : 'dp',
          cashierName: user?.full_name || user?.email || 'Kasir',
        });
      }

      const completeOrder: LaundryOrder88 = {
        ...(insertedOrder as unknown as LaundryOrder88),
        order_items: itemsPayload,
      };

      // Audit sensitive POS actions (manual discount & custom price edit)
      if (discountAmount > 0) {
        void logAuditEvent({
          storeId,
          action: 'manual_discount',
          targetType: 'order',
          targetId: insertedOrder.id,
          details: {
            order_code: getOrderDisplayCode(completeOrder),
            customer_name: completeOrder.customer_name,
            discount_type: discountType,
            discount_value: discountValueNum,
            discount_amount: discountAmount,
            subtotal,
          },
        });
      }
      const editedPriceLines = cart.filter((line) => {
        const basePrice =
          line.mode === 'kilo'
            ? Number(line.service.kilo_price || line.service.unit_price || 0)
            : Number(line.service.unit_price || line.service.kilo_price || 0);
        return getLineUnitPrice(line) !== basePrice;
      });
      if (editedPriceLines.length > 0) {
        void logAuditEvent({
          storeId,
          action: 'price_edited',
          targetType: 'order',
          targetId: insertedOrder.id,
          details: {
            order_code: getOrderDisplayCode(completeOrder),
            customer_name: completeOrder.customer_name,
            edited_items: editedPriceLines.map((l) => ({
              service_name: l.service.name,
              new_price: getLineUnitPrice(l),
            })),
          },
        });
      }

      setCreatedOrder(completeOrder);
      setShowOutputDialog(true);

      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['payment-events'] });
      queryClient.invalidateQueries({ queryKey: ['activation'] });
      queryClient.invalidateQueries({ queryKey: ['revenue-summary'] });
      toast.success(
        instantPaidComplete
          ? `Transaksi Instan ${completeOrder.order_code || ''} langsung SELESAI! Pendapatan Hari Ini bertambah ${formatRp(amountDueNow)}.`
          : cartRouting.routeKind === 'direct_setrika'
            ? `Pesanan ${completeOrder.order_code || ''} langsung masuk Antrean Setrika!${paymentStatus !== 'pending' && amountDueNow > 0 ? ` Pendapatan +${formatRp(amountDueNow)}.` : ''}`
            : paymentStatus !== 'pending' && amountDueNow > 0
              ? `Pesanan ${completeOrder.order_code || ''} disimpan! Pendapatan Hari Ini bertambah ${formatRp(amountDueNow)}.`
              : `Pesanan ${completeOrder.order_code || ''} disimpan (Belum Bayar / Piutang).`
      );
    } catch (err) {
      console.error('Error creating order:', err);
      toast.error(err instanceof Error ? err.message : 'Gagal membuat pesanan');
    } finally {
      setSubmitting(false);
    }
  };

  if (!currentStore) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">
          Silakan pilih cabang terlebih dahulu.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
      {/* Left 7 cols: Step 1 (Customer) & Step 2 (Services, Perfume, Estimation, Condition) */}
      <div className="md:col-span-7 space-y-5">
        {/* STEP 1: CUSTOMER */}
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                  1
                </span>
                Data Pelanggan ({branchCode})
              </CardTitle>
              <AddCustomerDialog
                onCustomerAdded={(c) => {
                  setSelectedCustomer(c);
                  setCustomerSearch(`${c.name} - ${c.phone}`);
                  setShowDropdown(false);
                }}
                trigger={
                  <Button size="sm" variant="outline" className="gap-1.5 border-blue-300 text-blue-700 hover:bg-blue-50">
                    <UserPlus className="h-4 w-4" />
                    Tambah Pelanggan Baru
                  </Button>
                }
              />
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                value={customerSearch}
                onFocus={() => {
                  setShowDropdown(true);
                  if (!customerSearch.trim()) void getAllCustomers();
                }}
                onChange={(e) => handleCustomerSearchChange(e.target.value)}
                placeholder="Cari pelanggan lama berdasarkan Nama atau No. HP..."
                className="pl-9 h-11"
              />
              {showDropdown && customers.length > 0 && (
                <div className="absolute z-30 mt-1 w-full rounded-xl border bg-white shadow-lg max-h-56 overflow-y-auto divide-y">
                  {customers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="w-full px-3.5 py-2.5 text-left hover:bg-blue-50 flex items-center justify-between gap-2"
                      onClick={() => {
                        setSelectedCustomer(c);
                        setCustomerSearch(
                          `${c.name} (${formatPhoneForUser(c.phone, actionPermissions.can_view_full_phone)})`
                        );
                        setShowDropdown(false);
                      }}
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-900 truncate">
                          {c.name}{' '}
                          <span className="font-mono text-xs bg-slate-900 text-white px-1.5 py-0.5 rounded ml-1">
                            ••{getLast4Phone(c.phone)}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {formatPhoneForUser(c.phone, actionPermissions.can_view_full_phone)} •{' '}
                          {c.address || 'Alamat belum diisi'}
                        </p>
                      </div>
                      <Badge variant="outline" className="text-[11px] flex-shrink-0">
                        Pilih
                      </Badge>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {selectedCustomer ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span className="font-bold text-slate-900">{selectedCustomer.name}</span>
                    <Badge className="bg-slate-900 text-white font-mono">
                      ••{getLast4Phone(selectedCustomer.phone)}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-700">
                    WA: {formatPhoneForUser(selectedCustomer.phone, actionPermissions.can_view_full_phone)}
                  </p>
                  <p className="text-xs text-slate-600">
                    Alamat: {selectedCustomer.address || '-'}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-xs text-slate-500"
                  onClick={() => {
                    setSelectedCustomer(null);
                    setCustomerSearch('');
                  }}
                >
                  Ganti
                </Button>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Wajib pilih pelanggan lama atau tambahkan pelanggan baru (<b>Nama &amp; No. WA valid</b>) untuk semua transaksi, termasuk <b>Self Service</b> &amp; <b>Minuman</b>.
              </p>
            )}
          </CardContent>
        </Card>

        {/* STEP 2: SERVICES, PERFUME, ESTIMATED COMPLETION, CONDITION NOTES */}
        <Card className="border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                2
              </span>
              Pilih Layanan, Parfum, Estimasi & Catatan Kondisi Awal
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Service Catalog Grid with 5-Category Tabs */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Katalog Layanan ({currentStore.store_name})
                </Label>
                <div className="relative w-full sm:w-52">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <Input
                    value={serviceSearch}
                    onChange={(e) => setServiceSearch(e.target.value)}
                    placeholder="Cari layanan..."
                    className="h-8 pl-8 text-xs bg-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveServiceCat('ALL')}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition-all ${
                    activeServiceCat === 'ALL'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Semua ({services.length})
                </button>
                {posDisplayCategories.map((catName) => {
                  const active =
                    normalizeCategoryKey(activeServiceCat) === normalizeCategoryKey(catName);
                  const count = posCategoryCounts[normalizeCategoryKey(catName)] || 0;
                  return (
                    <button
                      key={catName}
                      type="button"
                      onClick={() => setActiveServiceCat(catName)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition-all ${
                        active
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-blue-50'
                      }`}
                    >
                      {catName} ({count})
                    </button>
                  );
                })}
              </div>

              {servicesLoading ? (
                <p className="text-sm text-muted-foreground py-4">Memuat layanan...</p>
              ) : filteredPosServices.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center border rounded-xl bg-slate-50">
                  Belum ada layanan di kategori <b>{activeServiceCat}</b>.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-0.5">
                  {filteredPosServices.map((svc) => {
                    const isKilo = svc.supports_kilo;
                    const price = isKilo ? svc.kilo_price || svc.unit_price || 0 : svc.unit_price || 0;
                    const instantSvc = isServiceInstant(svc, allCategories);
                    return (
                      <button
                        key={svc.id}
                        type="button"
                        onClick={() => addServiceToCart(svc)}
                        className={`rounded-xl border bg-white p-3 text-left transition-all flex items-start justify-between gap-2 ${
                          instantSvc
                            ? 'hover:border-emerald-500 hover:bg-emerald-50/40'
                            : 'hover:border-blue-500 hover:bg-blue-50/40'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-semibold text-sm text-slate-900">{svc.name}</p>
                            {instantSvc && (
                              <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] px-1.5 py-0 font-bold">
                                <Zap className="h-2.5 w-2.5 mr-0.5" />
                                Instan
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 line-clamp-1">{svc.description}</p>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <Badge variant="secondary" className="text-[11px]">
                              {formatRp(price)}/{isKilo ? 'kg' : 'pcs'}
                            </Badge>
                            <span className="text-[11px] text-slate-500">
                              {instantSvc
                                ? '• Langsung Selesai'
                                : `• ${svc.duration_value} ${svc.duration_unit === 'days' ? 'hari' : 'jam'}`}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg ${
                            instantSvc
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-blue-100 text-blue-700'
                          }`}
                        >
                          <Plus className="h-4 w-4" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {isPureInstantCart ? (
              <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50/80 p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-emerald-950 font-extrabold text-sm">
                  <Zap className="h-4 w-4 text-emerald-700" />
                  Jalur Transaksi Instan — Langsung Selesai
                </div>
                <p className="text-xs text-emerald-900">
                  Estimasi Selesai: <b>Langsung Selesai</b> (tanpa jatuh tempo H+1, tanpa input
                  jumlah potong pakaian, dan tidak masuk antrean Washer/Dryer maupun Setrika).
                </p>
              </div>
            ) : (
              <>
                {isAddonOnlyInvalid && (
                  <div className="rounded-xl border-2 border-rose-300 bg-rose-50 p-3 text-xs font-bold text-rose-900">
                    Order tidak boleh hanya berisi item Add-on / Ongkir (Delivery Pickup). Tambahkan minimal 1 layanan inti atau produk instan.
                  </div>
                )}

                {isInstantWithDelivery && (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-3 text-xs text-emerald-950">
                    <b>Instan + Delivery Pickup:</b> Pesanan diarahkan langsung ke <b>Siap Diambil di Rak</b> (siap diantar tanpa wajib hitung pcs).
                  </div>
                )}

                {cartRouting.requiresPcs && (
                  <div className="rounded-xl border-2 border-blue-200 bg-blue-50/50 p-3 space-y-1.5">
                    <Label htmlFor="total-qty-pcs" className="text-xs font-extrabold text-blue-950">
                      Jumlah Total Potong Pakaian / Item (pcs)
                    </Label>
                    <Input
                      id="total-qty-pcs"
                      type="number"
                      min={1}
                      value={totalQtyPcsInput}
                      onChange={(e) => setTotalQtyPcsInput(e.target.value)}
                      placeholder="Opsional saat terima order (contoh: 12)"
                      className="h-11 max-w-xs bg-white font-bold text-base"
                    />
                    <p className="text-[11px] text-blue-900/80">
                      Tercatat sebagai kontrol internal &amp; dicetak pada Label Produksi (tidak dikirim ke WA pelanggan).
                    </p>
                  </div>
                )}

                {cartRouting.routeKind === 'direct_setrika' && (
                  <div className="rounded-xl border border-purple-200 bg-purple-50/80 p-3 text-xs text-purple-950">
                    <b>Jalur Langsung Bagian Setrika:</b> Pesanan otomatis masuk ke antrean{' '}
                    <b>/setrika</b> (tanpa melewati tahap Washer &amp; Dryer).
                    {cartRouting.isNonIroningSetrika && (
                      <span> Item non-setrika (Sepatu/Tas/Sandal) memakai WA netral &ldquo;diproses / dibersihkan&rdquo; dan tidak masuk Rekap Kinerja Setrika.</span>
                    )}
                  </div>
                )}

                {cartRouting.routeKind === 'kasir_only' && (
                  <div className="rounded-xl border border-cyan-200 bg-cyan-50/80 p-3 text-xs text-cyan-950 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <b>Jalur Dikerjakan Bagian Kasir Saja:</b> Masuk <b>Washer &amp; Dryer</b> lalu
                      langsung <b>Siap Diambil di Rak</b> (tidak masuk /setrika maupun Rekap Setrika).
                    </div>
                    {cartRouting.kasirDoesIroning && (
                      <Badge className="bg-amber-100 text-amber-950 border border-amber-300 font-bold text-[11px]">
                        Kasir: Cuci &amp; Setrika
                      </Badge>
                    )}
                  </div>
                )}

                {isMixedCart && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-900">
                    <b>Keranjang Campuran (Laundry + Instan/Add-on):</b> Item add-on/instan mengikuti
                    jalur item utama dan otomatis dikecualikan dari Rekap Kinerja Setrika.
                  </div>
                )}

                {/* Perfume Selection */}
                <div className="space-y-2">
                  <Label className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-purple-600" />
                    Pilih Parfum
                  </Label>
                  <div className="flex flex-wrap gap-2">
                    {dynamicPerfumes.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPerfume(p)}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold border transition-all ${
                          perfume === p
                            ? 'bg-purple-600 text-white border-purple-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Estimated Completion */}
                <div className="space-y-1.5">
                  <Label htmlFor="est-completion" className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5 text-blue-600" />
                    Estimasi Selesai (2 Sesi WIB: 14.00 / 20.00)
                  </Label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Input
                      id="est-completion"
                      type="datetime-local"
                      value={estimatedCompletion}
                      onChange={(e) => setEstimatedCompletion(e.target.value)}
                      className="max-w-xs"
                    />
                    <Badge className="bg-blue-100 text-blue-900 border border-blue-300 font-bold text-xs py-1 px-2.5">
                      Tampil di Nota: {estimatedSessionPreview}
                    </Badge>
                  </div>
                </div>

                {/* Initial Condition Notes */}
                <div className="space-y-2">
                  <Label className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                    Catatan Kondisi Awal (Noda / Luntur / Robek)
                  </Label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {dynamicConditions.map((preset) => (
                      <label
                        key={preset}
                        className="flex items-center gap-2 rounded-lg border bg-slate-50/70 px-3 py-2 text-xs font-medium cursor-pointer hover:bg-slate-100"
                      >
                        <Checkbox
                          checked={conditionFlags.includes(preset)}
                          onCheckedChange={() => toggleConditionFlag(preset)}
                        />
                        <span>{preset}</span>
                      </label>
                    ))}
                  </div>
                  <Textarea
                    value={customConditionNote}
                    onChange={(e) => setCustomConditionNote(e.target.value)}
                    placeholder="Tambahkan catatan khusus (contoh: noda tinta di saku kemeja biru, resleting jaket agak macet)..."
                    rows={2}
                  />
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Right 5 cols: Cart, Step 3 (Discount), Step 4 (Payment & Cash Calculator) */}
      <div className="md:col-span-5 space-y-5">
        <Card className="border-slate-200 shadow-sm md:sticky md:top-20">
          <CardHeader className="pb-3 border-b">
            <CardTitle className="text-base flex items-center justify-between">
              <span className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4 text-blue-600" />
                Ringkasan & Pembayaran
              </span>
              <Badge variant="outline" className="font-mono">
                {cart.length} item
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            {/* Cart Items */}
            {cart.length === 0 ? (
              <div className="rounded-xl border border-dashed p-5 text-center text-xs text-slate-500">
                Belum ada layanan dipilih. Klik layanan di sebelah kiri untuk menambahkan ke pesanan.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-52 overflow-y-auto pr-1">
                {cart.map((line) => {
                  const price = getLineUnitPrice(line);
                  return (
                    <div
                      key={line.key}
                      className="rounded-xl border bg-slate-50 p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {line.service.name}
                        </p>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1">
                          {actionPermissions.can_edit_price ? (
                            <span className="inline-flex items-center gap-1">
                              <span>Rp</span>
                              <Input
                                type="number"
                                min="0"
                                value={price}
                                onChange={(e) => updateCartPrice(line.key, Number(e.target.value) || 0)}
                                className="w-20 h-6 text-[11px] px-1.5 bg-white font-bold"
                                aria-label={`Edit harga ${line.service.name}`}
                              />
                              <span>/{line.mode === 'kilo' ? 'kg' : 'pcs'}</span>
                            </span>
                          ) : (
                            <span>
                              {formatRp(price)}/{line.mode === 'kilo' ? 'kg' : 'pcs'}
                            </span>
                          )}
                          <span>•</span>
                          <b className="text-slate-800">{formatRp(price * line.qty)}</b>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-7 w-7"
                          onClick={() =>
                            updateCartQty(
                              line.key,
                              Number((line.qty - (line.mode === 'kilo' ? 0.5 : 1)).toFixed(1))
                            )
                          }
                        >
                          <Minus className="h-3 w-3" />
                        </Button>
                        <Input
                          type="number"
                          step={line.mode === 'kilo' ? '0.5' : '1'}
                          min="0.5"
                          value={line.qty}
                          onChange={(e) => updateCartQty(line.key, Number(e.target.value) || 0)}
                          className="w-14 h-7 text-center text-xs px-1"
                        />
                        <span className="text-[11px] text-slate-500 w-6">
                          {line.mode === 'kilo' ? 'kg' : 'pcs'}
                        </span>
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-7 w-7"
                          onClick={() =>
                            updateCartQty(
                              line.key,
                              Number((line.qty + (line.mode === 'kilo' ? 0.5 : 1)).toFixed(1))
                            )
                          }
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-rose-500"
                          onClick={() => updateCartQty(line.key, 0)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* STEP 3: DISCOUNT (% OR Rp) — gated by actionPermissions.can_give_discount */}
            {actionPermissions.can_give_discount && (
              <div className="rounded-xl border bg-slate-50/80 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Percent className="h-3.5 w-3.5 text-rose-600" />
                    Diskon (Opsional)
                  </Label>
                  <div className="inline-flex rounded-lg border bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountType('percent');
                        setDiscountInput('');
                      }}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md ${
                        discountType === 'percent' ? 'bg-blue-600 text-white' : 'text-slate-600'
                      }`}
                    >
                      Persentase (%)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDiscountType('fixed');
                        setDiscountInput('');
                      }}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md ${
                        discountType === 'fixed' ? 'bg-blue-600 text-white' : 'text-slate-600'
                      }`}
                    >
                      Nominal (Rp)
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min="0"
                    max={
                      discountType === 'percent'
                        ? actionPermissions.max_discount_percent ?? 100
                        : actionPermissions.max_discount_amount ?? undefined
                    }
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    placeholder={
                      discountType === 'percent' ? 'Contoh: 10 (untuk 10%)' : 'Contoh: 5000'
                    }
                    className="bg-white h-9"
                  />
                  {discountAmount > 0 && (
                    <Badge variant="destructive" className="whitespace-nowrap">
                      -{formatRp(discountAmount)}
                    </Badge>
                  )}
                </div>
                {(actionPermissions.max_discount_amount !== null ||
                  actionPermissions.max_discount_percent !== null) && (
                  <p className="text-[11px] text-slate-500">
                    Batas otoritas diskon:{' '}
                    {actionPermissions.max_discount_percent !== null
                      ? `maks ${actionPermissions.max_discount_percent}%`
                      : ''}
                    {actionPermissions.max_discount_percent !== null &&
                    actionPermissions.max_discount_amount !== null
                      ? ' • '
                      : ''}
                    {actionPermissions.max_discount_amount !== null
                      ? `maks ${formatRp(actionPermissions.max_discount_amount)}`
                      : ''}
                  </p>
                )}
                {!discountValidation.allowed && (
                  <p className="text-xs font-bold text-rose-600">{discountValidation.reason}</p>
                )}
              </div>
            )}

            {/* Totals Breakdown */}
            <div className="rounded-xl bg-slate-900 text-white p-3.5 space-y-1">
              <div className="flex justify-between text-xs text-slate-300">
                <span>Subtotal</span>
                <span>{formatRp(subtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between text-xs text-rose-300">
                  <span>
                    Diskon {discountType === 'percent' ? `(${discountValueNum}%)` : '(Rp)'}
                  </span>
                  <span>-{formatRp(discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-lg font-extrabold pt-1 border-t border-slate-700">
                <span>Total Akhir</span>
                <span className="text-emerald-400">{formatRp(totalAmount)}</span>
              </div>
            </div>

            {/* STEP 4: PAYMENT STATUS */}
            <div className="space-y-2">
              <Label className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Status Pembayaran
              </Label>
              {isPureInstantCart ? (
                <div className="rounded-xl border-2 border-emerald-400 bg-emerald-50 px-3 py-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                    <Zap className="h-4 w-4 text-emerald-700" />
                    Bayar Lunas — Langsung Selesai
                  </span>
                  <Badge className="bg-emerald-600 text-white text-[11px] font-bold">LUNAS</Badge>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'completed', label: 'Bayar di Awal (Lunas)' },
                    { id: 'down_payment', label: 'DP (Uang Muka)' },
                    { id: 'pending', label: 'Belum Bayar (Nanti)' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setPaymentStatus(opt.id as typeof paymentStatus);
                        setCashReceivedInput('');
                      }}
                      className={`rounded-lg border px-2 py-2 text-xs font-semibold text-center transition-all ${
                        paymentStatus === opt.id
                          ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* DP Nominal Input */}
            {paymentStatus === 'down_payment' && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
                <Label htmlFor="dp-nominal" className="text-xs font-bold text-amber-950">
                  Nominal DP (Rp)
                </Label>
                <Input
                  id="dp-nominal"
                  type="number"
                  min="0"
                  max={totalAmount}
                  value={dpAmountInput}
                  onChange={(e) => setDpAmountInput(e.target.value)}
                  placeholder="Masukkan nominal DP..."
                  className="bg-white"
                />
                <div className="flex justify-between text-xs font-bold text-amber-900">
                  <span>Sisa Tagihan Nanti:</span>
                  <span>{formatRp(remainingBalance)}</span>
                </div>
              </div>
            )}

            {paymentStatus === 'pending' && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex justify-between text-xs font-bold text-slate-700">
                <span>Sisa Tagihan (Bayar saat ambil):</span>
                <span className="text-amber-700">{formatRp(totalAmount)}</span>
              </div>
            )}

            {/* Payment Method (Dynamic from Owner Form Order Settings) */}
            {paymentStatus !== 'pending' && (
              <div className="space-y-2">
                <Label className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Metode Pembayaran
                </Label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {activePaymentMethods.map((m) => {
                    const Icon =
                      m.ledger_bucket === 'cash'
                        ? Banknote
                        : m.ledger_bucket === 'qris'
                          ? QrCode
                          : m.ledger_bucket === 'edc'
                            ? CreditCard
                            : Building2;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPaymentMethod(m.id)}
                        className={`rounded-lg border py-2 px-1 flex flex-col items-center gap-1 text-xs font-semibold transition-all ${
                          paymentMethod === m.id
                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                        <span className="truncate max-w-full px-1">{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Cash Quick Exact Amount ("Uang Pas") + Manual Input + Change */}
            {paymentStatus !== 'pending' && isCashPayment && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="cash-received" className="text-xs font-bold text-emerald-950">
                    Uang Diberikan Pelanggan (Cash)
                  </Label>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                    disabled={amountDueNow <= 0}
                    onClick={() => setCashReceivedInput(String(amountDueNow))}
                  >
                    Uang Pas ({formatRp(amountDueNow)})
                  </Button>
                </div>
                <Input
                  id="cash-received"
                  type="number"
                  min="0"
                  value={cashReceivedInput}
                  onChange={(e) => setCashReceivedInput(e.target.value)}
                  placeholder="Input nominal uang diterima..."
                  className="bg-white font-bold text-base"
                />
                <div className="flex flex-wrap gap-1.5">
                  {[20000, 50000, 100000, 150000].map((amt) => (
                    <Button
                      key={amt}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs bg-white"
                      onClick={() => setCashReceivedInput(String(amt))}
                    >
                      {formatRp(amt)}
                    </Button>
                  ))}
                </div>
                <div className="flex justify-between items-center pt-1 border-t border-emerald-200 text-sm font-bold">
                  <span className="text-emerald-950">Kembalian:</span>
                  {isCashShort ? (
                    <span className="text-rose-600 text-xs">
                      Kurang {formatRp(amountDueNow - cashReceivedNum)}
                    </span>
                  ) : (
                    <span className="text-emerald-700 text-base">{formatRp(cashChange)}</span>
                  )}
                </div>
              </div>
            )}

            {/* Submit Button */}
            <Button
              type="button"
              size="lg"
              disabled={
                submitting ||
                !selectedCustomer ||
                cart.length === 0 ||
                isAddonOnlyInvalid ||
                hasInvalidTotalQtyPcs ||
                !discountValidation.allowed ||
                isCashShort
              }
              onClick={handleSubmitOrder}
              className={`w-full h-14 text-base font-extrabold rounded-xl shadow-md ${
                isPureInstantCart
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {submitting
                ? 'Menyimpan Pesanan...'
                : isPureInstantCart
                  ? `Bayar Lunas & Selesai Instan • ${formatRp(amountDueNow)}`
                  : paymentStatus === 'pending'
                    ? `Konfirmasi Pesanan (Belum Bayar) • ${formatRp(totalAmount)}`
                    : `Konfirmasi / Selesai Bayar • ${formatRp(amountDueNow)}`}
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* 3 Post-Order Output Actions Dialog */}
      <OrderOutputActionsDialog
        open={showOutputDialog}
        onOpenChange={(next) => {
          setShowOutputDialog(next);
          if (!next && createdOrder) {
            resetForm();
            navigate('/home');
          }
        }}
        order={createdOrder}
        store={{
          name: currentStore.store_name,
          address: currentStore.store_address,
          phone: currentStore.store_phone,
          logo_url: currentStore.store_logo_url,
          receipt_terms: currentStore.store_receipt_terms,
          open_hour: currentStore.store_open_hour,
          close_hour: currentStore.store_close_hour,
          instagram_handle: currentStore.store_instagram_handle,
          google_review_url: currentStore.store_google_review_url,
        }}
        title={
          createdOrder?.is_instant_order
            ? 'Transaksi Instan Selesai!'
            : 'Pesanan & Pembayaran Berhasil!'
        }
        onNewOrder={resetForm}
        onReturnHome={() => {
          resetForm();
          navigate('/home');
        }}
      />
    </div>
  );
};

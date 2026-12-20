import {
  getLast4Phone,
  getOrderDisplayCode,
  type LaundryOrder88,
  type OrderItem88,
} from '@/types/laundryPro88';
import { parsePackageWeightKgFromName } from '@/utils/ironingProductivity';
import { computeEstimatedSessionWIB, formatDateTimeWIB } from '@/utils/estimatedSession';

export type ProductionBagRoute =
  | 'normal'
  | 'direct_setrika'
  | 'kasir_tanpa_setrika'
  | 'kasir_cuci_setrika';

export interface ProductionBagItemLine {
  serviceName: string;
  qtyLabel: string;
}

export interface ProductionBag {
  bagIndex: number; // 1..N
  totalBags: number; // N
  orderCode: string;
  codeWithBag: string; // e.g., "PKY-041 (1 / 3)"
  customerName: string;
  phoneLast4: string;
  entryDisplay: string;
  targetSessionDisplay: string;
  isExpress: boolean;
  urgencyLabel: 'EXPRESS' | 'REGULER';
  paymentBannerLabel: 'LUNAS' | 'DP' | 'BELUM LUNAS';
  isPaidFull: boolean;
  totalQtyPcs: number | null;
  route: ProductionBagRoute;
  routeBanner: string | null; // e.g., ">> LANGSUNG BAGIAN SETRIKA <<"
  routeSubNote: string | null; // e.g., "(TANPA SETRIKA)" or "(KASIR: CUCI & SETRIKA)"
  items: ProductionBagItemLine[];
  hasDeliveryAddon: boolean;
  perfume: string;
  conditionNotes: string | null;
  checklistStages: string[]; // Always printed with blank "(Jml: ___ pcs)"
}

function isItemExpress(item: OrderItem88): boolean {
  const hay = `${item.service_name || ''} ${item.service_category_group || ''}`.toUpperCase();
  return /\b(EXPRESS|EKSPRES|KILAT|XPRESS)\b/.test(hay);
}

function isItemAddon(item: OrderItem88): boolean {
  if (item.is_addon === true) return true;
  return /^DELIVERY\s+PICKUP\b/i.test(String(item.service_name || '').trim());
}

function isItemInstant(item: OrderItem88): boolean {
  if (item.skip_production === true) return true;
  if (item.skip_washer === true && item.skip_iron === true) return true;
  return false;
}

function resolveItemRoute(item: OrderItem88, order: LaundryOrder88): ProductionBagRoute {
  const nameUpper = String(item.service_name || '').trim().toUpperCase();
  const skipWasher =
    typeof item.skip_washer === 'boolean' ? item.skip_washer : Boolean(order.skip_washer);
  const skipIron =
    typeof item.skip_iron === 'boolean' ? item.skip_iron : Boolean(order.skip_iron);
  const kasirIroning =
    item.kasir_does_ironing === true ||
    nameUpper === 'HORDENG + SETRIKA' ||
    (order.kasir_does_ironing === true && skipIron);

  if (!skipWasher && skipIron) {
    return kasirIroning ? 'kasir_cuci_setrika' : 'kasir_tanpa_setrika';
  }
  if (skipWasher && !skipIron) {
    return 'direct_setrika';
  }
  return 'normal';
}

function isFixedKiloanPackage(item: OrderItem88): boolean {
  const nameUpper = String(item.service_name || '').trim().toUpperCase();
  const pkgKg = item.package_weight_kg ?? parsePackageWeightKgFromName(nameUpper);
  if (pkgKg === 4 || pkgKg === 7) return true;
  return /\b(4\s*KG|7\s*KG)\b/.test(nameUpper) && !/\bEXTRA\b/.test(nameUpper);
}

function isExtraKgItem(item: OrderItem88): boolean {
  const nameUpper = String(item.service_name || '').trim().toUpperCase();
  if (/\b1\s*KG\b.*\bEXTRA\b|\bSETRIKA\s+EXTRA\b/.test(nameUpper)) return true;
  if (item.service_type === 'kilo' && !isFixedKiloanPackage(item)) return true;
  return false;
}

function formatQtyLabel(item: OrderItem88, overrideQty?: number): string {
  if (overrideQty !== undefined) return `${overrideQty}x`;
  if (item.service_type === 'kilo' && item.weight_kg) {
    return `${item.weight_kg} kg`;
  }
  return `${item.quantity || 1}x`;
}

function getChecklistForRoute(route: ProductionBagRoute): string[] {
  switch (route) {
    case 'direct_setrika':
      return ['Terima Awal', 'Setrika'];
    case 'kasir_tanpa_setrika':
      return ['Washer', 'Dryer'];
    case 'kasir_cuci_setrika':
      return ['Washer', 'Dryer', 'Setrika Kasir'];
    case 'normal':
    default:
      return ['Washer', 'Dryer', 'Setrika'];
  }
}

function getRouteLabels(route: ProductionBagRoute): {
  banner: string | null;
  subNote: string | null;
} {
  switch (route) {
    case 'direct_setrika':
      return { banner: '>> LANGSUNG BAGIAN SETRIKA <<', subNote: null };
    case 'kasir_tanpa_setrika':
      return { banner: '>> KERJAKAN DI KASIR <<', subNote: '(TANPA SETRIKA)' };
    case 'kasir_cuci_setrika':
      return { banner: '>> KERJAKAN DI KASIR <<', subNote: '(KASIR: CUCI & SETRIKA)' };
    case 'normal':
    default:
      return { banner: null, subNote: null };
  }
}

interface DraftBag {
  route: ProductionBagRoute;
  isExpress: boolean;
  isKiloanSetrika: boolean;
  items: ProductionBagItemLine[];
}

/**
 * Pure helper — Option 2 Production Labels (1 Sticker = 1 Basket/Bag).
 * - Pure instant orders -> [] (0 stickers)
 * - Add-on (Delivery Pickup) & instant items inside mixed orders -> never create a bag; noted via `hasDeliveryAddon`
 * - 4KG / 7KG packages -> 1 qty = 1 separate basket sticker
 * - Extra kg items (e.g. 1KG SETRIKA EXTRA) -> attached to matching kiloan setrika bag (own bag only if none exists)
 * - Non-package items -> grouped per operational route
 */
export function buildProductionBags(
  order: LaundryOrder88,
  options: { closeHour?: string | null } = {}
): ProductionBag[] {
  if (!order || order.is_instant_order) return [];

  const allItems = Array.isArray(order.order_items) ? order.order_items : [];
  if (allItems.length === 0) return [];

  const hasDeliveryAddon = allItems.some((item) => isItemAddon(item));
  const coreItems = allItems.filter((item) => !isItemAddon(item) && !isItemInstant(item));

  if (coreItems.length === 0) {
    return [];
  }

  const draftBags: DraftBag[] = [];
  const extraKgItems: Array<{ item: OrderItem88; route: ProductionBagRoute }> = [];
  const nonPackageByRoute = new Map<ProductionBagRoute, OrderItem88[]>();

  for (const item of coreItems) {
    const route = resolveItemRoute(item, order);

    if (isFixedKiloanPackage(item)) {
      const count = Math.max(1, Math.round(Number(item.quantity || 1)));
      const isKiloanSetrika = route === 'direct_setrika' || route === 'normal';
      for (let idx = 0; idx < count; idx++) {
        const suffix = count > 1 ? ` (#${idx + 1}/${count})` : '';
        draftBags.push({
          route,
          isExpress: isItemExpress(item),
          isKiloanSetrika,
          items: [
            {
              serviceName: `${item.service_name}${suffix}`,
              qtyLabel: '1x',
            },
          ],
        });
      }
      continue;
    }

    if (isExtraKgItem(item)) {
      extraKgItems.push({ item, route });
      continue;
    }

    const bucket = nonPackageByRoute.get(route) || [];
    bucket.push(item);
    nonPackageByRoute.set(route, bucket);
  }

  // Attach 1KG SETRIKA EXTRA / extra kg items onto matching kiloan setrika bag (never split unnecessarily)
  for (const { item, route } of extraKgItems) {
    const targetBag =
      draftBags.find((b) => b.isKiloanSetrika && b.route === route) ||
      draftBags.find((b) => b.isKiloanSetrika);

    if (targetBag) {
      targetBag.items.push({
        serviceName: item.service_name,
        qtyLabel: formatQtyLabel(item),
      });
      if (isItemExpress(item)) targetBag.isExpress = true;
    } else {
      draftBags.push({
        route,
        isExpress: isItemExpress(item),
        isKiloanSetrika: route !== 'kasir_tanpa_setrika' && route !== 'kasir_cuci_setrika',
        items: [
          {
            serviceName: item.service_name,
            qtyLabel: formatQtyLabel(item),
          },
        ],
      });
    }
  }

  // Group non-package services strictly by operational route
  const routeOrder: ProductionBagRoute[] = [
    'normal',
    'direct_setrika',
    'kasir_tanpa_setrika',
    'kasir_cuci_setrika',
  ];
  for (const route of routeOrder) {
    const groupItems = nonPackageByRoute.get(route);
    if (!groupItems || groupItems.length === 0) continue;
    draftBags.push({
      route,
      isExpress: groupItems.some((it) => isItemExpress(it)),
      isKiloanSetrika: false,
      items: groupItems.map((it) => ({
        serviceName: it.service_name,
        qtyLabel: formatQtyLabel(it),
      })),
    });
  }

  if (draftBags.length === 0) return [];

  const orderCode = getOrderDisplayCode(order);
  const phoneLast4 = getLast4Phone(order.customer_phone);
  const entryDisplay = formatDateTimeWIB(order.order_date || order.created_at);
  const targetSession = computeEstimatedSessionWIB({
    orderDate: order.order_date || order.created_at,
    estimatedCompletion: order.estimated_completion,
    closeHour: options.closeHour,
    isInstantOrder: false,
  });

  const paymentBannerLabel: 'LUNAS' | 'DP' | 'BELUM LUNAS' =
    order.payment_status === 'completed'
      ? 'LUNAS'
      : order.payment_status === 'down_payment'
        ? 'DP'
        : 'BELUM LUNAS';

  const rawTotalPcs =
    order.total_qty_pcs ?? order.washer_pcs ?? order.dryer_pcs ?? order.ironing_pcs ?? null;
  const totalQtyPcs =
    typeof rawTotalPcs === 'number' && Number.isFinite(rawTotalPcs) && rawTotalPcs > 0
      ? Math.round(rawTotalPcs)
      : null;

  const totalBags = draftBags.length;

  return draftBags.map((bag, index) => {
    const bagIndex = index + 1;
    const labels = getRouteLabels(bag.route);
    return {
      bagIndex,
      totalBags,
      orderCode,
      codeWithBag: `${orderCode} (${bagIndex} / ${totalBags})`,
      customerName: order.customer_name,
      phoneLast4,
      entryDisplay,
      targetSessionDisplay: targetSession.display,
      isExpress: bag.isExpress,
      urgencyLabel: bag.isExpress ? 'EXPRESS' : 'REGULER',
      paymentBannerLabel,
      isPaidFull: paymentBannerLabel === 'LUNAS',
      totalQtyPcs,
      route: bag.route,
      routeBanner: labels.banner,
      routeSubNote: labels.subNote,
      items: bag.items,
      hasDeliveryAddon,
      perfume: order.perfume || 'Standar',
      conditionNotes: order.initial_condition_notes?.trim() || null,
      checklistStages: getChecklistForRoute(bag.route),
    };
  });
}

function escapeLabelHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates Option 2 thermal HTML (58mm / 80mm, 1 sticker per basket, page-break-after: always).
 * Pure ASCII "..", zero emojis, <= 32 chars/line for 58mm, blank "(Jml: ___ pcs)" on every bag.
 */
export function generateProductionBagsHtml(
  bags: ProductionBag[],
  storeName: string,
  paperWidthMm: 58 | 80 = 58
): string {
  if (!bags || bags.length === 0) return '';
  const shortBranch = storeName.replace(/^Laundry Pro 88\s*[-–]\s*/i, '').trim().toUpperCase() || 'OUTLET';
  const contentWidthMm = paperWidthMm === 58 ? 52 : 72;

  const pagesHtml = bags
    .map((bag, idx) => {
      const isLast = idx === bags.length - 1;
      const totalPcsLine =
        bag.totalQtyPcs != null
          ? bag.totalBags > 1
            ? `Total Order (${bag.totalBags} bag): ${bag.totalQtyPcs} pcs`
            : `Total Order: ${bag.totalQtyPcs} pcs`
          : '';

      const itemsHtml = bag.items
        .map(
          (it) =>
            `<div class="bag-item">- ${escapeLabelHtml(it.serviceName)} (${escapeLabelHtml(it.qtyLabel)})</div>`
        )
        .join('');

      const checklistHtml = bag.checklistStages
        .map(
          (stage) => `
          <div class="check-row">
            <span>[ ] ${escapeLabelHtml(stage)}</span>
            <span>(Jml: ____ pcs)</span>
          </div>`
        )
        .join('');

      return `
      <section class="bag-page ${isLast ? 'last-page' : ''}">
        <div class="header">LABEL PRODUKSI - ${escapeLabelHtml(shortBranch)}</div>
        <div class="code">${escapeLabelHtml(bag.codeWithBag)}</div>

        <div class="banner-grid">
          <div class="banner-cell ${bag.isExpress ? 'solid-black' : 'outline-box'}">
            ${escapeLabelHtml(bag.urgencyLabel)}
          </div>
          <div class="banner-cell ${bag.isPaidFull ? 'outline-box' : 'solid-black'}">
            ${escapeLabelHtml(bag.paymentBannerLabel)}
          </div>
        </div>

        <div class="meta-block">
          <div>Masuk : <b>${escapeLabelHtml(bag.entryDisplay)}</b></div>
          <div>Target: <b>${escapeLabelHtml(bag.targetSessionDisplay)}</b></div>
        </div>

        <div class="customer-block">
          <div class="customer-name">${escapeLabelHtml(bag.customerName)}</div>
          <div class="phone-tag">[..${escapeLabelHtml(bag.phoneLast4)}]</div>
        </div>

        ${totalPcsLine ? `<div class="total-pcs">${escapeLabelHtml(totalPcsLine)}</div>` : ''}

        ${bag.routeBanner ? `<div class="route-banner">${escapeLabelHtml(bag.routeBanner)}</div>` : ''}
        ${bag.routeSubNote ? `<div class="route-sub">${escapeLabelHtml(bag.routeSubNote)}</div>` : ''}

        <div class="items-block">
          ${itemsHtml}
          ${bag.hasDeliveryAddon ? `<div class="addon-note">(+ Delivery Pickup)</div>` : ''}
        </div>

        <div class="notes-block">
          <div><b>Parfum:</b> ${escapeLabelHtml(bag.perfume)}</div>
          ${bag.conditionNotes ? `<div><b>Catatan:</b> ${escapeLabelHtml(bag.conditionNotes)}</div>` : ''}
        </div>

        <div class="checklist-block">
          ${checklistHtml}
          <div class="check-row">
            <span>[ ] Packing / Rak:</span>
            <span>__________</span>
          </div>
        </div>
      </section>
      ${!isLast ? `<div class="cut-preview">- - - - POTONG DI SINI - - - -</div>` : ''}`;
    })
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Label Produksi ${escapeLabelHtml(bags[0].orderCode)} (${bags.length} Bag)</title>
<style>
  * { box-sizing: border-box; }
  @page { size: ${paperWidthMm}mm auto; margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  body {
    font-family: 'Courier New', Courier, monospace;
    width: ${contentWidthMm}mm;
    max-width: ${contentWidthMm}mm;
    margin: 0 auto;
    padding: 1.5mm 1mm;
    font-size: ${paperWidthMm === 58 ? '10px' : '11.5px'};
    line-height: 1.3;
    word-wrap: break-word;
  }
  .bag-page {
    border: 1.5px solid #000;
    padding: 4px;
    page-break-after: always;
    break-after: page;
    page-break-inside: avoid;
    break-inside: avoid;
  }
  .bag-page.last-page { page-break-after: auto; break-after: auto; }
  .header { text-align: center; font-weight: 900; font-size: ${paperWidthMm === 58 ? '9.5px' : '11px'}; border-bottom: 1.5px solid #000; padding-bottom: 2px; }
  .code { text-align: center; font-weight: 900; font-size: ${paperWidthMm === 58 ? '19px' : '24px'}; letter-spacing: 0.5px; padding: 3px 0; }
  .banner-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; margin: 3px 0; }
  .banner-cell { text-align: center; font-weight: 900; font-size: ${paperWidthMm === 58 ? '10.5px' : '12px'}; padding: 3px 2px; letter-spacing: 0.3px; }
  .outline-box { border: 2px solid #000; background: #fff; color: #000; }
  .solid-black { border: 2px solid #000; background: #000; color: #fff; }
  .meta-block { border-top: 1px dashed #000; border-bottom: 1px dashed #000; padding: 3px 0; font-size: ${paperWidthMm === 58 ? '9.5px' : '11px'}; }
  .customer-block { display: flex; justify-content: space-between; align-items: center; gap: 4px; padding: 4px 0; border-bottom: 1px dashed #000; }
  .customer-name { font-size: ${paperWidthMm === 58 ? '13px' : '16px'}; font-weight: 900; line-height: 1.15; }
  .phone-tag { font-weight: 900; font-size: ${paperWidthMm === 58 ? '11px' : '13px'}; white-space: nowrap; }
  .total-pcs { font-weight: 900; font-size: ${paperWidthMm === 58 ? '10px' : '11.5px'}; padding: 2px 0; border-bottom: 1px dashed #000; }
  .route-banner { text-align: center; font-weight: 900; font-size: ${paperWidthMm === 58 ? '9.5px' : '11px'}; padding: 3px 2px; margin-top: 3px; border: 1.5px solid #000; }
  .route-sub { text-align: center; font-weight: 900; font-size: ${paperWidthMm === 58 ? '9.5px' : '11px'}; padding-top: 2px; }
  .items-block { padding: 4px 0; border-bottom: 1px dashed #000; }
  .bag-item { font-weight: 700; font-size: ${paperWidthMm === 58 ? '10.5px' : '12px'}; }
  .addon-note { font-size: ${paperWidthMm === 58 ? '9.5px' : '10.5px'}; font-weight: 700; margin-top: 2px; }
  .notes-block { padding: 3px 0; border-bottom: 1px dashed #000; font-size: ${paperWidthMm === 58 ? '9.5px' : '11px'}; }
  .checklist-block { padding-top: 4px; }
  .check-row { display: flex; justify-content: space-between; align-items: center; font-weight: 700; font-size: ${paperWidthMm === 58 ? '9.5px' : '11px'}; margin-bottom: 3px; }
  .cut-preview { text-align: center; margin: 6px 0; font-size: 9px; font-weight: 700; }
  @media print {
    .cut-preview { display: none; }
    body { padding: 1mm 1mm; }
  }
</style>
</head>
<body>
  ${pagesHtml}
</body>
</html>`;
}

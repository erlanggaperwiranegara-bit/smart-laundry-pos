import type { LaundryOrder88, OrderItem88, ProductionStatus, ServiceCategory88 } from '@/types/laundryPro88';
import { isExcludedFromIroning } from '@/utils/ironingProductivity';
import { isServiceInstant, type InstantCheckableService } from '@/utils/instantOrder';
import { DEFAULT_SERVICE_CATEGORIES_88 } from '@/utils/serviceCategories';

export type OrderRouteKind =
  | 'empty'
  | 'addon_only_invalid'    // Only is_addon = true items -> MUST be rejected at POS!
  | 'instant'               // Pure Self Service / Minuman (no core, no addon) -> completed when Lunas
  | 'instant_with_delivery' // Self Service / Minuman + Delivery Pickup (no core laundry) -> ready_for_pickup, no pcs
  | 'direct_setrika'        // Core items all skip_washer = true, skip_iron = false -> dryer_done immediately
  | 'kasir_only'            // Core items all skip_iron = true (with >=1 skip_washer = false) -> in_queue -> ready_for_pickup
  | 'normal';               // Core items need Washer & Setrika -> in_queue -> washer -> dryer_done -> ironing -> ready_for_pickup

export interface RoutableService extends InstantCheckableService {
  skip_washer?: boolean | null;
  skip_iron?: boolean | null;
  is_addon?: boolean | null;
  kasir_does_ironing?: boolean | null;
  count_ironing?: boolean | null;
  ironing_group?: string | null;
}

export interface ServiceRoutingFlags {
  skip_washer: boolean;
  skip_iron: boolean;
  is_addon: boolean;
  kasir_does_ironing: boolean;
  skip_production: boolean;
}

export interface CartRoutingPlan {
  routeKind: OrderRouteKind;
  initialStatus: ProductionStatus;
  skipWasher: boolean;
  skipIron: boolean;
  isInstantOrder: boolean;
  requiresPcs: boolean;
  kasirDoesIroning: boolean;
  isNonIroningSetrika: boolean;
  isPureDryClean: boolean;
  hasInstantOrAddonItems: boolean;
  hasDeliveryAddon: boolean;
  hasLaundryItems: boolean;
}

export function isServiceDryClean(svc: {
  name?: string | null;
  category?: string | null;
  category_name?: string | null;
  service_category_group?: string | null;
}): boolean {
  const cat = `${svc.category_name || ''} ${svc.service_category_group || ''}`.toLowerCase();
  const name = String(svc.name || '').toLowerCase();
  return cat.includes('dry clean') || svc.category === 'dry' || /\bdry\s*clean\b/.test(name);
}

/**
 * Resolves explicit routing flags for a single service, falling back safely
 * to `skip_production` / category flags for legacy or offline-cached items.
 */
export function resolveServiceRoutingFlags(
  svc: RoutableService,
  categories: ServiceCategory88[] = DEFAULT_SERVICE_CATEGORIES_88
): ServiceRoutingFlags {
  const isAddon =
    Boolean(svc.is_addon) || /^DELIVERY\s+PICK[\s-]*UP\b/i.test(String(svc.name || '').trim());
  if (isAddon) {
    return {
      skip_washer: true,
      skip_iron: true,
      is_addon: true,
      kasir_does_ironing: false,
      skip_production: true,
    };
  }

  const hasExplicitFlags =
    typeof svc.skip_washer === 'boolean' || typeof svc.skip_iron === 'boolean';

  if (hasExplicitFlags) {
    const skipWasher = Boolean(svc.skip_washer);
    const skipIron = Boolean(svc.skip_iron);
    return {
      skip_washer: skipWasher,
      skip_iron: skipIron,
      is_addon: false,
      kasir_does_ironing: Boolean(svc.kasir_does_ironing),
      skip_production: skipWasher && skipIron,
    };
  }

  const instant = isServiceInstant(svc, categories);
  if (instant) {
    return {
      skip_washer: true,
      skip_iron: true,
      is_addon: false,
      kasir_does_ironing: false,
      skip_production: true,
    };
  }

  return {
    skip_washer: false,
    skip_iron: false,
    is_addon: false,
    kasir_does_ironing: Boolean(svc.kasir_does_ironing),
    skip_production: false,
  };
}

/**
 * Resolves the operational route for an entire cart (single or mixed items + add-ons).
 * - Only add-ons (`is_addon = true`) -> `'addon_only_invalid'` (MUST be rejected at POS!)
 * - Only instant items (no add-on) -> `'instant'` (`completed` when Lunas, no pcs)
 * - Instant + add-on (no core laundry) -> `'instant_with_delivery'` (`ready_for_pickup`, no pcs)
 * - Core items with all `skip_washer = true` -> `'direct_setrika'` (`dryer_done`, requires pcs)
 * - Core items with >=1 `skip_washer = false` and all `skip_iron = true` -> `'kasir_only'` (`in_queue` -> `ready_for_pickup`, requires pcs)
 * - Core items with >=1 `skip_washer = false` and >=1 `skip_iron = false` -> `'normal'` (`in_queue` -> `dryer_done` -> `ironing` -> `ready_for_pickup`, requires pcs)
 */
export function resolveCartRouting(
  items: RoutableService[],
  categories: ServiceCategory88[] = DEFAULT_SERVICE_CATEGORIES_88
): CartRoutingPlan {
  if (!items || items.length === 0) {
    return {
      routeKind: 'empty',
      initialStatus: 'in_queue',
      skipWasher: false,
      skipIron: false,
      isInstantOrder: false,
      requiresPcs: false,
      kasirDoesIroning: false,
      isNonIroningSetrika: false,
      isPureDryClean: false,
      hasInstantOrAddonItems: false,
      hasDeliveryAddon: false,
      hasLaundryItems: false,
    };
  }

  const resolved = items.map((item) => ({
    item,
    flags: resolveServiceRoutingFlags(item, categories),
  }));

  const addonItems = resolved.filter((r) => r.flags.is_addon);
  const nonAddonItems = resolved.filter((r) => !r.flags.is_addon);
  const hasInstantOrAddonItems = resolved.some((r) => r.flags.skip_production || r.flags.is_addon);
  const hasDeliveryAddon = addonItems.length > 0;

  // Rule: Add-on only (e.g., DELIVERY PICKUP alone without core or instant items) MUST be rejected!
  if (nonAddonItems.length === 0) {
    return {
      routeKind: 'addon_only_invalid',
      initialStatus: 'in_queue',
      skipWasher: true,
      skipIron: true,
      isInstantOrder: false,
      requiresPcs: false,
      kasirDoesIroning: false,
      isNonIroningSetrika: false,
      isPureDryClean: false,
      hasInstantOrAddonItems: true,
      hasDeliveryAddon: true,
      hasLaundryItems: false,
    };
  }

  // Separate instant items from core laundry items
  const coreLaundry = nonAddonItems.filter((r) => !(r.flags.skip_washer && r.flags.skip_iron));

  // No core laundry -> either pure Instant or Instant + Add-on (Delivery)
  if (coreLaundry.length === 0) {
    if (addonItems.length > 0) {
      return {
        routeKind: 'instant_with_delivery',
        initialStatus: 'ready_for_pickup',
        skipWasher: true,
        skipIron: true,
        isInstantOrder: false,
        requiresPcs: false,
        kasirDoesIroning: false,
        isNonIroningSetrika: false,
        isPureDryClean: false,
        hasInstantOrAddonItems: true,
        hasDeliveryAddon: true,
        hasLaundryItems: false,
      };
    }

    return {
      routeKind: 'instant',
      initialStatus: 'completed',
      skipWasher: true,
      skipIron: true,
      isInstantOrder: true,
      requiresPcs: false,
      kasirDoesIroning: false,
      isNonIroningSetrika: false,
      isPureDryClean: false,
      hasInstantOrAddonItems: true,
      hasDeliveryAddon: false,
      hasLaundryItems: false,
    };
  }

  const needsWasher = coreLaundry.some((r) => !r.flags.skip_washer);
  const needsIron = coreLaundry.some((r) => !r.flags.skip_iron);
  const kasirDoesIroning = coreLaundry.some((r) => r.flags.kasir_does_ironing);
  const isPureDryClean = coreLaundry.every((r) => isServiceDryClean(r.item));

  // Check if every item going to /setrika is a non-ironing item (SANDAL, Sepatu, Tas)
  const setrikaItems = coreLaundry.filter((r) => !r.flags.skip_iron);
  const isNonIroningSetrika =
    needsIron &&
    setrikaItems.length > 0 &&
    setrikaItems.every((r) =>
      isExcludedFromIroning({
        service_name: r.item.name || '',
        category: r.item.category || undefined,
        item_type: (r.item.item_type as 'service' | 'product' | undefined) || undefined,
        service_category_group: r.item.service_category_group || r.item.category_name || undefined,
        count_ironing: r.item.count_ironing,
        ironing_group: r.item.ironing_group as any,
        skip_production: r.flags.skip_production,
        skip_iron: r.flags.skip_iron,
        is_addon: r.flags.is_addon,
      })
    );

  if (!needsWasher && needsIron) {
    return {
      routeKind: 'direct_setrika',
      initialStatus: 'dryer_done',
      skipWasher: true,
      skipIron: false,
      isInstantOrder: false,
      requiresPcs: true,
      kasirDoesIroning: false,
      isNonIroningSetrika,
      isPureDryClean,
      hasInstantOrAddonItems,
      hasDeliveryAddon,
      hasLaundryItems: true,
    };
  }

  if (needsWasher && !needsIron) {
    return {
      routeKind: 'kasir_only',
      initialStatus: 'in_queue',
      skipWasher: false,
      skipIron: true,
      isInstantOrder: false,
      requiresPcs: true,
      kasirDoesIroning,
      isNonIroningSetrika: false,
      isPureDryClean: false,
      hasInstantOrAddonItems,
      hasDeliveryAddon,
      hasLaundryItems: true,
    };
  }

  return {
    routeKind: 'normal',
    initialStatus: 'in_queue',
    skipWasher: false,
    skipIron: false,
    isInstantOrder: false,
    requiresPcs: true,
    kasirDoesIroning,
    isNonIroningSetrika,
    isPureDryClean,
    hasInstantOrAddonItems,
    hasDeliveryAddon,
    hasLaundryItems: true,
  };
}

/**
 * Checks whether an order includes Delivery Pick-Up (either via `orders.is_delivery`
 * or via any add-on / delivery item on `order_items`).
 */
export function isOrderDelivery(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  if (order.is_delivery) return true;
  return ((order.order_items || []) as OrderItem88[]).some(
    (item) =>
      Boolean(item.is_addon) ||
      /\bdelivery\b|\bpick[\s-]*up\b/i.test(String(item.service_name || ''))
  );
}

/**
 * Runtime helper for existing/fetched orders to check whether an order going through
 * the Setrika queue consists strictly of non-ironing items (SANDAL, Sepatu, Tas).
 */
export function isOrderNonIroningSetrika(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  if (typeof order.is_non_ironing_setrika === 'boolean') {
    return order.is_non_ironing_setrika;
  }
  const items = (order.order_items || []) as OrderItem88[];
  const setrikaItems = items.filter((i) => !i.is_addon && !i.skip_iron && !i.skip_production);
  if (setrikaItems.length === 0) return false;
  return setrikaItems.every((i) => isExcludedFromIroning(i));
}

export function isOrderPureDryClean(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  const items = ((order.order_items || []) as OrderItem88[]).filter(
    (i) => !i.is_addon && !i.skip_production && !(i.skip_washer && i.skip_iron)
  );
  if (items.length === 0) return false;
  return items.every((i) =>
    isServiceDryClean({
      name: i.service_name,
      category: i.category,
      service_category_group: i.service_category_group || undefined,
    })
  );
}

export function isOrderKasirOnly(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  return Boolean(order.skip_iron && !order.is_instant_order);
}

export function isOrderKasirDoesIroning(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  if (order.kasir_does_ironing) return true;
  return (order.order_items || []).some(
    (i) =>
      Boolean(i.kasir_does_ironing) ||
      String(i.service_name || '').trim().toUpperCase() === 'HORDENG + SETRIKA'
  );
}

export function isOrderDirectSetrika(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  return Boolean(order.skip_washer && !order.skip_iron && !order.is_instant_order);
}

export interface OrderItemTypeBadge {
  label: string;
  tone: 'purple' | 'cyan' | 'amber' | 'emerald' | 'blue' | 'slate';
}

/**
 * Returns crisp, de-duplicated item-type badges for Kasir, Setrika, and Order History cards:
 * Sepatu, Tas, Sandal, Dry Clean, Bedcover, Cuci Lipat, Setrika Saja, Self Service / Instan,
 * Kasir: Cuci & Setrika, and Sebagian Tanpa Setrika (on mixed orders).
 */
export function getOrderItemTypeBadges(order: Partial<LaundryOrder88> | null | undefined): OrderItemTypeBadge[] {
  if (!order) return [];
  const badges: OrderItemTypeBadge[] = [];
  const add = (label: string, tone: OrderItemTypeBadge['tone']) => {
    if (!badges.some((b) => b.label === label)) {
      badges.push({ label, tone });
    }
  };

  if (order.is_instant_order) {
    add('Self Service / Instan', 'emerald');
    return badges;
  }

  const items = (order.order_items || []) as OrderItem88[];
  const coreItems = items.filter((i) => !i.is_addon && !i.skip_production && !(i.skip_washer && i.skip_iron));

  if (isOrderKasirDoesIroning(order)) {
    add('Kasir: Cuci & Setrika', 'amber');
  }

  let hasSkipIronCore = false;
  let hasNeedsIronCore = false;

  for (const item of coreItems) {
    const name = String(item.service_name || '').toLowerCase();
    const cat = String(item.service_category_group || '').toLowerCase();

    if (item.skip_iron) hasSkipIronCore = true;
    else hasNeedsIronCore = true;

    if (/\b(sepatu|shoes)\b/.test(name) || cat === 'sepatu') add('Sepatu', 'purple');
    else if (/\b(tas|bag)\b/.test(name) || cat === 'tas') add('Tas', 'purple');
    else if (/\bsandal\b/.test(name)) add('Sandal', 'purple');
    else if (isServiceDryClean({ name: item.service_name, category: item.category, service_category_group: item.service_category_group })) {
      add('Dry Clean', 'blue');
    } else if (/\b(bed\s*cover|bedcover|selimut)\b/.test(name) || cat === 'bedcover') {
      add('Bedcover', 'cyan');
    } else if (/\bcuci\s*lipat\b/.test(name)) {
      add('Cuci Lipat', 'cyan');
    } else if (/\bsetrika\b/.test(name) && !/\bcuci\b/.test(name) && !/\bhordeng\b/.test(name)) {
      add('Setrika Saja', 'purple');
    }
  }

  if (hasSkipIronCore && hasNeedsIronCore) {
    add('Sebagian Tanpa Setrika', 'amber');
  }

  return badges;
}

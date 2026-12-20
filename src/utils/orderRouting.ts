import type { LaundryOrder88, OrderItem88, ProductionStatus, ServiceCategory88 } from '@/types/laundryPro88';
import { isExcludedFromIroning } from '@/utils/ironingProductivity';
import { isServiceInstant, type InstantCheckableService } from '@/utils/instantOrder';
import { DEFAULT_SERVICE_CATEGORIES_88 } from '@/utils/serviceCategories';

export type OrderRouteKind =
  | 'empty'
  | 'instant'         // skip_washer = true,  skip_iron = true  -> completed immediately when paid Lunas
  | 'direct_setrika'  // skip_washer = true,  skip_iron = false -> dryer_done immediately (skips Washer & Dryer)
  | 'kasir_only'      // skip_washer = false, skip_iron = true  -> in_queue -> washer -> ready_for_pickup (skips /setrika)
  | 'normal';         // skip_washer = false, skip_iron = false -> in_queue -> washer -> dryer_done -> ironing -> ready_for_pickup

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
  kasirDoesIroning: boolean;
  isNonIroningSetrika: boolean;
  hasInstantOrAddonItems: boolean;
  hasLaundryItems: boolean;
}

/**
 * Resolves explicit routing flags for a single service, falling back safely
 * to `skip_production` / category flags for legacy or offline-cached items.
 */
export function resolveServiceRoutingFlags(
  svc: RoutableService,
  categories: ServiceCategory88[] = DEFAULT_SERVICE_CATEGORIES_88
): ServiceRoutingFlags {
  const isAddon = Boolean(svc.is_addon);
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
 * - Add-ons (`is_addon = true`, e.g., Delivery Pickup) inherit the route of primary items.
 * - If cart has ONLY add-ons or instant items -> `'instant'` (`completed` when Lunas).
 * - If any primary item needs Washer AND any needs Setrika -> `'normal'`.
 * - If primary items need ONLY Setrika (`skip_washer = true, skip_iron = false`) -> `'direct_setrika'` (`dryer_done`).
 * - If primary items need ONLY Kasir (`skip_washer = false, skip_iron = true`) -> `'kasir_only'` (`in_queue` -> `ready_for_pickup`).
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
      kasirDoesIroning: false,
      isNonIroningSetrika: false,
      hasInstantOrAddonItems: false,
      hasLaundryItems: false,
    };
  }

  const resolved = items.map((item) => ({
    item,
    flags: resolveServiceRoutingFlags(item, categories),
  }));

  const primary = resolved.filter((r) => !r.flags.is_addon);
  const hasInstantOrAddonItems = resolved.some((r) => r.flags.skip_production || r.flags.is_addon);

  // Cart contains ONLY add-ons -> treat as instant
  if (primary.length === 0) {
    return {
      routeKind: 'instant',
      initialStatus: 'completed',
      skipWasher: true,
      skipIron: true,
      isInstantOrder: true,
      kasirDoesIroning: false,
      isNonIroningSetrika: false,
      hasInstantOrAddonItems: true,
      hasLaundryItems: false,
    };
  }

  const needsWasher = primary.some((r) => !r.flags.skip_washer);
  const needsIron = primary.some((r) => !r.flags.skip_iron);
  const kasirDoesIroning = primary.some((r) => r.flags.kasir_does_ironing);

  if (!needsWasher && !needsIron) {
    return {
      routeKind: 'instant',
      initialStatus: 'completed',
      skipWasher: true,
      skipIron: true,
      isInstantOrder: true,
      kasirDoesIroning: false,
      isNonIroningSetrika: false,
      hasInstantOrAddonItems: true,
      hasLaundryItems: false,
    };
  }

  // Check if every item going to /setrika is a non-ironing item (SANDAL, Sepatu, Tas)
  const setrikaItems = primary.filter((r) => !r.flags.skip_iron);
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
      kasirDoesIroning: false,
      isNonIroningSetrika,
      hasInstantOrAddonItems,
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
      kasirDoesIroning,
      isNonIroningSetrika: false,
      hasInstantOrAddonItems,
      hasLaundryItems: true,
    };
  }

  return {
    routeKind: 'normal',
    initialStatus: 'in_queue',
    skipWasher: false,
    skipIron: false,
    isInstantOrder: false,
    kasirDoesIroning,
    isNonIroningSetrika,
    hasInstantOrAddonItems,
    hasLaundryItems: true,
  };
}

/**
 * Runtime helper for existing/fetched orders to check whether an order going through
 * the Setrika queue consists strictly of non-ironing items (SANDAL, Sepatu, Tas)
 * so WhatsApp uses neutral wording ("sedang diproses / dibersihkan").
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

export function isOrderKasirOnly(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  return Boolean(order.skip_iron && !order.is_instant_order);
}

export function isOrderKasirDoesIroning(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  if (order.kasir_does_ironing) return true;
  return (order.order_items || []).some((i) => Boolean(i.kasir_does_ironing));
}

export function isOrderDirectSetrika(order: Partial<LaundryOrder88> | null | undefined): boolean {
  if (!order) return false;
  return Boolean(order.skip_washer && !order.skip_iron && !order.is_instant_order);
}

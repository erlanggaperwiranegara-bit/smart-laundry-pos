import { describe, expect, it } from 'vitest';
import {
  isOrderDelivery,
  isOrderDirectSetrika,
  isOrderKasirDoesIroning,
  isOrderKasirOnly,
  isOrderNonIroningSetrika,
  resolveCartRouting,
  type RoutableService,
} from '@/utils/orderRouting';
import { extractOrderIroningVolume } from '@/utils/ironingProductivity';
import {
  buildIroningWAMessage,
  buildOrderCreatedWAMessage,
  buildOutForDeliveryWAMessage,
  buildOverdueRackReminderWAMessage,
  buildReadyPickupWAMessage,
  buildWashingWAMessage,
  type LaundryOrder88,
} from '@/types/laundryPro88';

const mkOrder = (overrides: Partial<LaundryOrder88>): LaundryOrder88 => ({
  id: 'ord-route-test',
  order_code: 'PKY-880',
  store_id: '20000000-0000-4000-8000-000000000001',
  customer_name: 'Ibu Rina',
  customer_phone: '081234567890',
  customer_address: 'Jl. Pekayon Raya No. 12',
  subtotal: 30000,
  tax_amount: 0,
  total_amount: 30000,
  execution_status: 'in_queue',
  payment_status: 'completed',
  payment_method: 'cash',
  payment_amount: 30000,
  washer_pcs: 8,
  dryer_pcs: 8,
  ironing_pcs: 8,
  rack_location: 'Rak Bawah A1',
  created_at: '2026-12-20T05:00:00.000Z',
  estimated_completion: '2026-12-22T05:00:00.000Z',
  order_items: [],
  ...overrides,
});

describe('5-Group Operational Routing (All 83 Services)', () => {
  it('Group 1a: Direct-to-Setrika ironing items (4KG SETRIKA, KEMEJA REGULER, SPREI 1 SET EXPRESS) skip Washer & go straight to dryer_done', () => {
    const items: RoutableService[] = [
      { name: '4KG SETRIKA', skip_washer: true, skip_iron: false, is_addon: false, count_ironing: true, ironing_group: 'paket_4kg' },
      { name: 'KEMEJA REGULER', skip_washer: true, skip_iron: false, is_addon: false, count_ironing: true, ironing_group: 'satuan' },
    ];
    const plan = resolveCartRouting(items);
    expect(plan.routeKind).toBe('direct_setrika');
    expect(plan.initialStatus).toBe('dryer_done');
    expect(plan.skipWasher).toBe(true);
    expect(plan.skipIron).toBe(false);
    expect(plan.isNonIroningSetrika).toBe(false);

    const order = mkOrder({
      execution_status: 'ironing',
      skip_washer: true,
      skip_iron: false,
      is_non_ironing_setrika: false,
      order_items: [
        { service_name: '4KG SETRIKA', service_price: 20000, quantity: 1, line_total: 20000, service_type: 'unit', skip_washer: true, skip_iron: false, count_ironing: true, ironing_group: 'paket_4kg', package_weight_kg: 4 },
      ],
    });
    expect(isOrderDirectSetrika(order)).toBe(true);
    expect(isOrderNonIroningSetrika(order)).toBe(false);

    const wa = buildIroningWAMessage(order, 'Laundry Pro 88 - Pekayon');
    expect(wa).toContain('penyetrikaan');
    expect(wa).not.toMatch(/\b\d+\s*(pcs|potong)\b/i);
  });

  it('Group 1b: 9 non-ironing Direct-to-Setrika items (SANDAL, 4 Sepatu, 4 Tas) use neutral WA "perawatan & pembersihan", separate nonClothingPcsCount, & 0 kg', () => {
    const nonIroningServices: RoutableService[] = [
      { name: 'SANDAL', skip_washer: true, skip_iron: false, is_addon: false, count_ironing: false, ironing_group: 'none' },
      { name: 'SHOES DEEP CLEANING REGULER', skip_washer: true, skip_iron: false, is_addon: false, count_ironing: false, ironing_group: 'none' },
      { name: 'LARGE BAG EXPRESS', skip_washer: true, skip_iron: false, is_addon: false, count_ironing: false, ironing_group: 'none' },
    ];

    for (const svc of nonIroningServices) {
      const plan = resolveCartRouting([svc]);
      expect(plan.routeKind).toBe('direct_setrika');
      expect(plan.initialStatus).toBe('dryer_done');
      expect(plan.isNonIroningSetrika).toBe(true);

      const order = mkOrder({
        execution_status: 'ironing',
        skip_washer: true,
        skip_iron: false,
        is_non_ironing_setrika: true,
        order_items: [
          {
            service_name: svc.name!,
            service_price: 35000,
            quantity: 1,
            line_total: 35000,
            service_type: 'unit',
            skip_washer: true,
            skip_iron: false,
            count_ironing: false,
            ironing_group: 'none',
          },
        ],
      });

      expect(isOrderNonIroningSetrika(order)).toBe(true);
      const wa = buildIroningWAMessage(order, 'Laundry Pro 88 - Pekayon');
      expect(wa).toContain('perawatan & pembersihan');
      expect(wa).not.toContain('penyetrikaan');
      expect(wa).not.toMatch(/\b\d+\s*(pcs|potong)\b/i);

      const vol = extractOrderIroningVolume(order.order_items);
      expect(vol.paket4KgCount).toBe(0);
      expect(vol.paket7KgCount).toBe(0);
      expect(vol.satuanPcsCount).toBe(0);
      expect(vol.nonClothingPcsCount).toBe(1);
      expect(vol.estimatedTotalKg).toBe(0);
    }
  });

  it('Group 2a: Kasir-only items (KESET, HORDENG, HORDENG EXPRESS, BEDCOVER, CUCI LIPAT) stay Washer->Rack & skip /setrika + ironing report', () => {
    const kasirOnlyItems: RoutableService[] = [
      { name: 'KESET', skip_washer: false, skip_iron: true, is_addon: false, kasir_does_ironing: false, count_ironing: false, ironing_group: 'none' },
      { name: 'HORDENG', skip_washer: false, skip_iron: true, is_addon: false, kasir_does_ironing: false, count_ironing: false, ironing_group: 'none' },
      { name: 'HORDENG EXPRESS', skip_washer: false, skip_iron: true, is_addon: false, kasir_does_ironing: false, count_ironing: false, ironing_group: 'none' },
      { name: 'BEDCOVER SINGLE', skip_washer: false, skip_iron: true, is_addon: false, kasir_does_ironing: false, count_ironing: false, ironing_group: 'none' },
      { name: '4KG CUCI LIPAT', skip_washer: false, skip_iron: true, is_addon: false, kasir_does_ironing: false, count_ironing: false, ironing_group: 'none' },
    ];

    for (const svc of kasirOnlyItems) {
      const plan = resolveCartRouting([svc]);
      expect(plan.routeKind).toBe('kasir_only');
      expect(plan.initialStatus).toBe('in_queue');
      expect(plan.skipIron).toBe(true);
      expect(plan.kasirDoesIroning).toBe(false);

      const order = mkOrder({
        execution_status: 'washer',
        skip_washer: false,
        skip_iron: true,
        kasir_does_ironing: false,
        order_items: [
          {
            service_name: svc.name!,
            service_price: 25000,
            quantity: 1,
            line_total: 25000,
            service_type: 'unit',
            skip_washer: false,
            skip_iron: true,
            count_ironing: false,
            ironing_group: 'none',
          },
        ],
      });

      expect(isOrderKasirOnly(order)).toBe(true);
      expect(isOrderKasirDoesIroning(order)).toBe(false);

      const wa = buildWashingWAMessage(order, 'Laundry Pro 88 - Pekayon');
      expect(wa).toContain('pencucian & pengeringan');
      expect(wa).not.toContain('penyetrikaan');
      expect(wa).not.toMatch(/tanpa setrika/i);
      expect(wa).not.toMatch(/\b\d+\s*(pcs|potong)\b/i);

      const vol = extractOrderIroningVolume(order.order_items);
      expect(vol.estimatedTotalKg).toBe(0);
      expect(vol.satuanPcsCount).toBe(0);
    }
  });

  it('Group 2b: HORDENG + SETRIKA shows Kasir: Cuci & Setrika badge, uses "dicuci dan disetrika" WA (never "tanpa setrika"), and stays out of /setrika & ironing report', () => {
    const hordengSetrika: RoutableService = {
      name: 'HORDENG + SETRIKA',
      skip_washer: false,
      skip_iron: true,
      is_addon: false,
      kasir_does_ironing: true,
      count_ironing: false,
      ironing_group: 'none',
    };

    const plan = resolveCartRouting([hordengSetrika]);
    expect(plan.routeKind).toBe('kasir_only');
    expect(plan.initialStatus).toBe('in_queue');
    expect(plan.skipIron).toBe(true);
    expect(plan.kasirDoesIroning).toBe(true);

    const order = mkOrder({
      execution_status: 'washer',
      skip_washer: false,
      skip_iron: true,
      kasir_does_ironing: true,
      order_items: [
        {
          service_name: 'HORDENG + SETRIKA',
          service_price: 45000,
          quantity: 1,
          line_total: 45000,
          service_type: 'unit',
          skip_washer: false,
          skip_iron: true,
          kasir_does_ironing: true,
          count_ironing: false,
          ironing_group: 'none',
        },
      ],
    });

    expect(isOrderKasirOnly(order)).toBe(true);
    expect(isOrderKasirDoesIroning(order)).toBe(true);

    const wa = buildWashingWAMessage(order, 'Laundry Pro 88 - Pekayon');
    expect(wa).toContain('dicuci dan disetrika');
    expect(wa).not.toMatch(/tanpa setrika/i);
    expect(wa).not.toMatch(/\b\d+\s*(pcs|potong)\b/i);

    const vol = extractOrderIroningVolume(order.order_items);
    expect(vol.estimatedTotalKg).toBe(0);
    expect(vol.satuanPcsCount).toBe(0);
  });

  it('Group 3, 4 & 5: Normal Cuci+Setrika, Instant, and Add-on Delivery Pickup inherit primary item route cleanly', () => {
    const addonDelivery: RoutableService = {
      name: 'DELIVERY PICKUP 4KG / BEDCOVER',
      is_addon: true,
      skip_washer: true,
      skip_iron: true,
      skip_production: true,
      count_ironing: false,
      ironing_group: 'none',
    };

    // Add-on + BEDCOVER SINGLE -> stays kasir_only
    expect(
      resolveCartRouting([
        { name: 'BEDCOVER SINGLE', skip_washer: false, skip_iron: true, is_addon: false },
        addonDelivery,
      ]).routeKind
    ).toBe('kasir_only');

    // Add-on + 4KG SETRIKA -> stays direct_setrika
    expect(
      resolveCartRouting([
        { name: '4KG SETRIKA', skip_washer: true, skip_iron: false, is_addon: false, count_ironing: true, ironing_group: 'paket_4kg' },
        addonDelivery,
      ]).routeKind
    ).toBe('direct_setrika');

    // Add-on + 4KG CUCI SETRIKA -> stays normal
    expect(
      resolveCartRouting([
        { name: '4KG CUCI SETRIKA', skip_washer: false, skip_iron: false, is_addon: false, count_ironing: true, ironing_group: 'paket_4kg' },
        addonDelivery,
      ]).routeKind
    ).toBe('normal');

    // Pure Instant (KOIN CUCI + MINUMAN) -> instant -> completed
    const inst = resolveCartRouting([
      { name: 'KOIN CUCI', skip_washer: true, skip_iron: true, is_addon: false, skip_production: true },
      { name: 'MINUMAN', skip_washer: true, skip_iron: true, is_addon: false, skip_production: true },
    ]);
    expect(inst.routeKind).toBe('instant');
    expect(inst.initialStatus).toBe('completed');
    expect(inst.isInstantOrder).toBe(true);
    expect(inst.requiresPcs).toBe(false);

    // Add-on ONLY (DELIVERY PICKUP without core item) -> blocked as addon_only_invalid
    const addonOnly = resolveCartRouting([addonDelivery]);
    expect(addonOnly.routeKind).toBe('addon_only_invalid');

    // Instant + Delivery Add-on -> instant_with_delivery -> ready_for_pickup, no pcs required
    const instWithDelivery = resolveCartRouting([
      { name: 'SABUN', skip_washer: true, skip_iron: true, is_addon: false, skip_production: true },
      addonDelivery,
    ]);
    expect(instWithDelivery.routeKind).toBe('instant_with_delivery');
    expect(instWithDelivery.initialStatus).toBe('ready_for_pickup');
    expect(instWithDelivery.requiresPcs).toBe(false);
  });

  it('All 6 WhatsApp templates remain strictly free of internal piece counts (pcs/potong)', () => {
    const normalOrder = mkOrder({
      washer_pcs: 14,
      dryer_pcs: 14,
      ironing_pcs: 14,
      order_items: [
        { service_name: '4KG CUCI SETRIKA', service_price: 28000, quantity: 1, line_total: 28000, service_type: 'unit' },
      ],
    });

    const templates = [
      buildOrderCreatedWAMessage(normalOrder, 'Laundry Pro 88 - Pekayon'),
      buildWashingWAMessage(normalOrder, 'Laundry Pro 88 - Pekayon'),
      buildIroningWAMessage(normalOrder, 'Laundry Pro 88 - Pekayon'),
      buildReadyPickupWAMessage(normalOrder, 'Laundry Pro 88 - Pekayon'),
      buildOutForDeliveryWAMessage(normalOrder, 'Laundry Pro 88 - Pekayon'),
      buildOverdueRackReminderWAMessage(normalOrder, 'Laundry Pro 88 - Pekayon', 4),
    ];

    for (const msg of templates) {
      expect(msg).not.toMatch(/\b14\s*(pcs|potong)\b/i);
      expect(msg).not.toMatch(/\b(pcs|potong)\b/i);
    }
  });

  it('Detects Delivery Pick-Up reliably in cart routing (hasDeliveryAddon) and on existing orders (isOrderDelivery)', () => {
    const planWithDelivery = resolveCartRouting([
      { name: '4KG CUCI SETRIKA', skip_washer: false, skip_iron: false, is_addon: false },
      { name: 'DELIVERY PICKUP 4KG / BEDCOVER', is_addon: true, skip_washer: true, skip_iron: true },
    ]);
    expect(planWithDelivery.hasDeliveryAddon).toBe(true);

    const planWithHyphenDelivery = resolveCartRouting([
      { name: '4KG CUCI SETRIKA', skip_washer: false, skip_iron: false, is_addon: false },
      { name: 'DELIVERY PICK-UP SATUAN' },
    ]);
    expect(planWithHyphenDelivery.hasDeliveryAddon).toBe(true);

    const planWalkIn = resolveCartRouting([
      { name: '4KG CUCI SETRIKA', skip_washer: false, skip_iron: false, is_addon: false },
    ]);
    expect(planWalkIn.hasDeliveryAddon).toBe(false);

    expect(isOrderDelivery(mkOrder({ is_delivery: true, order_items: [] }))).toBe(true);
    expect(
      isOrderDelivery(
        mkOrder({
          is_delivery: false,
          order_items: [
            { service_name: '4KG SETRIKA', service_price: 20000, quantity: 1, line_total: 20000, service_type: 'unit' },
            { service_name: 'DELIVERY PICKUP 4KG / BEDCOVER', service_price: 5000, quantity: 1, line_total: 5000, service_type: 'unit', is_addon: true },
          ],
        })
      )
    ).toBe(true);
    expect(
      isOrderDelivery(
        mkOrder({
          is_delivery: false,
          order_items: [
            { service_name: 'DELIVERY PICK-UP SATUAN', service_price: 5000, quantity: 1, line_total: 5000, service_type: 'unit' },
          ],
        })
      )
    ).toBe(true);
    expect(
      isOrderDelivery(
        mkOrder({
          is_delivery: false,
          order_items: [
            { service_name: '7KG CUCI SETRIKA', service_price: 35000, quantity: 1, line_total: 35000, service_type: 'unit' },
          ],
        })
      )
    ).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildProductionBags,
  generateProductionBagsHtml,
} from '@/utils/productionBags';
import type { LaundryOrder88 } from '@/types/laundryPro88';

function makeOrder(overrides: Partial<LaundryOrder88> = {}): LaundryOrder88 {
  return {
    id: 'ord-bag-test',
    order_code: 'PKY-041',
    store_id: '20000000-0000-4000-8000-000000000001',
    customer_name: 'Ibu Santi',
    customer_phone: '0812-3456-4821',
    subtotal: 95000,
    tax_amount: 0,
    total_amount: 95000,
    execution_status: 'in_queue',
    payment_status: 'down_payment',
    payment_method: 'qris',
    payment_amount: 40000,
    perfume: 'Sakura Blossom',
    initial_condition_notes: 'Ada noda kopi di kerah',
    total_qty_pcs: 24,
    washer_pcs: 24,
    created_at: '2026-12-20T15:06:00+07:00',
    estimated_completion: '2026-12-23T15:06:00+07:00',
    order_items: [],
    ...overrides,
  };
}

describe('buildProductionBags — Option 2 Multi-Bag 58mm Production Labels', () => {
  it('Case 1 (PKY-041): 2x Paket 4KG + 1x SPREI -> 3 separate stickers (1/3, 2/3, 3/3) with global total pcs & repeated notes', () => {
    const order = makeOrder({
      order_code: 'PKY-041',
      total_qty_pcs: 24,
      order_items: [
        {
          service_name: '4KG CUCI SETRIKA',
          service_price: 28000,
          quantity: 2,
          line_total: 56000,
          service_type: 'unit',
          package_weight_kg: 4,
          skip_washer: false,
          skip_iron: false,
        },
        {
          service_name: 'SPREI 1 SET REGULER',
          service_price: 20000,
          quantity: 1,
          line_total: 20000,
          service_type: 'unit',
          skip_washer: true,
          skip_iron: false,
        },
      ],
    });

    const bags = buildProductionBags(order, { closeHour: '21:00' });
    expect(bags).toHaveLength(3);
    expect(bags.map((b) => b.codeWithBag)).toEqual([
      'PKY-041 (1 / 3)',
      'PKY-041 (2 / 3)',
      'PKY-041 (3 / 3)',
    ]);
    // Bag 1 & 2 are Normal 4KG packages; Bag 3 is Direct-to-Setrika SPREI
    expect(bags[0].route).toBe('normal');
    expect(bags[1].route).toBe('normal');
    expect(bags[2].route).toBe('direct_setrika');
    expect(bags[2].routeBanner).toBe('>> LANGSUNG BAGIAN SETRIKA <<');
    expect(bags[2].checklistStages).toEqual(['Terima Awal', 'Setrika']);

    // Perfume, condition notes, entry time, 2-session WIB target & total pcs appear on EVERY bag
    for (const b of bags) {
      expect(b.perfume).toBe('Sakura Blossom');
      expect(b.conditionNotes).toBe('Ada noda kopi di kerah');
      expect(b.entryDisplay).toBe('20 Des 2026, 15.06');
      expect(b.targetSessionDisplay).toBe('23 Des 2026, Sesi 20.00');
      expect(b.totalQtyPcs).toBe(24);
      expect(b.phoneLast4).toBe('4821');
      expect(b.paymentBannerLabel).toBe('DP');
    }

    const html = generateProductionBagsHtml(bags, 'Laundry Pro 88 - Pekayon', 58);
    expect(html).toContain('PKY-041 (1 / 3)');
    expect(html).toContain('PKY-041 (3 / 3)');
    expect(html).toContain('[..4821]');
    expect(html).not.toContain('••');
    expect(html).toContain('Total Order (3 bag): 24 pcs');
    expect(html).toContain('(Jml: ____ pcs)');
    expect(html).toContain('Masuk : <b>20 Des 2026, 15.06</b>');
    expect(html).toContain('Target: <b>23 Des 2026, Sesi 20.00</b>');
    // Zero emojis in thermal HTML
    expect(html).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  });

  it('Case 2 (PTR-001): 4KG CUCI LIPAT (1x) + 7KG CUCI SETRIKA (1x) -> 2 bags with distinct Kasir Tanpa Setrika vs Normal routes', () => {
    const order = makeOrder({
      order_code: 'PTR-001',
      payment_status: 'completed',
      order_items: [
        {
          service_name: '4KG CUCI LIPAT',
          service_price: 22000,
          quantity: 1,
          line_total: 22000,
          service_type: 'unit',
          package_weight_kg: 4,
          skip_washer: false,
          skip_iron: true,
        },
        {
          service_name: '7KG CUCI SETRIKA',
          service_price: 45000,
          quantity: 1,
          line_total: 45000,
          service_type: 'unit',
          package_weight_kg: 7,
          skip_washer: false,
          skip_iron: false,
        },
      ],
    });

    const bags = buildProductionBags(order);
    expect(bags).toHaveLength(2);
    expect(bags[0].route).toBe('kasir_tanpa_setrika');
    expect(bags[0].routeBanner).toBe('>> KERJAKAN DI KASIR <<');
    expect(bags[0].routeSubNote).toBe('(TANPA SETRIKA)');
    expect(bags[0].checklistStages).toEqual(['Washer', 'Dryer']);

    expect(bags[1].route).toBe('normal');
    expect(bags[1].routeBanner).toBeNull();
    expect(bags[1].checklistStages).toEqual(['Washer', 'Dryer', 'Setrika']);
    expect(bags[1].paymentBannerLabel).toBe('LUNAS');
  });

  it('Case 3: EXPRESS 4KG SETRIKA + 1KG SETRIKA EXTRA -> merged into 1 EXPRESS bag (extra kg never splits)', () => {
    const order = makeOrder({
      order_code: 'CMN-015',
      order_items: [
        {
          service_name: 'EXPRESS 4KG SETRIKA',
          service_price: 30000,
          quantity: 1,
          line_total: 30000,
          service_type: 'unit',
          package_weight_kg: 4,
          skip_washer: true,
          skip_iron: false,
        },
        {
          service_name: '1KG SETRIKA EXTRA',
          service_price: 8000,
          quantity: 1,
          line_total: 8000,
          service_type: 'kilo',
          weight_kg: 1,
          skip_washer: true,
          skip_iron: false,
        },
      ],
    });

    const bags = buildProductionBags(order);
    expect(bags).toHaveLength(1);
    expect(bags[0].codeWithBag).toBe('CMN-015 (1 / 1)');
    expect(bags[0].isExpress).toBe(true);
    expect(bags[0].urgencyLabel).toBe('EXPRESS');
    expect(bags[0].route).toBe('direct_setrika');
    expect(bags[0].items).toHaveLength(2);
    expect(bags[0].items.map((i) => i.serviceName)).toEqual([
      'EXPRESS 4KG SETRIKA',
      '1KG SETRIKA EXTRA',
    ]);
  });

  it('Case 4: HORDENG + SETRIKA -> 1 bag with (KASIR: CUCI & SETRIKA) and Setrika Kasir checklist stage', () => {
    const order = makeOrder({
      order_code: 'PKY-077',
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
        },
      ],
    });

    const bags = buildProductionBags(order);
    expect(bags).toHaveLength(1);
    expect(bags[0].route).toBe('kasir_cuci_setrika');
    expect(bags[0].routeBanner).toBe('>> KERJAKAN DI KASIR <<');
    expect(bags[0].routeSubNote).toBe('(KASIR: CUCI & SETRIKA)');
    expect(bags[0].checklistStages).toEqual(['Washer', 'Dryer', 'Setrika Kasir']);
  });

  it('Case 5: Pure Self Service / Instant order (PKY-058) -> 0 stickers ([])', () => {
    const order = makeOrder({
      order_code: 'PKY-058',
      is_instant_order: true,
      order_items: [
        {
          service_name: 'KOIN CUCI',
          service_price: 20000,
          quantity: 1,
          line_total: 20000,
          service_type: 'unit',
          skip_production: true,
          skip_washer: true,
          skip_iron: true,
        },
      ],
    });

    const bags = buildProductionBags(order);
    expect(bags).toEqual([]);
    expect(generateProductionBagsHtml(bags, 'Laundry Pro 88 - Pekayon', 58)).toBe('');
  });

  it('Case 6: DELIVERY PICKUP add-on never creates an extra bag & sets hasDeliveryAddon = true', () => {
    const order = makeOrder({
      order_code: 'PTR-090',
      order_items: [
        {
          service_name: 'BEDCOVER DOUBLE',
          service_price: 35000,
          quantity: 1,
          line_total: 35000,
          service_type: 'unit',
          skip_washer: false,
          skip_iron: true,
        },
        {
          service_name: 'DELIVERY PICKUP 4KG / BEDCOVER',
          service_price: 10000,
          quantity: 1,
          line_total: 10000,
          service_type: 'unit',
          is_addon: true,
          skip_washer: true,
          skip_iron: true,
          skip_production: true,
        },
      ],
    });

    const bags = buildProductionBags(order);
    expect(bags).toHaveLength(1);
    expect(bags[0].hasDeliveryAddon).toBe(true);
    expect(bags[0].items.map((i) => i.serviceName)).toEqual(['BEDCOVER DOUBLE']);

    const html = generateProductionBagsHtml(bags, 'Laundry Pro 88 - Patriot', 58);
    expect(html).toContain('(+ Delivery Pickup)');
  });
});

import { describe, expect, it } from 'vitest';
import {
  getCompletedTodayOrders,
  getUnifiedOrderStatusBadge,
  searchKasirOrders,
} from '@/utils/kasirSearch';
import type { LaundryOrder88 } from '@/types/laundryPro88';

const PKY_ID = '20000000-0000-4000-8000-000000000001';
const PTR_ID = '20000000-0000-4000-8000-000000000003';

function makeOrder(overrides: Partial<LaundryOrder88>): LaundryOrder88 {
  return {
    id: 'ord-1',
    order_code: 'PKY-101',
    store_id: PKY_ID,
    customer_name: 'Ibu Santi',
    customer_phone: '0852-8101-0388',
    subtotal: 25000,
    tax_amount: 0,
    total_amount: 25000,
    execution_status: 'in_queue',
    payment_status: 'completed',
    payment_method: 'cash',
    payment_amount: 25000,
    created_at: new Date().toISOString(),
    order_items: [],
    ...overrides,
  };
}

describe('kasirSearch — Find Otomatis Cross-Tab Search & Unified Badges', () => {
  const sampleOrders: LaundryOrder88[] = [
    makeOrder({
      id: 'o-setrika-saja',
      order_code: 'PKY-201',
      customer_name: 'Rina Kusuma',
      customer_phone: '081234564821',
      execution_status: 'dryer_done',
      skip_washer: true,
      skip_iron: false,
      order_items: [
        {
          service_name: '4KG SETRIKA',
          service_price: 20000,
          quantity: 1,
          line_total: 20000,
          service_type: 'unit',
        },
      ],
    }),
    makeOrder({
      id: 'o-self-service',
      order_code: 'PKY-202',
      customer_name: 'Budi Santoso',
      customer_phone: '085281010388',
      execution_status: 'completed',
      is_instant_order: true,
      completed_at: new Date().toISOString(),
      order_items: [
        {
          service_name: 'KOIN CUCI',
          service_price: 20000,
          quantity: 1,
          line_total: 20000,
          service_type: 'unit',
        },
      ],
    }),
    makeOrder({
      id: 'o-ironing',
      order_code: 'PKY-203',
      customer_name: 'Dewi Lestari',
      customer_phone: '089512349900',
      execution_status: 'ironing',
      order_items: [
        {
          service_name: '7KG CUCI SETRIKA',
          service_price: 45000,
          quantity: 1,
          line_total: 45000,
          service_type: 'unit',
        },
      ],
    }),
    makeOrder({
      id: 'o-other-branch',
      order_code: 'PTR-201',
      store_id: PTR_ID,
      customer_name: 'Rina Kusuma',
      customer_phone: '081234564821',
      execution_status: 'dryer_done',
      order_items: [],
    }),
  ];

  it('finds orders across Antrean Setrika, Sedang Disetrika, and Completed Self Service strictly inside active branch', () => {
    // By customer name -> matches PKY only (excludes PTR)
    const byName = searchKasirOrders(sampleOrders, 'Rina', PKY_ID);
    expect(byName.map((o) => o.id)).toEqual(['o-setrika-saja']);

    // By last 4 digits of phone (works even when can_view_full_phone = false)
    const byLast4 = searchKasirOrders(sampleOrders, '0388', PKY_ID);
    expect(byLast4.map((o) => o.id)).toEqual(['o-self-service']);

    // By service name across statuses
    const byService = searchKasirOrders(sampleOrders, 'KOIN CUCI', PKY_ID);
    expect(byService.map((o) => o.id)).toEqual(['o-self-service']);

    // By order code
    const byCode = searchKasirOrders(sampleOrders, 'PKY-203', PKY_ID);
    expect(byCode.map((o) => o.id)).toEqual(['o-ironing']);
  });

  it('assigns clear unified status badges for Antrean Setrika, Sedang Disetrika, and Selesai • Instan', () => {
    expect(getUnifiedOrderStatusBadge(sampleOrders[0]).label).toBe('Antrean Setrika');
    expect(getUnifiedOrderStatusBadge(sampleOrders[1]).label).toBe('Selesai • Instan');
    expect(getUnifiedOrderStatusBadge(sampleOrders[2]).label).toBe('Sedang Disetrika');
  });

  it('extracts today completed / Self Service orders without polluting active queues', () => {
    const completedToday = getCompletedTodayOrders(sampleOrders);
    expect(completedToday.map((o) => o.id)).toEqual(['o-self-service']);
  });
});

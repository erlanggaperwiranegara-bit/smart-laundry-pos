import { describe, expect, it } from 'vitest';
import type { LaundryOrder88 } from '@/types/laundryPro88';
import {
  buildOrderHistoryDeepLink,
  classifyOverdueTab,
  formatOrderServiceSummary,
  getOrderStageProgress,
  getOverdueProcessStatusLabel,
  matchesOrderDateFilter,
} from './overdueHelpers';

function makeOrder(overrides: Partial<LaundryOrder88> = {}): LaundryOrder88 {
  return {
    id: 'ord-1',
    store_id: 'store-cmn',
    order_code: 'CMN-030',
    customer_name: 'Ibu Sari',
    customer_phone: '081234567890',
    subtotal: 28000,
    discount_amount: 0,
    total_amount: 28000,
    execution_status: 'in_queue',
    payment_status: 'completed',
    payment_method: 'cash',
    payment_amount: 28000,
    order_date: '2026-12-24T04:00:00Z', // 11:00 WIB on 2026-12-24
    created_at: '2026-12-24T04:00:00Z',
    estimated_completion: '2026-12-23T10:00:00Z', // 17:00 WIB on 2026-12-23
    order_items: [
      {
        service_name: 'KOIN CUCI',
        service_price: 11000,
        quantity: 2,
        subtotal: 22000,
      },
      {
        service_name: 'SABUN',
        service_price: 3000,
        quantity: 2,
        subtotal: 6000,
      },
    ],
    ...overrides,
  };
}

describe('overdueHelpers', () => {
  it('formats service summary with quantities clearly', () => {
    const order = makeOrder();
    expect(formatOrderServiceSummary(order)).toBe('KOIN CUCI (2x), SABUN (2x)');

    const kiloOrder = makeOrder({
      order_items: [
        {
          service_name: '4KG CUCI SETRIKA',
          service_price: 28000,
          quantity: 1,
          subtotal: 28000,
        },
      ],
    });
    expect(formatOrderServiceSummary(kiloOrder)).toBe('4KG CUCI SETRIKA (1x)');
  });

  it('classifies overdue orders strictly into Masih di Produksi vs Sudah di Rak', () => {
    const nowMs = new Date('2026-12-24T12:00:00Z').getTime();

    expect(
      classifyOverdueTab(
        makeOrder({ execution_status: 'in_queue', estimated_completion: '2026-12-23T10:00:00Z' }),
        nowMs
      )
    ).toBe('in_production');

    expect(
      classifyOverdueTab(
        makeOrder({
          execution_status: 'ready_for_pickup',
          estimated_completion: '2026-12-23T10:00:00Z',
        }),
        nowMs
      )
    ).toBe('ready_rack');

    // Ready at rack but NOT past estimated completion yet -> not overdue
    expect(
      classifyOverdueTab(
        makeOrder({
          execution_status: 'ready_for_pickup',
          estimated_completion: '2026-12-25T10:00:00Z',
        }),
        nowMs
      )
    ).toBeNull();

    // Completed / cancelled never appear in overdue
    expect(
      classifyOverdueTab(makeOrder({ execution_status: 'completed' }), nowMs)
    ).toBeNull();
  });

  it('computes 3-step stage progress (Washer / Dryer / Setrika) including skip flags', () => {
    const ironingProgress = getOrderStageProgress({
      execution_status: 'ironing',
      skip_washer: false,
      skip_iron: false,
    });
    expect(ironingProgress.map((s) => `${s.key}:${s.state}`)).toEqual([
      'washer:done',
      'dryer:done',
      'ironing:active',
    ]);

    const directSetrika = getOrderStageProgress({
      execution_status: 'dryer_done',
      skip_washer: true,
      skip_iron: false,
    });
    expect(directSetrika.map((s) => `${s.key}:${s.state}`)).toEqual([
      'washer:skipped',
      'dryer:skipped',
      'ironing:pending',
    ]);

    expect(getOverdueProcessStatusLabel('dryer_done')).toBe('Keranjang Bersih');
    expect(getOverdueProcessStatusLabel('ready_for_pickup')).toBe('Siap Diambil di Rak');
  });

  it('filters accurately by Today, Yesterday, Last 7 Days, and Specific Date on both Order Date and Estimated Completion', () => {
    const now = new Date('2026-12-24T12:00:00Z'); // 19:00 WIB on 2026-12-24
    const order = makeOrder({
      order_date: '2026-12-24T04:00:00Z', // 2026-12-24 WIB
      estimated_completion: '2026-12-23T10:00:00Z', // 2026-12-23 WIB
    });

    expect(matchesOrderDateFilter(order, 'today', 'order_date', '', now)).toBe(true);
    expect(matchesOrderDateFilter(order, 'yesterday', 'order_date', '', now)).toBe(false);
    expect(matchesOrderDateFilter(order, 'yesterday', 'estimated_completion', '', now)).toBe(true);
    expect(matchesOrderDateFilter(order, 'last_7_days', 'estimated_completion', '', now)).toBe(true);
    expect(matchesOrderDateFilter(order, 'specific', 'estimated_completion', '2026-12-23', now)).toBe(true);
    expect(matchesOrderDateFilter(order, 'specific', 'estimated_completion', '2026-12-22', now)).toBe(false);
  });

  it('builds canonical deep-link URL carrying q and store', () => {
    expect(
      buildOrderHistoryDeepLink({ orderCode: 'CMN-030', storeId: 'store-cmn' })
    ).toBe('/order-history?q=CMN-030&store=store-cmn');
  });
});

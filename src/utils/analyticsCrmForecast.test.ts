import { describe, expect, it } from 'vitest';
import type { LaundryOrder88 } from '@/types/laundryPro88';
import {
  computeCrmAnalytics,
  computePeakHoursHeatmap,
  computeRevenueForecastAndBep,
  computeServiceParetoRanking,
  computeUpsellMetrics,
  findDeadServices,
  renderCrmWaMessage,
} from './analyticsCrmForecast';

const PKY = '20000000-0000-4000-8000-000000000001';
const CMN = '20000000-0000-4000-8000-000000000002';

function mkOrder(overrides: Partial<LaundryOrder88> = {}): LaundryOrder88 {
  return {
    id: `ord-${Math.random().toString(36).slice(2, 8)}`,
    store_id: PKY,
    order_code: 'PKY-001',
    customer_name: 'Ibu Ani',
    customer_phone: '081234567890',
    subtotal: 45000,
    discount_amount: 0,
    total_amount: 45000,
    execution_status: 'completed',
    payment_status: 'completed',
    payment_method: 'qris',
    payment_amount: 45000,
    order_date: '2026-12-21T03:00:00Z', // Monday 10:00 WIB (Pagi)
    created_at: '2026-12-21T03:00:00Z',
    order_items: [
      {
        service_name: '7KG CUCI SETRIKA',
        service_price: 45000,
        quantity: 1,
        subtotal: 45000,
      },
    ],
    ...overrides,
  };
}

describe('analyticsCrmForecast', () => {
  it('excludes cancelled orders and computes Pareto 80/20, Dead Services, Upsell ratio, and Peak Heatmap', () => {
    const orders: LaundryOrder88[] = [
      mkOrder({
        id: 'o1',
        total_amount: 90000,
        order_date: '2026-12-21T03:00:00Z', // Mon 10:00 WIB (Pagi)
        order_items: [
          { service_name: '7KG CUCI SETRIKA', service_price: 45000, quantity: 2, subtotal: 90000 },
        ],
      }),
      mkOrder({
        id: 'o2',
        total_amount: 45000,
        order_date: '2026-12-25T12:00:00Z', // Fri 19:00 WIB (Malam)
        order_items: [
          { service_name: 'EXPRESS 4KG', service_price: 40000, quantity: 1, subtotal: 40000 },
          { service_name: 'DELIVERY PICKUP 4KG', service_price: 5000, quantity: 1, subtotal: 5000, is_addon: true },
        ],
      }),
      mkOrder({
        id: 'o3-cancelled',
        execution_status: 'cancelled',
        total_amount: 999000,
        order_items: [
          { service_name: 'BATAL SERVICE', service_price: 999000, quantity: 1, subtotal: 999000 },
        ],
      }),
    ];

    const pareto = computeServiceParetoRanking(orders, 'revenue', 'desc');
    expect(pareto.map((p) => p.serviceName)).toEqual([
      '7KG CUCI SETRIKA',
      'EXPRESS 4KG',
      'DELIVERY PICKUP 4KG',
    ]);
    expect(pareto[0].isParetoTop80).toBe(true);

    const dead = findDeadServices({
      activeServices: [
        { id: 's1', name: '7KG CUCI SETRIKA', category: 'Kiloan', unit_price: 45000, store_id: PKY },
        { id: 's2', name: 'DRY CLEAN JAS', category: 'Dry Clean', unit_price: 60000, store_id: PKY },
      ],
      ordersInWindow: orders,
      selectedStoreId: PKY,
    });
    expect(dead).toHaveLength(1);
    expect(dead[0].name).toBe('DRY CLEAN JAS');

    const upsell = computeUpsellMetrics(orders);
    expect(upsell.totalValidOrders).toBe(2);
    expect(upsell.expressOrders).toBe(1);
    expect(upsell.deliveryOrders).toBe(1);
    expect(upsell.addonOrders).toBe(1);
    expect(upsell.anyUpsellSharePct).toBe(50);

    const heatmap = computePeakHoursHeatmap(orders);
    const monday = heatmap.rows.find((r) => r.dayLabel === 'Senin')!;
    const friday = heatmap.rows.find((r) => r.dayLabel === 'Jumat')!;
    expect(monday.blocks.pagi.orderCount).toBe(1);
    expect(friday.blocks.malam.orderCount).toBe(1);
  });

  it('detects VIP customers, New vs Repeat, and Churn Alert Radar with WA template rendering', () => {
    const now = new Date('2026-12-25T05:00:00Z');
    const hist: LaundryOrder88[] = [
      // Loyal customer who stopped 35 days ago -> MUST appear in churn radar (>= 3 orders, >= 30 days)
      mkOrder({ id: 'c1', customer_name: 'Pak Budi', customer_phone: '081111222333', order_date: '2026-10-10T03:00:00Z', total_amount: 50000 }),
      mkOrder({ id: 'c2', customer_name: 'Pak Budi', customer_phone: '081111222333', order_date: '2026-11-01T03:00:00Z', total_amount: 60000 }),
      mkOrder({ id: 'c3', customer_name: 'Pak Budi', customer_phone: '081111222333', order_date: '2026-11-20T03:00:00Z', total_amount: 70000 }),
      // New customer this month
      mkOrder({ id: 'c4', customer_name: 'Mba Rina', customer_phone: '082222333444', order_date: '2026-12-24T03:00:00Z', total_amount: 45000 }),
    ];

    const crm = computeCrmAnalytics({
      allHistoricalOrders: hist,
      periodOrders: [hist[3]],
      followupLogs: [],
      selectedStoreId: 'ALL',
      minChurnOrders: 3,
      churnDaysThreshold: 30,
      now,
    });

    expect(crm.newCustomersCount).toBe(1);
    expect(crm.churnRadar).toHaveLength(1);
    expect(crm.churnRadar[0].customerName).toBe('Pak Budi');
    expect(crm.churnRadar[0].daysSinceLastOrder).toBe(35);

    const msg = renderCrmWaMessage('Halo Kak {nama} dari {cabang} ({hari} hari)', {
      nama: 'Pak Budi',
      cabang: 'Pekayon',
      hari: 35,
    });
    expect(msg).toBe('Halo Kak Pak Budi dari Pekayon (35 hari)');
  });

  it('computes Weighted Run-Rate, 3 scenarios, and Break-Even Point safely even when orders are empty', () => {
    const emptyRes = computeRevenueForecastAndBep({
      allOrders: [],
      selectedStoreId: CMN,
      monthlyFixedCost: 4166667,
      monthlyOpexEstimate: 2000000,
      cogsRatioPct: 10,
      now: new Date('2026-12-25T05:00:00Z'),
    });

    expect(emptyRes.projectedMonthEndRevenue).toBe(0);
    expect(emptyRes.nextMonthConservative).toBe(0);
    expect(emptyRes.bepMonthlyTarget).toBeGreaterThan(6000000);
    expect(emptyRes.bepProgressPct).toBe(0);
    expect(emptyRes.requiredDailyRevenueForBep).toBeGreaterThan(0);
  });
});

import { describe, expect, it } from 'vitest';
import {
  computeDailyCashLedgerSummary,
  computeShiftTargetCash,
  resolveDefaultRefundMethod,
  resolveOrderPaidAmount,
} from './orderCancellationRefund';
import type { OrderRefund88, PaymentEvent88 } from '@/types/laundryPro88';

const STORE_PKY = '20000000-0000-4000-8000-000000000001';
const TODAY = new Date('2026-12-18T12:00:00.000Z');
const TODAY_ISO = '2026-12-18T10:00:00.000Z';

describe('Order Cancellation Refund & Net Cash Ledger (4 Mandatory Scenarios)', () => {
  it('Scenario 1: Order belum bayar dibatalkan -> refund Rp 0, omzet batal tidak masuk, laci kasir tetap', () => {
    const unpaidOrder = {
      id: 'ord-unpaid',
      store_id: STORE_PKY,
      total_amount: 50000,
      payment_status: 'pending',
      payment_amount: 0,
      execution_status: 'cancelled',
      order_date: TODAY_ISO,
      created_at: TODAY_ISO,
    };

    const paidAmount = resolveOrderPaidAmount(unpaidOrder, []);
    expect(paidAmount).toBe(0);

    const ledger = computeDailyCashLedgerSummary({
      allEvents: [],
      allRefunds: [],
      allOrders: [unpaidOrder],
      today: TODAY,
    });

    expect(ledger.total).toBe(0);
    expect(ledger.totalRefunds).toBe(0);
    expect(ledger.cashRefunds).toBe(0);
    expect(ledger.todayOrderTurnover).toBe(0);
    expect(ledger.cancelledTodayCount).toBe(1);
    expect(ledger.cancelledTodayTurnover).toBe(50000);

    const targetCash = computeShiftTargetCash({
      openingCash: 200000,
      grossCashSales: ledger.grossCash,
      cashDrawerExpenses: 0,
      cashRefunds: ledger.cashRefunds,
    });
    expect(targetCash).toBe(200000);
  });

  it('Scenario 2: Order DP Rp 20.000 (tagihan Rp 50.000) dibatalkan -> refund otomatis Rp 20.000 (bukan Rp 50.000), pendapatan bersih turun tepat Rp 20.000', () => {
    const dpOrder = {
      id: 'ord-dp',
      store_id: STORE_PKY,
      total_amount: 50000,
      payment_status: 'down_payment',
      payment_amount: 20000,
      execution_status: 'cancelled',
      order_date: TODAY_ISO,
      created_at: TODAY_ISO,
    };

    const payEvent: PaymentEvent88 = {
      id: 'pe-dp',
      order_id: 'ord-dp',
      order_code: 'PKY-010',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan DP',
      amount: 20000,
      method: 'cash',
      kind: 'dp',
      paid_at: TODAY_ISO,
      cashier_name: 'Sumi',
    };

    const paidAmount = resolveOrderPaidAmount(dpOrder, [payEvent]);
    expect(paidAmount).toBe(20000);

    // Another valid order paid Rp 100.000 Cash so we can verify exact -Rp 20.000 net drop
    const validEvent: PaymentEvent88 = {
      id: 'pe-valid',
      order_id: 'ord-valid',
      order_code: 'PKY-011',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan Valid',
      amount: 100000,
      method: 'cash',
      kind: 'full',
      paid_at: TODAY_ISO,
      cashier_name: 'Sumi',
    };

    const refund: OrderRefund88 = {
      id: 'rf-dp',
      order_id: 'ord-dp',
      order_code: 'PKY-010',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan DP',
      original_paid_amount: 20000,
      refund_amount: paidAmount,
      original_payment_method: 'cash',
      refund_method: resolveDefaultRefundMethod('cash'),
      ledger_bucket: 'cash',
      reason: 'Pelanggan membatalkan sebelum cuci',
      executed_by_name: 'Yuni',
      refunded_at: TODAY_ISO,
    };

    const ledger = computeDailyCashLedgerSummary({
      allEvents: [payEvent, validEvent],
      allRefunds: [refund],
      allOrders: [dpOrder],
      today: TODAY,
    });

    expect(ledger.grossTotal).toBe(120000);
    expect(ledger.totalRefunds).toBe(20000);
    expect(ledger.total).toBe(100000); // Dropped by exactly Rp 20.000 (not Rp 50.000, not double-deducted!)
  });

  it('Scenario 3: Order Lunas Tunai Rp 40.000 dibatalkan di shift berjalan -> refund tunai Rp 40.000, laci berkurang Rp 40.000, pendapatan berkurang Rp 40.000 (tidak dobel jadi Rp 80.000)', () => {
    const validCash: PaymentEvent88 = {
      id: 'pe-1',
      order_id: 'ord-keep',
      order_code: 'PKY-020',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan A',
      amount: 100000,
      method: 'cash',
      kind: 'full',
      paid_at: TODAY_ISO,
      cashier_name: 'Sumi',
    };
    const cancelledCash: PaymentEvent88 = {
      id: 'pe-2',
      order_id: 'ord-cancel-cash',
      order_code: 'PKY-021',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan B',
      amount: 40000,
      method: 'cash',
      kind: 'full',
      paid_at: TODAY_ISO,
      cashier_name: 'Sumi',
    };

    expect(resolveDefaultRefundMethod('cash')).toBe('cash');

    const refundCash: OrderRefund88 = {
      id: 'rf-cash',
      order_id: 'ord-cancel-cash',
      order_code: 'PKY-021',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan B',
      original_paid_amount: 40000,
      refund_amount: 40000,
      original_payment_method: 'cash',
      refund_method: 'cash',
      ledger_bucket: 'cash',
      reason: 'Batal sebelum masuk mesin',
      executed_by_name: 'Yuni',
      refunded_at: TODAY_ISO,
    };

    const ledger = computeDailyCashLedgerSummary({
      allEvents: [validCash, cancelledCash],
      allRefunds: [refundCash],
      allOrders: [],
      today: TODAY,
    });

    // Gross was 140k, refund 40k -> Net revenue is 100k (dropped by 40k, NOT 80k!)
    expect(ledger.grossCash).toBe(140000);
    expect(ledger.cashRefunds).toBe(40000);
    expect(ledger.cash).toBe(100000);
    expect(ledger.total).toBe(100000);

    // Drawer: Modal 200k + Gross Cash 140k - Expense 10k - Cash Refund 40k = 290k (same as 200k + Net 100k - 10k)
    const targetCash = computeShiftTargetCash({
      openingCash: 200000,
      grossCashSales: ledger.grossCash,
      cashDrawerExpenses: 10000,
      cashRefunds: ledger.cashRefunds,
    });
    expect(targetCash).toBe(290000);
  });

  it('Scenario 4: Order Lunas QRIS Rp 40.000 dibatalkan -> default refund Transfer, laci fisik tunai TIDAK berkurang, pendapatan bersih berkurang Rp 40.000', () => {
    const validCash: PaymentEvent88 = {
      id: 'pe-c',
      order_id: 'ord-c',
      order_code: 'PKY-030',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan Tunai',
      amount: 100000,
      method: 'cash',
      kind: 'full',
      paid_at: TODAY_ISO,
      cashier_name: 'Sumi',
    };
    const cancelledQris: PaymentEvent88 = {
      id: 'pe-q',
      order_id: 'ord-qris',
      order_code: 'PKY-031',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan QRIS',
      amount: 40000,
      method: 'qris',
      kind: 'full',
      paid_at: TODAY_ISO,
      cashier_name: 'Sumi',
    };

    // Rule: QRIS payment defaults to Transfer refund (non-cash, does NOT deduct cash drawer!)
    const defaultMethod = resolveDefaultRefundMethod('qris');
    expect(defaultMethod).toBe('transfer');

    const refundTransfer: OrderRefund88 = {
      id: 'rf-qris',
      order_id: 'ord-qris',
      order_code: 'PKY-031',
      store_id: STORE_PKY,
      customer_name: 'Pelanggan QRIS',
      original_paid_amount: 40000,
      refund_amount: 40000,
      original_payment_method: 'qris',
      refund_method: defaultMethod,
      ledger_bucket: 'transfer',
      reason: 'Refund via transfer bank',
      executed_by_name: 'Yuni',
      refunded_at: TODAY_ISO,
    };

    const ledger = computeDailyCashLedgerSummary({
      allEvents: [validCash, cancelledQris],
      allRefunds: [refundTransfer],
      allOrders: [],
      today: TODAY,
    });

    expect(ledger.grossTotal).toBe(140000);
    expect(ledger.cashRefunds).toBe(0);
    expect(ledger.nonCashRefunds).toBe(40000);
    expect(ledger.totalRefunds).toBe(40000);
    expect(ledger.total).toBe(100000); // Total net revenue dropped by exactly 40k!

    // Physical cash drawer is untouched by QRIS/Transfer refund: 200k + 100k - 0 - 0 = 300k
    const targetCash = computeShiftTargetCash({
      openingCash: 200000,
      grossCashSales: ledger.grossCash,
      cashDrawerExpenses: 0,
      cashRefunds: ledger.cashRefunds,
    });
    expect(targetCash).toBe(300000);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildIroningWAMessage,
  buildOrderCreatedWAMessage,
  buildOutForDeliveryWAMessage,
  buildOverdueRackReminderWAMessage,
  buildReadyPickupWAMessage,
  buildWashingWAMessage,
  buildWhatsAppUrl,
  type LaundryOrder88,
} from '@/types/laundryPro88';

function makeSampleOrder(overrides: Partial<LaundryOrder88> = {}): LaundryOrder88 {
  return {
    id: 'ord-001',
    order_code: 'PTR-019',
    branch_code: 'PTR',
    store_id: '20000000-0000-4000-8000-000000000003',
    customer_name: 'Ibu Rani',
    customer_phone: '0812-3456-7890',
    customer_address: 'Jl. Patriot Raya No. 12',
    subtotal: 65000,
    tax_amount: 0,
    discount_amount: 0,
    total_amount: 65000,
    execution_status: 'ready_for_pickup',
    payment_status: 'down_payment',
    payment_method: 'qris',
    payment_amount: 25000,
    perfume: 'Sakura Blossom',
    washer_pcs: 29,
    dryer_pcs: 29,
    ironing_pcs: 29,
    rack_location: 'Rak Bawah A2',
    estimated_completion: '2026-12-20T10:00:00.000Z',
    created_at: '2026-12-18T08:00:00.000Z',
    order_items: [
      {
        service_name: '7KG CUCI SETRIKA',
        service_price: 45000,
        quantity: 1,
        line_total: 45000,
        service_type: 'unit',
      },
      {
        service_name: 'BEDCOVER SINGLE',
        service_price: 20000,
        quantity: 1,
        line_total: 20000,
        service_type: 'unit',
      },
    ],
    ...overrides,
  };
}

const INTERNAL_PCS_LEAK_REGEX = /(\bpcs\b|potong|jumlah\s*item|total\s*item|\b29\b)/i;

describe('WhatsApp Message Generators — Zero Internal Piece Counts', () => {
  const storeName = 'Laundry Pro 88 - Patriot';
  const order = makeSampleOrder();

  it('Order Masuk / Nota Digital keeps service names & billing without leaking internal pcs', () => {
    const msg = buildOrderCreatedWAMessage(order, storeName);
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('Ibu Rani');
    expect(msg).toContain('7KG CUCI SETRIKA');
    expect(msg).toContain('BEDCOVER SINGLE');
    expect(msg).toContain('Rp 40.000'); // sisa tagihan
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Sedang Dicuci WA has customer greeting, order code & branch without piece counts', () => {
    const msg = buildWashingWAMessage(order, storeName);
    expect(msg).toContain('Laundry Pro 88 - Patriot');
    expect(msg).toContain('Ibu Rani');
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('pencucian');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Sedang Disetrika WA has customer greeting, order code & branch without piece counts', () => {
    const msg = buildIroningWAMessage(order, storeName);
    expect(msg).toContain('Laundry Pro 88 - Patriot');
    expect(msg).toContain('Ibu Rani');
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('penyetrikaan');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Siap Diambil WA keeps service names, rack & payment info without internal pcs', () => {
    const msg = buildReadyPickupWAMessage(order, storeName);
    expect(msg).toContain('Laundry Pro 88 - Patriot');
    expect(msg).toContain('Ibu Rani');
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('7KG CUCI SETRIKA');
    expect(msg).toContain('BEDCOVER SINGLE');
    expect(msg).toContain('Rak Bawah A2');
    expect(msg).toContain('Rp 40.000');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Pengingat Rak > 3 Hari WA omits internal pcs while keeping code, rack & days', () => {
    const msg = buildOverdueRackReminderWAMessage(order, storeName, 4);
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('Rak Bawah A2');
    expect(msg).toContain('4 hari');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Sedang Diantar WA omits internal pcs and driver name', () => {
    const msg = buildOutForDeliveryWAMessage(order, storeName, 'Kurir Budi');
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('Jl. Patriot Raya No. 12');
    expect(msg).not.toContain('Kurir Budi');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('normalizes phone number into wa.me/628... URL cleanly', () => {
    const url = buildWhatsAppUrl('0812-3456-7890', 'Tes');
    expect(url).toBe('https://wa.me/6281234567890?text=Tes');
  });
});

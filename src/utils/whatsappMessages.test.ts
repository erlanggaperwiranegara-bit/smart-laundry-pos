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
  type WAStoreMeta88,
} from '@/types/laundryPro88';

function makeSampleOrder(overrides: Partial<LaundryOrder88> = {}): LaundryOrder88 {
  return {
    id: 'ord-001',
    order_code: 'PTR-019',
    branch_code: 'PTR',
    store_id: '20000000-0000-4000-8000-000000000003',
    customer_name: 'Rani',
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
    estimated_completion: '2026-12-21T15:06:00+07:00',
    created_at: '2026-12-18T15:06:00+07:00',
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

const PTR_STORE_META: WAStoreMeta88 = {
  name: 'Laundry Pro 88 - Patriot',
  address: 'Jl. Patriot No.34, Jakasampurna, Bekasi Barat',
  phone: '0822-1112-8817',
  open_hour: '07:00',
  close_hour: '21:00',
  instagram_handle: '@laundrypro88',
  google_review_url: null,
};

describe('WhatsApp Message Generators — Warm Templates, Zero Pcs, Zero Rack, Emoji-Safe URL', () => {
  const order = makeSampleOrder();

  it('Template A (Order Masuk Reguler): includes Kak greeting, 2-session WIB, 8-point S&K, SISA TAGIHAN, dynamic store meta, ZERO pcs, ZERO rack', () => {
    const msg = buildOrderCreatedWAMessage(order, PTR_STORE_META);
    expect(msg).toContain('LAUNDRY PRO 88 (PATRIOT)');
    expect(msg).toContain('Halo Kak *Rani*');
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('7KG CUCI SETRIKA');
    expect(msg).toContain('BEDCOVER SINGLE');
    expect(msg).toContain('Sesi 20.00');
    expect(msg).not.toContain('15.06 WIB');
    expect(msg).toContain('SISA TAGIHAN: Rp 40.000');
    expect(msg).toContain('*Syarat & Ketentuan:*');
    expect(msg).toContain('8. ');
    expect(msg).toContain('@laundrypro88');
    expect(msg).toContain('07.00–21.00');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
    expect(msg).not.toContain('Rak Bawah A2');
  });

  it('Template A (Cash breakdown): shows Uang Diterima (Cash) & Kembalian only when cash_received > 0, hidden on legacy null', () => {
    const cashOrder = makeSampleOrder({
      payment_status: 'completed',
      payment_method: 'cash',
      payment_amount: 65000,
      cash_received: 100000,
      change_amount: 35000,
    });
    const cashMsg = buildOrderCreatedWAMessage(cashOrder, PTR_STORE_META);
    expect(cashMsg).toContain('Uang Diterima (Cash): Rp 100.000');
    expect(cashMsg).toContain('Kembalian: Rp 35.000');

    const legacyNullCashOrder = makeSampleOrder({
      payment_status: 'completed',
      payment_method: 'cash',
      payment_amount: 65000,
      cash_received: null,
      change_amount: null,
    });
    const legacyMsg = buildOrderCreatedWAMessage(legacyNullCashOrder, PTR_STORE_META);
    expect(legacyMsg).not.toContain('Uang Diterima');
    expect(legacyMsg).not.toContain('Kembalian');
  });

  it('Template B (Self Service / Instan): uses 3-point Self Service S&K, omits Est. Selesai & Parfum, and shows Cash change when provided', () => {
    const instantOrder = makeSampleOrder({
      order_code: 'PKY-058',
      is_instant_order: true,
      execution_status: 'completed',
      payment_status: 'completed',
      payment_method: 'cash',
      total_amount: 25000,
      subtotal: 25000,
      payment_amount: 25000,
      cash_received: 50000,
      change_amount: 25000,
      perfume: null,
      estimated_completion: null,
      order_items: [
        {
          service_name: 'KOIN CUCI',
          service_price: 20000,
          quantity: 1,
          line_total: 20000,
          service_type: 'unit',
          skip_production: true,
        },
      ],
    });
    const msg = buildOrderCreatedWAMessage(instantOrder, PTR_STORE_META);
    expect(msg).toContain('SELF SERVICE');
    expect(msg).toContain('SELESAI (Transaksi Instan)');
    expect(msg).toContain('Uang Diterima (Cash): Rp 50.000');
    expect(msg).toContain('Kembalian: Rp 25.000');
    expect(msg).toContain('3. ');
    expect(msg).not.toContain('8. ');
    expect(msg).not.toMatch(/Estimasi Selesai/i);
    expect(msg).not.toMatch(/Parfum:/i);
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Template Sedang Dicuci WA uses warm Kak greeting, branch name & ZERO pcs', () => {
    const msg = buildWashingWAMessage(order, PTR_STORE_META);
    expect(msg).toContain('Patriot');
    expect(msg).toContain('Halo Kak *Rani*');
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('pencucian');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Template C (Sedang Disetrika / Dry Clean / Non-Clothing) adapts phrasing & omits pcs', () => {
    const msgNormal = buildIroningWAMessage(order, PTR_STORE_META);
    expect(msgNormal).toContain('Halo Kak *Rani*');
    expect(msgNormal).toContain('PTR-019');
    expect(msgNormal).toContain('penyetrikaan');
    expect(msgNormal).not.toMatch(INTERNAL_PCS_LEAK_REGEX);

    const dryCleanOrder = makeSampleOrder({
      order_items: [
        {
          service_name: 'JAS SETELAN',
          service_category_group: 'Dry Clean',
          service_price: 45000,
          quantity: 1,
          line_total: 45000,
          service_type: 'unit',
          skip_washer: true,
          skip_iron: false,
        },
      ],
    });
    const msgDryClean = buildIroningWAMessage(dryCleanOrder, PTR_STORE_META);
    expect(msgDryClean).toContain('*dry clean* dengan penanganan khusus');
    expect(msgDryClean).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Template D (Siap Diambil) keeps service names, SISA TAGIHAN & dynamic Google Review link only when filled, ZERO pcs & ZERO rack', () => {
    const msgNoReview = buildReadyPickupWAMessage(order, PTR_STORE_META);
    expect(msgNoReview).toContain('Laundry Pro 88 (Patriot)');
    expect(msgNoReview).toContain('Halo Kak *Rani*');
    expect(msgNoReview).toContain('PTR-019');
    expect(msgNoReview).toContain('7KG CUCI SETRIKA');
    expect(msgNoReview).toContain('BEDCOVER SINGLE');
    expect(msgNoReview).toContain('Rp 40.000');
    expect(msgNoReview).not.toContain('Rak Bawah A2');
    expect(msgNoReview).not.toContain('ulasan');
    expect(msgNoReview).not.toMatch(INTERNAL_PCS_LEAK_REGEX);

    const msgWithReview = buildReadyPickupWAMessage(order, {
      ...PTR_STORE_META,
      google_review_url: 'https://g.page/r/laundrypro88-patriot/review',
    });
    expect(msgWithReview).toContain('https://g.page/r/laundrypro88-patriot/review');
    expect(msgWithReview).not.toContain('Rak Bawah A2');
  });

  it('Pengingat Rak > 3 Hari WA omits internal pcs AND rack location while keeping code, days & balance', () => {
    const msg = buildOverdueRackReminderWAMessage(order, PTR_STORE_META, 4);
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('4 hari');
    expect(msg).toContain('Rp 40.000');
    expect(msg).not.toContain('Rak Bawah A2');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('Sedang Diantar WA omits internal pcs and driver name', () => {
    const msg = buildOutForDeliveryWAMessage(order, PTR_STORE_META, 'Kurir Budi');
    expect(msg).toContain('PTR-019');
    expect(msg).toContain('Jl. Patriot Raya No. 12');
    expect(msg).not.toContain('Kurir Budi');
    expect(msg).not.toMatch(INTERNAL_PCS_LEAK_REGEX);
  });

  it('builds emoji-safe api.whatsapp.com/send URL preserving UTF-8 emojis cleanly', () => {
    const url = buildWhatsAppUrl('0812-3456-7890', 'Halo Kak! ✨💙');
    expect(url).toBe(
      `https://api.whatsapp.com/send?phone=6281234567890&text=${encodeURIComponent('Halo Kak! ✨💙')}`
    );
    expect(url.startsWith('https://api.whatsapp.com/send?phone=6281234567890&text=')).toBe(true);
  });
});

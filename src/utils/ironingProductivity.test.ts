import { describe, expect, it } from 'vitest';
import {
  extractOrderIroningVolume,
  parsePackageWeightKgFromName,
  resolveIroningLogBreakdown,
} from './ironingProductivity';

describe('ironingProductivity — 4 kg / 7 kg / Satuan / Kiloan Lain separation', () => {
  it('parses package weights from service names accurately', () => {
    expect(parsePackageWeightKgFromName('Paket Cuci Setrika 7 kg')).toBe(7);
    expect(parsePackageWeightKgFromName('Paket Hemat 4kg')).toBe(4);
    expect(parsePackageWeightKgFromName('Cuci Lipat 5,5 kg')).toBe(5.5);
    expect(parsePackageWeightKgFromName('Cuci Reguler (Kiloan)')).toBeNull();
    expect(parsePackageWeightKgFromName('Satuan - Bed Cover / Selimut')).toBeNull();
  });

  it('Uji 1 (Order Campuran — package-count qty): 2x Paket 7 kg + 1x Paket 4 kg + 3 pcs Satuan = 18 kg', () => {
    const res = extractOrderIroningVolume([
      {
        service_name: 'Paket Cuci Setrika 7 kg',
        service_type: 'unit',
        quantity: 2,
        weight_kg: null,
        item_type: 'service',
      },
      {
        service_name: 'Paket Cuci Setrika 4 kg',
        service_type: 'unit',
        quantity: 1,
        weight_kg: null,
        item_type: 'service',
      },
      {
        service_name: 'Satuan - Bed Cover / Selimut',
        service_type: 'unit',
        quantity: 2,
        weight_kg: null,
        item_type: 'service',
      },
      {
        service_name: 'Satuan - Jas / Kebaya / Gaun',
        service_type: 'unit',
        quantity: 1,
        weight_kg: null,
        item_type: 'service',
      },
    ]);

    expect(res.paket4KgCount).toBe(1);
    expect(res.paket7KgCount).toBe(2);
    expect(res.satuanPcsCount).toBe(3);
    expect(res.kiloanLainKg).toBe(0);
    expect(res.estimatedTotalKg).toBe(18);
  });

  it('Uji 1b (Order Campuran — weight-based qty): qty=14 (7kg) + qty=4 (4kg) + 3 pcs Satuan = 18 kg', () => {
    const res = extractOrderIroningVolume([
      {
        service_name: 'Paket Cuci Setrika 7 kg',
        service_type: 'kilo',
        quantity: 14,
        weight_kg: 14,
        item_type: 'service',
      },
      {
        service_name: 'Paket Cuci Setrika 4 kg',
        service_type: 'kilo',
        quantity: 4,
        weight_kg: 4,
        item_type: 'service',
      },
      {
        service_name: 'Satuan - Bed Cover / Selimut',
        service_type: 'unit',
        quantity: 3,
        weight_kg: null,
        item_type: 'service',
      },
    ]);

    expect(res.paket4KgCount).toBe(1);
    expect(res.paket7KgCount).toBe(2);
    expect(res.satuanPcsCount).toBe(3);
    expect(res.kiloanLainKg).toBe(0);
    expect(res.estimatedTotalKg).toBe(18);
  });

  it('Uji 2 (Order Tunggal — package-count qty): 1x Paket 4 kg saja -> 4kg:1, 7kg:0, Satuan:0, Est:4 kg', () => {
    const res = extractOrderIroningVolume([
      {
        service_name: 'Paket Cuci Setrika 4 kg',
        service_type: 'unit',
        quantity: 1,
        weight_kg: null,
        item_type: 'service',
      },
    ]);

    expect(res.paket4KgCount).toBe(1);
    expect(res.paket7KgCount).toBe(0);
    expect(res.satuanPcsCount).toBe(0);
    expect(res.kiloanLainKg).toBe(0);
    expect(res.estimatedTotalKg).toBe(4);
  });

  it('Uji 2b (Order Tunggal — weight-based qty): qty=4, weight_kg=4 on Paket 4 kg -> 4kg:1, Est:4 kg', () => {
    const res = extractOrderIroningVolume([
      {
        service_name: 'Paket Cuci Setrika 4 kg',
        service_type: 'kilo',
        quantity: 4,
        weight_kg: 4,
        item_type: 'service',
      },
    ]);

    expect(res.paket4KgCount).toBe(1);
    expect(res.paket7KgCount).toBe(0);
    expect(res.satuanPcsCount).toBe(0);
    expect(res.kiloanLainKg).toBe(0);
    expect(res.estimatedTotalKg).toBe(4);
  });

  it('handles edge case where qty=1 and weight_kg=1 on Paket 4 kg without dividing 1/4', () => {
    const res = extractOrderIroningVolume([
      {
        service_name: 'Paket Cuci Setrika 4 kg',
        service_type: 'kilo',
        quantity: 1,
        weight_kg: 1,
        item_type: 'service',
      },
    ]);

    expect(res.paket4KgCount).toBe(1);
    expect(res.estimatedTotalKg).toBe(4);
  });

  it('routes non-4kg/7kg kiloan to kiloanLainKg and ignores retail products', () => {
    const res = extractOrderIroningVolume([
      {
        service_name: 'Cuci Reguler (Kiloan)',
        service_type: 'kilo',
        quantity: 6,
        weight_kg: 6,
        item_type: 'service',
      },
      {
        service_name: 'Paket Cuci Setrika 7 kg',
        service_type: 'unit',
        quantity: 1,
        weight_kg: null,
        item_type: 'service',
      },
      {
        service_name: 'Parfum Botol Retail',
        service_type: 'unit',
        quantity: 2,
        weight_kg: null,
        item_type: 'product',
      },
    ]);

    expect(res.paket4KgCount).toBe(0);
    expect(res.paket7KgCount).toBe(1);
    expect(res.satuanPcsCount).toBe(0);
    expect(res.kiloanLainKg).toBe(6);
    expect(res.estimatedTotalKg).toBe(13); // (1 * 7) + 6
  });

  it('resolveIroningLogBreakdown computes exact estimated total from persisted log fields', () => {
    const breakdown = resolveIroningLogBreakdown({
      paket_4kg_count: 1,
      paket_7kg_count: 2,
      satuan_pcs_count: 3,
      kiloan_lain_kg: 0,
    });
    expect(breakdown.estimatedTotalKg).toBe(18);
  });

  it('excludes Cuci Lipat, Self-Service, Delivery, Ritel, sepatu/tas/sandal/keset, and Hordeng cuci saja from ironing', () => {
    const res = extractOrderIroningVolume([
      { service_name: '4KG CUCI LIPAT', service_type: 'unit', quantity: 1, weight_kg: null },
      { service_name: '7KG CUCI LIPAT', service_type: 'unit', quantity: 1, weight_kg: null },
      { service_name: 'KARTU CUCI', service_type: 'unit', quantity: 2, service_category_group: 'Self-Service' },
      { service_name: '7KG DELIVERY PICKUP', service_type: 'unit', quantity: 1, service_category_group: 'Delivery' },
      { service_name: 'SABUN', service_type: 'unit', quantity: 2, service_category_group: 'Ritel' },
      { service_name: 'Cuci Sepatu Premium', service_type: 'unit', quantity: 1 },
      { service_name: 'Cuci Tas Ransel', service_type: 'unit', quantity: 1 },
      { service_name: 'Cuci Sandal', service_type: 'unit', quantity: 1 },
      { service_name: 'Cuci Keset', service_type: 'unit', quantity: 2 },
      { service_name: 'HORDENG CUCI LIPAT', service_type: 'unit', quantity: 2 },
      // Items below SHOULD be counted:
      {
        service_name: '4KG CUCI SETRIKA',
        service_type: 'unit',
        quantity: 1,
        count_ironing: true,
        ironing_group: 'paket_4kg',
        package_weight_kg: 4,
      },
      {
        service_name: '7KG CUCI SETRIKA EXPRESS',
        service_type: 'unit',
        quantity: 1,
        count_ironing: true,
        ironing_group: 'paket_7kg',
        package_weight_kg: 7,
      },
      {
        service_name: 'HORDENG SETRIKA',
        service_type: 'unit',
        quantity: 2,
        count_ironing: true,
        ironing_group: 'satuan',
      },
    ]);

    expect(res.paket4KgCount).toBe(1);
    expect(res.paket7KgCount).toBe(1);
    expect(res.satuanPcsCount).toBe(2);
    expect(res.nonClothingPcsCount).toBe(3); // Sepatu + Tas + Sandal tracked in dedicated non-clothing column
    expect(res.kiloanLainKg).toBe(0);
    expect(res.estimatedTotalKg).toBe(11); // 4 + 7 (Sepatu/Tas/Sandal NEVER inflate kg!)
  });

  it('separates Non-Pakaian (Sepatu/Tas/Sandal) from Satuan Pakaian while including 1KG SETRIKA EXTRA into Est. Total kg', () => {
    const res = extractOrderIroningVolume([
      {
        service_name: '4KG CUCI LIPAT',
        service_type: 'unit',
        quantity: 1,
        skip_washer: false,
        skip_iron: true,
        count_ironing: false,
        ironing_group: 'none',
      },
      {
        service_name: '4KG SETRIKA',
        service_type: 'unit',
        quantity: 1,
        skip_washer: true,
        skip_iron: false,
        count_ironing: true,
        ironing_group: 'paket_4kg',
        package_weight_kg: 4,
      },
      {
        service_name: '1KG SETRIKA EXTRA',
        service_type: 'kilo',
        quantity: 1,
        weight_kg: 1,
        skip_washer: true,
        skip_iron: false,
        count_ironing: true,
        ironing_group: 'kiloan_lain',
      },
      {
        service_name: 'SHOES DEEP CLEANING REGULER',
        service_category_group: 'Sepatu',
        service_type: 'unit',
        quantity: 1,
        skip_washer: true,
        skip_iron: false,
        count_ironing: false,
        ironing_group: 'none',
      },
      {
        service_name: 'KEMEJA REGULER',
        service_category_group: 'Satuan',
        service_type: 'unit',
        quantity: 2,
        skip_washer: true,
        skip_iron: false,
        count_ironing: true,
        ironing_group: 'satuan',
      },
    ]);

    expect(res.paket4KgCount).toBe(1);
    expect(res.paket7KgCount).toBe(0);
    expect(res.kiloanLainKg).toBe(1);
    expect(res.estimatedTotalKg).toBe(5); // 4 + 1 (1KG SETRIKA EXTRA included, 4KG CUCI LIPAT excluded)
    expect(res.satuanPcsCount).toBe(2); // KEMEJA REGULER only
    expect(res.nonClothingPcsCount).toBe(1); // SHOES DEEP CLEANING REGULER separated!
  });
});

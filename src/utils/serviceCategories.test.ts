import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SERVICE_CATEGORIES_88,
  isDuplicateCategoryName,
  resolveDynamicServiceCategoryName,
} from './serviceCategories';
import { extractOrderIroningVolume } from './ironingProductivity';

describe('dynamic service_categories helpers', () => {
  it('seeds exactly 11 Laundry Pro 88 categories in sort_order', () => {
    expect(DEFAULT_SERVICE_CATEGORIES_88).toHaveLength(11);
    expect(DEFAULT_SERVICE_CATEGORIES_88.map((c) => c.name)).toEqual([
      'Kiloan',
      'Express',
      'Satuan',
      'Satuan Express',
      'Dry Clean',
      'Bedcover',
      'Hordeng',
      'Sepatu',
      'Tas',
      'Self Service',
      'Minuman',
    ]);
    expect(DEFAULT_SERVICE_CATEGORIES_88.find((c) => c.name === 'Minuman')?.is_product).toBe(true);
  });

  it('rejects duplicate names case-insensitively and ignoring extra whitespace', () => {
    expect(isDuplicateCategoryName(DEFAULT_SERVICE_CATEGORIES_88, 'dry clean')).toBe(true);
    expect(isDuplicateCategoryName(DEFAULT_SERVICE_CATEGORIES_88, '  DRY   CLEAN  ')).toBe(true);
    expect(isDuplicateCategoryName(DEFAULT_SERVICE_CATEGORIES_88, 'Karpet Premium')).toBe(false);
    // Ignores self id when renaming same category
    const dryId = DEFAULT_SERVICE_CATEGORIES_88.find((c) => c.name === 'Dry Clean')!.id;
    expect(isDuplicateCategoryName(DEFAULT_SERVICE_CATEGORIES_88, 'Dry Clean', dryId)).toBe(false);
  });

  it('preserves ironing productivity rules even when services use custom category names', () => {
    const res = extractOrderIroningVolume([
      {
        service_name: '4KG CUCI SETRIKA',
        service_type: 'unit',
        quantity: 1,
        service_category_group: 'Promo Akhir Pekan Custom',
      },
      {
        service_name: '4KG CUCI LIPAT',
        service_type: 'unit',
        quantity: 1,
        service_category_group: 'Promo Akhir Pekan Custom',
      },
      {
        service_name: 'Es Teh Botol',
        service_type: 'unit',
        quantity: 2,
        item_type: 'product',
        service_category_group: 'Minuman',
      },
      {
        service_name: 'KARTU CUCI',
        service_type: 'unit',
        quantity: 1,
        service_category_group: 'Self Service',
      },
    ]);

    expect(res.paket4KgCount).toBe(1);
    expect(res.paket7KgCount).toBe(0);
    expect(res.satuanPcsCount).toBe(0);
    expect(res.estimatedTotalKg).toBe(4);
  });

  it('maps legacy demo services cleanly to the 11 dynamic categories', () => {
    expect(
      resolveDynamicServiceCategoryName({ name: 'Cuci Ekspres 6 Jam', category: 'wash', supports_kilo: true })
    ).toBe('Express');
    expect(
      resolveDynamicServiceCategoryName({ name: 'Satuan - Bed Cover / Selimut', category: 'special', supports_kilo: false })
    ).toBe('Bedcover');
    expect(
      resolveDynamicServiceCategoryName({ name: 'Cuci Sepatu Premium (Deep Clean)', category: 'special', supports_kilo: false })
    ).toBe('Sepatu');
  });
});

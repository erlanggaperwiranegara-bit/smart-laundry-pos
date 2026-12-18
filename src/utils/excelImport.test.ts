import { describe, expect, it } from 'vitest';
import {
  normalizeIndonesianPhone,
  parseCsvText,
  parseStrictPrice,
  resolveBranchesFromCellStrict,
  validateIndonesianPhone,
} from './excelImport';
import { BRANCH_DEFINITIONS } from '@/types/laundryPro88';

describe('excelImport validators & normalizers', () => {
  it('normalizes Indonesian phone formats (+62, 62, 08, dots, dashes, spaces)', () => {
    expect(normalizeIndonesianPhone('0812-3456-7890')).toBe('081234567890');
    expect(normalizeIndonesianPhone('+62 813.9876.5432')).toBe('081398765432');
    expect(normalizeIndonesianPhone('6285611112222')).toBe('085611112222');
    expect(normalizeIndonesianPhone('81299990000')).toBe('081299990000');
  });

  it('flags invalid phone numbers cleanly', () => {
    expect(validateIndonesianPhone('').error).toBeTruthy();
    expect(validateIndonesianPhone('08123').error).toBeTruthy();
    expect(validateIndonesianPhone('0812abc4567').error).toBeTruthy();
    expect(validateIndonesianPhone('+62 812-1111-4821').error).toBeUndefined();
    expect(validateIndonesianPhone('+62 812-1111-4821').normalized).toBe('081211114821');
  });

  it('strictly validates service prices (rejects empty, non-numeric, negative, zero)', () => {
    expect(parseStrictPrice(7000)).toEqual({ value: 7000 });
    expect(parseStrictPrice('Rp 15.000')).toEqual({ value: 15000 });
    expect(parseStrictPrice('12,500')).toEqual({ value: 12500 });
    expect(parseStrictPrice('').error).toBeTruthy();
    expect(parseStrictPrice('0').error).toBeTruthy();
    expect(parseStrictPrice('-5000').error).toMatch(/negatif/i);
    expect(parseStrictPrice('abc').error).toMatch(/angka/i);
  });

  it('parses semicolon and comma CSV text with normalized headers', () => {
    const csv = 'Nama Pelanggan;No. HP / WhatsApp;Alamat;Catatan\nIbu Ani;+62 812-7777-8888;Jl. Melati;VIP';
    const rows = parseCsvText(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0]['nama pelanggan']).toBe('Ibu Ani');
    expect(rows[0]['no hp whatsapp']).toBe('+62 812-7777-8888');
  });

  it('strictly resolves Cabang cells (single, comma-separated, Semua Cabang, and flags unknown branches)', () => {
    const stores = BRANCH_DEFINITIONS.map((b) => ({ store_id: b.id, store_name: b.name }));

    const single = resolveBranchesFromCellStrict('Pekayon', stores);
    expect(single.error).toBeUndefined();
    expect(single.stores.map((s) => s.store_id)).toEqual([BRANCH_DEFINITIONS[0].id]);

    const multi = resolveBranchesFromCellStrict('Pekayon, Caman', stores);
    expect(multi.error).toBeUndefined();
    expect(multi.stores).toHaveLength(2);

    const all = resolveBranchesFromCellStrict('Semua Cabang', stores);
    expect(all.error).toBeUndefined();
    expect(all.stores).toHaveLength(4);
    expect(all.isAllBranches).toBe(true);

    const invalid = resolveBranchesFromCellStrict('Pekayon, Bekasi Utara', stores);
    expect(invalid.stores).toHaveLength(0);
    expect(invalid.error).toMatch(/Bekasi Utara/i);

    const empty = resolveBranchesFromCellStrict('', stores);
    expect(empty.stores).toHaveLength(0);
    expect(empty.error).toBeTruthy();
  });
});

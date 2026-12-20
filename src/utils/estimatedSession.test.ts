import { describe, expect, it } from 'vitest';
import {
  computeEstimatedSessionWIB,
  formatDateTimeWIB,
  formatStoreHours,
} from '@/utils/estimatedSession';

describe('computeEstimatedSessionWIB — 2-Session WIB Rule (Asia/Jakarta)', () => {
  it('maps entry <= 14:00 WIB to Sesi 14.00 on target date', () => {
    // 2026-12-19 10:15 WIB + 3 days -> 22 Des 2026, Sesi 14.00
    const res1015 = computeEstimatedSessionWIB({
      orderDate: '2026-12-19T10:15:00+07:00',
      durationDays: 3,
      closeHour: '21:00',
    });
    expect(res1015.display).toBe('22 Des 2026, Sesi 14.00');
    expect(res1015.sessionLabel).toBe('Sesi 14.00');

    // Exact boundary 14:00 WIB -> Sesi 14.00
    const res1400 = computeEstimatedSessionWIB({
      orderDate: '2026-12-19T14:00:00+07:00',
      durationDays: 2,
      closeHour: '21:00',
    });
    expect(res1400.display).toBe('21 Des 2026, Sesi 14.00');
    expect(res1400.sessionLabel).toBe('Sesi 14.00');
  });

  it('maps entry 14:01..20:00 WIB to Sesi 20.00 on target date', () => {
    // Exact boundary 14:01 WIB -> Sesi 20.00
    const res1401 = computeEstimatedSessionWIB({
      orderDate: '2026-12-19T14:01:00+07:00',
      durationDays: 2,
      closeHour: '21:00',
    });
    expect(res1401.display).toBe('21 Des 2026, Sesi 20.00');

    // 20 Des 2026 15:06 WIB + 3 days -> 23 Des 2026, Sesi 20.00
    const res1506 = computeEstimatedSessionWIB({
      orderDate: '2026-12-20T15:06:00+07:00',
      durationDays: 3,
      closeHour: '21:00',
    });
    expect(res1506.display).toBe('23 Des 2026, Sesi 20.00');
    expect(res1506.sessionLabel).toBe('Sesi 20.00');

    // Exact boundary 20:00 WIB -> Sesi 20.00
    const res2000 = computeEstimatedSessionWIB({
      orderDate: '2026-12-20T20:00:00+07:00',
      durationDays: 1,
      closeHour: '21:00',
    });
    expect(res2000.display).toBe('21 Des 2026, Sesi 20.00');
  });

  it('rolls entry > 20:00 WIB to targetDate + 1 day, Sesi 14.00', () => {
    // 20 Des 2026 20:01 WIB + 2 days -> 23 Des 2026, Sesi 14.00
    const res2001 = computeEstimatedSessionWIB({
      orderDate: '2026-12-20T20:01:00+07:00',
      durationDays: 2,
      closeHour: '21:00',
    });
    expect(res2001.display).toBe('23 Des 2026, Sesi 14.00');
    expect(res2001.sessionLabel).toBe('Sesi 14.00');
  });

  it('handles early morning 00:21 WIB + 3 days -> 22 Des 2026, Sesi 14.00 (no literal 00.21)', () => {
    const res0021 = computeEstimatedSessionWIB({
      orderDate: '2026-12-19T00:21:00+07:00',
      estimatedCompletion: '2026-12-22T00:21:00+07:00',
      closeHour: '21:00',
    });
    expect(res0021.display).toBe('22 Des 2026, Sesi 14.00');
    expect(res0021.display).not.toContain('00.21');
  });

  it('respects custom branch closeHour < 20:00 (e.g. 19:00 rolls 19:05 to next day Sesi 14.00)', () => {
    const resBeforeClose = computeEstimatedSessionWIB({
      orderDate: '2026-12-20T18:45:00+07:00',
      durationDays: 2,
      closeHour: '19:00',
    });
    expect(resBeforeClose.display).toBe('22 Des 2026, Sesi 20.00');

    const resAfterClose = computeEstimatedSessionWIB({
      orderDate: '2026-12-20T19:05:00+07:00',
      durationDays: 2,
      closeHour: '19:00',
    });
    expect(resAfterClose.display).toBe('23 Des 2026, Sesi 14.00');
  });

  it('returns SELESAI (Transaksi Instan) for pure Self Service / Minuman orders', () => {
    const res = computeEstimatedSessionWIB({
      orderDate: '2026-12-20T15:06:00+07:00',
      isInstantOrder: true,
    });
    expect(res.display).toBe('SELESAI (Transaksi Instan)');
    expect(res.isInstant).toBe(true);
    expect(res.sessionLabel).toBeNull();
  });

  it('formats WIB datetime & store operating hours consistently', () => {
    expect(formatDateTimeWIB('2026-12-20T15:06:00+07:00')).toBe('20 Des 2026, 15.06');
    expect(formatStoreHours('07:00', '21:00')).toBe('07.00–21.00');
    expect(formatStoreHours('08:00', '20:30', '-')).toBe('08.00-20.30');
  });
});

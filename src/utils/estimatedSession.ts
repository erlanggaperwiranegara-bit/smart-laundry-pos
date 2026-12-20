/**
 * Centralized 2-Session WIB (Asia/Jakarta, UTC+7) estimation helper.
 * Replaces literal timestamps (e.g., "00.20", "15.06") across WA, 58mm receipts, and production labels.
 */

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const ID_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export interface EstimatedSessionInput {
  orderDate?: string | Date | null;
  estimatedCompletion?: string | Date | null;
  durationDays?: number | null;
  closeHour?: string | null; // e.g., "21:00" or "19:00"
  isInstantOrder?: boolean | null;
}

export interface EstimatedSessionResult {
  display: string; // e.g., "22 Des 2026, Sesi 14.00" or "SELESAI (Transaksi Instan)"
  dateLabel: string; // e.g., "22 Des 2026"
  sessionLabel: 'Sesi 14.00' | 'Sesi 20.00' | null;
  isInstant: boolean;
}

function toWibParts(date: Date): {
  year: number;
  month: number; // 0..11
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
} {
  const shifted = new Date(date.getTime() + WIB_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

function addCalendarDaysWib(year: number, month: number, day: number, addDays: number): {
  year: number;
  month: number;
  day: number;
} {
  const d = new Date(Date.UTC(year, month, day + addDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
  };
}

function formatWibDateOnly(year: number, month: number, day: number): string {
  const dd = String(day).padStart(2, '0');
  const mon = ID_MONTHS_SHORT[month] || 'Jan';
  return `${dd} ${mon} ${year}`;
}

function parseHourMinutes(hhmm?: string | null, fallbackMinutes = 21 * 60): number {
  if (!hhmm) return fallbackMinutes;
  const match = String(hhmm).trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!match) return fallbackMinutes;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallbackMinutes;
  }
  return h * 60 + m;
}

/**
 * Formats a timestamp in WIB as "20 Des 2026, 15.06".
 */
export function formatDateTimeWIB(iso?: string | Date | null): string {
  if (!iso) return '-';
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const p = toWibParts(d);
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  return `${formatWibDateOnly(p.year, p.month, p.day)}, ${hh}.${mm}`;
}

/**
 * Formats branch open/close hours consistently as "07.00-21.00" (or "07.00–21.00" for WA).
 */
export function formatStoreHours(
  openHour?: string | null,
  closeHour?: string | null,
  dash: '-' | '–' = '–'
): string {
  const o = (openHour || '07:00').trim().replace(':', '.');
  const c = (closeHour || '21:00').trim().replace(':', '.');
  return `${o}${dash}${c}`;
}

/**
 * Computes the 2-session WIB completion estimate:
 * - Instant orders -> "SELESAI (Transaksi Instan)"
 * - Entry <= 14:00 -> [targetDate], Sesi 14.00
 * - Entry 14:01..min(20:00, closeHour) -> [targetDate], Sesi 20.00
 * - Entry > min(20:00, closeHour) -> [targetDate + 1 day], Sesi 14.00
 */
export function computeEstimatedSessionWIB(input: EstimatedSessionInput): EstimatedSessionResult {
  if (input.isInstantOrder) {
    return {
      display: 'SELESAI (Transaksi Instan)',
      dateLabel: 'SELESAI',
      sessionLabel: null,
      isInstant: true,
    };
  }

  const entryDate =
    input.orderDate instanceof Date
      ? input.orderDate
      : input.orderDate
        ? new Date(input.orderDate)
        : new Date();

  if (Number.isNaN(entryDate.getTime())) {
    return {
      display: '-',
      dateLabel: '-',
      sessionLabel: null,
      isInstant: false,
    };
  }

  const entryWib = toWibParts(entryDate);

  // Determine target duration in calendar days
  let baseDays = 0;
  if (typeof input.durationDays === 'number' && Number.isFinite(input.durationDays)) {
    baseDays = Math.max(0, Math.round(input.durationDays));
  } else if (input.estimatedCompletion) {
    const estDate =
      input.estimatedCompletion instanceof Date
        ? input.estimatedCompletion
        : new Date(input.estimatedCompletion);
    if (!Number.isNaN(estDate.getTime())) {
      const estWib = toWibParts(estDate);
      const entryMidnight = Date.UTC(entryWib.year, entryWib.month, entryWib.day);
      const estMidnight = Date.UTC(estWib.year, estWib.month, estWib.day);
      const diffDays = Math.round((estMidnight - entryMidnight) / (24 * 60 * 60 * 1000));
      baseDays = Math.max(0, diffDays);
    }
  }

  const entryMinutes = entryWib.hour * 60 + entryWib.minute;
  const closeMinutes = parseHourMinutes(input.closeHour, 21 * 60);
  const eveningCutoff = Math.min(20 * 60, closeMinutes);

  let extraDay = 0;
  let sessionLabel: 'Sesi 14.00' | 'Sesi 20.00';

  if (entryMinutes <= 14 * 60) {
    sessionLabel = 'Sesi 14.00';
  } else if (entryMinutes <= eveningCutoff) {
    sessionLabel = 'Sesi 20.00';
  } else {
    extraDay = 1;
    sessionLabel = 'Sesi 14.00';
  }

  const target = addCalendarDaysWib(entryWib.year, entryWib.month, entryWib.day, baseDays + extraDay);
  const dateLabel = formatWibDateOnly(target.year, target.month, target.day);

  return {
    display: `${dateLabel}, ${sessionLabel}`,
    dateLabel,
    sessionLabel,
    isInstant: false,
  };
}

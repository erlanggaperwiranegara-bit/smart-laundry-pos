import type { ServiceCategory88 } from '@/types/laundryPro88';
import { normalizeIndonesianPhone } from '@/utils/excelImport';
import {
  DEFAULT_SERVICE_CATEGORIES_88,
  findCategoryByName,
  resolveDynamicServiceCategoryName,
} from '@/utils/serviceCategories';

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string; // Local format: 08...
  waDigits: string; // International WA format: 628...
  error?: string;
}

/**
 * Validates & normalizes customer WhatsApp / Phone number for POS entry.
 * Rejects empty values, "-", alphabetic junk, < 10 digits, > 15 digits,
 * and obviously fake repeated-digit numbers (e.g., 08111111111, 0000000000).
 */
export function validateCustomerPhonePOS(raw: string): PhoneValidationResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed || /^[-_.,/\\\s]+$/.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      waDigits: '',
      error: 'No. WhatsApp wajib diisi dengan nomor yang valid.',
    };
  }

  if (/[a-zA-Z]/.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      waDigits: '',
      error: 'No. WhatsApp tidak boleh mengandung huruf.',
    };
  }

  const normalized = normalizeIndonesianPhone(trimmed);
  if (!normalized || normalized.length < 10) {
    return {
      valid: false,
      normalized,
      waDigits: '',
      error: 'No. WhatsApp minimal 10 digit (contoh: 081234567890).',
    };
  }

  if (normalized.length > 15) {
    return {
      valid: false,
      normalized,
      waDigits: '',
      error: 'No. WhatsApp maksimal 15 digit.',
    };
  }

  if (!normalized.startsWith('0')) {
    return {
      valid: false,
      normalized,
      waDigits: '',
      error: 'Format No. WhatsApp harus diawali 08... atau 628...',
    };
  }

  // Reject repeated-digit junk: 0000000000, 0111111111, 08111111111, 08000000000, etc.
  if (
    /^(\d)\1+$/.test(normalized) ||
    /^0(\d)\1+$/.test(normalized) ||
    /^08(\d)\1+$/.test(normalized)
  ) {
    return {
      valid: false,
      normalized,
      waDigits: '',
      error: 'No. WhatsApp tidak valid (tidak boleh angka kembar semua).',
    };
  }

  const waDigits = normalized.startsWith('0') ? `62${normalized.slice(1)}` : normalized;
  return {
    valid: true,
    normalized,
    waDigits,
  };
}

export interface InstantCheckableService {
  name?: string | null;
  category?: string | null;
  category_name?: string | null;
  service_category_group?: string | null;
  item_type?: string | null;
  supports_kilo?: boolean | null;
  skip_production?: boolean | null;
}

/**
 * Dynamically determines whether a service uses the Instant Transaction path
 * (Langsung Selesai without production/ironing queues) based on DB/category flags,
 * without hardcoding individual service names.
 */
export function isServiceInstant(
  service: InstantCheckableService,
  categories: ServiceCategory88[] = DEFAULT_SERVICE_CATEGORIES_88
): boolean {
  if (typeof service.skip_production === 'boolean') {
    return service.skip_production;
  }

  const resolvedCatName = resolveDynamicServiceCategoryName(service, categories);
  const matchedCategory = findCategoryByName(categories, resolvedCatName);
  if (matchedCategory && typeof matchedCategory.skip_production === 'boolean') {
    return matchedCategory.skip_production;
  }

  return false;
}

export type CartInstantMode = 'empty' | 'pure_instant' | 'mixed' | 'laundry_only';

export function classifyCartInstantMode(
  items: Array<InstantCheckableService>,
  categories: ServiceCategory88[] = DEFAULT_SERVICE_CATEGORIES_88
): CartInstantMode {
  if (!items || items.length === 0) return 'empty';
  let instantCount = 0;
  for (const item of items) {
    if (isServiceInstant(item, categories)) {
      instantCount += 1;
    }
  }
  if (instantCount === 0) return 'laundry_only';
  if (instantCount === items.length) return 'pure_instant';
  return 'mixed';
}

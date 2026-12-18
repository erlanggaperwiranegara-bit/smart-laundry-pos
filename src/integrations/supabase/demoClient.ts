import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import {
  BRANCH_DEFINITIONS,
  DEFAULT_RECEIPT_TERMS,
  getBranchCodeByStore,
  type AppRole,
} from '@/types/laundryPro88';
import { DEFAULT_SERVICE_CATEGORIES_88 } from '@/utils/serviceCategories';

type Row = Record<string, any>;

const DEMO_DB_STORAGE_KEY = 'laundry_pro88_demo_db_v4';

const OWNER_ID = '10000000-0000-4000-8000-000000000001';
const MANAGER_ID = '10000000-0000-4000-8000-000000000002';
const KASIR_ID = '10000000-0000-4000-8000-000000000003';
const SETRIKA_ID = '10000000-0000-4000-8000-000000000004';
const DELIVERY_ID = '10000000-0000-4000-8000-000000000005';
const MANAGER_CMN_ID = '10000000-0000-4000-8000-000000000006';
const KASIR_CMN_ID = '10000000-0000-4000-8000-000000000007';
const KASIR_PTR_ID = '10000000-0000-4000-8000-000000000008';
const KASIR_STM_ID = '10000000-0000-4000-8000-000000000009';
const SETRIKA_PKY2_ID = '10000000-0000-4000-8000-000000000010';
const SETRIKA_CMN_ID = '10000000-0000-4000-8000-000000000011';
const SETRIKA_PTR_ID = '10000000-0000-4000-8000-000000000012';
const SETRIKA_STM_ID = '10000000-0000-4000-8000-000000000013';

// 14 Karyawan Operasional Laundry Pro 88 (deterministic IDs, merged idempotently without removing default demo accounts)
const STAFF_FITRI_ID = '10000000-0000-4000-8000-000000000021';
const STAFF_YUNI_ID = '10000000-0000-4000-8000-000000000022';
const STAFF_SUMI_ID = '10000000-0000-4000-8000-000000000023';
const STAFF_FENTI_ID = '10000000-0000-4000-8000-000000000024';
const STAFF_RISKA_ID = '10000000-0000-4000-8000-000000000025';
const STAFF_YULI_ID = '10000000-0000-4000-8000-000000000026';
const STAFF_NISA_ID = '10000000-0000-4000-8000-000000000027';
const STAFF_NIKE_ID = '10000000-0000-4000-8000-000000000028';
const STAFF_DEDE_ID = '10000000-0000-4000-8000-000000000029';
const STAFF_HOTMAH_ID = '10000000-0000-4000-8000-000000000030';
const STAFF_MARWIYAH_ID = '10000000-0000-4000-8000-000000000031';
const STAFF_INDAH_ID = '10000000-0000-4000-8000-000000000032';
const STAFF_DEAN_ID = '10000000-0000-4000-8000-000000000033';
const STAFF_VIA_ID = '10000000-0000-4000-8000-000000000034';

// Initial passwords for seeded demo accounts (never saved in localStorage; once reset/changed,
// only salted SHA-256 hashes in db.demo_credentials are checked).
const SEEDED_DEMO_PASSWORDS: Record<string, string> = {
  [OWNER_ID]: 'owner123',
  [MANAGER_ID]: 'manager123',
  [MANAGER_CMN_ID]: 'manager123',
  [KASIR_ID]: 'kasir123',
  [KASIR_CMN_ID]: 'kasir123',
  [KASIR_PTR_ID]: 'kasir123',
  [KASIR_STM_ID]: 'kasir123',
  [SETRIKA_ID]: 'setrika123',
  [SETRIKA_PKY2_ID]: 'setrika123',
  [SETRIKA_CMN_ID]: 'setrika123',
  [SETRIKA_PTR_ID]: 'setrika123',
  [SETRIKA_STM_ID]: 'setrika123',
  [DELIVERY_ID]: 'delivery123',
  // 14 Karyawan Laundry Pro 88 (seragam sesuai peran demo agar mudah diubah sebelum go-live)
  [STAFF_FITRI_ID]: 'manager123',
  [STAFF_YUNI_ID]: 'manager123',
  [STAFF_SUMI_ID]: 'kasir123',
  [STAFF_FENTI_ID]: 'kasir123',
  [STAFF_RISKA_ID]: 'setrika123',
  [STAFF_YULI_ID]: 'setrika123',
  [STAFF_NISA_ID]: 'kasir123',
  [STAFF_NIKE_ID]: 'kasir123',
  [STAFF_DEDE_ID]: 'setrika123',
  [STAFF_HOTMAH_ID]: 'setrika123',
  [STAFF_MARWIYAH_ID]: 'setrika123',
  [STAFF_INDAH_ID]: 'setrika123',
  [STAFF_DEAN_ID]: 'kasir123',
  [STAFF_VIA_ID]: 'kasir123',
};

async function hashDemoPassword(password: string, salt: string): Promise<string> {
  const input = `${salt}:${password}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv-${(h >>> 0).toString(16)}`;
}

function makeBranchLogoSvg(code: string, shortName: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="80" viewBox="0 0 220 80">
    <rect width="220" height="80" rx="14" fill="#1d4ed8"/>
    <circle cx="40" cy="40" r="24" fill="#ffffff"/>
    <text x="40" y="47" text-anchor="middle" font-family="Arial,sans-serif" font-size="20" font-weight="900" fill="#1d4ed8">88</text>
    <text x="76" y="34" font-family="Arial,sans-serif" font-size="15" font-weight="800" fill="#ffffff">LAUNDRY PRO 88</text>
    <text x="76" y="54" font-family="Arial,sans-serif" font-size="11" font-weight="700" fill="#bfdbfe">CABANG ${shortName.toUpperCase()} (${code})</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makeSampleReceiptPhotoSvg(title: string, amountText: string, dateText: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="420" viewBox="0 0 320 420">
    <rect width="320" height="420" fill="#f8fafc"/>
    <rect x="24" y="20" width="272" height="380" rx="8" fill="#ffffff" stroke="#cbd5e1" stroke-width="2"/>
    <text x="160" y="64" text-anchor="middle" font-family="monospace" font-size="18" font-weight="700" fill="#0f172a">NOTA PEMBELIAN</text>
    <text x="160" y="88" text-anchor="middle" font-family="monospace" font-size="12" fill="#475569">TOKO SUPPLIER LAUNDRY</text>
    <line x1="44" y1="108" x2="276" y2="108" stroke="#94a3b8" stroke-dasharray="4 4"/>
    <text x="44" y="140" font-family="monospace" font-size="13" fill="#334155">Tgl: ${dateText}</text>
    <text x="44" y="172" font-family="monospace" font-size="13" font-weight="700" fill="#0f172a">Item:</text>
    <text x="44" y="196" font-family="monospace" font-size="13" fill="#1e293b">${title.slice(0, 28)}</text>
    <line x1="44" y1="230" x2="276" y2="230" stroke="#94a3b8" stroke-dasharray="4 4"/>
    <text x="44" y="268" font-family="monospace" font-size="15" font-weight="700" fill="#0f172a">TOTAL BAYAR</text>
    <text x="276" y="268" text-anchor="end" font-family="monospace" font-size="18" font-weight="700" fill="#dc2626">${amountText}</text>
    <rect x="86" y="314" width="148" height="40" rx="6" fill="#dcfce7" stroke="#16a34a" stroke-width="2"/>
    <text x="160" y="340" text-anchor="middle" font-family="Arial,sans-serif" font-size="16" font-weight="800" fill="#15803d">LUNAS / SAH</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function generateFiveYearHistory(): Row[] {
  const rows: Row[] = [];
  const now = new Date();
  const branchProfiles = [
    { id: BRANCH_DEFINITIONS[0].id, baseRev: 26500000, growth: 0.011, expRatio: 0.27 }, // Pekayon
    { id: BRANCH_DEFINITIONS[1].id, baseRev: 21500000, growth: 0.01, expRatio: 0.28 }, // Caman
    { id: BRANCH_DEFINITIONS[2].id, baseRev: 18500000, growth: 0.009, expRatio: 0.29 }, // Patriot
    { id: BRANCH_DEFINITIONS[3].id, baseRev: 16200000, growth: 0.012, expRatio: 0.26 }, // Setia Mekar
  ];

  // Generate past 59 months (current month is aggregated live from payment_events + expenses)
  for (let m = 59; m >= 1; m--) {
    const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const monthStart = `${yyyy}-${mm}-01`;
    const seasonal = 1 + 0.12 * Math.sin(((d.getMonth() + 1) / 12) * Math.PI * 2);

    branchProfiles.forEach((bp, idx) => {
      const progression = 1 + (60 - m) * bp.growth * 0.45;
      const noise = 0.94 + (((m * 7 + idx * 13) % 13) / 100);
      const totalRev = Math.round((bp.baseRev * progression * seasonal * noise) / 50000) * 50000;
      const cashRev = Math.round((totalRev * 0.34) / 10000) * 10000;
      const qrisRev = Math.round((totalRev * 0.31) / 10000) * 10000;
      const edcRev = Math.round((totalRev * 0.18) / 10000) * 10000;
      const transferRev = Math.max(0, totalRev - cashRev - qrisRev - edcRev);

      const totalExp = Math.round((totalRev * bp.expRatio * (0.92 + ((m + idx) % 5) * 0.03)) / 10000) * 10000;
      const expDet = Math.round((totalExp * 0.34) / 5000) * 5000;
      const expPlastic = Math.round((totalExp * 0.14) / 5000) * 5000;
      const expGas = Math.round((totalExp * 0.24) / 5000) * 5000;
      const expElec = Math.round((totalExp * 0.19) / 5000) * 5000;
      const expKasbon = Math.round((totalExp * 0.05) / 5000) * 5000;
      const expOther = Math.max(0, totalExp - expDet - expPlastic - expGas - expElec - expKasbon);
      const expCashDrawer = Math.round((totalExp * 0.42) / 5000) * 5000;
      const expOwnerTransfer = Math.max(0, totalExp - expCashDrawer);

      rows.push({
        store_id: bp.id,
        month_start: monthStart,
        cash_revenue: cashRev,
        edc_revenue: edcRev,
        qris_revenue: qrisRev,
        transfer_revenue: transferRev,
        total_revenue: totalRev,
        payment_count: Math.round(totalRev / 62000),
        exp_detergent: expDet,
        exp_plastic: expPlastic,
        exp_gas: expGas,
        exp_electricity: expElec,
        exp_kasbon: expKasbon,
        exp_other: expOther,
        exp_cash_drawer: expCashDrawer,
        exp_owner_transfer: expOwnerTransfer,
        total_expenses: totalExp,
        expense_count: 10 + (idx % 4),
        net_cash_flow: totalRev - totalExp,
      });
    });
  }
  return rows;
}

const [STORE_PKY, STORE_CMN, STORE_PTR, STORE_STM] = BRANCH_DEFINITIONS;

function normalizeStaffPhoneKey(phone: string | null | undefined): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('62')) return `0${digits.slice(2)}`;
  return digits;
}

function buildLaundryPro88StaffRoster(): Row[] {
  const baseTs = (offset: number) => nowIso(-420 + offset);
  return [
    {
      id: STAFF_FITRI_ID,
      email: 'fitri.manager@laundrypro88.id',
      full_name: 'Fitri',
      phone: '081288000021',
      role: 'staff',
      app_role: 'manager' as AppRole,
      store_id: STORE_PTR.id,
      is_active: true,
      created_at: baseTs(1),
      updated_at: baseTs(1),
    },
    {
      id: STAFF_YUNI_ID,
      email: 'yuni.manager@laundrypro88.id',
      full_name: 'Yuni',
      phone: '081288000022',
      role: 'staff',
      app_role: 'manager' as AppRole,
      store_id: STORE_PKY.id,
      is_active: true,
      created_at: baseTs(2),
      updated_at: baseTs(2),
    },
    {
      id: STAFF_SUMI_ID,
      email: 'sumi.pky@laundrypro88.id',
      full_name: 'Sumi',
      phone: '081288000023',
      role: 'staff',
      app_role: 'kasir' as AppRole,
      store_id: STORE_PKY.id,
      is_active: true,
      created_at: baseTs(3),
      updated_at: baseTs(3),
    },
    {
      id: STAFF_FENTI_ID,
      email: 'fenti.pky@laundrypro88.id',
      full_name: 'Fenti',
      phone: '081288000024',
      role: 'staff',
      app_role: 'kasir' as AppRole,
      store_id: STORE_PKY.id,
      is_active: true,
      created_at: baseTs(4),
      updated_at: baseTs(4),
    },
    {
      id: STAFF_RISKA_ID,
      email: 'riska.pky@laundrypro88.id',
      full_name: 'Riska',
      phone: '081288000025',
      role: 'staff',
      app_role: 'setrika' as AppRole,
      store_id: STORE_PKY.id,
      is_active: true,
      created_at: baseTs(5),
      updated_at: baseTs(5),
    },
    {
      id: STAFF_YULI_ID,
      email: 'yuli.pky@laundrypro88.id',
      full_name: 'Yuli',
      phone: '081288000026',
      role: 'staff',
      app_role: 'setrika' as AppRole,
      store_id: STORE_PKY.id,
      is_active: true,
      created_at: baseTs(6),
      updated_at: baseTs(6),
    },
    {
      id: STAFF_NISA_ID,
      email: 'nisa.cmn@laundrypro88.id',
      full_name: 'Nisa',
      phone: '081288000027',
      role: 'staff',
      app_role: 'kasir' as AppRole,
      store_id: STORE_CMN.id,
      is_active: true,
      created_at: baseTs(7),
      updated_at: baseTs(7),
    },
    {
      id: STAFF_NIKE_ID,
      email: 'nike.cmn@laundrypro88.id',
      full_name: 'Nike',
      phone: '081288000028',
      role: 'staff',
      app_role: 'kasir' as AppRole,
      store_id: STORE_CMN.id,
      is_active: true,
      created_at: baseTs(8),
      updated_at: baseTs(8),
    },
    {
      id: STAFF_DEDE_ID,
      email: 'dede.cmn@laundrypro88.id',
      full_name: 'Dede',
      phone: '081288000029',
      role: 'staff',
      app_role: 'setrika' as AppRole,
      store_id: STORE_CMN.id,
      is_active: true,
      created_at: baseTs(9),
      updated_at: baseTs(9),
    },
    {
      id: STAFF_HOTMAH_ID,
      email: 'hotmah.cmn@laundrypro88.id',
      full_name: 'Hotmah',
      phone: '081288000030',
      role: 'staff',
      app_role: 'setrika' as AppRole,
      store_id: STORE_CMN.id,
      is_active: true,
      created_at: baseTs(10),
      updated_at: baseTs(10),
    },
    {
      id: STAFF_MARWIYAH_ID,
      email: 'marwiyah.cmn@laundrypro88.id',
      full_name: 'Marwiyah',
      phone: '081288000031',
      role: 'staff',
      app_role: 'setrika' as AppRole,
      store_id: STORE_CMN.id,
      is_active: true,
      created_at: baseTs(11),
      updated_at: baseTs(11),
    },
    {
      id: STAFF_INDAH_ID,
      email: 'indah.ptr@laundrypro88.id',
      full_name: 'Indah',
      phone: '081288000032',
      role: 'staff',
      app_role: 'setrika' as AppRole,
      store_id: STORE_PTR.id,
      is_active: true,
      created_at: baseTs(12),
      updated_at: baseTs(12),
    },
    {
      id: STAFF_DEAN_ID,
      email: 'dean.ptr@laundrypro88.id',
      full_name: 'Dean',
      phone: '081288000033',
      role: 'staff',
      app_role: 'kasir' as AppRole,
      store_id: STORE_PTR.id,
      is_active: true,
      created_at: baseTs(13),
      updated_at: baseTs(13),
    },
    {
      id: STAFF_VIA_ID,
      email: 'via.ptr@laundrypro88.id',
      full_name: 'Via',
      phone: '081288000034',
      role: 'staff',
      app_role: 'kasir' as AppRole,
      store_id: STORE_PTR.id,
      is_active: true,
      created_at: baseTs(14),
      updated_at: baseTs(14),
    },
  ];
}

/**
 * Upsert the 14 Laundry Pro 88 employees into an existing users list without creating duplicates.
 * Matches by ID, email, normalized phone, or exact case-insensitive full_name.
 * Preserves Owner-edited store_id / is_active / app_role on already-seeded IDs while updating missing/matched entries cleanly.
 */
function upsertLaundryPro88StaffRoster(users: Row[]): { users: Row[]; changed: boolean } {
  const nextUsers = [...users];
  let changed = false;

  for (const staff of buildLaundryPro88StaffRoster()) {
    const targetPhone = normalizeStaffPhoneKey(staff.phone);
    const targetName = String(staff.full_name || '').trim().toLowerCase();
    const targetEmail = String(staff.email || '').trim().toLowerCase();

    const byIdIdx = nextUsers.findIndex((u) => u.id === staff.id);
    if (byIdIdx >= 0) {
      // Already present by deterministic ID — keep any Owner adjustments (store_id/is_active/app_role), only backfill missing phone
      if (!nextUsers[byIdIdx].phone && staff.phone) {
        nextUsers[byIdIdx] = { ...nextUsers[byIdIdx], phone: staff.phone };
        changed = true;
      }
      continue;
    }

    const dupIdx = nextUsers.findIndex((u) => {
      const uPhone = normalizeStaffPhoneKey(u.phone);
      const uName = String(u.full_name || '').trim().toLowerCase();
      const uEmail = String(u.email || '').trim().toLowerCase();
      return (
        (targetPhone && uPhone === targetPhone) ||
        (targetName && uName === targetName) ||
        (targetEmail && uEmail === targetEmail)
      );
    });

    if (dupIdx >= 0) {
      // Update existing duplicate record in-place rather than inserting a second row
      nextUsers[dupIdx] = {
        ...nextUsers[dupIdx],
        full_name: staff.full_name,
        phone: staff.phone,
        role: staff.role,
        app_role: staff.app_role,
        store_id: staff.store_id,
        updated_at: new Date().toISOString(),
      };
      changed = true;
    } else {
      nextUsers.push(staff);
      changed = true;
    }
  }

  return { users: nextUsers, changed };
}

const nowIso = (offsetHours = 0) =>
  new Date(Date.now() + offsetHours * 3600 * 1000).toISOString();

const todayAtHourIso = (hour: number, minute = 0) => {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  if (d.getTime() > Date.now()) {
    return new Date(Date.now() - 15 * 60 * 1000).toISOString();
  }
  return d.toISOString();
};

const dateStr = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 86400 * 1000);
  return d.toISOString().split('T')[0];
};

const makeUuid = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

function createStarterServicesForBranch(storeId: string, priceBump = 0) {
  const ts = nowIso(-700);
  return [
    {
      id: makeUuid(),
      store_id: storeId,
      name: 'Cuci Reguler (Kiloan)',
      description: 'Cuci bersih + pengering + setrika uap + packing (est. 2 hari)',
      category: 'wash',
      item_type: 'service',
      unit_price: 49000 + priceBump * 7,
      kilo_price: 7000 + priceBump,
      supports_unit: false,
      supports_kilo: true,
      duration_value: 2,
      duration_unit: 'days',
      is_active: true,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: makeUuid(),
      store_id: storeId,
      name: 'Cuci Ekspres 6 Jam',
      description: 'Prioritas kilat selesai dalam 6 jam',
      category: 'wash',
      item_type: 'service',
      unit_price: 20000,
      kilo_price: 13000 + priceBump,
      supports_unit: false,
      supports_kilo: true,
      duration_value: 6,
      duration_unit: 'hours',
      is_active: true,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: makeUuid(),
      store_id: storeId,
      name: 'Setrika Saja',
      description: 'Setrika uap profesional & lipat rapi',
      category: 'ironing',
      item_type: 'service',
      unit_price: 5000,
      kilo_price: 5000,
      supports_unit: true,
      supports_kilo: true,
      duration_value: 1,
      duration_unit: 'days',
      is_active: true,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: makeUuid(),
      store_id: storeId,
      name: 'Satuan - Bed Cover / Selimut',
      description: 'Cuci khusus bed cover besar / selimut tebal',
      category: 'special',
      item_type: 'service',
      unit_price: 35000,
      kilo_price: null,
      supports_unit: true,
      supports_kilo: false,
      duration_value: 3,
      duration_unit: 'days',
      is_active: true,
      created_at: ts,
      updated_at: ts,
    },
    {
      id: makeUuid(),
      store_id: storeId,
      name: 'Satuan - Jas / Kebaya / Gaun',
      description: 'Perawatan khusus pakaian formal (wet/dry clean)',
      category: 'dry',
      item_type: 'service',
      unit_price: 45000,
      kilo_price: null,
      supports_unit: true,
      supports_kilo: false,
      duration_value: 2,
      duration_unit: 'days',
      is_active: true,
      created_at: ts,
      updated_at: ts,
    },
  ];
}

function createInitialDb(): Record<string, Row[]> {
  const o1 = '40000000-0000-4000-8000-000000000001'; // PKY-041 Antrean (Cash Lunas hari ini)
  const o2 = '40000000-0000-4000-8000-000000000002'; // PKY-042 Proses Washer (QRIS Lunas hari ini - Ibu Sari • 4821)
  const o3 = '40000000-0000-4000-8000-000000000003'; // PKY-043 Keranjang Bersih Siap Setrika (DP Cash hari ini - Ibu Sari • 9934)
  const o4 = '40000000-0000-4000-8000-000000000004'; // PKY-044 Proses Setrika (EDC Lunas hari ini)
  const o5 = '40000000-0000-4000-8000-000000000005'; // PKY-045 Selesai Di Rak - DP Belum Lunas (siap diambil / delivery)
  const o6 = '40000000-0000-4000-8000-000000000006'; // PKY-046 Tertahan Selisih Potong (Washer 14 vs Dryer 13)
  const o7 = '40000000-0000-4000-8000-000000000007'; // PKY-047 Selesai Di Rak (> 4 hari mengendap + Lunas)
  const o8 = '40000000-0000-4000-8000-000000000008'; // PKY-048 Belum Bayar hari ini (Piutang, tdk masuk pendapatan!) + Pending Revisi
  const o9 = '40000000-0000-4000-8000-000000000009'; // PKY-049 Sedang Diantar (Delivery) - Belum Bayar Rp 42.000
  const o10 = '40000000-0000-4000-8000-000000000010'; // PKY-038 Order KEMARIN, dilunasi HARI INI via Transfer!
  const o11 = '40000000-0000-4000-8000-000000000011'; // CMN-015 Overdue (Transfer Lunas hari ini)
  const o12 = '40000000-0000-4000-8000-000000000012'; // CMN-016 Menunggu Approval Batal
  const o13 = '40000000-0000-4000-8000-000000000013'; // PTR-008 Mengendap > 5 hari + Belum Bayar
  const o14 = '40000000-0000-4000-8000-000000000014'; // STM-021 Tertahan Selisih Setrika + Overdue
  const o15 = '40000000-0000-4000-8000-000000000015'; // PKY-050 Siap Setrika (Paket 7 kg, qty=1 -> wajib terhitung 7 kg!)
  const o16 = '40000000-0000-4000-8000-000000000016'; // PKY-051 Siap Setrika (Campuran: Paket 4 kg qty=1 + 1 Bed Cover + 1 Jas)
  const o17 = '40000000-0000-4000-8000-000000000017'; // CMN-017 Siap Setrika Caman (Paket 4 kg qty=1)

  return {
    users: [
      {
        id: OWNER_ID,
        email: 'owner@laundrypro88.id',
        full_name: 'Pak Hendra (Owner)',
        phone: '081288000001',
        role: 'laundry_owner',
        app_role: 'owner' as AppRole,
        store_id: null,
        is_active: true,
        created_at: nowIso(-720),
        updated_at: nowIso(-720),
      },
      {
        id: MANAGER_ID,
        email: 'manager.pky@laundrypro88.id',
        full_name: 'Ibu Rina (Manager PKY)',
        phone: '081288000002',
        role: 'staff',
        app_role: 'manager' as AppRole,
        store_id: STORE_PKY.id,
        is_active: true,
        created_at: nowIso(-700),
        updated_at: nowIso(-700),
      },
      {
        id: MANAGER_CMN_ID,
        email: 'manager.cmn@laundrypro88.id',
        full_name: 'Pak Rudi (Manager CMN)',
        phone: '081288000006',
        role: 'staff',
        app_role: 'manager' as AppRole,
        store_id: STORE_CMN.id,
        is_active: true,
        created_at: nowIso(-650),
        updated_at: nowIso(-650),
      },
      {
        id: KASIR_ID,
        email: 'kasir@laundrypro88.id',
        full_name: 'Siti Rahma',
        phone: '081288000003',
        role: 'staff',
        app_role: 'kasir' as AppRole,
        store_id: STORE_PKY.id,
        is_active: true,
        created_at: nowIso(-500),
        updated_at: nowIso(-500),
      },
      {
        id: KASIR_CMN_ID,
        email: 'kasir.cmn@laundrypro88.id',
        full_name: 'Andi Pratama',
        phone: '081288000007',
        role: 'staff',
        app_role: 'kasir' as AppRole,
        store_id: STORE_CMN.id,
        is_active: true,
        created_at: nowIso(-495),
        updated_at: nowIso(-495),
      },
      {
        id: KASIR_PTR_ID,
        email: 'kasir.ptr@laundrypro88.id',
        full_name: 'Dewi Anggraini',
        phone: '081288000008',
        role: 'staff',
        app_role: 'kasir' as AppRole,
        store_id: STORE_PTR.id,
        is_active: true,
        created_at: nowIso(-490),
        updated_at: nowIso(-490),
      },
      {
        id: KASIR_STM_ID,
        email: 'kasir.stm@laundrypro88.id',
        full_name: 'Rizal Fauzi',
        phone: '081288000009',
        role: 'staff',
        app_role: 'kasir' as AppRole,
        store_id: STORE_STM.id,
        is_active: true,
        created_at: nowIso(-485),
        updated_at: nowIso(-485),
      },
      {
        id: SETRIKA_ID,
        email: 'setrika@laundrypro88.id',
        full_name: 'Yanti Wulandari',
        phone: '081288000004',
        role: 'staff',
        app_role: 'setrika' as AppRole,
        store_id: STORE_PKY.id,
        is_active: true,
        created_at: nowIso(-480),
        updated_at: nowIso(-480),
      },
      {
        id: SETRIKA_PKY2_ID,
        email: 'setrika2.pky@laundrypro88.id',
        full_name: 'Rina Susanti',
        phone: '081288000010',
        role: 'staff',
        app_role: 'setrika' as AppRole,
        store_id: STORE_PKY.id,
        is_active: true,
        created_at: nowIso(-475),
        updated_at: nowIso(-475),
      },
      {
        id: SETRIKA_CMN_ID,
        email: 'setrika.cmn@laundrypro88.id',
        full_name: 'Sari Wahyuni',
        phone: '081288000011',
        role: 'staff',
        app_role: 'setrika' as AppRole,
        store_id: STORE_CMN.id,
        is_active: true,
        created_at: nowIso(-470),
        updated_at: nowIso(-470),
      },
      {
        id: SETRIKA_PTR_ID,
        email: 'setrika.ptr@laundrypro88.id',
        full_name: 'Lina Marlina',
        phone: '081288000012',
        role: 'staff',
        app_role: 'setrika' as AppRole,
        store_id: STORE_PTR.id,
        is_active: true,
        created_at: nowIso(-465),
        updated_at: nowIso(-465),
      },
      {
        id: SETRIKA_STM_ID,
        email: 'setrika.stm@laundrypro88.id',
        full_name: 'Wati Lestari',
        phone: '081288000013',
        role: 'staff',
        app_role: 'setrika' as AppRole,
        store_id: STORE_STM.id,
        is_active: true,
        created_at: nowIso(-460),
        updated_at: nowIso(-460),
      },
      {
        id: DELIVERY_ID,
        email: 'delivery@laundrypro88.id',
        full_name: 'Dedi Kurniawan',
        phone: '081288000005',
        role: 'staff',
        app_role: 'delivery' as AppRole,
        store_id: STORE_PKY.id,
        is_active: true,
        created_at: nowIso(-450),
        updated_at: nowIso(-450),
      },
      ...buildLaundryPro88StaffRoster(),
    ],
    stores: BRANCH_DEFINITIONS.map((b, idx) => ({
      id: b.id,
      branch_code: b.code,
      name: b.name,
      description: `Cabang ${b.shortName} (${b.code})`,
      address: b.address,
      phone: b.phone,
      email: `${b.code.toLowerCase()}@laundrypro88.id`,
      logo_url: makeBranchLogoSvg(b.code, b.shortName),
      receipt_terms: DEFAULT_RECEIPT_TERMS,
      owner_whatsapp: '081288000001',
      owner_id: OWNER_ID,
      is_active: true,
      enable_qr: true,
      enable_points: true,
      enable_offline_mode: idx === 0,
      wa_use_store_number: false,
      wa_sender_id: null,
      wa_sender_last_verified: null,
      created_at: nowIso(-720 + idx * 10),
      updated_at: nowIso(-5),
    })),
    services: [
      ...createStarterServicesForBranch(STORE_PKY.id, 0),
      {
        id: makeUuid(),
        store_id: STORE_PKY.id,
        name: 'Cuci Sepatu Premium (Deep Clean)',
        description: 'Layanan khusus cabang Pekayon — cuci bersih sepatu kanvas, suede & kulit',
        category: 'special',
        item_type: 'service',
        unit_price: 40000,
        kilo_price: null,
        supports_unit: true,
        supports_kilo: false,
        duration_value: 2,
        duration_unit: 'days',
        is_active: true,
        created_at: nowIso(-700),
        updated_at: nowIso(-700),
      },
      ...createStarterServicesForBranch(STORE_CMN.id, 500),
      {
        id: makeUuid(),
        store_id: STORE_CMN.id,
        name: 'Laundry Karpet & Gorden (Caman)',
        description: 'Layanan khusus cabang Caman — cuci karpet tebal & gorden per meter/pcs',
        category: 'special',
        item_type: 'service',
        unit_price: 25000,
        kilo_price: null,
        supports_unit: true,
        supports_kilo: false,
        duration_value: 3,
        duration_unit: 'days',
        is_active: true,
        created_at: nowIso(-700),
        updated_at: nowIso(-700),
      },
      ...createStarterServicesForBranch(STORE_PTR.id, 0),
      {
        id: makeUuid(),
        store_id: STORE_PTR.id,
        name: 'Cuci Helm & Jaket Kulit (Patriot)',
        description: 'Layanan khusus cabang Patriot — sanitasi busa helm & perawatan jaket',
        category: 'dry',
        item_type: 'service',
        unit_price: 35000,
        kilo_price: null,
        supports_unit: true,
        supports_kilo: false,
        duration_value: 2,
        duration_unit: 'days',
        is_active: true,
        created_at: nowIso(-700),
        updated_at: nowIso(-700),
      },
      ...createStarterServicesForBranch(STORE_STM.id, 0),
      {
        id: makeUuid(),
        store_id: STORE_STM.id,
        name: 'Paket Cuci Setrika 4 kg Hemat (STM)',
        description: 'Layanan khusus cabang Setia Mekar — paket ekonomis 4 kg selesai 2 hari',
        category: 'wash',
        item_type: 'service',
        unit_price: 28000,
        kilo_price: null,
        supports_unit: true,
        supports_kilo: false,
        duration_value: 2,
        duration_unit: 'days',
        is_active: true,
        created_at: nowIso(-700),
        updated_at: nowIso(-700),
      },
    ],
    customers: [
      {
        id: '50000000-0000-4000-8000-000000000001',
        store_id: STORE_PKY.id,
        name: 'Ibu Sari',
        phone: '081211114821',
        email: 'sari.galaxy@contoh.id',
        address: 'Perum Taman Galaxy Blok B2 No. 14, Pekayon',
        created_at: nowIso(-240),
        updated_at: nowIso(-10),
      },
      {
        id: '50000000-0000-4000-8000-000000000002',
        store_id: STORE_PKY.id,
        name: 'Ibu Sari',
        phone: '081399999934',
        email: 'sari.pekayon@contoh.id',
        address: 'Jl. Pulo Ribung No. 5, Pekayon Jaya',
        created_at: nowIso(-200),
        updated_at: nowIso(-8),
      },
      {
        id: '50000000-0000-4000-8000-000000000003',
        store_id: STORE_PKY.id,
        name: 'Pak Rizky Hidayat',
        phone: '081322223333',
        email: 'rizky@contoh.id',
        address: 'Jl. Raya Pekayon Gg. Mawar No. 9',
        created_at: nowIso(-180),
        updated_at: nowIso(-5),
      },
      {
        id: '50000000-0000-4000-8000-000000000004',
        store_id: STORE_PKY.id,
        name: 'Nadia Putri',
        phone: '085633334444',
        email: null,
        address: 'Apartemen Grand Kamala Lagoon Tower E Lt. 12',
        created_at: nowIso(-96),
        updated_at: nowIso(-2),
      },
      {
        id: '50000000-0000-4000-8000-000000000005',
        store_id: STORE_CMN.id,
        name: 'Pak Bambang Wijaya',
        phone: '081844445555',
        email: 'bambang@contoh.id',
        address: 'Komplek Jatibening Estate Blok C4 No. 11',
        created_at: nowIso(-160),
        updated_at: nowIso(-3),
      },
      {
        id: '50000000-0000-4000-8000-000000000008',
        store_id: STORE_CMN.id,
        name: 'Ibu Lestari Caman',
        phone: '081277771122',
        email: null,
        address: 'Jl. Caman Raya Gg. Melati No. 18, Jatibening',
        created_at: nowIso(-120),
        updated_at: nowIso(-4),
      },
      {
        id: '50000000-0000-4000-8000-000000000006',
        store_id: STORE_PTR.id,
        name: 'Ibu Ratna Dewi',
        phone: '081755556666',
        email: 'ratna@contoh.id',
        address: 'Jl. Patriot Dalam No. 22, Bekasi Barat',
        created_at: nowIso(-150),
        updated_at: nowIso(-4),
      },
      {
        id: '50000000-0000-4000-8000-000000000009',
        store_id: STORE_PTR.id,
        name: 'Pak Agus Patriot',
        phone: '081588882233',
        email: null,
        address: 'Perum Jakasampurna Blok A3 No. 7, Bekasi Barat',
        created_at: nowIso(-110),
        updated_at: nowIso(-3),
      },
      {
        id: '50000000-0000-4000-8000-000000000007',
        store_id: STORE_STM.id,
        name: 'Mas Fajar Nugroho',
        phone: '081966667777',
        email: 'fajar@contoh.id',
        address: 'Perum Puri Cendana Blok D8 No. 3, Setia Mekar',
        created_at: nowIso(-140),
        updated_at: nowIso(-2),
      },
      {
        id: '50000000-0000-4000-8000-000000000010',
        store_id: STORE_STM.id,
        name: 'Ibu Yuni Setia Mekar',
        phone: '081366664455',
        email: null,
        address: 'Perum Kompas Indah Blok C2 No. 19, Tambun Selatan',
        created_at: nowIso(-95),
        updated_at: nowIso(-1),
      },
    ],
    orders: [
      {
        id: o1,
        order_code: 'PKY-041',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000003',
        customer_name: 'Pak Rizky Hidayat',
        customer_phone: '081322223333',
        customer_address: 'Jl. Raya Pekayon Gg. Mawar No. 9',
        subtotal: 49000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 49000,
        execution_status: 'in_queue',
        payment_status: 'completed',
        payment_method: 'cash',
        payment_amount: 49000,
        cash_received: 50000,
        perfume: 'Sakura Blossom',
        initial_condition_notes: 'Pakaian Putih Dipisah',
        washer_pcs: null,
        dryer_pcs: null,
        ironing_pcs: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: false,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: null,
        order_date: todayAtHourIso(8, 20),
        estimated_completion: nowIso(46),
        created_at: todayAtHourIso(8, 20),
        updated_at: todayAtHourIso(8, 20),
      },
      {
        id: o2,
        order_code: 'PKY-042',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000001',
        customer_name: 'Ibu Sari',
        customer_phone: '081211114821',
        customer_address: 'Perum Taman Galaxy Blok B2 No. 14, Pekayon',
        subtotal: 65000,
        tax_amount: 0,
        discount_type: 'percent',
        discount_value: 10,
        discount_amount: 6500,
        total_amount: 58500,
        execution_status: 'washer',
        payment_status: 'completed',
        payment_method: 'qris',
        payment_amount: 58500,
        cash_received: null,
        perfume: 'Ocean Fresh',
        initial_condition_notes: 'Ada Noda Membandel di kerah kemeja putih',
        washer_pcs: 12,
        dryer_pcs: null,
        ironing_pcs: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: false,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: null,
        order_date: todayAtHourIso(9, 10),
        estimated_completion: nowIso(4), // Mendekati deadline!
        created_at: todayAtHourIso(9, 10),
        updated_at: todayAtHourIso(9, 25),
      },
      {
        id: o3,
        order_code: 'PKY-043',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000002',
        customer_name: 'Ibu Sari',
        customer_phone: '081399999934',
        customer_address: 'Jl. Pulo Ribung No. 5, Pekayon Jaya',
        subtotal: 70000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 5000,
        discount_amount: 5000,
        total_amount: 65000,
        execution_status: 'dryer_done',
        payment_status: 'down_payment',
        payment_method: 'cash',
        payment_amount: 30000,
        cash_received: 50000,
        perfume: 'Lavender Calming',
        initial_condition_notes: 'Rawan Luntur (kaos merah)',
        washer_pcs: 16,
        dryer_pcs: 16,
        ironing_pcs: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: true,
        revision_request: null,
        order_date: todayAtHourIso(8, 45),
        estimated_completion: nowIso(20),
        created_at: todayAtHourIso(8, 45),
        updated_at: todayAtHourIso(10, 10),
      },
      {
        id: o4,
        order_code: 'PKY-044',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000004',
        customer_name: 'Nadia Putri',
        customer_phone: '085633334444',
        customer_address: 'Apartemen Grand Kamala Lagoon Tower E Lt. 12',
        subtotal: 80000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 80000,
        execution_status: 'ironing',
        payment_status: 'completed',
        payment_method: 'edc',
        payment_amount: 80000,
        cash_received: null,
        perfume: 'Downy Mystique',
        initial_condition_notes: 'Kancing/Resleting Longgar pada jaket jeans',
        washer_pcs: 10,
        dryer_pcs: 10,
        ironing_pcs: null,
        ironing_staff_id: SETRIKA_ID,
        ironing_staff_name: 'Yanti Wulandari',
        ironing_started_at: nowIso(-0.5),
        ironing_completed_at: null,
        ironing_snapshot_kg: null,
        ironing_snapshot_pcs: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: true,
        revision_request: null,
        order_date: todayAtHourIso(9, 30),
        estimated_completion: nowIso(3),
        created_at: todayAtHourIso(9, 30),
        updated_at: todayAtHourIso(10, 30),
      },
      {
        id: o5,
        order_code: 'PKY-045',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000001',
        customer_name: 'Ibu Sari',
        customer_phone: '081211114821',
        customer_address: 'Perum Taman Galaxy Blok B2 No. 14, Pekayon',
        subtotal: 56000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 56000,
        execution_status: 'ready_for_pickup',
        payment_status: 'down_payment',
        payment_method: 'transfer',
        payment_amount: 20000,
        cash_received: null,
        perfume: 'Snappy Clean',
        initial_condition_notes: null,
        washer_pcs: 15,
        dryer_pcs: 15,
        ironing_pcs: 15,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: true,
        wa_ready_sent: false,
        rack_location: 'Rak Bawah A2',
        rack_stored_at: nowIso(-6),
        is_delivery: true,
        revision_request: null,
        order_date: nowIso(-26),
        estimated_completion: nowIso(4),
        created_at: nowIso(-26),
        updated_at: nowIso(-6),
      },
      {
        id: o6,
        order_code: 'PKY-046',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000002',
        customer_name: 'Ibu Sari',
        customer_phone: '081399999934',
        customer_address: 'Jl. Pulo Ribung No. 5, Pekayon Jaya',
        subtotal: 42000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 42000,
        execution_status: 'held_mismatch',
        payment_status: 'completed',
        payment_method: 'transfer',
        payment_amount: 42000,
        cash_received: null,
        perfume: 'Sakura Blossom',
        initial_condition_notes: 'Kaos kaki anak 2 pasang',
        washer_pcs: 14,
        dryer_pcs: 13,
        ironing_pcs: null,
        mismatch_stage: 'dryer',
        mismatch_note:
          'Selisih 1 pcs saat keluar Dryer (Washer: 14 pcs vs Dryer: 13 pcs). Cek ulang drum mesin!',
        wa_washed_sent: true,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: null,
        order_date: nowIso(-26),
        estimated_completion: nowIso(18),
        created_at: nowIso(-26),
        updated_at: nowIso(-1),
      },
      {
        id: o7,
        order_code: 'PKY-047',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000004',
        customer_name: 'Nadia Putri',
        customer_phone: '085633334444',
        customer_address: 'Apartemen Grand Kamala Lagoon Tower E Lt. 12',
        subtotal: 35000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 35000,
        execution_status: 'ready_for_pickup',
        payment_status: 'completed',
        payment_method: 'qris',
        payment_amount: 35000,
        cash_received: null,
        perfume: 'Ocean Fresh',
        initial_condition_notes: null,
        washer_pcs: 1,
        dryer_pcs: 1,
        ironing_pcs: 1,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: true,
        wa_ready_sent: true,
        rack_location: 'Rak Bawah B1',
        rack_stored_at: nowIso(-108), // 4.5 hari mengendap!
        is_delivery: false,
        revision_request: null,
        order_date: nowIso(-144),
        estimated_completion: nowIso(-100),
        created_at: nowIso(-144),
        updated_at: nowIso(-108),
      },
      {
        id: o8,
        order_code: 'PKY-048',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000003',
        customer_name: 'Pak Rizky Hidayat',
        customer_phone: '081322223333',
        customer_address: 'Jl. Raya Pekayon Gg. Mawar No. 9',
        subtotal: 70000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 70000,
        execution_status: 'in_queue',
        payment_status: 'pending', // BELUM BAYAR -> Piutang, tdk menambah Pendapatan Hari Ini!
        payment_method: null,
        payment_amount: 0,
        cash_received: null,
        perfume: 'Sakura Blossom',
        initial_condition_notes: 'Salah timbang awal (tercatat 10 kg seharusnya 7 kg)',
        washer_pcs: null,
        dryer_pcs: null,
        ironing_pcs: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: false,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: {
          type: 'weight_revision',
          reason: 'Timbangan awal salah baca 10 kg, setelah ditimbang ulang 7 kg (Rp 49.000).',
          proposed_weight_kg: 7,
          proposed_total: 49000,
          requested_by: 'Siti Rahma (Kasir PKY)',
          requested_at: todayAtHourIso(10, 5),
          status: 'pending',
        },
        order_date: todayAtHourIso(9, 50),
        estimated_completion: nowIso(46),
        created_at: todayAtHourIso(9, 50),
        updated_at: todayAtHourIso(10, 5),
      },
      {
        id: o9,
        order_code: 'PKY-049',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000004',
        customer_name: 'Nadia Putri',
        customer_phone: '085633334444',
        customer_address: 'Apartemen Grand Kamala Lagoon Tower E Lt. 12',
        subtotal: 42000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 42000,
        execution_status: 'out_for_delivery',
        payment_status: 'pending',
        payment_method: null,
        payment_amount: 0,
        cash_received: null,
        perfume: 'Sakura Blossom',
        initial_condition_notes: 'Antar ke lobi Tower E',
        washer_pcs: 9,
        dryer_pcs: 9,
        ironing_pcs: 9,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: true,
        wa_ready_sent: true,
        rack_location: 'Rak Bawah A1',
        rack_stored_at: nowIso(-10),
        is_delivery: true,
        delivery_assigned_to: 'Dedi Kurniawan',
        revision_request: null,
        order_date: nowIso(-30),
        estimated_completion: nowIso(2),
        created_at: nowIso(-30),
        updated_at: nowIso(-1),
      },
      {
        id: o10,
        order_code: 'PKY-038',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000003',
        customer_name: 'Pak Rizky Hidayat',
        customer_phone: '081322223333',
        customer_address: 'Jl. Raya Pekayon Gg. Mawar No. 9',
        subtotal: 50000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 50000,
        execution_status: 'completed',
        payment_status: 'completed',
        payment_method: 'transfer',
        payment_amount: 50000,
        cash_received: null,
        perfume: 'Ocean Fresh',
        initial_condition_notes: null,
        washer_pcs: 11,
        dryer_pcs: 11,
        ironing_pcs: 11,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: true,
        wa_ready_sent: true,
        rack_location: 'Rak Bawah A3',
        rack_stored_at: nowIso(-16),
        is_delivery: false,
        revision_request: null,
        order_date: nowIso(-32), // Order KEMARIN, pelunasan HARI INI!
        estimated_completion: nowIso(-8),
        created_at: nowIso(-32),
        updated_at: todayAtHourIso(10, 15),
      },
      // Cabang Caman (CMN)
      {
        id: o11,
        order_code: 'CMN-015',
        branch_code: 'CMN',
        store_id: STORE_CMN.id,
        customer_id: '50000000-0000-4000-8000-000000000005',
        customer_name: 'Pak Bambang Wijaya',
        customer_phone: '081844445555',
        customer_address: 'Komplek Jatibening Estate Blok C4 No. 11',
        subtotal: 90000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 90000,
        execution_status: 'ironing',
        payment_status: 'completed',
        payment_method: 'transfer',
        payment_amount: 90000,
        cash_received: null,
        perfume: 'Lavender Calming',
        initial_condition_notes: 'Jas kantor warna navy',
        washer_pcs: 4,
        dryer_pcs: 4,
        ironing_pcs: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: true,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: null,
        order_date: todayAtHourIso(8, 15),
        estimated_completion: nowIso(-3), // OVERDUE!
        created_at: todayAtHourIso(8, 15),
        updated_at: todayAtHourIso(9, 45),
      },
      {
        id: o12,
        order_code: 'CMN-016',
        branch_code: 'CMN',
        store_id: STORE_CMN.id,
        customer_id: '50000000-0000-4000-8000-000000000005',
        customer_name: 'Pak Bambang Wijaya',
        customer_phone: '081844445555',
        customer_address: 'Komplek Jatibening Estate Blok C4 No. 11',
        subtotal: 52500,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 52500,
        execution_status: 'in_queue',
        payment_status: 'pending',
        payment_method: null,
        payment_amount: 0,
        cash_received: null,
        perfume: 'Ocean Fresh',
        initial_condition_notes: null,
        washer_pcs: null,
        dryer_pcs: null,
        ironing_pcs: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: false,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: {
          type: 'cancel',
          reason: 'Pelanggan membatalkan order karena lupa mengambil kunci di saku celana.',
          requested_by: 'Kasir Caman',
          requested_at: todayAtHourIso(10, 0),
          status: 'pending',
        },
        order_date: todayAtHourIso(9, 30),
        estimated_completion: nowIso(47),
        created_at: todayAtHourIso(9, 30),
        updated_at: todayAtHourIso(10, 0),
      },
      // Cabang Patriot (PTR)
      {
        id: o13,
        order_code: 'PTR-008',
        branch_code: 'PTR',
        store_id: STORE_PTR.id,
        customer_id: '50000000-0000-4000-8000-000000000006',
        customer_name: 'Ibu Ratna Dewi',
        customer_phone: '081755556666',
        customer_address: 'Jl. Patriot Dalam No. 22, Bekasi Barat',
        subtotal: 49000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 49000,
        execution_status: 'ready_for_pickup',
        payment_status: 'pending',
        payment_method: null,
        payment_amount: 0,
        cash_received: null,
        perfume: 'Sakura Blossom',
        initial_condition_notes: null,
        washer_pcs: 18,
        dryer_pcs: 18,
        ironing_pcs: 18,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: true,
        wa_ready_sent: true,
        rack_location: 'Rak Bawah C2',
        rack_stored_at: nowIso(-132), // 5.5 hari mengendap!
        is_delivery: true,
        revision_request: null,
        order_date: nowIso(-168),
        estimated_completion: nowIso(-120),
        created_at: nowIso(-168),
        updated_at: nowIso(-132),
      },
      // Cabang Setia Mekar (STM)
      {
        id: o14,
        order_code: 'STM-021',
        branch_code: 'STM',
        store_id: STORE_STM.id,
        customer_id: '50000000-0000-4000-8000-000000000007',
        customer_name: 'Mas Fajar Nugroho',
        customer_phone: '081966667777',
        customer_address: 'Perum Puri Cendana Blok D8 No. 3, Setia Mekar',
        subtotal: 78000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 78000,
        execution_status: 'held_mismatch',
        payment_status: 'completed',
        payment_method: 'edc',
        payment_amount: 78000,
        cash_received: null,
        perfume: 'Snappy Clean',
        initial_condition_notes: 'Kemeja kerja 6 pcs',
        washer_pcs: 10,
        dryer_pcs: 10,
        ironing_pcs: 9,
        mismatch_stage: 'ironing',
        mismatch_note: 'Selisih 1 pcs saat selesai Setrika (Dryer: 10 pcs vs Setrika: 9 pcs).',
        wa_washed_sent: true,
        wa_ironing_sent: true,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: null,
        order_date: todayAtHourIso(8, 10),
        estimated_completion: nowIso(-1), // OVERDUE!
        created_at: todayAtHourIso(8, 10),
        updated_at: todayAtHourIso(10, 0),
      },
      // Sampel khusus uji coba Penyetrika: Paket 7 kg (qty=1) & Order Campuran (Paket 4 kg + Satuan)
      {
        id: o15,
        order_code: 'PKY-050',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000001',
        customer_name: 'Ibu Sari',
        customer_phone: '081211114821',
        customer_address: 'Perum Taman Galaxy Blok B2 No. 14, Pekayon',
        subtotal: 49000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 49000,
        execution_status: 'dryer_done',
        payment_status: 'completed',
        payment_method: 'cash',
        payment_amount: 49000,
        cash_received: 50000,
        perfume: 'Sakura Blossom',
        initial_condition_notes: 'Kemeja putih 3 pcs harap disetrika rapi',
        washer_pcs: 19,
        dryer_pcs: 19,
        ironing_pcs: null,
        ironing_staff_id: null,
        ironing_staff_name: null,
        ironing_started_at: null,
        ironing_completed_at: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: null,
        order_date: nowIso(-26),
        estimated_completion: nowIso(5),
        created_at: nowIso(-26),
        updated_at: nowIso(-2),
      },
      {
        id: o16,
        order_code: 'PKY-051',
        branch_code: 'PKY',
        store_id: STORE_PKY.id,
        customer_id: '50000000-0000-4000-8000-000000000003',
        customer_name: 'Pak Rizky Hidayat',
        customer_phone: '081322223333',
        customer_address: 'Jl. Raya Pekayon Gg. Mawar No. 9',
        subtotal: 110000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 110000,
        execution_status: 'dryer_done',
        payment_status: 'completed',
        payment_method: 'qris',
        payment_amount: 110000,
        cash_received: null,
        perfume: 'Ocean Fresh',
        initial_condition_notes: 'Jas hitam jangan disetrika terlalu panas',
        washer_pcs: 14,
        dryer_pcs: 14,
        ironing_pcs: null,
        ironing_staff_id: null,
        ironing_staff_name: null,
        ironing_started_at: null,
        ironing_completed_at: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: null,
        order_date: nowIso(-27),
        estimated_completion: nowIso(8),
        created_at: nowIso(-27),
        updated_at: nowIso(-1.5),
      },
      {
        id: o17,
        order_code: 'CMN-017',
        branch_code: 'CMN',
        store_id: STORE_CMN.id,
        customer_id: '50000000-0000-4000-8000-000000000005',
        customer_name: 'Pak Bambang Wijaya',
        customer_phone: '081844445555',
        customer_address: 'Komplek Jatibening Estate Blok C4 No. 11',
        subtotal: 32000,
        tax_amount: 0,
        discount_type: 'fixed',
        discount_value: 0,
        discount_amount: 0,
        total_amount: 32000,
        execution_status: 'dryer_done',
        payment_status: 'completed',
        payment_method: 'transfer',
        payment_amount: 32000,
        cash_received: null,
        perfume: 'Lavender Calming',
        initial_condition_notes: null,
        washer_pcs: 11,
        dryer_pcs: 11,
        ironing_pcs: null,
        ironing_staff_id: null,
        ironing_staff_name: null,
        ironing_started_at: null,
        ironing_completed_at: null,
        mismatch_stage: null,
        mismatch_note: null,
        wa_washed_sent: true,
        wa_ironing_sent: false,
        wa_ready_sent: false,
        rack_location: null,
        rack_stored_at: null,
        is_delivery: false,
        revision_request: null,
        order_date: nowIso(-25),
        estimated_completion: nowIso(6),
        created_at: nowIso(-25),
        updated_at: nowIso(-1),
      },
    ],
    order_items: [
      { id: makeUuid(), order_id: o1, store_id: STORE_PKY.id, service_name: 'Cuci Reguler (Kiloan)', service_price: 7000, quantity: 7, weight_kg: 7, line_total: 49000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: todayAtHourIso(8, 20) },
      { id: makeUuid(), order_id: o2, store_id: STORE_PKY.id, service_name: 'Cuci Ekspres 6 Jam', service_price: 13000, quantity: 5, weight_kg: 5, line_total: 65000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: todayAtHourIso(9, 10) },
      { id: makeUuid(), order_id: o3, store_id: STORE_PKY.id, service_name: 'Cuci Reguler (Kiloan)', service_price: 7000, quantity: 10, weight_kg: 10, line_total: 70000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: todayAtHourIso(8, 45) },
      { id: makeUuid(), order_id: o4, store_id: STORE_PKY.id, service_name: 'Satuan - Bed Cover / Selimut', service_price: 35000, quantity: 1, weight_kg: null, line_total: 35000, service_type: 'unit', category: 'special', item_type: 'service', created_at: todayAtHourIso(9, 30) },
      { id: makeUuid(), order_id: o4, store_id: STORE_PKY.id, service_name: 'Satuan - Jas / Kebaya / Gaun', service_price: 45000, quantity: 1, weight_kg: null, line_total: 45000, service_type: 'unit', category: 'dry', item_type: 'service', created_at: todayAtHourIso(9, 30) },
      { id: makeUuid(), order_id: o5, store_id: STORE_PKY.id, service_name: 'Cuci Reguler (Kiloan)', service_price: 7000, quantity: 8, weight_kg: 8, line_total: 56000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: nowIso(-26) },
      { id: makeUuid(), order_id: o6, store_id: STORE_PKY.id, service_name: 'Cuci Reguler (Kiloan)', service_price: 7000, quantity: 6, weight_kg: 6, line_total: 42000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: nowIso(-5) },
      { id: makeUuid(), order_id: o7, store_id: STORE_PKY.id, service_name: 'Satuan - Bed Cover / Selimut', service_price: 35000, quantity: 1, weight_kg: null, line_total: 35000, service_type: 'unit', category: 'special', item_type: 'service', created_at: nowIso(-144) },
      { id: makeUuid(), order_id: o8, store_id: STORE_PKY.id, service_name: 'Cuci Reguler (Kiloan)', service_price: 7000, quantity: 10, weight_kg: 10, line_total: 70000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: todayAtHourIso(9, 50) },
      { id: makeUuid(), order_id: o9, store_id: STORE_PKY.id, service_name: 'Cuci Reguler (Kiloan)', service_price: 7000, quantity: 6, weight_kg: 6, line_total: 42000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: nowIso(-30) },
      { id: makeUuid(), order_id: o10, store_id: STORE_PKY.id, service_name: 'Setrika Saja', service_price: 5000, quantity: 10, weight_kg: 10, line_total: 50000, service_type: 'kilo', category: 'ironing', item_type: 'service', created_at: nowIso(-32) },
      { id: makeUuid(), order_id: o11, store_id: STORE_CMN.id, service_name: 'Satuan - Jas / Kebaya / Gaun', service_price: 45000, quantity: 2, weight_kg: null, line_total: 90000, service_type: 'unit', category: 'dry', item_type: 'service', created_at: todayAtHourIso(8, 15) },
      { id: makeUuid(), order_id: o12, store_id: STORE_CMN.id, service_name: 'Cuci Reguler (Kiloan)', service_price: 7500, quantity: 7, weight_kg: 7, line_total: 52500, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: todayAtHourIso(9, 30) },
      { id: makeUuid(), order_id: o13, store_id: STORE_PTR.id, service_name: 'Cuci Reguler (Kiloan)', service_price: 7000, quantity: 7, weight_kg: 7, line_total: 49000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: nowIso(-168) },
      { id: makeUuid(), order_id: o14, store_id: STORE_STM.id, service_name: 'Cuci Ekspres 6 Jam', service_price: 13000, quantity: 6, weight_kg: 6, line_total: 78000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: todayAtHourIso(8, 10) },
      // PKY-050 (Uji 1 — Order Campuran): 2x Paket 7 kg + 1x Paket 4 kg + 3 pcs Satuan -> 4kg:1, 7kg:2, Satuan:3, Est:18 kg
      { id: makeUuid(), order_id: o15, store_id: STORE_PKY.id, service_name: 'Paket Cuci Setrika 7 kg', service_price: 49000, quantity: 2, weight_kg: null, line_total: 98000, service_type: 'unit', category: 'wash', item_type: 'service', created_at: nowIso(-26) },
      { id: makeUuid(), order_id: o15, store_id: STORE_PKY.id, service_name: 'Paket Cuci Setrika 4 kg', service_price: 30000, quantity: 1, weight_kg: null, line_total: 30000, service_type: 'unit', category: 'wash', item_type: 'service', created_at: nowIso(-26) },
      { id: makeUuid(), order_id: o15, store_id: STORE_PKY.id, service_name: 'Satuan - Bed Cover / Selimut', service_price: 35000, quantity: 2, weight_kg: null, line_total: 70000, service_type: 'unit', category: 'special', item_type: 'service', created_at: nowIso(-26) },
      { id: makeUuid(), order_id: o15, store_id: STORE_PKY.id, service_name: 'Satuan - Jas / Kebaya / Gaun', service_price: 45000, quantity: 1, weight_kg: null, line_total: 45000, service_type: 'unit', category: 'dry', item_type: 'service', created_at: nowIso(-26) },
      // PKY-051 (Uji 2 — Order Tunggal): 1x Paket 4 kg saja -> 4kg:1, 7kg:0, Satuan:0, Est:4 kg
      { id: makeUuid(), order_id: o16, store_id: STORE_PKY.id, service_name: 'Paket Cuci Setrika 4 kg', service_price: 30000, quantity: 1, weight_kg: null, line_total: 30000, service_type: 'unit', category: 'wash', item_type: 'service', created_at: nowIso(-27) },
      // CMN-017: 1x Paket 4 kg tersimpan berbasis berat (qty=4, weight_kg=4 -> 4/4 = 1 paket, Est:4 kg)
      { id: makeUuid(), order_id: o17, store_id: STORE_CMN.id, service_name: 'Paket Cuci Setrika 4 kg', service_price: 8000, quantity: 4, weight_kg: 4, line_total: 32000, service_type: 'kilo', category: 'wash', item_type: 'service', created_at: nowIso(-25) },
    ],
    // Accurate Cash-Basis Payment Ledger (Money ACTUALLY received today!)
    payment_events: [
      {
        id: makeUuid(),
        order_id: o1,
        order_code: 'PKY-041',
        store_id: STORE_PKY.id,
        customer_name: 'Pak Rizky Hidayat',
        amount: 49000,
        method: 'cash',
        kind: 'full',
        paid_at: todayAtHourIso(8, 20),
        cashier_name: 'Siti Rahma',
      },
      {
        id: makeUuid(),
        order_id: o3,
        order_code: 'PKY-043',
        store_id: STORE_PKY.id,
        customer_name: 'Ibu Sari',
        amount: 30000, // DP paid today!
        method: 'cash',
        kind: 'dp',
        paid_at: todayAtHourIso(8, 45),
        cashier_name: 'Siti Rahma',
      },
      {
        id: makeUuid(),
        order_id: o2,
        order_code: 'PKY-042',
        store_id: STORE_PKY.id,
        customer_name: 'Ibu Sari',
        amount: 58500,
        method: 'qris',
        kind: 'full',
        paid_at: todayAtHourIso(9, 10),
        cashier_name: 'Siti Rahma',
      },
      {
        id: makeUuid(),
        order_id: o4,
        order_code: 'PKY-044',
        store_id: STORE_PKY.id,
        customer_name: 'Nadia Putri',
        amount: 80000,
        method: 'edc',
        kind: 'full',
        paid_at: todayAtHourIso(9, 30),
        cashier_name: 'Siti Rahma',
      },
      {
        id: makeUuid(),
        order_id: o10,
        order_code: 'PKY-038',
        store_id: STORE_PKY.id,
        customer_name: 'Pak Rizky Hidayat',
        amount: 50000, // Pelunasan order KEMARIN yang dibayar HARI INI!
        method: 'transfer',
        kind: 'settlement',
        paid_at: todayAtHourIso(10, 15),
        cashier_name: 'Siti Rahma',
      },
      {
        id: makeUuid(),
        order_id: o11,
        order_code: 'CMN-015',
        store_id: STORE_CMN.id,
        customer_name: 'Pak Bambang Wijaya',
        amount: 90000,
        method: 'transfer',
        kind: 'full',
        paid_at: todayAtHourIso(8, 15),
        cashier_name: 'Andi Pratama',
      },
      {
        id: makeUuid(),
        order_id: o14,
        order_code: 'STM-021',
        store_id: STORE_STM.id,
        customer_name: 'Mas Fajar Nugroho',
        amount: 78000,
        method: 'edc',
        kind: 'full',
        paid_at: todayAtHourIso(8, 10),
        cashier_name: 'Kasir Setia Mekar',
      },
    ],
    shift_closings: [
      {
        id: makeUuid(),
        store_id: STORE_CMN.id,
        branch_code: 'CMN',
        branch_name: STORE_CMN.name,
        cashier_name: 'Andi Pratama',
        clock_in_at: nowIso(-20),
        closed_at: nowIso(-12),
        opening_cash: 200000,
        cash_sales: 230000,
        cash_drawer_expenses: 45000,
        cash_expected: 385000,
        cash_counted: 385000,
        cash_diff: 0,
        edc_total: 120000,
        qris_total: 95000,
        transfer_total: 140000,
        grand_total: 585000,
        unpaid_receivables: 52500,
        notes: 'Laci kasir cocok 100% (Modal 200rb + Cash 230rb - Beli Gas 45rb = 385rb).',
      },
    ],
    points: [
      {
        point_id: 1,
        store_id: STORE_PKY.id,
        customer_phone: '081211114821',
        accumulated_points: 30,
        current_points: 20,
        created_at: nowIso(-200),
        updated_at: nowIso(-1),
      },
    ],
    point_transactions: [],
    expenses: [
      {
        id: makeUuid(),
        store_id: STORE_PKY.id,
        category: 'gas',
        description: 'Isi ulang Gas LPG 12kg mesin dryer #2',
        amount: 45000,
        funding_source: 'cash_drawer',
        receipt_photo_url: makeSampleReceiptPhotoSvg('Gas LPG Dryer #2', 'Rp 45.000', dateStr(0)),
        recorded_by_user_id: KASIR_ID,
        recorded_by_name: 'Siti Rahma',
        expense_date: dateStr(0),
        created_at: todayAtHourIso(9, 40),
        updated_at: todayAtHourIso(9, 40),
      },
      {
        id: makeUuid(),
        store_id: STORE_PKY.id,
        category: 'detergent',
        description: 'Restok Deterjen Cair 20L + Parfum Sakura (Supplier)',
        amount: 240000,
        funding_source: 'owner_transfer',
        receipt_photo_url: makeSampleReceiptPhotoSvg('Deterjen 20L + Parfum', 'Rp 240.000', dateStr(0)),
        recorded_by_user_id: KASIR_ID,
        recorded_by_name: 'Siti Rahma',
        expense_date: dateStr(0),
        created_at: todayAtHourIso(8, 30),
        updated_at: todayAtHourIso(8, 30),
      },
      {
        id: makeUuid(),
        store_id: STORE_PKY.id,
        category: 'plastic',
        description: 'Plastik packing 40x60 & hanger 3 pack',
        amount: 68000,
        funding_source: 'cash_drawer',
        receipt_photo_url: makeSampleReceiptPhotoSvg('Plastik Packing + Hanger', 'Rp 68.000', dateStr(-3)),
        recorded_by_user_id: KASIR_ID,
        recorded_by_name: 'Siti Rahma',
        expense_date: dateStr(-3),
        created_at: nowIso(-72),
        updated_at: nowIso(-72),
      },
      {
        id: makeUuid(),
        store_id: STORE_CMN.id,
        category: 'electricity',
        description: 'Token Listrik PLN Cabang Caman',
        amount: 350000,
        funding_source: 'owner_transfer',
        receipt_photo_url: makeSampleReceiptPhotoSvg('Token Listrik PLN', 'Rp 350.000', dateStr(-2)),
        recorded_by_user_id: MANAGER_CMN_ID,
        recorded_by_name: 'Andi Pratama',
        expense_date: dateStr(-2),
        created_at: nowIso(-48),
        updated_at: nowIso(-48),
      },
      {
        id: makeUuid(),
        store_id: STORE_PTR.id,
        category: 'gas',
        description: 'Gas LPG pengering cabang Patriot',
        amount: 90000,
        funding_source: 'cash_drawer',
        receipt_photo_url: makeSampleReceiptPhotoSvg('Gas LPG Patriot', 'Rp 90.000', dateStr(-4)),
        recorded_by_user_id: KASIR_ID,
        recorded_by_name: 'Kasir Patriot',
        expense_date: dateStr(-4),
        created_at: nowIso(-96),
        updated_at: nowIso(-96),
      },
      {
        id: makeUuid(),
        store_id: STORE_PKY.id,
        category: 'kasbon',
        custom_category: null,
        employee_name: 'Yanti Wulandari',
        description: 'Kasbon harian operasional pribadi (potong gaji)',
        amount: 50000,
        funding_source: 'cash_drawer',
        receipt_photo_url: null,
        recorded_by_user_id: KASIR_ID,
        recorded_by_name: 'Siti Rahma',
        expense_date: dateStr(0),
        created_at: todayAtHourIso(10, 5),
        updated_at: todayAtHourIso(10, 5),
      },
      {
        id: makeUuid(),
        store_id: STORE_PKY.id,
        category: 'kasbon',
        custom_category: null,
        employee_name: 'Yanti Wulandari',
        description: 'Kasbon kebutuhan keluarga (potong gaji akhir bulan)',
        amount: 100000,
        funding_source: 'cash_drawer',
        receipt_photo_url: null,
        recorded_by_user_id: KASIR_ID,
        recorded_by_name: 'Siti Rahma',
        expense_date: dateStr(-5),
        created_at: nowIso(-120),
        updated_at: nowIso(-120),
      },
      {
        id: makeUuid(),
        store_id: STORE_PKY.id,
        category: 'kasbon',
        custom_category: null,
        employee_name: 'Dedi Kurniawan',
        description: 'Kasbon bensin & servis motor kurir (potong gaji)',
        amount: 75000,
        funding_source: 'cash_drawer',
        receipt_photo_url: null,
        recorded_by_user_id: KASIR_ID,
        recorded_by_name: 'Siti Rahma',
        expense_date: dateStr(-2),
        created_at: nowIso(-48),
        updated_at: nowIso(-48),
      },
      {
        id: makeUuid(),
        store_id: STORE_STM.id,
        category: 'other',
        custom_category: 'Lakban & Spidol Label',
        employee_name: null,
        description: 'Beli lakban bening, spidol label & isolasi',
        amount: 32000,
        funding_source: 'cash_drawer',
        receipt_photo_url: null,
        recorded_by_user_id: KASIR_ID,
        recorded_by_name: 'Rizal Fauzi',
        expense_date: dateStr(-1),
        created_at: nowIso(-24),
        updated_at: nowIso(-24),
      },
    ],
    warehouse_transactions: [
      {
        id: makeUuid(),
        tx_type: 'in',
        tx_date: dateStr(-5),
        item_name: 'Deterjen Cair Konsentrat',
        category_unit: 'Jerigen 5L',
        quantity: 20,
        supplier_or_source: 'CV Bersih Makmur Supplier',
        target_store_id: null,
        receiver_name: null,
        notes: 'Stok utama awal bulan',
        recorded_by_name: 'Ibu Rina (Manager PKY)',
        created_at: nowIso(-120),
      },
      {
        id: makeUuid(),
        tx_type: 'in',
        tx_date: dateStr(-4),
        item_name: 'Parfum Sakura Blossom',
        category_unit: 'Botol 1L',
        quantity: 12,
        supplier_or_source: 'PT Aroma Nusantara',
        target_store_id: null,
        receiver_name: null,
        notes: 'Varian favorit pelanggan',
        recorded_by_name: 'Ibu Rina (Manager PKY)',
        created_at: nowIso(-96),
      },
      {
        id: makeUuid(),
        tx_type: 'in',
        tx_date: dateStr(-3),
        item_name: 'Plastik Packing 40x60',
        category_unit: 'Pack',
        quantity: 15,
        supplier_or_source: 'Toko Plastik Jaya Bekasi',
        target_store_id: null,
        receiver_name: null,
        notes: 'Tebal 0.5 mikron',
        recorded_by_name: 'Pak Hendra (Owner)',
        created_at: nowIso(-72),
      },
      {
        id: makeUuid(),
        tx_type: 'in',
        tx_date: dateStr(-2),
        item_name: 'Hanger Kawat Laundry',
        category_unit: 'Ikat (50 pcs)',
        quantity: 6,
        supplier_or_source: 'Toko Plastik Jaya Bekasi',
        target_store_id: null,
        receiver_name: null,
        notes: 'Untuk paket setrika gantung',
        recorded_by_name: 'Ibu Rina (Manager PKY)',
        created_at: nowIso(-48),
      },
      {
        id: makeUuid(),
        tx_type: 'out',
        tx_date: dateStr(-2),
        item_name: 'Deterjen Cair Konsentrat',
        category_unit: 'Jerigen 5L',
        quantity: 4,
        supplier_or_source: null,
        target_store_id: STORE_PKY.id,
        receiver_name: 'Siti Rahma',
        notes: 'Distribusi mingguan Pekayon',
        recorded_by_name: 'Ibu Rina (Manager PKY)',
        created_at: nowIso(-46),
      },
      {
        id: makeUuid(),
        tx_type: 'out',
        tx_date: dateStr(-1),
        item_name: 'Deterjen Cair Konsentrat',
        category_unit: 'Jerigen 5L',
        quantity: 3,
        supplier_or_source: null,
        target_store_id: STORE_CMN.id,
        receiver_name: 'Andi Pratama',
        notes: 'Distribusi mingguan Caman',
        recorded_by_name: 'Ibu Rina (Manager PKY)',
        created_at: nowIso(-26),
      },
      {
        id: makeUuid(),
        tx_type: 'out',
        tx_date: dateStr(0),
        item_name: 'Parfum Sakura Blossom',
        category_unit: 'Botol 1L',
        quantity: 9,
        supplier_or_source: null,
        target_store_id: STORE_PTR.id,
        receiver_name: 'Dewi Anggraini',
        notes: 'Stok promo cabang Patriot (sisa gudang menipis!)',
        recorded_by_name: 'Ibu Rina (Manager PKY)',
        created_at: todayAtHourIso(8, 30),
      },
      {
        id: makeUuid(),
        tx_type: 'out',
        tx_date: dateStr(0),
        item_name: 'Hanger Kawat Laundry',
        category_unit: 'Ikat (50 pcs)',
        quantity: 3,
        supplier_or_source: null,
        target_store_id: STORE_STM.id,
        receiver_name: 'Rizal Fauzi',
        notes: 'Kirim ke Setia Mekar',
        recorded_by_name: 'Ibu Rina (Manager PKY)',
        created_at: todayAtHourIso(9, 10),
      },
    ],
    ironing_productivity_logs: [
      // Yanti Wulandari (PKY) — Hari Ini (1x Paket 7 kg + Campuran 1x Paket 4 kg & 2 pcs Satuan)
      {
        id: makeUuid(),
        order_id: o5,
        order_code: 'PKY-045',
        store_id: STORE_PKY.id,
        customer_name: 'Ibu Sari',
        staff_id: SETRIKA_ID,
        staff_name: 'Yanti Wulandari',
        started_at: todayAtHourIso(8, 10),
        completed_at: todayAtHourIso(8, 48),
        duration_minutes: 38,
        paket_4kg_count: 0,
        paket_7kg_count: 1,
        satuan_pcs_count: 0,
        kiloan_lain_kg: 0,
        total_kg: 7,
        total_pcs: 0,
        items_summary: 'Paket Cuci Setrika 7 kg (1 pkt)',
        created_at: todayAtHourIso(8, 48),
      },
      {
        id: makeUuid(),
        order_id: o10,
        order_code: 'PKY-038',
        store_id: STORE_PKY.id,
        customer_name: 'Pak Rizky Hidayat',
        staff_id: SETRIKA_ID,
        staff_name: 'Yanti Wulandari',
        started_at: todayAtHourIso(9, 15),
        completed_at: todayAtHourIso(9, 55),
        duration_minutes: 40,
        paket_4kg_count: 1,
        paket_7kg_count: 0,
        satuan_pcs_count: 2,
        kiloan_lain_kg: 0,
        total_kg: 4,
        total_pcs: 2,
        items_summary:
          'Paket Cuci Setrika 4 kg (1 pkt), Satuan - Bed Cover / Selimut (1 pcs), Satuan - Jas / Kebaya / Gaun (1 pcs)',
        created_at: todayAtHourIso(9, 55),
      },
      // Yanti Wulandari (PKY) — Awal Bulan Ini (1x Paket 4 kg + 1 pcs Satuan)
      {
        id: makeUuid(),
        order_id: o7,
        order_code: 'PKY-047',
        store_id: STORE_PKY.id,
        customer_name: 'Nadia Putri',
        staff_id: SETRIKA_ID,
        staff_name: 'Yanti Wulandari',
        started_at: nowIso(-75),
        completed_at: nowIso(-74.5),
        duration_minutes: 30,
        paket_4kg_count: 1,
        paket_7kg_count: 0,
        satuan_pcs_count: 1,
        kiloan_lain_kg: 0,
        total_kg: 4,
        total_pcs: 1,
        items_summary: 'Paket Cuci Setrika 4 kg (1 pkt), Satuan - Bed Cover / Selimut (1 pcs)',
        created_at: nowIso(-74.5),
      },
      // Rina Susanti (PKY) — Hari Ini (1x Paket 4 kg) & Bulan Ini (2x Paket 7 kg + 2 pcs Satuan)
      {
        id: makeUuid(),
        order_id: o9,
        order_code: 'PKY-049',
        store_id: STORE_PKY.id,
        customer_name: 'Nadia Putri',
        staff_id: SETRIKA_PKY2_ID,
        staff_name: 'Rina Susanti',
        started_at: todayAtHourIso(8, 30),
        completed_at: todayAtHourIso(9, 5),
        duration_minutes: 35,
        paket_4kg_count: 1,
        paket_7kg_count: 0,
        satuan_pcs_count: 0,
        kiloan_lain_kg: 0,
        total_kg: 4,
        total_pcs: 0,
        items_summary: 'Paket Cuci Setrika 4 kg (1 pkt)',
        created_at: todayAtHourIso(9, 5),
      },
      {
        id: makeUuid(),
        order_id: o9,
        order_code: 'PKY-036',
        store_id: STORE_PKY.id,
        customer_name: 'Ibu Sari',
        staff_id: SETRIKA_PKY2_ID,
        staff_name: 'Rina Susanti',
        started_at: nowIso(-52),
        completed_at: nowIso(-51.3),
        duration_minutes: 42,
        paket_4kg_count: 0,
        paket_7kg_count: 2,
        satuan_pcs_count: 2,
        kiloan_lain_kg: 0,
        total_kg: 14,
        total_pcs: 2,
        items_summary: 'Paket Cuci Setrika 7 kg (2 pkt), Satuan - Jas / Kebaya / Gaun (2 pcs)',
        created_at: nowIso(-51.3),
      },
      // Sari Wahyuni (CMN) — Hari Ini (1x Paket 7 kg + 1 pcs Satuan)
      {
        id: makeUuid(),
        order_id: o11,
        order_code: 'CMN-014',
        store_id: STORE_CMN.id,
        customer_name: 'Pak Bambang Wijaya',
        staff_id: SETRIKA_CMN_ID,
        staff_name: 'Sari Wahyuni',
        started_at: todayAtHourIso(8, 40),
        completed_at: todayAtHourIso(9, 25),
        duration_minutes: 45,
        paket_4kg_count: 0,
        paket_7kg_count: 1,
        satuan_pcs_count: 1,
        kiloan_lain_kg: 0,
        total_kg: 7,
        total_pcs: 1,
        items_summary: 'Paket Cuci Setrika 7 kg (1 pkt), Satuan - Bed Cover / Selimut (1 pcs)',
        created_at: todayAtHourIso(9, 25),
      },
      // Lina Marlina (PTR) — Bulan Ini (1x Paket 7 kg)
      {
        id: makeUuid(),
        order_id: o13,
        order_code: 'PTR-008',
        store_id: STORE_PTR.id,
        customer_name: 'Ibu Ratna Dewi',
        staff_id: SETRIKA_PTR_ID,
        staff_name: 'Lina Marlina',
        started_at: nowIso(-133),
        completed_at: nowIso(-132.2),
        duration_minutes: 48,
        paket_4kg_count: 0,
        paket_7kg_count: 1,
        satuan_pcs_count: 0,
        kiloan_lain_kg: 0,
        total_kg: 7,
        total_pcs: 0,
        items_summary: 'Paket Cuci Setrika 7 kg (1 pkt)',
        created_at: nowIso(-132.2),
      },
      // Wati Lestari (STM) — Hari Ini (1x Paket 4 kg + 3 pcs Satuan)
      {
        id: makeUuid(),
        order_id: o14,
        order_code: 'STM-019',
        store_id: STORE_STM.id,
        customer_name: 'Mas Fajar Nugroho',
        staff_id: SETRIKA_STM_ID,
        staff_name: 'Wati Lestari',
        started_at: todayAtHourIso(9, 0),
        completed_at: todayAtHourIso(9, 32),
        duration_minutes: 32,
        paket_4kg_count: 1,
        paket_7kg_count: 0,
        satuan_pcs_count: 3,
        kiloan_lain_kg: 0,
        total_kg: 4,
        total_pcs: 3,
        items_summary: 'Paket Cuci Setrika 4 kg (1 pkt), Satuan - Jas / Kebaya / Gaun (3 pcs)',
        created_at: todayAtHourIso(9, 32),
      },
    ],
    monthly_financial_history: generateFiveYearHistory(),
    service_categories: DEFAULT_SERVICE_CATEGORIES_88.map((c) => ({
      ...c,
      created_at: nowIso(-720),
      updated_at: nowIso(-720),
    })),
    demo_credentials: [],
  };
}

function loadPersistedDemoDb(): { db: Record<string, Row[]>; counters: Record<string, number> } {
  const defaultCounters = { PKY: 51, CMN: 17, PTR: 8, STM: 21 };
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(DEMO_DB_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const logs = parsed?.db?.ironing_productivity_logs;
        const hasSplitColumns =
          Array.isArray(logs) &&
          (logs.length === 0 || typeof logs[0]?.paket_4kg_count === 'number');
        const hasBranchDistinctServices =
          Array.isArray(parsed?.db?.services) &&
          parsed.db.services.some((s: any) =>
            String(s.name || '').includes('Cuci Sepatu Premium')
          );
        if (
          parsed?.db?.orders &&
          parsed?.db?.payment_events &&
          parsed?.db?.shift_closings &&
          hasSplitColumns &&
          hasBranchDistinctServices
        ) {
          if (!Array.isArray(parsed.db.service_categories) || parsed.db.service_categories.length === 0) {
            parsed.db.service_categories = DEFAULT_SERVICE_CATEGORIES_88.map((c) => ({
              ...c,
              created_at: nowIso(-720),
              updated_at: nowIso(-720),
            }));
          }
          if (Array.isArray(parsed.db.users)) {
            const merged = upsertLaundryPro88StaffRoster(parsed.db.users);
            if (merged.changed) {
              parsed.db.users = merged.users;
              savePersistedDemoDb(parsed.db, parsed.counters || defaultCounters);
            }
          }
          return { db: parsed.db, counters: parsed.counters || defaultCounters };
        }
      }
    }
  } catch {
    // Fallback to clean seed
  }
  return { db: createInitialDb(), counters: defaultCounters };
}

function savePersistedDemoDb(db: Record<string, Row[]>, counters: Record<string, number>) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEMO_DB_STORAGE_KEY, JSON.stringify({ db, counters }));
    }
  } catch {
    // Ignore quota errors
  }
}

function makeDemoSession(userRow: Row): Session {
  return {
    access_token: `demo-jwt-${userRow.id}`,
    refresh_token: `demo-refresh-${userRow.id}`,
    token_type: 'bearer',
    expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400,
    user: {
      id: userRow.id,
      email: userRow.email,
      aud: 'authenticated',
      role: 'authenticated',
      app_metadata: { role: userRow.role, app_role: userRow.app_role },
      user_metadata: { full_name: userRow.full_name, phone: userRow.phone },
      created_at: userRow.created_at,
    },
  } as unknown as Session;
}

function matchIlike(value: unknown, pattern: string): boolean {
  if (value === null || value === undefined) return false;
  const escaped = pattern
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '.*')
    .replace(/_/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(String(value));
}

function matchesOrCondition(row: Row, orExpr: string): boolean {
  const parts = orExpr.split(',');
  return parts.some((part) => {
    const firstDot = part.indexOf('.');
    const secondDot = part.indexOf('.', firstDot + 1);
    if (firstDot === -1 || secondDot === -1) return false;
    const col = part.slice(0, firstDot).trim();
    const op = part.slice(firstDot + 1, secondDot).trim();
    const val = part.slice(secondDot + 1);
    if (op === 'ilike') return matchIlike(row[col], val);
    if (op === 'eq') return String(row[col]) === val;
    return false;
  });
}

export function createDemoSupabaseClient() {
  const loaded = loadPersistedDemoDb();
  let db = loaded.db;
  let branchSeqCounters = loaded.counters;
  let nextPointId = 3;
  let nextPointTxId = 2;

  // IMPORTANT (Spec 1): Always start unauthenticated so the clean Login screen is shown first!
  let activeSession: Session | null = null;
  const listeners = new Set<(event: AuthChangeEvent, session: Session | null) => void>();

  const persist = () => savePersistedDemoDb(db, branchSeqCounters);

  const emitAuth = (event: AuthChangeEvent, session: Session | null) => {
    listeners.forEach((cb) => {
      try {
        cb(event, session);
      } catch (err) {
        console.error('Demo auth listener error:', err);
      }
    });
  };

  class DemoQueryBuilder {
    private table: string;
    private op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    private selectStr = '*';
    private selectOpts: { count?: string; head?: boolean } = {};
    private payload: any = null;
    private filters: Array<(row: Row) => boolean> = [];
    private embeddedFilters: Record<string, Array<(row: Row) => boolean>> = {};
    private orders: Array<{ col: string; ascending: boolean }> = [];
    private rangeBounds: [number, number] | null = null;
    private limitCount: number | null = null;
    private expectSingle: 'single' | 'maybeSingle' | null = null;

    constructor(table: string) {
      this.table = table;
    }

    select(columns = '*', options?: { count?: string; head?: boolean }) {
      if (this.op === 'select') {
        this.selectStr = columns;
        this.selectOpts = options ?? {};
      } else {
        this.selectStr = columns;
      }
      return this;
    }

    insert(values: Row | Row[]) {
      this.op = 'insert';
      this.payload = Array.isArray(values) ? values : [values];
      return this;
    }

    update(values: Row) {
      this.op = 'update';
      this.payload = values;
      return this;
    }

    delete() {
      this.op = 'delete';
      return this;
    }

    eq(col: string, val: any) {
      if (col.includes('.')) {
        const [rel, field] = col.split('.');
        this.embeddedFilters[rel] = this.embeddedFilters[rel] || [];
        this.embeddedFilters[rel].push((r) => r[field] === val);
      } else {
        this.filters.push((r) => r[col] === val);
      }
      return this;
    }

    neq(col: string, val: any) {
      this.filters.push((r) => r[col] !== val);
      return this;
    }

    in(col: string, vals: any[]) {
      this.filters.push((r) => vals.includes(r[col]));
      return this;
    }

    is(col: string, val: any) {
      this.filters.push((r) =>
        val === null ? r[col] === null || r[col] === undefined : r[col] === val
      );
      return this;
    }

    gte(col: string, val: any) {
      this.filters.push(
        (r) => r[col] !== null && r[col] !== undefined && String(r[col]) >= String(val)
      );
      return this;
    }

    lte(col: string, val: any) {
      this.filters.push(
        (r) => r[col] !== null && r[col] !== undefined && String(r[col]) <= String(val)
      );
      return this;
    }

    gt(col: string, val: any) {
      this.filters.push(
        (r) => r[col] !== null && r[col] !== undefined && String(r[col]) > String(val)
      );
      return this;
    }

    lt(col: string, val: any) {
      this.filters.push(
        (r) => r[col] !== null && r[col] !== undefined && String(r[col]) < String(val)
      );
      return this;
    }

    ilike(col: string, pattern: string) {
      this.filters.push((r) => matchIlike(r[col], pattern));
      return this;
    }

    or(expr: string) {
      this.filters.push((r) => matchesOrCondition(r, expr));
      return this;
    }

    order(col: string, opts?: { ascending?: boolean }) {
      this.orders.push({ col, ascending: opts?.ascending ?? true });
      return this;
    }

    range(from: number, to: number) {
      this.rangeBounds = [from, to];
      return this;
    }

    limit(n: number) {
      this.limitCount = n;
      return this;
    }

    single() {
      this.expectSingle = 'single';
      return this;
    }

    maybeSingle() {
      this.expectSingle = 'maybeSingle';
      return this;
    }

    private attachEmbeds(row: Row): Row {
      const clone: Row = { ...row };
      if (this.table === 'orders' && this.selectStr.includes('order_items')) {
        const relFilters = this.embeddedFilters['order_items'] || [];
        clone.order_items = (db.order_items || [])
          .filter((item) => item.order_id === row.id && relFilters.every((fn) => fn(item)))
          .map((item) => ({ ...item }));
      }
      if (this.table === 'customers' && this.selectStr.includes('orders')) {
        const relFilters = this.embeddedFilters['orders'] || [];
        clone.orders = (db.orders || [])
          .filter(
            (o) =>
              (o.customer_id === row.id || o.customer_phone === row.phone) &&
              relFilters.every((fn) => fn(o))
          )
          .map((o) => ({ id: o.id }));
      }
      return clone;
    }

    private execute() {
      // Virtual view: public.v_monthly_financial_summary (merges 5-year history + live current-month payment_events & expenses)
      if (this.table === 'v_monthly_financial_summary' && this.op === 'select') {
        const mergedMap = new Map<string, Row>();
        for (const h of db.monthly_financial_history || []) {
          const key = `${h.store_id}__${h.month_start}`;
          mergedMap.set(key, { ...h });
        }

        const ensureBucket = (storeId: string, monthStart: string): Row => {
          const key = `${storeId}__${monthStart}`;
          let row = mergedMap.get(key);
          if (!row) {
            row = {
              store_id: storeId,
              month_start: monthStart,
              cash_revenue: 0,
              edc_revenue: 0,
              qris_revenue: 0,
              transfer_revenue: 0,
              total_revenue: 0,
              payment_count: 0,
              exp_detergent: 0,
              exp_plastic: 0,
              exp_gas: 0,
              exp_electricity: 0,
              exp_kasbon: 0,
              exp_other: 0,
              exp_cash_drawer: 0,
              exp_owner_transfer: 0,
              total_expenses: 0,
              expense_count: 0,
              net_cash_flow: 0,
            };
            mergedMap.set(key, row);
          }
          return row;
        };

        for (const ev of db.payment_events || []) {
          const d = new Date(ev.paid_at);
          if (Number.isNaN(d.getTime())) continue;
          const monthStart = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
          const bucket = ensureBucket(ev.store_id, monthStart);
          const amt = Number(ev.amount || 0);
          if (ev.method === 'cash') bucket.cash_revenue += amt;
          else if (ev.method === 'edc') bucket.edc_revenue += amt;
          else if (ev.method === 'qris') bucket.qris_revenue += amt;
          else if (ev.method === 'transfer') bucket.transfer_revenue += amt;
          bucket.total_revenue += amt;
          bucket.payment_count += 1;
          bucket.net_cash_flow = bucket.total_revenue - bucket.total_expenses;
        }

        for (const exp of db.expenses || []) {
          const rawDate = String(exp.expense_date || '');
          if (rawDate.length < 7) continue;
          const monthStart = `${rawDate.slice(0, 7)}-01`;
          const bucket = ensureBucket(exp.store_id, monthStart);
          const amt = Number(exp.amount || 0);
          if (exp.category === 'detergent') bucket.exp_detergent += amt;
          else if (exp.category === 'plastic') bucket.exp_plastic += amt;
          else if (exp.category === 'gas') bucket.exp_gas += amt;
          else if (exp.category === 'electricity') bucket.exp_electricity += amt;
          else if (exp.category === 'kasbon') bucket.exp_kasbon = (bucket.exp_kasbon || 0) + amt;
          else bucket.exp_other += amt;
          if (exp.funding_source === 'owner_transfer') bucket.exp_owner_transfer += amt;
          else bucket.exp_cash_drawer += amt;
          bucket.total_expenses += amt;
          bucket.expense_count += 1;
          bucket.net_cash_flow = bucket.total_revenue - bucket.total_expenses;
        }

        let rows = Array.from(mergedMap.values()).filter((r) => this.filters.every((fn) => fn(r)));
        if (this.orders.length > 0) {
          rows = rows.sort((a, b) => {
            for (const { col, ascending } of this.orders) {
              const av = a[col] ?? '';
              const bv = b[col] ?? '';
              if (av < bv) return ascending ? -1 : 1;
              if (av > bv) return ascending ? 1 : -1;
            }
            return 0;
          });
        }
        return { data: rows, error: null, count: rows.length };
      }

      const tableRows = (db[this.table] = db[this.table] || []);

      if (this.op === 'insert') {
        const ts = new Date().toISOString();
        const inserted: Row[] = this.payload.map((item: Row) => {
          const row: Row = { ...item };
          if (this.table === 'points') {
            row.point_id = row.point_id ?? nextPointId++;
          } else if (this.table === 'point_transactions') {
            row.transaction_id = row.transaction_id ?? nextPointTxId++;
          } else if (!row.id) {
            row.id = makeUuid();
          }

          if (this.table === 'orders' && !row.order_code) {
            const store = db.stores.find((s) => s.id === row.store_id);
            const code = getBranchCodeByStore(row.store_id, store?.name);
            branchSeqCounters[code] = (branchSeqCounters[code] || 0) + 1;
            row.branch_code = code;
            row.order_code = `${code}-${String(branchSeqCounters[code]).padStart(3, '0')}`;
          }

          row.created_at = row.created_at ?? ts;
          row.updated_at = row.updated_at ?? ts;
          tableRows.push(row);
          return { ...row };
        });

        persist();

        if (this.expectSingle) {
          return { data: inserted[0] ?? null, error: null, count: inserted.length };
        }
        return { data: inserted, error: null, count: inserted.length };
      }

      if (this.op === 'update') {
        const currentUserRow = activeSession?.user?.id
          ? db.users.find((u) => u.id === activeSession?.user?.id)
          : null;
        if (
          this.table === 'expenses' &&
          currentUserRow &&
          !['owner', 'kepala_cabang', 'manager'].includes(currentUserRow.app_role || '')
        ) {
          return {
            data: null,
            error: {
              message: 'Akses ditolak: Hanya Owner atau Manager yang boleh mengoreksi pengeluaran.',
              code: '42501',
            },
            count: 0,
          };
        }

        const ts = new Date().toISOString();
        const updated: Row[] = [];
        for (let i = 0; i < tableRows.length; i++) {
          if (this.filters.every((fn) => fn(tableRows[i]))) {
            tableRows[i] = { ...tableRows[i], ...this.payload, updated_at: ts };
            updated.push({ ...tableRows[i] });
          }
        }
        persist();
        if (this.expectSingle) {
          return { data: updated[0] ?? null, error: null, count: updated.length };
        }
        return { data: updated, error: null, count: updated.length };
      }

      if (this.op === 'delete') {
        const currentUserRow = activeSession?.user?.id
          ? db.users.find((u) => u.id === activeSession?.user?.id)
          : null;
        if (
          currentUserRow &&
          currentUserRow.role !== 'laundry_owner' &&
          ['orders', 'order_items', 'customers', 'expenses', 'points', 'point_transactions'].includes(
            this.table
          )
        ) {
          return {
            data: null,
            error: {
              message: 'Akses ditolak: Kasir tidak boleh menghapus transaksi.',
              code: '42501',
            },
            count: 0,
          };
        }

        const remaining: Row[] = [];
        const removed: Row[] = [];
        for (const r of tableRows) {
          if (this.filters.every((fn) => fn(r))) {
            removed.push(r);
          } else {
            remaining.push(r);
          }
        }
        db[this.table] = remaining;
        persist();
        return { data: removed, error: null, count: removed.length };
      }

      // SELECT
      let result = tableRows.filter((r) => this.filters.every((fn) => fn(r)));
      const totalCount = result.length;

      if (this.orders.length > 0) {
        result = [...result].sort((a, b) => {
          for (const { col, ascending } of this.orders) {
            const av = a[col] ?? '';
            const bv = b[col] ?? '';
            if (av < bv) return ascending ? -1 : 1;
            if (av > bv) return ascending ? 1 : -1;
          }
          return 0;
        });
      }

      if (this.rangeBounds) {
        result = result.slice(this.rangeBounds[0], this.rangeBounds[1] + 1);
      }

      if (this.limitCount !== null) {
        result = result.slice(0, this.limitCount);
      }

      if (this.selectOpts.head) {
        return { data: null, error: null, count: totalCount };
      }

      const mapped = result.map((r) => this.attachEmbeds(r));

      if (this.expectSingle === 'single') {
        if (mapped.length === 0) {
          return { data: null, error: { message: 'Row not found', code: 'PGRST116' }, count: 0 };
        }
        return { data: mapped[0], error: null, count: totalCount };
      }

      if (this.expectSingle === 'maybeSingle') {
        return { data: mapped[0] ?? null, error: null, count: totalCount };
      }

      return { data: mapped, error: null, count: totalCount };
    }

    then<TResult1 = any, TResult2 = never>(
      onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
    ) {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
    }
  }

  const rpc = async (fnName: string, params: Record<string, any> = {}) => {
    switch (fnName) {
      case 'get_user_stores_by_userid': {
        const u = db.users.find((x) => x.id === params.user_id && x.is_active);
        if (!u) return { data: [], error: null };
        const isFullOwner = u.role === 'laundry_owner' && (!u.app_role || u.app_role === 'owner');
        const matched = isFullOwner
          ? db.stores.filter((s) => s.is_active)
          : db.stores.filter((s) => s.id === u.store_id && s.is_active);
        const rows = matched.map((s) => ({
          store_id: s.id,
          store_name: s.name,
          store_description: s.description,
          store_address: s.address,
          store_phone: s.phone,
          store_email: s.email,
          store_logo_url: s.logo_url ?? null,
          store_receipt_terms: s.receipt_terms ?? DEFAULT_RECEIPT_TERMS,
          store_owner_whatsapp: s.owner_whatsapp ?? '081288000001',
          is_owner: isFullOwner,
          is_active: s.is_active,
          enable_qr: Boolean(s.enable_qr),
          enable_points: Boolean(s.enable_points),
          enable_offline_mode: Boolean(s.enable_offline_mode),
          wa_use_store_number: Boolean(s.wa_use_store_number),
          wa_sender_id: s.wa_sender_id ?? null,
          wa_sender_last_verified: s.wa_sender_last_verified ?? null,
        }));
        return { data: rows, error: null };
      }

      case 'create_store': {
        const newStoreId = makeUuid();
        const ts = new Date().toISOString();
        db.stores.push({
          id: newStoreId,
          name: params.store_name,
          description: params.store_description ?? null,
          address: params.store_address ?? null,
          phone: params.store_phone ?? null,
          email: params.store_email ?? null,
          owner_id: params.user_id,
          is_active: true,
          enable_qr: true,
          enable_points: true,
          enable_offline_mode: false,
          wa_use_store_number: false,
          wa_sender_id: null,
          wa_sender_last_verified: null,
          created_at: ts,
          updated_at: ts,
        });
        db.services.push(...createStarterServicesForBranch(newStoreId));
        persist();
        return { data: newStoreId, error: null };
      }

      case 'update_store': {
        const store = db.stores.find((s) => s.id === params.target_store_id);
        if (!store) return { data: null, error: { message: 'Store not found' } };
        store.name = params.store_name;
        store.address = params.store_address ?? null;
        store.phone = params.store_phone ?? null;
        store.updated_at = new Date().toISOString();
        persist();
        return { data: true, error: null };
      }

      case 'update_store_settings_full': {
        const store = db.stores.find((s) => s.id === params.target_store_id);
        if (!store) return { data: null, error: { message: 'Cabang tidak ditemukan' } };
        store.name = String(params.store_name || store.name).trim();
        store.address = params.store_address ?? null;
        store.phone = params.store_phone ?? null;
        if ('store_logo_url' in params) {
          store.logo_url = params.store_logo_url ?? null;
        }
        if ('store_receipt_terms' in params) {
          store.receipt_terms = params.store_receipt_terms ?? null;
        }
        if ('store_owner_whatsapp' in params) {
          store.owner_whatsapp = params.store_owner_whatsapp ?? null;
        }
        store.updated_at = new Date().toISOString();
        persist();
        return { data: true, error: null };
      }

      case 'assign_staff_to_store': {
        const staff = db.users.find((u) => u.id === params.staff_user_id && u.role === 'staff');
        if (staff) {
          staff.store_id = params.target_store_id;
          staff.updated_at = new Date().toISOString();
          persist();
        }
        return { data: true, error: null };
      }

      case 'set_store_wa_sender': {
        const store = db.stores.find((s) => s.id === params.target_store_id);
        if (store) {
          store.wa_sender_id = params.p_wa_sender_id ?? null;
          store.wa_sender_last_verified = new Date().toISOString();
          persist();
        }
        return { data: true, error: null };
      }

      case 'set_store_wa_use_store_number': {
        const store = db.stores.find((s) => s.id === params.target_store_id);
        if (store) {
          store.wa_use_store_number = Boolean(params.p_enabled);
          persist();
        }
        return { data: true, error: null };
      }

      case 'set_store_feature_flags': {
        const store = db.stores.find((s) => s.id === params.target_store_id);
        if (store) {
          store.enable_qr = Boolean(params.p_enable_qr);
          store.enable_points = Boolean(params.p_enable_points);
          store.enable_offline_mode = Boolean(params.p_enable_offline_mode);
          persist();
        }
        return { data: true, error: null };
      }

      case 'set_store_order_form_config': {
        const applyAll = Boolean(params.p_apply_all);
        if (applyAll) {
          db.stores.forEach((s) => {
            s.order_form_config = params.p_config;
            s.updated_at = new Date().toISOString();
          });
        } else {
          const store = db.stores.find((s) => s.id === params.target_store_id);
          if (!store) return { data: null, error: { message: 'Cabang tidak ditemukan' } };
          store.order_form_config = params.p_config;
          store.updated_at = new Date().toISOString();
        }
        persist();
        return { data: true, error: null };
      }

      case 'award_points_for_synced_order': {
        const order = db.orders.find((o) => o.id === params.p_order_id);
        if (!order || (order.points_earned && order.points_earned > 0)) {
          return { data: [{ awarded: false, point_id: null, current_points: null }], error: null };
        }
        order.points_earned = params.p_points_earned;
        let pt = db.points.find(
          (p) => p.customer_phone === params.p_customer_phone && p.store_id === params.p_store_id
        );
        const ts = new Date().toISOString();
        if (pt) {
          pt.accumulated_points += params.p_points_earned;
          pt.current_points += params.p_points_earned;
          pt.updated_at = ts;
        } else {
          pt = {
            point_id: nextPointId++,
            store_id: params.p_store_id,
            customer_phone: params.p_customer_phone,
            accumulated_points: params.p_points_earned,
            current_points: params.p_points_earned,
            created_at: ts,
            updated_at: ts,
          };
          db.points.push(pt);
        }
        db.point_transactions.push({
          transaction_id: nextPointTxId++,
          point_id: pt.point_id,
          order_id: params.p_order_id,
          points_changed: params.p_points_earned,
          transaction_type: 'earning',
          transaction_date: ts,
          notes: `Poin dari order ${order.order_code || String(params.p_order_id).slice(0, 8)}`,
          created_at: ts,
          updated_at: ts,
        });
        persist();
        return {
          data: [{ awarded: true, point_id: pt.point_id, current_points: pt.current_points }],
          error: null,
        };
      }

      case 'get_receipt_data': {
        const order = db.orders.find((o) => o.id === params.order_id_param);
        if (!order) return { data: null, error: null };
        const store = db.stores.find((s) => s.id === order.store_id) ?? null;
        const items = db.order_items.filter((i) => i.order_id === order.id);
        return {
          data: {
            order,
            store: store
              ? {
                  name: store.name,
                  address: store.address,
                  phone: store.phone,
                  logo_url: store.logo_url ?? null,
                  receipt_terms: store.receipt_terms ?? DEFAULT_RECEIPT_TERMS,
                  enable_qr: store.enable_qr,
                  enable_points: store.enable_points,
                }
              : null,
            order_items: items,
          },
          error: null,
        };
      }

      default:
        return { data: null, error: { message: `Demo RPC not implemented: ${fnName}` } };
    }
  };

  const auth = {
    async getSession() {
      return { data: { session: activeSession }, error: null };
    },

    onAuthStateChange(callback: (event: AuthChangeEvent, session: Session | null) => void) {
      listeners.add(callback);
      setTimeout(() => {
        if (listeners.has(callback)) {
          callback('INITIAL_SESSION', activeSession);
        }
      }, 0);
      return {
        data: {
          subscription: {
            unsubscribe: () => {
              listeners.delete(callback);
            },
          },
        },
      };
    },

    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const normalized = email.trim().toLowerCase();
      if (!normalized || !password) {
        return {
          data: { user: null, session: null },
          error: { message: 'Email dan kata sandi wajib diisi.' },
        };
      }
      const matched = db.users.find((u) => String(u.email || '').toLowerCase() === normalized);
      if (!matched) {
        return {
          data: { user: null, session: null },
          error: { message: 'Email atau kata sandi salah. Periksa kembali akun Anda.' },
        };
      }
      if (!matched.is_active) {
        return {
          data: { user: null, session: null },
          error: { message: 'Akun ini telah dinonaktifkan oleh Owner. Hubungi Owner untuk mengaktifkan kembali.' },
        };
      }

      db.demo_credentials = db.demo_credentials || [];
      const cred = db.demo_credentials.find((c) => c.user_id === matched.id);
      if (cred) {
        const computed = await hashDemoPassword(password, cred.salt);
        if (computed !== cred.password_hash) {
          return {
            data: { user: null, session: null },
            error: { message: 'Email atau kata sandi salah. Hubungi Owner untuk Reset Password jika lupa.' },
          };
        }
      } else {
        const expectedSeed = SEEDED_DEMO_PASSWORDS[matched.id];
        if (!expectedSeed || password !== expectedSeed) {
          return {
            data: { user: null, session: null },
            error: { message: 'Email atau kata sandi salah. Hubungi Owner untuk Reset Password jika lupa.' },
          };
        }
        // Upgrade seeded account to salted SHA-256 hash on first successful login
        const salt = makeUuid();
        const passwordHash = await hashDemoPassword(password, salt);
        db.demo_credentials.push({ user_id: matched.id, salt, password_hash: passwordHash });
      }

      matched.last_login_at = new Date().toISOString();
      persist();
      activeSession = makeDemoSession(matched);
      emitAuth('SIGNED_IN', activeSession);
      return { data: { user: activeSession.user, session: activeSession }, error: null };
    },

    async signUp({
      email,
      options,
    }: {
      email: string;
      password: string;
      options?: { data?: Record<string, any> };
    }) {
      const newUserId = makeUuid();
      const ts = new Date().toISOString();
      const role = options?.data?.role === 'staff' ? 'staff' : 'laundry_owner';
      const userRow: Row = {
        id: newUserId,
        email: email.trim(),
        full_name: options?.data?.full_name ?? email.split('@')[0],
        phone: options?.data?.phone ?? null,
        role,
        app_role: role === 'laundry_owner' ? 'owner' : 'kasir',
        store_id: null,
        is_active: true,
        created_at: ts,
        updated_at: ts,
      };
      db.users.push(userRow);
      persist();
      const newSession = makeDemoSession(userRow);
      activeSession = newSession;
      emitAuth('SIGNED_IN', activeSession);
      return { data: { user: newSession.user, session: newSession }, error: null };
    },

    async signInWithIdToken() {
      activeSession = makeDemoSession(db.users[0]);
      emitAuth('SIGNED_IN', activeSession);
      return { data: { user: activeSession.user, session: activeSession }, error: null };
    },

    async signOut() {
      activeSession = null;
      emitAuth('SIGNED_OUT', null);
      return { error: null };
    },

    async updateUser(attrs?: { password?: string }) {
      if (attrs?.password && activeSession?.user?.id) {
        const userId = activeSession.user.id;
        const salt = makeUuid();
        const passwordHash = await hashDemoPassword(attrs.password, salt);
        db.demo_credentials = db.demo_credentials || [];
        const idx = db.demo_credentials.findIndex((c) => c.user_id === userId);
        if (idx >= 0) {
          db.demo_credentials[idx] = { user_id: userId, salt, password_hash: passwordHash };
        } else {
          db.demo_credentials.push({ user_id: userId, salt, password_hash: passwordHash });
        }
        persist();
      }
      return { data: { user: activeSession?.user ?? null }, error: null };
    },
  };

  const registerStaffWithoutReplacingSession = async ({
    email,
    options,
  }: {
    email: string;
    password: string;
    options?: { data?: Record<string, any> };
  }) => {
    const newUserId = makeUuid();
    const ts = new Date().toISOString();
    const userRow: Row = {
      id: newUserId,
      email: email.trim(),
      full_name: options?.data?.full_name ?? email.split('@')[0],
      phone: options?.data?.phone ?? null,
      role: 'staff',
      app_role: 'kasir',
      store_id: null,
      is_active: true,
      created_at: ts,
      updated_at: ts,
    };
    db.users.push(userRow);
    persist();
    return {
      data: { user: makeDemoSession(userRow).user, session: null },
      error: null,
    };
  };

  const switchDemoRole = async (appRole: AppRole, storeId?: string, staffName?: string) => {
    const normalizedRole = appRole === 'manager' ? 'kepala_cabang' : appRole === 'operator' ? 'setrika' : appRole;
    const target =
      db.users.find((u) => u.app_role === normalizedRole && u.is_active) ||
      db.users.find((u) => u.app_role === appRole && u.is_active) ||
      db.users[0];
    // For non-owner roles (kepala_cabang, kasir, operator/setrika, delivery), bind strictly to the chosen branch
    if (normalizedRole !== 'owner' && storeId) {
      target.store_id = storeId;
    }
    if (staffName && staffName.trim()) {
      target.full_name = staffName.trim();
    }
    persist();
    activeSession = makeDemoSession(target);
    emitAuth('SIGNED_IN', activeSession);
    return { user: { ...target }, session: activeSession };
  };

  const functions = {
    async invoke(fnName: string, opts?: { body?: Record<string, any> }) {
      if (fnName !== 'manage-employees') {
        return { data: null, error: { message: `Demo Edge Function tidak dikenal: ${fnName}` } };
      }

      const callerRow = activeSession?.user?.id
        ? db.users.find((u) => u.id === activeSession?.user?.id)
        : null;
      if (!callerRow || callerRow.app_role !== 'owner' || !callerRow.is_active) {
        return { data: null, error: { message: 'Hanya Owner aktif yang dapat mengelola karyawan.' } };
      }

      const body = opts?.body || {};
      const action = body.action as string;
      const ts = new Date().toISOString();
      db.demo_credentials = db.demo_credentials || [];

      if (action === 'create_employee') {
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const fullName = String(body.full_name || '').trim();
        const phone = body.phone ? String(body.phone).trim() : null;
        const appRole = (body.app_role || 'kasir') as AppRole;
        const storeId = appRole === 'owner' ? null : body.store_id || null;

        if (!email || !fullName || password.length < 6) {
          return {
            data: null,
            error: { message: 'Nama lengkap, email, dan password minimal 6 karakter wajib diisi.' },
          };
        }
        if (appRole !== 'owner' && !storeId) {
          return {
            data: null,
            error: { message: 'Penempatan cabang wajib dipilih untuk peran non-Owner.' },
          };
        }
        if (db.users.some((u) => String(u.email || '').toLowerCase() === email)) {
          return { data: null, error: { message: 'Email sudah digunakan oleh akun lain.' } };
        }

        const newId = makeUuid();
        const salt = makeUuid();
        const passwordHash = await hashDemoPassword(password, salt);
        const newUser: Row = {
          id: newId,
          email,
          full_name: fullName,
          phone,
          role: appRole === 'owner' ? 'laundry_owner' : 'staff',
          app_role: appRole,
          store_id: storeId,
          is_active: true,
          created_at: ts,
          updated_at: ts,
        };
        db.users.push(newUser);
        db.demo_credentials.push({ user_id: newId, salt, password_hash: passwordHash });
        persist();
        // Owner's activeSession is NEVER touched!
        return { data: { user: { ...newUser } }, error: null };
      }

      if (action === 'reset_password') {
        const targetId = String(body.user_id || '');
        const newPassword = String(body.new_password || '');
        const target = db.users.find((u) => u.id === targetId);
        if (!target) return { data: null, error: { message: 'Karyawan tidak ditemukan.' } };
        if (newPassword.length < 6) {
          return { data: null, error: { message: 'Password baru minimal 6 karakter.' } };
        }
        const salt = makeUuid();
        const passwordHash = await hashDemoPassword(newPassword, salt);
        const existingIdx = db.demo_credentials.findIndex((c) => c.user_id === targetId);
        if (existingIdx >= 0) {
          db.demo_credentials[existingIdx] = { user_id: targetId, salt, password_hash: passwordHash };
        } else {
          db.demo_credentials.push({ user_id: targetId, salt, password_hash: passwordHash });
        }
        target.updated_at = ts;
        persist();
        return { data: { success: true }, error: null };
      }

      if (action === 'update_employee') {
        const targetId = String(body.user_id || '');
        const target = db.users.find((u) => u.id === targetId);
        if (!target) return { data: null, error: { message: 'Karyawan tidak ditemukan.' } };
        if (typeof body.is_active === 'boolean') target.is_active = body.is_active;
        if (typeof body.full_name === 'string') target.full_name = body.full_name.trim();
        if (typeof body.phone === 'string') target.phone = body.phone.trim() || null;
        if (typeof body.app_role === 'string') {
          target.app_role = body.app_role;
          target.role = body.app_role === 'owner' ? 'laundry_owner' : 'staff';
          if (body.app_role === 'owner') target.store_id = null;
        }
        if ('store_id' in body && target.app_role !== 'owner') {
          target.store_id = body.store_id || null;
        }
        target.updated_at = ts;
        persist();
        return { data: { user: { ...target } }, error: null };
      }

      return { data: null, error: { message: `Aksi tidak dikenal: ${action}` } };
    },
  };

  const resetDemoData = () => {
    db = createInitialDb();
    branchSeqCounters = { PKY: 51, CMN: 17, PTR: 8, STM: 21 };
    persist();
  };

  return {
    isDemoClient: true,
    auth,
    from: (table: string) => new DemoQueryBuilder(table),
    rpc,
    functions,
    _demoRegisterStaff: registerStaffWithoutReplacingSession,
    _demoSwitchRole: switchDemoRole,
    _demoResetData: resetDemoData,
  };
}

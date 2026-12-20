-- Safe additive migration: Full 5-group operational routing across all 83 services
-- Zero DROP / DELETE statements; preserves all live production data.

ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS skip_washer BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS skip_iron BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_addon BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kasir_does_ironing BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS skip_washer BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS skip_iron BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_addon BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kasir_does_ironing BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS skip_washer BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS skip_iron BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS kasir_does_ironing BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_non_ironing_setrika BOOLEAN NOT NULL DEFAULT false;

-- Reset routing flags cleanly before deterministic group assignment
UPDATE public.services
SET skip_washer = false,
    skip_iron = false,
    is_addon = false,
    kasir_does_ironing = false,
    skip_production = false;

-- 5. Item Add-on / Ongkir (3 layanan): is_addon = true, skip_washer = true, skip_iron = true
UPDATE public.services
SET is_addon = true,
    skip_washer = true,
    skip_iron = true,
    skip_production = true,
    count_ironing = false,
    ironing_group = 'none',
    kasir_does_ironing = false,
    updated_at = NOW()
WHERE upper(trim(name)) IN (
  'DELIVERY PICKUP 7KG',
  'DELIVERY PICKUP 4KG / BEDCOVER',
  'DELIVERY PICKUP EXTRA 1KG'
) OR upper(trim(name)) LIKE 'DELIVERY PICKUP%';

-- 4. Transaksi Instan (6 layanan): Self Service (5) + Minuman (1)
UPDATE public.services
SET skip_washer = true,
    skip_iron = true,
    is_addon = false,
    skip_production = true,
    count_ironing = false,
    ironing_group = 'none',
    kasir_does_ironing = false,
    updated_at = NOW()
WHERE is_addon = false
  AND (
    upper(trim(name)) IN ('KOIN CUCI', 'KOIN PENGERING', 'SABUN', 'PLASTIK', 'PEWANGI', 'MINUMAN')
    OR lower(trim(coalesce(category_name, ''))) IN ('self service', 'self-service', 'minuman')
    OR lower(trim(coalesce(service_category_group, ''))) IN ('self service', 'self-service', 'minuman', 'ritel')
    OR category = 'other_goods'
  );

-- 2a. Dikerjakan Bagian Kasir Saja — Cuci/Kering Tanpa Setrika (8 layanan + branch bedcover/keset/gorden variants)
UPDATE public.services
SET skip_washer = false,
    skip_iron = true,
    is_addon = false,
    skip_production = false,
    kasir_does_ironing = false,
    count_ironing = false,
    ironing_group = 'none',
    updated_at = NOW()
WHERE is_addon = false
  AND skip_production = false
  AND (
    upper(trim(name)) IN (
      'BEDCOVER SINGLE',
      'BEDCOVER DOUBLE',
      'BEDCOVER JUMBO',
      'BEDCOVER EXTRA JUMBO',
      'BEDCOVER XTRA JUMBO',
      'SATUAN - BED COVER / SELIMUT',
      '4KG CUCI LIPAT',
      '7KG CUCI LIPAT',
      'HORDENG',
      'HORDENG EXPRESS',
      'LAUNDRY KARPET & GORDEN (CAMAN)',
      'KESET',
      'KESET KECIL'
    )
  );

-- 2b. Dikerjakan Bagian Kasir Saja — Cuci & Setrika Penuh oleh Kasir (1 layanan: HORDENG + SETRIKA)
UPDATE public.services
SET skip_washer = false,
    skip_iron = true,
    is_addon = false,
    skip_production = false,
    kasir_does_ironing = true,
    count_ironing = false,
    ironing_group = 'none',
    updated_at = NOW()
WHERE upper(trim(name)) = 'HORDENG + SETRIKA';

-- 3. Alur Normal Cuci + Setrika (4 layanan utama + legacy kiloan wash)
UPDATE public.services
SET skip_washer = false,
    skip_iron = false,
    is_addon = false,
    skip_production = false,
    kasir_does_ironing = false,
    updated_at = NOW()
WHERE upper(trim(name)) IN (
  '4KG CUCI SETRIKA',
  '7KG CUCI SETRIKA',
  'EXPRESS 4KG',
  'EXPRESS 7KG',
  'CUCI REGULER (KILOAN)',
  'CUCI EKSPRES 6 JAM',
  'PAKET CUCI SETRIKA 4 KG HEMAT (STM)'
);

-- 1. Langsung Bagian Setrika (61 layanan + branch satuan/dry clean/sepatu/tas variants)
-- Everything else that is NOT add-on, NOT instant, NOT kasir-only, and NOT normal Cuci+Setrika
UPDATE public.services
SET skip_washer = true,
    skip_iron = false,
    is_addon = false,
    skip_production = false,
    kasir_does_ironing = false,
    updated_at = NOW()
WHERE is_addon = false
  AND skip_production = false
  AND skip_iron = false
  AND upper(trim(name)) NOT IN (
    '4KG CUCI SETRIKA',
    '7KG CUCI SETRIKA',
    'EXPRESS 4KG',
    'EXPRESS 7KG',
    'CUCI REGULER (KILOAN)',
    'CUCI EKSPRES 6 JAM',
    'PAKET CUCI SETRIKA 4 KG HEMAT (STM)'
  );

-- Ensure the 9 non-ironing items in Direct-to-Setrika (SANDAL, 4 Sepatu, 4 Tas + branch shoe/bag variants)
-- remain excluded from Ironing Productivity (count_ironing = false, ironing_group = 'none')
UPDATE public.services
SET count_ironing = false,
    ironing_group = 'none',
    updated_at = NOW()
WHERE skip_washer = true
  AND skip_iron = false
  AND (
    upper(trim(name)) IN (
      'SANDAL',
      'SHOES DEEP CLEANING REGULER',
      'SHOES DEEP CLEANING EXPRESS',
      'SHOES LEATHER DEEP CLEANING REGULER',
      'SHOES LEATHER DEEP CLEANING EXPRESS',
      'LARGE BAG REGULER',
      'LARGE BAG EXPRESS',
      'SMALL/MEDIUM BAG REGULER',
      'SMALL/MEDIUM BAG EXPRESS',
      'SMALL/MEDIUM BAG XPRESS',
      'SIMPLE SHOES',
      'WHITE SHOES',
      'CUCI SEPATU PREMIUM (DEEP CLEAN)'
    )
    OR lower(trim(coalesce(category_name, ''))) IN ('sepatu', 'tas')
  );

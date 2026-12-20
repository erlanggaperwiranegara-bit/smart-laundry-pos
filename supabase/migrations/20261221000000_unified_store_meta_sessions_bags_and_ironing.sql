-- Unified safe additive migration (Parts A, B, C)
-- Zero DROP / DELETE statements; preserves all live production data & prices.

-- 1. Dynamic store metadata columns
ALTER TABLE public.stores
  ADD COLUMN IF NOT EXISTS open_hour TEXT NOT NULL DEFAULT '07:00',
  ADD COLUMN IF NOT EXISTS close_hour TEXT NOT NULL DEFAULT '21:00',
  ADD COLUMN IF NOT EXISTS instagram_handle TEXT NOT NULL DEFAULT '@laundrypro88',
  ADD COLUMN IF NOT EXISTS google_review_url TEXT NULL;

-- Update branch addresses & WhatsApp numbers per Owner confirmation
-- PTR (Patriot)
UPDATE public.stores
SET address = 'Jl. Patriot No.34, RT.001/RW.003, Jakasampurna, Kec. Bekasi Bar., Kota Bks, Jawa Barat 17137',
    phone = '0822-1112-8817',
    open_hour = '07:00',
    close_hour = '21:00',
    instagram_handle = '@laundrypro88',
    updated_at = NOW()
WHERE id = '20000000-0000-4000-8000-000000000003';

-- CMN (Caman)
UPDATE public.stores
SET address = 'Jl. Caman Raya No.84 B, RT.007/RW.003, Jatibening, Kec. Pd. Gede, Kota Bks, Jawa Barat 17412',
    phone = '0852-8105-3030',
    open_hour = '07:00',
    close_hour = '21:00',
    instagram_handle = '@laundrypro88',
    updated_at = NOW()
WHERE id = '20000000-0000-4000-8000-000000000002';

-- PKY (Pekayon) — KEEP existing address per Owner instruction ("pekayon tetap saja")
UPDATE public.stores
SET phone = '0852-8101-0388',
    open_hour = '07:00',
    close_hour = '21:00',
    instagram_handle = '@laundrypro88',
    updated_at = NOW()
WHERE id = '20000000-0000-4000-8000-000000000001';

-- STM (Setia Mekar — remains archived)
UPDATE public.stores
SET phone = '0821-8888-1642',
    open_hour = '07:00',
    close_hour = '21:00',
    instagram_handle = '@laundrypro88',
    updated_at = NOW()
WHERE id = '20000000-0000-4000-8000-000000000004';

-- 2. Standardize custom Selimut variants to Kasir Saja (same as Bedcover) per Owner confirmation
UPDATE public.services
SET skip_washer = false,
    skip_iron = true,
    is_addon = false,
    skip_production = false,
    kasir_does_ironing = false,
    count_ironing = false,
    ironing_group = 'none',
    updated_at = NOW()
WHERE lower(trim(name)) IN ('selimut bayi', 'selimut besar', 'selimut kecil');

-- 3. Orders: add change_amount, total_qty_pcs, and ironing_snapshot_non_clothing_pcs
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS change_amount NUMERIC NULL,
  ADD COLUMN IF NOT EXISTS total_qty_pcs INTEGER NULL,
  ADD COLUMN IF NOT EXISTS ironing_snapshot_non_clothing_pcs INTEGER NOT NULL DEFAULT 0;

-- 4. Ironing productivity logs: add separate non_clothing_pcs_count (Sepatu / Tas / Sandal)
ALTER TABLE public.ironing_productivity_logs
  ADD COLUMN IF NOT EXISTS non_clothing_pcs_count INTEGER NOT NULL DEFAULT 0;

-- 5. Additive RPC returning full dynamic store metadata (supports multi-owner & multi-branch manager)
CREATE OR REPLACE FUNCTION public.get_user_stores_v2(user_id uuid)
RETURNS TABLE(
  store_id uuid,
  store_name text,
  store_description text,
  store_address text,
  store_phone text,
  store_email text,
  store_logo_url text,
  store_receipt_terms text,
  store_owner_whatsapp text,
  store_open_hour text,
  store_close_hour text,
  store_instagram_handle text,
  store_google_review_url text,
  is_owner boolean,
  is_active boolean,
  enable_qr boolean,
  enable_points boolean,
  enable_offline_mode boolean,
  wa_use_store_number boolean,
  wa_sender_id character varying,
  wa_sender_last_verified timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role TEXT;
  v_app_role TEXT;
  v_store_id UUID;
  v_all_branches BOOLEAN;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT u.role, u.app_role, u.store_id, COALESCE(u.all_branches, false)
  INTO v_role, v_app_role, v_store_id, v_all_branches
  FROM public.users u
  WHERE u.id = user_id AND u.is_active = true;

  IF v_role IS NULL THEN
    RETURN;
  END IF;

  IF v_role = 'laundry_owner' AND COALESCE(v_app_role, 'owner') = 'owner' THEN
    RETURN QUERY
    SELECT
      s.id AS store_id,
      s.name,
      s.description,
      s.address,
      s.phone,
      s.email,
      s.logo_url,
      s.receipt_terms,
      s.owner_whatsapp,
      COALESCE(s.open_hour, '07:00') AS store_open_hour,
      COALESCE(s.close_hour, '21:00') AS store_close_hour,
      COALESCE(s.instagram_handle, '@laundrypro88') AS store_instagram_handle,
      s.google_review_url AS store_google_review_url,
      true AS is_owner,
      s.is_active,
      COALESCE(s.enable_qr, false) AS enable_qr,
      COALESCE(s.enable_points, false) AS enable_points,
      COALESCE(s.enable_offline_mode, false) AS enable_offline_mode,
      COALESCE(s.wa_use_store_number, false) AS wa_use_store_number,
      s.wa_sender_id,
      s.wa_sender_last_verified
    FROM public.stores s
    ORDER BY s.created_at ASC;

  ELSIF v_app_role IN ('manager', 'kepala_cabang') THEN
    RETURN QUERY
    SELECT
      s.id AS store_id,
      s.name,
      s.description,
      s.address,
      s.phone,
      s.email,
      s.logo_url,
      s.receipt_terms,
      s.owner_whatsapp,
      COALESCE(s.open_hour, '07:00') AS store_open_hour,
      COALESCE(s.close_hour, '21:00') AS store_close_hour,
      COALESCE(s.instagram_handle, '@laundrypro88') AS store_instagram_handle,
      s.google_review_url AS store_google_review_url,
      false AS is_owner,
      s.is_active,
      COALESCE(s.enable_qr, false) AS enable_qr,
      COALESCE(s.enable_points, false) AS enable_points,
      COALESCE(s.enable_offline_mode, false) AS enable_offline_mode,
      COALESCE(s.wa_use_store_number, false) AS wa_use_store_number,
      s.wa_sender_id,
      s.wa_sender_last_verified
    FROM public.stores s
    WHERE s.is_active = true
      AND (
        v_all_branches = true
        OR EXISTS (
          SELECT 1
          FROM public.manager_store_assignments msa
          WHERE msa.user_id = get_user_stores_v2.user_id
            AND msa.store_id = s.id
        )
        OR (
          NOT EXISTS (
            SELECT 1
            FROM public.manager_store_assignments msa2
            WHERE msa2.user_id = get_user_stores_v2.user_id
          )
          AND s.id = v_store_id
        )
      )
    ORDER BY (CASE WHEN s.id = v_store_id THEN 0 ELSE 1 END), s.created_at ASC;

  ELSE
    RETURN QUERY
    SELECT
      s.id AS store_id,
      s.name,
      s.description,
      s.address,
      s.phone,
      s.email,
      s.logo_url,
      s.receipt_terms,
      s.owner_whatsapp,
      COALESCE(s.open_hour, '07:00') AS store_open_hour,
      COALESCE(s.close_hour, '21:00') AS store_close_hour,
      COALESCE(s.instagram_handle, '@laundrypro88') AS store_instagram_handle,
      s.google_review_url AS store_google_review_url,
      false AS is_owner,
      s.is_active,
      COALESCE(s.enable_qr, false) AS enable_qr,
      COALESCE(s.enable_points, false) AS enable_points,
      COALESCE(s.enable_offline_mode, false) AS enable_offline_mode,
      COALESCE(s.wa_use_store_number, false) AS wa_use_store_number,
      s.wa_sender_id,
      s.wa_sender_last_verified
    FROM public.stores s
    WHERE s.id = v_store_id
      AND s.is_active = true;
  END IF;
END;
$function$;

-- 6. Additive RPC for updating full store settings including hours, IG, and Google Review URL
CREATE OR REPLACE FUNCTION public.update_store_settings_v2(
  user_id uuid,
  target_store_id uuid,
  store_name text,
  store_address text DEFAULT NULL::text,
  store_phone text DEFAULT NULL::text,
  store_logo_url text DEFAULT NULL::text,
  store_receipt_terms text DEFAULT NULL::text,
  store_owner_whatsapp text DEFAULT NULL::text,
  store_open_hour text DEFAULT '07:00'::text,
  store_close_hour text DEFAULT '21:00'::text,
  store_instagram_handle text DEFAULT '@laundrypro88'::text,
  store_google_review_url text DEFAULT NULL::text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR (SELECT auth.uid()) <> user_id THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Only the store owner can update store settings';
  END IF;
  IF store_name IS NULL OR length(trim(store_name)) = 0 THEN
    RAISE EXCEPTION 'Store name is required';
  END IF;

  UPDATE public.stores
  SET name = trim(store_name),
      address = NULLIF(trim(COALESCE(store_address, '')), ''),
      phone = NULLIF(trim(COALESCE(store_phone, '')), ''),
      logo_url = NULLIF(trim(COALESCE(store_logo_url, '')), ''),
      receipt_terms = NULLIF(trim(COALESCE(store_receipt_terms, '')), ''),
      owner_whatsapp = NULLIF(trim(COALESCE(store_owner_whatsapp, '')), ''),
      open_hour = COALESCE(NULLIF(trim(COALESCE(store_open_hour, '')), ''), '07:00'),
      close_hour = COALESCE(NULLIF(trim(COALESCE(store_close_hour, '')), ''), '21:00'),
      instagram_handle = COALESCE(NULLIF(trim(COALESCE(store_instagram_handle, '')), ''), '@laundrypro88'),
      google_review_url = NULLIF(trim(COALESCE(store_google_review_url, '')), ''),
      updated_at = now()
  WHERE id = target_store_id;

  RETURN TRUE;
END;
$function$;

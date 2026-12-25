-- ============================================================================
-- Laundry Pro 88 - Sinkronisasi Otomatis Capaian Setrika (production_work_units -> ironing_productivity_logs)
-- & Auto-Void / Pembersihan Otomatis Saat Order Dibatalkan
-- Strictly additive & non-destructive (ZERO DROP / ZERO DELETE)
-- ============================================================================

-- 1. Tambah kolom is_voided pada ironing_productivity_logs agar order batal otomatis gugur dari semua capaian
ALTER TABLE public.ironing_productivity_logs
  ADD COLUMN IF NOT EXISTS is_voided BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_ironing_logs_active_store_staff
  ON public.ironing_productivity_logs (store_id, staff_id, completed_at DESC)
  WHERE is_voided = false;

-- Bersihkan baris historis ironing_productivity_logs yang order induknya sudah cancelled
UPDATE public.ironing_productivity_logs ipl
SET is_voided = true
FROM public.orders o
WHERE o.id = ipl.order_id
  AND o.execution_status = 'cancelled'
  AND ipl.is_voided = false;

-- 2. Helper sinkronisasi per (order_id, staff_id) dari production_work_units -> ironing_productivity_logs
CREATE OR REPLACE FUNCTION private.sync_ironing_productivity_logs_for_order(p_order_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_rec RECORD;
  v_existing_id UUID;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Jika order dibatalkan -> seluruh log capaian order ini otomatis gugur (is_voided = true)
  IF v_order.execution_status = 'cancelled' THEN
    UPDATE public.ironing_productivity_logs
    SET is_voided = true
    WHERE order_id = p_order_id AND is_voided = false;
    RETURN;
  END IF;

  -- Sinkronkan setiap staf yang memiliki unit COMPLETED pada order ini
  FOR v_rec IN
    SELECT
      u.assigned_staff_id AS staff_id,
      COALESCE(MAX(u.assigned_staff_name), 'Penyetrika') AS staff_name,
      MIN(COALESCE(u.started_at, u.completed_at, now())) AS started_at,
      MAX(COALESCE(u.completed_at, now())) AS completed_at,
      GREATEST(
        1,
        ROUND(EXTRACT(EPOCH FROM (MAX(COALESCE(u.completed_at, now())) - MIN(COALESCE(u.started_at, u.completed_at, now())))) / 60.0)::int
      ) AS duration_minutes,
      COUNT(*) FILTER (WHERE upper(u.service_name_snapshot) ~ '(^|[^0-9])4\s*KG')::numeric AS paket_4kg_count,
      COUNT(*) FILTER (WHERE upper(u.service_name_snapshot) ~ '(^|[^0-9])7\s*KG')::numeric AS paket_7kg_count,
      COUNT(*) FILTER (
        WHERE NOT (upper(u.service_name_snapshot) ~ '(^|[^0-9])(4|7)\s*KG')
          AND COALESCE(u.service_category_snapshot, '') <> 'Sepatu & Tas'
          AND NOT (upper(u.service_name_snapshot) ~ '(SEPATU|SHOES|SANDAL|\bBAG\b|\bTAS\b|HELM)')
      )::int AS satuan_pcs_count,
      COUNT(*) FILTER (
        WHERE NOT (upper(u.service_name_snapshot) ~ '(^|[^0-9])(4|7)\s*KG')
          AND (
            COALESCE(u.service_category_snapshot, '') = 'Sepatu & Tas'
            OR upper(u.service_name_snapshot) ~ '(SEPATU|SHOES|SANDAL|\bBAG\b|\bTAS\b|HELM)'
          )
      )::int AS non_clothing_pcs_count,
      string_agg(
        u.service_name_snapshot || ' (' || u.unit_index || '/' || u.unit_total_in_item || ')',
        ', ' ORDER BY u.unit_index
      ) AS items_summary
    FROM public.production_work_units u
    WHERE u.order_id = p_order_id
      AND u.status = 'COMPLETED'
      AND u.assigned_staff_id IS NOT NULL
    GROUP BY u.assigned_staff_id
  LOOP
    SELECT id INTO v_existing_id
    FROM public.ironing_productivity_logs
    WHERE order_id = p_order_id
      AND staff_id = v_rec.staff_id
      AND is_voided = false
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.ironing_productivity_logs
      SET staff_name = v_rec.staff_name,
          started_at = v_rec.started_at,
          completed_at = v_rec.completed_at,
          duration_minutes = v_rec.duration_minutes,
          paket_4kg_count = v_rec.paket_4kg_count,
          paket_7kg_count = v_rec.paket_7kg_count,
          satuan_pcs_count = v_rec.satuan_pcs_count,
          non_clothing_pcs_count = v_rec.non_clothing_pcs_count,
          kiloan_lain_kg = 0,
          total_kg = (v_rec.paket_4kg_count * 4) + (v_rec.paket_7kg_count * 7),
          total_pcs = v_rec.satuan_pcs_count,
          items_summary = v_rec.items_summary
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.ironing_productivity_logs (
        order_id, order_code, store_id, customer_name,
        staff_id, staff_name, started_at, completed_at, duration_minutes,
        paket_4kg_count, paket_7kg_count, satuan_pcs_count, non_clothing_pcs_count,
        kiloan_lain_kg, total_kg, total_pcs, items_summary, is_voided
      ) VALUES (
        v_order.id,
        COALESCE(NULLIF(trim(v_order.order_code), ''), left(v_order.id::text, 8)),
        v_order.store_id,
        v_order.customer_name,
        v_rec.staff_id,
        v_rec.staff_name,
        v_rec.started_at,
        v_rec.completed_at,
        v_rec.duration_minutes,
        v_rec.paket_4kg_count,
        v_rec.paket_7kg_count,
        v_rec.satuan_pcs_count,
        v_rec.non_clothing_pcs_count,
        0,
        (v_rec.paket_4kg_count * 4) + (v_rec.paket_7kg_count * 7),
        v_rec.satuan_pcs_count,
        v_rec.items_summary,
        false
      );
    END IF;
  END LOOP;
END;
$$;

-- 3. Perbarui trigger pembatalan order agar sekaligus mem-void production_work_units & ironing_productivity_logs
CREATE OR REPLACE FUNCTION private.trg_void_production_units_on_order_cancel()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.execution_status = 'cancelled' AND OLD.execution_status IS DISTINCT FROM 'cancelled' THEN
    UPDATE public.production_work_units
    SET status = 'VOID',
        updated_at = now()
    WHERE order_id = NEW.id
      AND status <> 'VOID';

    UPDATE public.ironing_productivity_logs
    SET is_voided = true
    WHERE order_id = NEW.id
      AND is_voided = false;
  END IF;
  RETURN NEW;
END;
$$;

-- 4. Perbarui complete_production_unit & assisted_complete_production_unit agar langsung memanggil sync_ironing_productivity_logs_for_order
CREATE OR REPLACE FUNCTION public.complete_production_unit(
  p_unit_id UUID,
  p_pcs_count INTEGER,
  p_rack_location TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_unit public.production_work_units%ROWTYPE;
  v_clean_rack TEXT := NULLIF(trim(COALESCE(p_rack_location, '')), '');
  v_comm_amt NUMERIC;
  v_sync JSONB;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun aktif tidak ditemukan.'; END IF;
  IF p_pcs_count IS NULL OR p_pcs_count < 1 THEN
    RAISE EXCEPTION 'Jumlah potong (pcs) wajib diisi minimal 1.';
  END IF;
  IF v_clean_rack IS NULL THEN
    RAISE EXCEPTION 'Lokasi rak wajib diisi sebelum menyelesaikan unit.';
  END IF;

  SELECT * INTO v_unit FROM public.production_work_units WHERE id = p_unit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unit produksi tidak ditemukan.'; END IF;
  IF NOT (SELECT private.can_access_store(v_unit.store_id)) THEN
    RAISE EXCEPTION 'Akses ditolak: unit bukan milik cabang Anda.';
  END IF;
  IF v_unit.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'Unit tidak dalam status IN_PROGRESS (status saat ini: %).', v_unit.status;
  END IF;
  IF v_unit.assigned_staff_id IS DISTINCT FROM v_actor.actor_id THEN
    RAISE EXCEPTION 'Unit ini sedang dikerjakan oleh %. Gunakan opsi Bantu Tutup atau Alihkan Pekerja jika diperlukan.', COALESCE(v_unit.assigned_staff_name, 'staf lain');
  END IF;

  v_comm_amt := private.compute_unit_commission_amount(
    v_unit.commission_type_snapshot,
    v_unit.commission_value_snapshot,
    v_unit.normal_unit_price_snapshot
  );

  UPDATE public.production_work_units
  SET status = 'COMPLETED',
      commission_amount_snapshot = v_comm_amt,
      completed_at = now(),
      completed_by_user_id = v_actor.actor_id,
      completed_by_name = v_actor.actor_name,
      completed_by_role = v_actor.actor_role,
      is_assisted_close = false,
      pcs_count = p_pcs_count,
      rack_location = v_clean_rack,
      updated_at = now()
  WHERE id = v_unit.id;

  v_sync := private.sync_parent_order_from_units(v_unit.order_id, v_clean_rack);
  PERFORM private.sync_ironing_productivity_logs_for_order(v_unit.order_id);

  RETURN jsonb_build_object(
    'unit_id', v_unit.id,
    'order_id', v_unit.order_id,
    'status', 'COMPLETED',
    'pcs_count', p_pcs_count,
    'rack_location', v_clean_rack,
    'sync', v_sync
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.assisted_complete_production_unit(
  p_unit_id UUID,
  p_pcs_count INTEGER,
  p_rack_location TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_unit public.production_work_units%ROWTYPE;
  v_clean_rack TEXT := NULLIF(trim(COALESCE(p_rack_location, '')), '');
  v_comm_amt NUMERIC;
  v_sync JSONB;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang', 'kasir') THEN
    RAISE EXCEPTION 'Hanya Kasir cabang, Manager, atau Owner yang dapat melakukan Bantu Tutup atas nama staf.';
  END IF;
  IF p_pcs_count IS NULL OR p_pcs_count < 1 THEN
    RAISE EXCEPTION 'Jumlah potong (pcs) wajib diisi minimal 1.';
  END IF;
  IF v_clean_rack IS NULL THEN
    RAISE EXCEPTION 'Lokasi rak wajib diisi.';
  END IF;

  SELECT * INTO v_unit FROM public.production_work_units WHERE id = p_unit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unit produksi tidak ditemukan.'; END IF;
  IF NOT (SELECT private.can_access_store(v_unit.store_id)) THEN
    RAISE EXCEPTION 'Akses ditolak: unit bukan milik cabang Anda.';
  END IF;
  IF v_unit.status <> 'IN_PROGRESS' OR v_unit.assigned_staff_id IS NULL THEN
    RAISE EXCEPTION 'Hanya unit IN_PROGRESS yang sudah memiliki pekerja yang dapat dibantu tutup.';
  END IF;

  v_comm_amt := private.compute_unit_commission_amount(
    v_unit.commission_type_snapshot,
    v_unit.commission_value_snapshot,
    v_unit.normal_unit_price_snapshot
  );

  UPDATE public.production_work_units
  SET status = 'COMPLETED',
      commission_amount_snapshot = v_comm_amt,
      completed_at = now(),
      completed_by_user_id = v_actor.actor_id,
      completed_by_name = v_actor.actor_name,
      completed_by_role = v_actor.actor_role,
      is_assisted_close = true,
      pcs_count = p_pcs_count,
      rack_location = v_clean_rack,
      updated_at = now()
  WHERE id = v_unit.id;

  v_sync := private.sync_parent_order_from_units(v_unit.order_id, v_clean_rack);
  PERFORM private.sync_ironing_productivity_logs_for_order(v_unit.order_id);

  RETURN jsonb_build_object(
    'unit_id', v_unit.id,
    'order_id', v_unit.order_id,
    'status', 'COMPLETED',
    'assigned_staff_name', v_unit.assigned_staff_name,
    'completed_by_name', v_actor.actor_name,
    'is_assisted_close', true,
    'rack_location', v_clean_rack,
    'sync', v_sync
  );
END;
$$;

-- 5. Perbarui get_branch_production_work_units agar juga selalu mengecualikan order cancelled
CREATE OR REPLACE FUNCTION public.get_branch_production_work_units(
  p_store_id UUID,
  p_include_completed_since TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  order_id UUID,
  order_item_id UUID,
  store_id UUID,
  service_id UUID,
  service_name_snapshot TEXT,
  service_category_snapshot TEXT,
  unit_index INTEGER,
  unit_total_in_item INTEGER,
  status TEXT,
  assigned_staff_id UUID,
  assigned_staff_name TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  completed_by_user_id UUID,
  completed_by_name TEXT,
  completed_by_role TEXT,
  is_assisted_close BOOLEAN,
  pcs_count INTEGER,
  rack_location TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sesi autentikasi tidak ditemukan.';
  END IF;
  IF NOT (SELECT private.can_access_store(p_store_id)) THEN
    RAISE EXCEPTION 'Akses ditolak: Anda tidak memiliki akses ke cabang ini.';
  END IF;

  RETURN QUERY
  SELECT
    u.id, u.order_id, u.order_item_id, u.store_id, u.service_id,
    u.service_name_snapshot, u.service_category_snapshot,
    u.unit_index, u.unit_total_in_item, u.status,
    u.assigned_staff_id, u.assigned_staff_name,
    u.started_at, u.completed_at,
    u.completed_by_user_id, u.completed_by_name, u.completed_by_role,
    u.is_assisted_close, u.pcs_count, u.rack_location,
    u.created_at, u.updated_at
  FROM public.production_work_units u
  INNER JOIN public.orders o ON o.id = u.order_id
  WHERE u.store_id = p_store_id
    AND u.status <> 'VOID'
    AND o.execution_status <> 'cancelled'
    AND (
      u.status IN ('PENDING', 'IN_PROGRESS')
      OR (
        u.status = 'COMPLETED'
        AND (
          (p_include_completed_since IS NOT NULL AND u.completed_at >= p_include_completed_since)
          OR o.execution_status IN ('dryer_done', 'ironing', 'ready_for_pickup')
        )
      )
    )
  ORDER BY u.created_at ASC, u.unit_index ASC;
END;
$$;

-- 6. Backfill sinkronisasi untuk seluruh order yang sudah memiliki unit COMPLETED (termasuk PTR-231!)
DO $$
DECLARE
  v_oid UUID;
BEGIN
  FOR v_oid IN
    SELECT DISTINCT u.order_id
    FROM public.production_work_units u
    INNER JOIN public.orders o ON o.id = u.order_id
    WHERE u.status = 'COMPLETED'
      AND o.execution_status <> 'cancelled'
  LOOP
    PERFORM private.sync_ironing_productivity_logs_for_order(v_oid);
  END LOOP;
END $$;

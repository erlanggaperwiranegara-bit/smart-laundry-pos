-- ============================================================================
-- Laundry Pro 88 - Klaim Produksi Per Keranjang/Unit & Rekap Jasa Khusus Owner
-- Strictly additive migration (ZERO DROP, ZERO DELETE, ZERO overwrite RLS lama)
-- ============================================================================

-- 1. Kolom Konfigurasi Jasa Produksi pada Master Layanan (public.services)
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS commission_type TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS commission_value NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS generate_production_unit BOOLEAN NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'services_commission_type_check'
      AND conrelid = 'public.services'::regclass
  ) THEN
    ALTER TABLE public.services
      ADD CONSTRAINT services_commission_type_check
      CHECK (commission_type = ANY (ARRAY['NONE'::text, 'FIXED'::text, 'PERCENTAGE'::text]));
  END IF;
END $$;

-- Seed acuan tarif awal pada layanan aktif (hanya untuk baris yang belum dikonfigurasi)
UPDATE public.services
SET
  generate_production_unit = CASE
    WHEN COALESCE(is_addon, false) = true
      OR COALESCE(skip_production, false) = true
      OR COALESCE(skip_iron, false) = true
      OR lower(COALESCE(category_name, service_category_group, '')) IN ('self service', 'self-service', 'minuman', 'ritel', 'delivery')
      OR upper(name) ~ '^(KOIN |SABUN|PLASTIK|PEWANGI|MINUMAN|DELIVERY PICK)'
      OR lower(name) IN ('washer karyawan', 'washer karywan', 'dryer karyawan')
    THEN false
    ELSE true
  END,
  commission_type = CASE
    WHEN COALESCE(is_addon, false) = true
      OR COALESCE(skip_production, false) = true
      OR COALESCE(skip_iron, false) = true
      OR lower(COALESCE(category_name, service_category_group, '')) IN ('self service', 'self-service', 'minuman', 'ritel', 'delivery')
      OR upper(name) ~ '^(KOIN |SABUN|PLASTIK|PEWANGI|MINUMAN|DELIVERY PICK)'
      OR lower(name) IN ('washer karyawan', 'washer karywan', 'dryer karyawan')
    THEN 'NONE'
    WHEN upper(name) ~ '(^|[^0-9])7\s*KG' THEN 'FIXED'
    WHEN upper(name) ~ '(^|[^0-9])4\s*KG' THEN 'FIXED'
    ELSE 'PERCENTAGE'
  END,
  commission_value = CASE
    WHEN COALESCE(is_addon, false) = true
      OR COALESCE(skip_production, false) = true
      OR COALESCE(skip_iron, false) = true
      OR lower(COALESCE(category_name, service_category_group, '')) IN ('self service', 'self-service', 'minuman', 'ritel', 'delivery')
      OR upper(name) ~ '^(KOIN |SABUN|PLASTIK|PEWANGI|MINUMAN|DELIVERY PICK)'
      OR lower(name) IN ('washer karyawan', 'washer karywan', 'dryer karyawan')
    THEN 0
    WHEN upper(name) ~ '(^|[^0-9])7\s*KG' THEN 10500
    WHEN upper(name) ~ '(^|[^0-9])4\s*KG' THEN 6000
    WHEN upper(name) ~ '(SPREI|BEDCOVER|BED COVER|SELIMUT)' THEN 10
    ELSE 20
  END
WHERE commission_type = 'NONE' AND commission_value = 0;

-- Guard trigger: larang non-Owner mengubah kolom tarif jasa di public.services
CREATE OR REPLACE FUNCTION private.guard_service_commission_owner_only()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF (
    NEW.commission_type IS DISTINCT FROM OLD.commission_type
    OR NEW.commission_value IS DISTINCT FROM OLD.commission_value
    OR NEW.generate_production_unit IS DISTINCT FROM OLD.generate_production_unit
  ) THEN
    IF auth.uid() IS NOT NULL AND NOT (SELECT private.is_laundry_owner()) THEN
      RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat mengubah tarif atau konfigurasi jasa produksi.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_guard_service_commission_owner_only'
      AND tgrelid = 'public.services'::regclass
  ) THEN
    CREATE TRIGGER trg_guard_service_commission_owner_only
      BEFORE UPDATE ON public.services
      FOR EACH ROW
      EXECUTE FUNCTION private.guard_service_commission_owner_only();
  END IF;
END $$;

-- 2. Tabel Unit Kerja Produksi (public.production_work_units)
CREATE TABLE IF NOT EXISTS public.production_work_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  service_id UUID NULL REFERENCES public.services(id) ON DELETE SET NULL,
  service_name_snapshot TEXT NOT NULL,
  service_category_snapshot TEXT NULL,
  unit_index INTEGER NOT NULL CHECK (unit_index >= 1),
  unit_total_in_item INTEGER NOT NULL CHECK (unit_total_in_item >= 1),
  normal_unit_price_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_type_snapshot TEXT NOT NULL DEFAULT 'NONE' CHECK (
    commission_type_snapshot = ANY (ARRAY['NONE'::text, 'FIXED'::text, 'PERCENTAGE'::text])
  ),
  commission_value_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0,
  commission_amount_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0,
  adjusted_commission_type TEXT NULL CHECK (
    adjusted_commission_type IS NULL OR adjusted_commission_type = ANY (ARRAY['FIXED'::text, 'PERCENTAGE'::text])
  ),
  adjusted_commission_value NUMERIC(12,2) NULL,
  adjusted_commission_amount NUMERIC(12,2) NULL,
  adjustment_note TEXT NULL,
  adjusted_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  adjusted_at TIMESTAMPTZ NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status = ANY (ARRAY['PENDING'::text, 'IN_PROGRESS'::text, 'COMPLETED'::text, 'VOID'::text])
  ),
  assigned_staff_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_staff_name TEXT NULL,
  started_at TIMESTAMPTZ NULL,
  completed_at TIMESTAMPTZ NULL,
  completed_by_user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  completed_by_name TEXT NULL,
  completed_by_role TEXT NULL,
  is_assisted_close BOOLEAN NOT NULL DEFAULT false,
  pcs_count INTEGER NULL,
  rack_location TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pwu_store_status
  ON public.production_work_units (store_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pwu_order
  ON public.production_work_units (order_id, unit_index);
CREATE INDEX IF NOT EXISTS idx_pwu_staff_status
  ON public.production_work_units (assigned_staff_id, status, completed_at DESC);
CREATE INDEX IF NOT EXISTS idx_pwu_completed_at
  ON public.production_work_units (completed_at DESC)
  WHERE status = 'COMPLETED';

-- 3. RLS KETAT pada public.production_work_units:
--    SELECT/UPDATE/INSERT langsung HANYA untuk OWNER!
ALTER TABLE public.production_work_units ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'production_work_units'
      AND policyname = 'production_work_units_owner_all'
  ) THEN
    CREATE POLICY production_work_units_owner_all
      ON public.production_work_units
      FOR ALL
      TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- Helper internal: klasifikasi kategori tampilan unit (Kiloan / Satuan / Sepatu & Tas)
CREATE OR REPLACE FUNCTION private.resolve_unit_category_label(
  p_service_name TEXT,
  p_category_name TEXT,
  p_legacy_cat TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN upper(COALESCE(p_service_name, '')) ~ '(SEPATU|SHOES|SANDAL|\bBAG\b|\bTAS\b|HELM)'
      OR lower(COALESCE(p_category_name, '')) ~ '(sepatu|tas)'
    THEN 'Sepatu & Tas'
    WHEN upper(COALESCE(p_service_name, '')) ~ '(^|[^0-9])(4|7)\s*KG'
      OR lower(COALESCE(p_category_name, '')) ~ '(kiloan|express)'
      OR (lower(COALESCE(p_legacy_cat, '')) IN ('wash', 'ironing') AND upper(COALESCE(p_service_name, '')) ~ 'KG')
    THEN 'Kiloan'
    ELSE 'Satuan'
  END;
$$;

-- Helper internal: hitung komisi unit berdasarkan tipe, nilai, & harga normal katalog
CREATE OR REPLACE FUNCTION private.compute_unit_commission_amount(
  p_comm_type TEXT,
  p_comm_value NUMERIC,
  p_normal_price NUMERIC
)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_comm_type = 'FIXED' THEN GREATEST(0, ROUND(COALESCE(p_comm_value, 0)))
    WHEN p_comm_type = 'PERCENTAGE' THEN GREATEST(0, ROUND(COALESCE(p_normal_price, 0) * COALESCE(p_comm_value, 0) / 100.0))
    ELSE 0
  END;
$$;

-- 4. Trigger Otomatis: Generate Slot Produksi saat order_items dibuat
CREATE OR REPLACE FUNCTION private.trg_generate_production_units_on_order_item()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_svc public.services%ROWTYPE;
  v_has_svc BOOLEAN := false;
  v_generate BOOLEAN := false;
  v_comm_type TEXT := 'NONE';
  v_comm_val NUMERIC := 0;
  v_normal_price NUMERIC := COALESCE(NEW.service_price, 0);
  v_cat_label TEXT;
  v_slot_count INT;
  v_default_pcs INT;
  v_i INT;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  IF NOT FOUND OR v_order.execution_status = 'cancelled' OR COALESCE(v_order.is_instant_order, false) = true THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.is_addon, false) = true
     OR COALESCE(NEW.skip_production, false) = true
     OR COALESCE(NEW.skip_iron, false) = true THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_svc
  FROM public.services
  WHERE store_id = NEW.store_id
    AND lower(trim(name)) = lower(trim(NEW.service_name))
  ORDER BY is_active DESC, updated_at DESC
  LIMIT 1;

  IF FOUND THEN
    v_has_svc := true;
    v_generate := COALESCE(v_svc.generate_production_unit, true);
    v_comm_type := COALESCE(v_svc.commission_type, 'NONE');
    v_comm_val := COALESCE(v_svc.commission_value, 0);
    v_normal_price := CASE
      WHEN COALESCE(v_svc.unit_price, 0) > 0 THEN v_svc.unit_price
      WHEN COALESCE(v_svc.kilo_price, 0) > 0 THEN v_svc.kilo_price
      ELSE COALESCE(NEW.service_price, 0)
    END;
  ELSE
    v_generate := true;
    v_comm_type := CASE
      WHEN upper(NEW.service_name) ~ '(^|[^0-9])7\s*KG' THEN 'FIXED'
      WHEN upper(NEW.service_name) ~ '(^|[^0-9])4\s*KG' THEN 'FIXED'
      ELSE 'PERCENTAGE'
    END;
    v_comm_val := CASE
      WHEN upper(NEW.service_name) ~ '(^|[^0-9])7\s*KG' THEN 10500
      WHEN upper(NEW.service_name) ~ '(^|[^0-9])4\s*KG' THEN 6000
      WHEN upper(NEW.service_name) ~ '(SPREI|BEDCOVER|BED COVER|SELIMUT)' THEN 10
      ELSE 20
    END;
  END IF;

  IF NOT v_generate THEN
    RETURN NEW;
  END IF;

  v_cat_label := private.resolve_unit_category_label(
    NEW.service_name,
    CASE WHEN v_has_svc THEN COALESCE(v_svc.category_name, v_svc.service_category_group) ELSE NEW.service_category_group END,
    CASE WHEN v_has_svc THEN v_svc.category ELSE NEW.category END
  );

  v_slot_count := CASE
    WHEN upper(NEW.service_name) ~ '1\s*KG' THEN 1
    ELSE GREATEST(1, LEAST(50, FLOOR(COALESCE(NEW.quantity, 1))::int))
  END;

  v_default_pcs := CASE WHEN v_cat_label IN ('Satuan', 'Sepatu & Tas') THEN 1 ELSE NULL END;

  FOR v_i IN 1..v_slot_count LOOP
    INSERT INTO public.production_work_units (
      order_id, order_item_id, store_id, service_id,
      service_name_snapshot, service_category_snapshot,
      unit_index, unit_total_in_item,
      normal_unit_price_snapshot,
      commission_type_snapshot, commission_value_snapshot, commission_amount_snapshot,
      status, pcs_count
    ) VALUES (
      NEW.order_id, NEW.id, NEW.store_id, CASE WHEN v_has_svc THEN v_svc.id ELSE NULL END,
      NEW.service_name, v_cat_label,
      v_i, v_slot_count,
      v_normal_price,
      v_comm_type, v_comm_val, 0,
      'PENDING', v_default_pcs
    );
  END LOOP;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_order_items_generate_production_units'
      AND tgrelid = 'public.order_items'::regclass
  ) THEN
    CREATE TRIGGER trg_order_items_generate_production_units
      AFTER INSERT ON public.order_items
      FOR EACH ROW
      EXECUTE FUNCTION private.trg_generate_production_units_on_order_item();
  END IF;
END $$;

-- 5. Trigger Otomatis: VOID seluruh unit produksi jika order induk dibatalkan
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
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_orders_void_production_units_on_cancel'
      AND tgrelid = 'public.orders'::regclass
  ) THEN
    CREATE TRIGGER trg_orders_void_production_units_on_cancel
      AFTER UPDATE OF execution_status ON public.orders
      FOR EACH ROW
      EXECUTE FUNCTION private.trg_void_production_units_on_order_cancel();
  END IF;
END $$;

-- 6. Backfill aman HANYA untuk order yang saat ini masih aktif di lantai produksi
DO $$
DECLARE
  v_oi RECORD;
  v_svc public.services%ROWTYPE;
  v_has_svc BOOLEAN;
  v_generate BOOLEAN;
  v_comm_type TEXT;
  v_comm_val NUMERIC;
  v_normal_price NUMERIC;
  v_cat_label TEXT;
  v_slot_count INT;
  v_i INT;
BEGIN
  FOR v_oi IN
    SELECT oi.*, o.execution_status, o.ironing_staff_id, o.ironing_staff_name, o.ironing_started_at, o.rack_location
    FROM public.order_items oi
    INNER JOIN public.orders o ON o.id = oi.order_id
    WHERE o.execution_status IN ('in_queue', 'washer', 'dryer_done', 'ironing')
      AND COALESCE(o.is_instant_order, false) = false
      AND COALESCE(oi.is_addon, false) = false
      AND COALESCE(oi.skip_production, false) = false
      AND COALESCE(oi.skip_iron, false) = false
      AND NOT EXISTS (
        SELECT 1 FROM public.production_work_units pwu WHERE pwu.order_item_id = oi.id
      )
  LOOP
    v_has_svc := false;
    SELECT * INTO v_svc
    FROM public.services
    WHERE store_id = v_oi.store_id
      AND lower(trim(name)) = lower(trim(v_oi.service_name))
    ORDER BY is_active DESC, updated_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_has_svc := true;
      v_generate := COALESCE(v_svc.generate_production_unit, true);
      v_comm_type := COALESCE(v_svc.commission_type, 'NONE');
      v_comm_val := COALESCE(v_svc.commission_value, 0);
      v_normal_price := CASE WHEN COALESCE(v_svc.unit_price, 0) > 0 THEN v_svc.unit_price ELSE COALESCE(v_oi.service_price, 0) END;
    ELSE
      v_generate := true;
      v_comm_type := CASE WHEN upper(v_oi.service_name) ~ '(^|[^0-9])7\s*KG' THEN 'FIXED' WHEN upper(v_oi.service_name) ~ '(^|[^0-9])4\s*KG' THEN 'FIXED' ELSE 'PERCENTAGE' END;
      v_comm_val := CASE WHEN upper(v_oi.service_name) ~ '(^|[^0-9])7\s*KG' THEN 10500 WHEN upper(v_oi.service_name) ~ '(^|[^0-9])4\s*KG' THEN 6000 WHEN upper(v_oi.service_name) ~ '(SPREI|BEDCOVER|BED COVER|SELIMUT)' THEN 10 ELSE 20 END;
      v_normal_price := COALESCE(v_oi.service_price, 0);
    END IF;

    IF NOT v_generate THEN CONTINUE; END IF;

    v_cat_label := private.resolve_unit_category_label(
      v_oi.service_name,
      CASE WHEN v_has_svc THEN COALESCE(v_svc.category_name, v_svc.service_category_group) ELSE v_oi.service_category_group END,
      CASE WHEN v_has_svc THEN v_svc.category ELSE v_oi.category END
    );

    v_slot_count := CASE
      WHEN upper(v_oi.service_name) ~ '1\s*KG' THEN 1
      ELSE GREATEST(1, LEAST(50, FLOOR(COALESCE(v_oi.quantity, 1))::int))
    END;

    FOR v_i IN 1..v_slot_count LOOP
      INSERT INTO public.production_work_units (
        order_id, order_item_id, store_id, service_id,
        service_name_snapshot, service_category_snapshot,
        unit_index, unit_total_in_item,
        normal_unit_price_snapshot,
        commission_type_snapshot, commission_value_snapshot, commission_amount_snapshot,
        status,
        assigned_staff_id, assigned_staff_name, started_at,
        pcs_count, rack_location
      ) VALUES (
        v_oi.order_id, v_oi.id, v_oi.store_id, CASE WHEN v_has_svc THEN v_svc.id ELSE NULL END,
        v_oi.service_name, v_cat_label,
        v_i, v_slot_count,
        v_normal_price,
        v_comm_type, v_comm_val, 0,
        CASE WHEN v_oi.execution_status = 'ironing' AND v_oi.ironing_staff_id IS NOT NULL THEN 'IN_PROGRESS' ELSE 'PENDING' END,
        CASE WHEN v_oi.execution_status = 'ironing' THEN v_oi.ironing_staff_id ELSE NULL END,
        CASE WHEN v_oi.execution_status = 'ironing' THEN v_oi.ironing_staff_name ELSE NULL END,
        CASE WHEN v_oi.execution_status = 'ironing' THEN COALESCE(v_oi.ironing_started_at, now()) ELSE NULL END,
        CASE WHEN v_cat_label IN ('Satuan', 'Sepatu & Tas') THEN 1 ELSE NULL END,
        v_oi.rack_location
      );
    END LOOP;
  END LOOP;
END $$;

-- Helper internal: sinkronkan status order induk & peringatan selisih potong saat slot berubah
CREATE OR REPLACE FUNCTION private.sync_parent_order_from_units(
  p_order_id UUID,
  p_rack_location TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_total INT := 0;
  v_completed INT := 0;
  v_in_progress INT := 0;
  v_sum_pcs INT := 0;
  v_baseline_pcs INT;
  v_first_staff_id UUID;
  v_first_staff_name TEXT;
  v_first_started TIMESTAMPTZ;
  v_eff_rack TEXT;
  v_mismatch_note TEXT := NULL;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.execution_status IN ('cancelled', 'completed') THEN
    RETURN jsonb_build_object('synced', false);
  END IF;

  SELECT
    count(*) FILTER (WHERE status <> 'VOID'),
    count(*) FILTER (WHERE status = 'COMPLETED'),
    count(*) FILTER (WHERE status = 'IN_PROGRESS'),
    COALESCE(SUM(COALESCE(pcs_count, 0)) FILTER (WHERE status = 'COMPLETED'), 0)
  INTO v_total, v_completed, v_in_progress, v_sum_pcs
  FROM public.production_work_units
  WHERE order_id = p_order_id;

  IF v_total = 0 THEN
    RETURN jsonb_build_object('synced', false);
  END IF;

  v_eff_rack := COALESCE(NULLIF(trim(COALESCE(p_rack_location, '')), ''), v_order.rack_location);

  IF v_completed = v_total THEN
    v_baseline_pcs := COALESCE(v_order.dryer_pcs, v_order.washer_pcs, v_order.total_qty_pcs);
    IF v_baseline_pcs IS NOT NULL AND v_baseline_pcs > 0 AND v_sum_pcs > 0 AND v_sum_pcs <> v_baseline_pcs THEN
      v_mismatch_note := 'Selisih potong internal: awal kasir/dryer ' || v_baseline_pcs || ' pcs vs total selesai setrika ' || v_sum_pcs || ' pcs.';
    END IF;

    UPDATE public.orders
    SET execution_status = 'ready_for_pickup',
        ironing_completed_at = now(),
        ironing_pcs = CASE WHEN v_sum_pcs > 0 THEN v_sum_pcs ELSE ironing_pcs END,
        rack_location = v_eff_rack,
        rack_stored_at = COALESCE(rack_stored_at, now()),
        mismatch_stage = CASE WHEN v_mismatch_note IS NOT NULL THEN 'ironing' ELSE NULL END,
        mismatch_note = v_mismatch_note,
        updated_at = now()
    WHERE id = p_order_id;

    RETURN jsonb_build_object(
      'all_completed', true,
      'completed_count', v_completed,
      'total_count', v_total,
      'sum_pcs', v_sum_pcs,
      'baseline_pcs', v_baseline_pcs,
      'has_pcs_mismatch', (v_mismatch_note IS NOT NULL),
      'mismatch_note', v_mismatch_note,
      'rack_location', v_eff_rack
    );
  ELSIF v_in_progress > 0 OR v_completed > 0 THEN
    SELECT assigned_staff_id, assigned_staff_name, started_at
    INTO v_first_staff_id, v_first_staff_name, v_first_started
    FROM public.production_work_units
    WHERE order_id = p_order_id AND status IN ('IN_PROGRESS', 'COMPLETED')
    ORDER BY started_at ASC NULLS LAST
    LIMIT 1;

    UPDATE public.orders
    SET execution_status = 'ironing',
        ironing_staff_id = COALESCE(ironing_staff_id, v_first_staff_id),
        ironing_staff_name = COALESCE(ironing_staff_name, v_first_staff_name),
        ironing_started_at = COALESCE(ironing_started_at, v_first_started, now()),
        rack_location = v_eff_rack,
        updated_at = now()
    WHERE id = p_order_id;
  ELSE
    UPDATE public.orders
    SET execution_status = CASE WHEN execution_status = 'ironing' THEN 'dryer_done' ELSE execution_status END,
        ironing_staff_id = NULL,
        ironing_staff_name = NULL,
        ironing_started_at = NULL,
        updated_at = now()
    WHERE id = p_order_id;
  END IF;

  RETURN jsonb_build_object(
    'all_completed', false,
    'completed_count', v_completed,
    'total_count', v_total,
    'rack_location', v_eff_rack
  );
END;
$$;

-- 7. RPC NON-FINANCIAL READER (0 kolom harga/komisi!)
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
  WHERE u.store_id = p_store_id
    AND u.status <> 'VOID'
    AND (
      u.status IN ('PENDING', 'IN_PROGRESS')
      OR (
        u.status = 'COMPLETED'
        AND (
          (p_include_completed_since IS NOT NULL AND u.completed_at >= p_include_completed_since)
          OR EXISTS (
            SELECT 1 FROM public.orders o
            WHERE o.id = u.order_id AND o.execution_status IN ('dryer_done', 'ironing', 'ready_for_pickup')
          )
        )
      )
    )
  ORDER BY u.created_at ASC, u.unit_index ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_branch_production_work_units(UUID, TIMESTAMPTZ) TO authenticated;

-- 8. RPC ATOMIK #1: claim_production_unit
CREATE OR REPLACE FUNCTION public.claim_production_unit(p_unit_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_unit public.production_work_units%ROWTYPE;
  v_other_active_count INT := 0;
  v_sync JSONB;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun aktif tidak ditemukan.'; END IF;

  SELECT * INTO v_unit FROM public.production_work_units WHERE id = p_unit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unit produksi tidak ditemukan.'; END IF;
  IF NOT (SELECT private.can_access_store(v_unit.store_id)) THEN
    RAISE EXCEPTION 'Akses ditolak: unit ini bukan milik cabang Anda.';
  END IF;
  IF v_unit.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Unit ini sudah diklaim atau selesai (status: %).', v_unit.status;
  END IF;

  SELECT count(*) INTO v_other_active_count
  FROM public.production_work_units
  WHERE assigned_staff_id = v_actor.actor_id
    AND status = 'IN_PROGRESS'
    AND order_id <> v_unit.order_id;

  IF v_other_active_count >= 2 THEN
    RAISE EXCEPTION 'Anda masih memegang % unit aktif di nota lain. Selesaikan dulu sebelum mengambil nota baru.', v_other_active_count;
  END IF;

  UPDATE public.production_work_units
  SET status = 'IN_PROGRESS',
      assigned_staff_id = v_actor.actor_id,
      assigned_staff_name = v_actor.actor_name,
      started_at = now(),
      updated_at = now()
  WHERE id = v_unit.id;

  v_sync := private.sync_parent_order_from_units(v_unit.order_id, NULL);

  RETURN jsonb_build_object(
    'unit_id', v_unit.id,
    'order_id', v_unit.order_id,
    'status', 'IN_PROGRESS',
    'assigned_staff_id', v_actor.actor_id,
    'assigned_staff_name', v_actor.actor_name,
    'sync', v_sync
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_production_unit(UUID) TO authenticated;

-- 9. RPC ATOMIK #2: claim_all_order_units
CREATE OR REPLACE FUNCTION public.claim_all_order_units(p_order_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_order public.orders%ROWTYPE;
  v_other_active_count INT := 0;
  v_claimed_count INT := 0;
  v_sync JSONB;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun aktif tidak ditemukan.'; END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Nota tidak ditemukan.'; END IF;
  IF NOT (SELECT private.can_access_store(v_order.store_id)) THEN
    RAISE EXCEPTION 'Akses ditolak: nota bukan milik cabang Anda.';
  END IF;

  SELECT count(*) INTO v_other_active_count
  FROM public.production_work_units
  WHERE assigned_staff_id = v_actor.actor_id
    AND status = 'IN_PROGRESS'
    AND order_id <> p_order_id;

  IF v_other_active_count >= 2 THEN
    RAISE EXCEPTION 'Anda masih memegang % unit aktif di nota lain. Selesaikan dulu sebelum mengambil semua unit di nota baru.', v_other_active_count;
  END IF;

  WITH updated AS (
    UPDATE public.production_work_units
    SET status = 'IN_PROGRESS',
        assigned_staff_id = v_actor.actor_id,
        assigned_staff_name = v_actor.actor_name,
        started_at = now(),
        updated_at = now()
    WHERE order_id = p_order_id
      AND status = 'PENDING'
    RETURNING id
  )
  SELECT count(*) INTO v_claimed_count FROM updated;

  IF v_claimed_count = 0 THEN
    RAISE EXCEPTION 'Tidak ada sisa unit PENDING pada nota ini.';
  END IF;

  v_sync := private.sync_parent_order_from_units(p_order_id, NULL);

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'claimed_count', v_claimed_count,
    'assigned_staff_name', v_actor.actor_name,
    'sync', v_sync
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.claim_all_order_units(UUID) TO authenticated;

-- 10. RPC ATOMIK #3: release_production_unit
CREATE OR REPLACE FUNCTION public.release_production_unit(p_unit_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_unit public.production_work_units%ROWTYPE;
  v_sync JSONB;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun aktif tidak ditemukan.'; END IF;

  SELECT * INTO v_unit FROM public.production_work_units WHERE id = p_unit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unit produksi tidak ditemukan.'; END IF;
  IF NOT (SELECT private.can_access_store(v_unit.store_id)) THEN
    RAISE EXCEPTION 'Akses ditolak: unit bukan milik cabang Anda.';
  END IF;
  IF v_unit.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION 'Hanya unit berstatus IN_PROGRESS yang bisa dibatalkan klaimnya.';
  END IF;
  IF v_unit.assigned_staff_id IS DISTINCT FROM v_actor.actor_id
     AND v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang') THEN
    RAISE EXCEPTION 'Anda hanya dapat membatalkan klaim unit milik Anda sendiri.';
  END IF;

  UPDATE public.production_work_units
  SET status = 'PENDING',
      assigned_staff_id = NULL,
      assigned_staff_name = NULL,
      started_at = NULL,
      updated_at = now()
  WHERE id = v_unit.id;

  v_sync := private.sync_parent_order_from_units(v_unit.order_id, NULL);
  RETURN jsonb_build_object('unit_id', v_unit.id, 'status', 'PENDING', 'sync', v_sync);
END;
$$;

GRANT EXECUTE ON FUNCTION public.release_production_unit(UUID) TO authenticated;

-- 11. RPC ATOMIK #4: complete_production_unit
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

GRANT EXECUTE ON FUNCTION public.complete_production_unit(UUID, INTEGER, TEXT) TO authenticated;

-- 12. RPC ATOMIK #5: assisted_complete_production_unit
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

GRANT EXECUTE ON FUNCTION public.assisted_complete_production_unit(UUID, INTEGER, TEXT) TO authenticated;

-- 13. RPC ATOMIK #6: reassign_production_unit
CREATE OR REPLACE FUNCTION public.reassign_production_unit(
  p_unit_id UUID,
  p_new_staff_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_unit public.production_work_units%ROWTYPE;
  v_new_staff RECORD;
  v_sync JSONB;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang', 'kasir') THEN
    RAISE EXCEPTION 'Hanya Kasir cabang, Manager, atau Owner yang dapat mengalihkan pekerja unit.';
  END IF;

  SELECT * INTO v_unit FROM public.production_work_units WHERE id = p_unit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unit produksi tidak ditemukan.'; END IF;
  IF NOT (SELECT private.can_access_store(v_unit.store_id)) THEN
    RAISE EXCEPTION 'Akses ditolak: unit bukan milik cabang Anda.';
  END IF;
  IF v_unit.status NOT IN ('PENDING', 'IN_PROGRESS') THEN
    RAISE EXCEPTION 'Hanya unit PENDING atau IN_PROGRESS yang dapat dialihkan.';
  END IF;

  IF p_new_staff_id IS NULL THEN
    UPDATE public.production_work_units
    SET status = 'PENDING',
        assigned_staff_id = NULL,
        assigned_staff_name = NULL,
        started_at = NULL,
        updated_at = now()
    WHERE id = v_unit.id;
  ELSE
    SELECT id, COALESCE(NULLIF(trim(full_name), ''), email) AS display_name, store_id, app_role, is_active
    INTO v_new_staff
    FROM public.users
    WHERE id = p_new_staff_id;

    IF NOT FOUND OR COALESCE(v_new_staff.is_active, false) = false THEN
      RAISE EXCEPTION 'Staf pengganti tidak ditemukan atau nonaktif.';
    END IF;
    IF v_new_staff.app_role NOT IN ('owner', 'manager', 'kepala_cabang')
       AND v_new_staff.store_id IS DISTINCT FROM v_unit.store_id THEN
      RAISE EXCEPTION 'Staf pengganti tidak terdaftar pada cabang yang sama.';
    END IF;

    UPDATE public.production_work_units
    SET status = 'IN_PROGRESS',
        assigned_staff_id = v_new_staff.id,
        assigned_staff_name = v_new_staff.display_name,
        started_at = now(),
        updated_at = now()
    WHERE id = v_unit.id;
  END IF;

  v_sync := private.sync_parent_order_from_units(v_unit.order_id, NULL);

  RETURN jsonb_build_object(
    'unit_id', v_unit.id,
    'status', CASE WHEN p_new_staff_id IS NULL THEN 'PENDING' ELSE 'IN_PROGRESS' END,
    'assigned_staff_id', p_new_staff_id,
    'assigned_staff_name', CASE WHEN p_new_staff_id IS NULL THEN NULL ELSE v_new_staff.display_name END,
    'sync', v_sync
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.reassign_production_unit(UUID, UUID) TO authenticated;

-- 14. RPC KHUSUS OWNER #7: owner_update_service_commission
CREATE OR REPLACE FUNCTION public.owner_update_service_commission(
  p_service_ids UUID[],
  p_commission_type TEXT,
  p_commission_value NUMERIC,
  p_generate_production_unit BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_type TEXT := upper(trim(COALESCE(p_commission_type, 'NONE')));
  v_val NUMERIC := GREATEST(0, COALESCE(p_commission_value, 0));
  v_updated_services INT := 0;
  v_updated_open_units INT := 0;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat mengatur tarif jasa produksi.';
  END IF;
  IF v_type NOT IN ('NONE', 'FIXED', 'PERCENTAGE') THEN
    RAISE EXCEPTION 'Tipe jasa tidak valid (%).', v_type;
  END IF;
  IF v_type = 'PERCENTAGE' AND v_val > 100 THEN
    RAISE EXCEPTION 'Persentase jasa tidak boleh lebih dari 100%%.';
  END IF;

  WITH upd AS (
    UPDATE public.services
    SET commission_type = v_type,
        commission_value = CASE WHEN v_type = 'NONE' THEN 0 ELSE v_val END,
        generate_production_unit = COALESCE(p_generate_production_unit, generate_production_unit),
        updated_at = now()
    WHERE id = ANY(p_service_ids)
    RETURNING id
  )
  SELECT count(*) INTO v_updated_services FROM upd;

  WITH upd_units AS (
    UPDATE public.production_work_units
    SET commission_type_snapshot = v_type,
        commission_value_snapshot = CASE WHEN v_type = 'NONE' THEN 0 ELSE v_val END,
        updated_at = now()
    WHERE service_id = ANY(p_service_ids)
      AND status IN ('PENDING', 'IN_PROGRESS')
    RETURNING id
  )
  SELECT count(*) INTO v_updated_open_units FROM upd_units;

  RETURN jsonb_build_object(
    'updated_services', v_updated_services,
    'updated_open_units', v_updated_open_units
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.owner_update_service_commission(UUID[], TEXT, NUMERIC, BOOLEAN) TO authenticated;

-- 15. RPC KHUSUS OWNER #8: owner_adjust_unit_commission
CREATE OR REPLACE FUNCTION public.owner_adjust_unit_commission(
  p_unit_id UUID,
  p_adjusted_type TEXT,
  p_adjusted_value NUMERIC,
  p_adjustment_note TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_unit public.production_work_units%ROWTYPE;
  v_type TEXT := upper(trim(COALESCE(p_adjusted_type, '')));
  v_val NUMERIC := GREATEST(0, COALESCE(p_adjusted_value, 0));
  v_note TEXT := trim(COALESCE(p_adjustment_note, ''));
  v_amount NUMERIC;
  v_updated public.production_work_units%ROWTYPE;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat menyesuaikan jasa unit produksi.';
  END IF;
  IF v_type NOT IN ('FIXED', 'PERCENTAGE') THEN
    RAISE EXCEPTION 'Tipe penyesuaian harus FIXED atau PERCENTAGE.';
  END IF;
  IF v_type = 'PERCENTAGE' AND v_val > 100 THEN
    RAISE EXCEPTION 'Persentase penyesuaian tidak boleh lebih dari 100%%.';
  END IF;
  IF length(v_note) < 3 THEN
    RAISE EXCEPTION 'Catatan alasan penyesuaian wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_unit FROM public.production_work_units WHERE id = p_unit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unit produksi tidak ditemukan.'; END IF;
  IF v_unit.status <> 'COMPLETED' THEN
    RAISE EXCEPTION 'Penyesuaian jasa hanya dapat dilakukan pada unit berstatus COMPLETED.';
  END IF;

  v_amount := private.compute_unit_commission_amount(v_type, v_val, v_unit.normal_unit_price_snapshot);

  UPDATE public.production_work_units
  SET adjusted_commission_type = v_type,
      adjusted_commission_value = v_val,
      adjusted_commission_amount = v_amount,
      adjustment_note = v_note,
      adjusted_by = v_uid,
      adjusted_at = now(),
      updated_at = now()
  WHERE id = v_unit.id
  RETURNING * INTO v_updated;

  RETURN to_jsonb(v_updated);
END;
$$;

GRANT EXECUTE ON FUNCTION public.owner_adjust_unit_commission(UUID, TEXT, NUMERIC, TEXT) TO authenticated;

-- 16. RPC KHUSUS OWNER #9: owner_recalculate_period_commissions
CREATE OR REPLACE FUNCTION public.owner_recalculate_period_commissions(
  p_start_at TIMESTAMPTZ,
  p_end_at TIMESTAMPTZ,
  p_store_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_recalc_count INT := 0;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat menghitung ulang tarif jasa periode.';
  END IF;

  WITH recalc AS (
    UPDATE public.production_work_units u
    SET commission_type_snapshot = s.commission_type,
        commission_value_snapshot = s.commission_value,
        commission_amount_snapshot = private.compute_unit_commission_amount(
          s.commission_type,
          s.commission_value,
          u.normal_unit_price_snapshot
        ),
        updated_at = now()
    FROM public.services s
    WHERE u.service_id = s.id
      AND u.status = 'COMPLETED'
      AND u.adjusted_commission_amount IS NULL
      AND u.completed_at >= p_start_at
      AND u.completed_at <= p_end_at
      AND (p_store_id IS NULL OR u.store_id = p_store_id)
    RETURNING u.id
  )
  SELECT count(*) INTO v_recalc_count FROM recalc;

  RETURN jsonb_build_object('recalculated_units', v_recalc_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.owner_recalculate_period_commissions(TIMESTAMPTZ, TIMESTAMPTZ, UUID) TO authenticated;

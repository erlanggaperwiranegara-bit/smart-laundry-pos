-- Additive Warehouse & Branch Distribution upgrade (Packages 1-4):
-- 1. master_items (unique name_normalized, unit, min_stock, current_stock, is_active)
-- 2. warehouse_audit_logs (isolated from POS public.audit_logs!)
-- 3. Additive columns on warehouse_transactions (master_item_id, unit_snapshot, journal_type,
--    status, ref_tx_id, void_*, received_*) + safe backfill preserving existing "Plastik 50" row.
-- 4. Atomic SECURITY DEFINER RPCs for create/import/in/out/adjust/void/edit-owner/confirm-receipt.
-- ZERO DROP, ZERO DELETE, ZERO changes to non-warehouse tables.

CREATE OR REPLACE FUNCTION public.normalize_warehouse_item_name(p_name TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT lower(regexp_replace(trim(COALESCE(p_name, '')), '\s+', ' ', 'g'));
$$;

-- 1. Master Barang table
CREATE TABLE IF NOT EXISTS public.master_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  name_normalized TEXT NOT NULL UNIQUE,
  unit TEXT NOT NULL,
  min_stock NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  current_stock NUMERIC(12,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_master_items_active_name
  ON public.master_items (is_active, name);

ALTER TABLE public.master_items ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'master_items' AND policyname = 'master_items_select_owner_or_manager'
  ) THEN
    CREATE POLICY master_items_select_owner_or_manager
      ON public.master_items
      FOR SELECT
      TO authenticated
      USING ((SELECT private.current_app_role()) = ANY (ARRAY['owner'::text, 'manager'::text, 'kepala_cabang'::text]));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'master_items' AND policyname = 'master_items_write_owner_only'
  ) THEN
    CREATE POLICY master_items_write_owner_only
      ON public.master_items
      FOR INSERT
      TO authenticated
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'master_items' AND policyname = 'master_items_update_owner_only'
  ) THEN
    CREATE POLICY master_items_update_owner_only
      ON public.master_items
      FOR UPDATE
      TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- 2. Dedicated Warehouse Audit Logs table (strictly separate from POS public.audit_logs)
CREATE TABLE IF NOT EXISTS public.warehouse_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT 'System',
  role TEXT NOT NULL DEFAULT 'manager',
  before_value JSONB NULL,
  after_value JSONB NULL,
  reason TEXT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_warehouse_audit_logs_ts
  ON public.warehouse_audit_logs (timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_warehouse_audit_logs_entity
  ON public.warehouse_audit_logs (entity, entity_id);

ALTER TABLE public.warehouse_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'warehouse_audit_logs' AND policyname = 'warehouse_audit_select_owner_or_manager'
  ) THEN
    CREATE POLICY warehouse_audit_select_owner_or_manager
      ON public.warehouse_audit_logs
      FOR SELECT
      TO authenticated
      USING ((SELECT private.current_app_role()) = ANY (ARRAY['owner'::text, 'manager'::text, 'kepala_cabang'::text]));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'warehouse_audit_logs' AND policyname = 'warehouse_audit_insert_owner_or_manager'
  ) THEN
    CREATE POLICY warehouse_audit_insert_owner_or_manager
      ON public.warehouse_audit_logs
      FOR INSERT
      TO authenticated
      WITH CHECK (
        actor_id = (SELECT auth.uid())
        AND (SELECT private.current_app_role()) = ANY (ARRAY['owner'::text, 'manager'::text, 'kepala_cabang'::text])
      );
  END IF;
END $$;

-- 3. Additive columns on warehouse_transactions (zero destructive constraint changes)
ALTER TABLE public.warehouse_transactions
  ADD COLUMN IF NOT EXISTS master_item_id UUID NULL REFERENCES public.master_items(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS unit_snapshot TEXT NULL,
  ADD COLUMN IF NOT EXISTS journal_type TEXT NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS ref_tx_id UUID NULL REFERENCES public.warehouse_transactions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS void_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS voided_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS voided_by_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS received_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS received_by_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS receive_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'warehouse_transactions_journal_type_check'
      AND conrelid = 'public.warehouse_transactions'::regclass
  ) THEN
    ALTER TABLE public.warehouse_transactions
      ADD CONSTRAINT warehouse_transactions_journal_type_check
      CHECK (journal_type = ANY (ARRAY['IN'::text, 'OUT'::text, 'ADJUST'::text, 'VOID_REVERSAL'::text]));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'warehouse_transactions_status_check'
      AND conrelid = 'public.warehouse_transactions'::regclass
  ) THEN
    ALTER TABLE public.warehouse_transactions
      ADD CONSTRAINT warehouse_transactions_status_check
      CHECK (status = ANY (ARRAY['ACTIVE'::text, 'SHIPPED'::text, 'RECEIVED'::text, 'VOIDED'::text]));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_warehouse_tx_master_item
  ON public.warehouse_transactions (master_item_id, tx_date DESC);

CREATE INDEX IF NOT EXISTS idx_warehouse_tx_status_journal
  ON public.warehouse_transactions (journal_type, status, tx_date DESC);

-- 4. Safe idempotent backfill of existing warehouse_transactions (preserves "Plastik 50" & net stock)
DO $$
DECLARE
  v_rec RECORD;
  v_item_id UUID;
BEGIN
  FOR v_rec IN
    SELECT
      public.normalize_warehouse_item_name(wt.item_name) AS norm_name,
      (ARRAY_AGG(trim(wt.item_name) ORDER BY wt.created_at ASC))[1] AS display_name,
      COALESCE(
        NULLIF(trim((ARRAY_AGG(wt.category_unit ORDER BY CASE WHEN trim(COALESCE(wt.category_unit,'')) NOT IN ('','-') THEN 0 ELSE 1 END, wt.created_at DESC))[1]), ''),
        '-'
      ) AS resolved_unit,
      SUM(CASE WHEN wt.tx_type = 'in' THEN wt.quantity ELSE -wt.quantity END) AS net_stock
    FROM public.warehouse_transactions wt
    WHERE wt.master_item_id IS NULL
      AND trim(COALESCE(wt.item_name, '')) <> ''
    GROUP BY public.normalize_warehouse_item_name(wt.item_name)
  LOOP
    INSERT INTO public.master_items (name, name_normalized, unit, min_stock, current_stock, is_active)
    VALUES (v_rec.display_name, v_rec.norm_name, v_rec.resolved_unit, 0, COALESCE(v_rec.net_stock, 0), true)
    ON CONFLICT (name_normalized) DO NOTHING;

    SELECT id INTO v_item_id
    FROM public.master_items
    WHERE name_normalized = v_rec.norm_name
    LIMIT 1;

    UPDATE public.warehouse_transactions wt
    SET master_item_id = v_item_id,
        unit_snapshot = COALESCE(NULLIF(trim(wt.unit_snapshot), ''), COALESCE(NULLIF(trim(wt.category_unit), ''), '-')),
        journal_type = CASE WHEN wt.tx_type = 'out' THEN 'OUT' ELSE 'IN' END,
        status = CASE WHEN wt.tx_type = 'out' THEN 'SHIPPED' ELSE 'ACTIVE' END
    WHERE wt.master_item_id IS NULL
      AND public.normalize_warehouse_item_name(wt.item_name) = v_rec.norm_name;
  END LOOP;
END $$;

-- 5. Internal helper for warehouse actor validation
CREATE OR REPLACE FUNCTION private.get_warehouse_actor()
RETURNS TABLE(actor_id UUID, actor_name TEXT, actor_role TEXT, is_owner BOOLEAN)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    u.id,
    COALESCE(NULLIF(trim(u.full_name), ''), u.email, 'Petugas'),
    CASE
      WHEN u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner' THEN 'owner'
      ELSE COALESCE(u.app_role, 'kasir')
    END,
    (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
  FROM public.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
  LIMIT 1;
$$;

-- 6. RPC: Create Master Item (+ optional initial stock atomic ADJUST journal) — Owner only
CREATE OR REPLACE FUNCTION public.warehouse_create_master_item(
  p_name TEXT,
  p_unit TEXT,
  p_min_stock NUMERIC DEFAULT 0,
  p_initial_stock NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_clean_name TEXT := regexp_replace(trim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_norm_name TEXT := public.normalize_warehouse_item_name(p_name);
  v_clean_unit TEXT := trim(COALESCE(p_unit, ''));
  v_min NUMERIC := COALESCE(p_min_stock, 0);
  v_init NUMERIC := COALESCE(p_initial_stock, 0);
  v_item public.master_items%ROWTYPE;
  v_tx public.warehouse_transactions%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat menambahkan Master Barang baru.';
  END IF;

  IF v_clean_name = '' THEN
    RAISE EXCEPTION 'Nama barang wajib diisi.';
  END IF;
  IF v_clean_unit = '' THEN
    RAISE EXCEPTION 'Satuan barang wajib diisi.';
  END IF;
  IF v_min < 0 THEN
    RAISE EXCEPTION 'Stok minimal tidak boleh negatif.';
  END IF;
  IF v_init < 0 THEN
    RAISE EXCEPTION 'Stok awal tidak boleh negatif.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.master_items WHERE name_normalized = v_norm_name) THEN
    RAISE EXCEPTION 'Barang dengan nama "%" sudah terdaftar di Master Barang.', v_clean_name;
  END IF;

  INSERT INTO public.master_items (name, name_normalized, unit, min_stock, current_stock, is_active)
  VALUES (v_clean_name, v_norm_name, v_clean_unit, v_min, v_init, true)
  RETURNING * INTO v_item;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'master_item', v_item.id::text, 'CREATE_ITEM',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    NULL, to_jsonb(v_item), 'Tambah barang baru di Master Barang'
  );

  IF v_init > 0 THEN
    INSERT INTO public.warehouse_transactions (
      tx_type, journal_type, status, tx_date,
      master_item_id, item_name, category_unit, unit_snapshot,
      quantity, notes, recorded_by_name
    ) VALUES (
      'in', 'ADJUST', 'ACTIVE', (now() AT TIME ZONE 'Asia/Jakarta')::date,
      v_item.id, v_item.name, v_item.unit, v_item.unit,
      v_init, 'Saldo awal barang baru', v_actor.actor_name
    ) RETURNING * INTO v_tx;

    INSERT INTO public.warehouse_audit_logs (
      entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
    ) VALUES (
      'warehouse_transaction', v_tx.id::text, 'ADJUST',
      v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
      jsonb_build_object('current_stock', 0),
      jsonb_build_object('current_stock', v_init, 'tx_id', v_tx.id, 'quantity', v_init),
      'Saldo awal barang baru'
    );
  END IF;

  RETURN to_jsonb(v_item);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_create_master_item(TEXT, TEXT, NUMERIC, NUMERIC) TO authenticated;

-- 7. RPC: Update Master Item metadata (NEVER touches current_stock) — Owner only
CREATE OR REPLACE FUNCTION public.warehouse_update_master_item(
  p_item_id UUID,
  p_name TEXT,
  p_unit TEXT,
  p_min_stock NUMERIC DEFAULT 0,
  p_is_active BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.master_items%ROWTYPE;
  v_new public.master_items%ROWTYPE;
  v_clean_name TEXT := regexp_replace(trim(COALESCE(p_name, '')), '\s+', ' ', 'g');
  v_norm_name TEXT := public.normalize_warehouse_item_name(p_name);
  v_clean_unit TEXT := trim(COALESCE(p_unit, ''));
  v_min NUMERIC := COALESCE(p_min_stock, 0);
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengubah Master Barang.';
  END IF;

  SELECT * INTO v_old FROM public.master_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Master barang tidak ditemukan.';
  END IF;
  IF v_clean_name = '' OR v_clean_unit = '' THEN
    RAISE EXCEPTION 'Nama barang dan satuan wajib diisi.';
  END IF;
  IF v_min < 0 THEN
    RAISE EXCEPTION 'Stok minimal tidak boleh negatif.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.master_items
    WHERE name_normalized = v_norm_name AND id <> p_item_id
  ) THEN
    RAISE EXCEPTION 'Nama barang "%" sudah dipakai barang lain.', v_clean_name;
  END IF;

  UPDATE public.master_items
  SET name = v_clean_name,
      name_normalized = v_norm_name,
      unit = v_clean_unit,
      min_stock = v_min,
      is_active = COALESCE(p_is_active, true),
      updated_at = now()
  WHERE id = p_item_id
  RETURNING * INTO v_new;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'master_item', p_item_id::text, 'UPDATE_ITEM',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    to_jsonb(v_old), to_jsonb(v_new), 'Perbarui informasi Master Barang'
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_update_master_item(UUID, TEXT, TEXT, NUMERIC, BOOLEAN) TO authenticated;

-- 8. RPC: Bulk Import Master Items (+ optional initial stock ADJUST journal; NEVER overwrites existing current_stock!)
CREATE OR REPLACE FUNCTION public.warehouse_import_master_items(
  p_items JSONB,
  p_update_existing_meta BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_elem JSONB;
  v_clean_name TEXT;
  v_norm_name TEXT;
  v_clean_unit TEXT;
  v_min NUMERIC;
  v_init NUMERIC;
  v_existing public.master_items%ROWTYPE;
  v_created public.master_items%ROWTYPE;
  v_tx public.warehouse_transactions%ROWTYPE;
  v_inserted INT := 0;
  v_updated INT := 0;
  v_skipped INT := 0;
  v_adjusted INT := 0;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengimpor Master Barang.';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Format daftar barang tidak valid.';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_clean_name := regexp_replace(trim(COALESCE(v_elem ->> 'name', '')), '\s+', ' ', 'g');
    v_norm_name := public.normalize_warehouse_item_name(v_clean_name);
    v_clean_unit := trim(COALESCE(v_elem ->> 'unit', ''));
    v_min := COALESCE(NULLIF(trim(COALESCE(v_elem ->> 'min_stock', '')), '')::numeric, 0);
    v_init := COALESCE(NULLIF(trim(COALESCE(v_elem ->> 'initial_stock', '')), '')::numeric, 0);

    IF v_clean_name = '' OR v_clean_unit = '' OR v_min < 0 OR v_init < 0 THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    SELECT * INTO v_existing
    FROM public.master_items
    WHERE name_normalized = v_norm_name
    FOR UPDATE;

    IF FOUND THEN
      IF p_update_existing_meta THEN
        UPDATE public.master_items
        SET unit = v_clean_unit,
            min_stock = v_min,
            updated_at = now()
        WHERE id = v_existing.id;

        INSERT INTO public.warehouse_audit_logs (
          entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
        ) VALUES (
          'master_item', v_existing.id::text, 'IMPORT_ITEM',
          v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
          jsonb_build_object('unit', v_existing.unit, 'min_stock', v_existing.min_stock, 'current_stock', v_existing.current_stock),
          jsonb_build_object('unit', v_clean_unit, 'min_stock', v_min, 'current_stock', v_existing.current_stock),
          'Import massal: perbarui satuan/stok minimal tanpa mengubah stok berjalan'
        );
        v_updated := v_updated + 1;
      ELSE
        v_skipped := v_skipped + 1;
      END IF;
      CONTINUE;
    END IF;

    INSERT INTO public.master_items (name, name_normalized, unit, min_stock, current_stock, is_active)
    VALUES (v_clean_name, v_norm_name, v_clean_unit, v_min, v_init, true)
    RETURNING * INTO v_created;

    INSERT INTO public.warehouse_audit_logs (
      entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
    ) VALUES (
      'master_item', v_created.id::text, 'IMPORT_ITEM',
      v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
      NULL, to_jsonb(v_created), 'Import massal Master Barang'
    );
    v_inserted := v_inserted + 1;

    IF v_init > 0 THEN
      INSERT INTO public.warehouse_transactions (
        tx_type, journal_type, status, tx_date,
        master_item_id, item_name, category_unit, unit_snapshot,
        quantity, notes, recorded_by_name
      ) VALUES (
        'in', 'ADJUST', 'ACTIVE', (now() AT TIME ZONE 'Asia/Jakarta')::date,
        v_created.id, v_created.name, v_created.unit, v_created.unit,
        v_init, 'Saldo awal import', v_actor.actor_name
      ) RETURNING * INTO v_tx;

      INSERT INTO public.warehouse_audit_logs (
        entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
      ) VALUES (
        'warehouse_transaction', v_tx.id::text, 'ADJUST',
        v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
        jsonb_build_object('current_stock', 0),
        jsonb_build_object('current_stock', v_init, 'tx_id', v_tx.id, 'quantity', v_init),
        'Saldo awal import'
      );
      v_adjusted := v_adjusted + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'inserted', v_inserted,
    'updated', v_updated,
    'skipped', v_skipped,
    'adjusted', v_adjusted
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_import_master_items(JSONB, BOOLEAN) TO authenticated;

-- 9. RPC: Atomic Stock IN (Supplier -> Gudang Pusat)
CREATE OR REPLACE FUNCTION public.warehouse_record_stock_in(
  p_master_item_id UUID,
  p_tx_date DATE,
  p_quantity NUMERIC,
  p_supplier TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_item public.master_items%ROWTYPE;
  v_before NUMERIC;
  v_after NUMERIC;
  v_tx public.warehouse_transactions%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang') THEN
    RAISE EXCEPTION 'Hanya Owner atau Manager yang dapat mencatat barang masuk gudang.';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Jumlah (Qty) barang masuk harus lebih dari 0.';
  END IF;

  SELECT * INTO v_item FROM public.master_items WHERE id = p_master_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Barang tidak ditemukan di Master Barang.';
  END IF;
  IF NOT v_item.is_active THEN
    RAISE EXCEPTION 'Barang "%" sedang nonaktif di Master Barang.', v_item.name;
  END IF;

  v_before := v_item.current_stock;
  v_after := v_before + p_quantity;

  UPDATE public.master_items
  SET current_stock = v_after,
      updated_at = now()
  WHERE id = v_item.id;

  INSERT INTO public.warehouse_transactions (
    tx_type, journal_type, status, tx_date,
    master_item_id, item_name, category_unit, unit_snapshot,
    quantity, supplier_or_source, notes, recorded_by_name
  ) VALUES (
    'in', 'IN', 'ACTIVE', COALESCE(p_tx_date, (now() AT TIME ZONE 'Asia/Jakarta')::date),
    v_item.id, v_item.name, v_item.unit, v_item.unit,
    p_quantity, NULLIF(trim(COALESCE(p_supplier, '')), ''),
    NULLIF(trim(COALESCE(p_notes, '')), ''), v_actor.actor_name
  ) RETURNING * INTO v_tx;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_tx.id::text, 'STOCK_IN',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_before),
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_after, 'quantity', p_quantity, 'supplier', v_tx.supplier_or_source),
    COALESCE(v_tx.notes, 'Barang masuk dari supplier')
  );

  RETURN to_jsonb(v_tx);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_record_stock_in(UUID, DATE, NUMERIC, TEXT, TEXT) TO authenticated;

-- 10. RPC: Atomic Stock OUT (Gudang Pusat -> Cabang Tujuan, status SHIPPED, rejects if current_stock < qty)
CREATE OR REPLACE FUNCTION public.warehouse_record_stock_out(
  p_master_item_id UUID,
  p_target_store_id UUID,
  p_tx_date DATE,
  p_quantity NUMERIC,
  p_receiver_name TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_item public.master_items%ROWTYPE;
  v_before NUMERIC;
  v_after NUMERIC;
  v_tx public.warehouse_transactions%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang') THEN
    RAISE EXCEPTION 'Hanya Owner atau Manager yang dapat mencatat distribusi barang keluar.';
  END IF;

  IF p_target_store_id IS NULL THEN
    RAISE EXCEPTION 'Cabang tujuan wajib dipilih.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stores WHERE id = p_target_store_id) THEN
    RAISE EXCEPTION 'Cabang tujuan tidak valid.';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Jumlah (Qty) barang keluar harus lebih dari 0.';
  END IF;

  SELECT * INTO v_item FROM public.master_items WHERE id = p_master_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Barang tidak ditemukan di Master Barang.';
  END IF;
  IF NOT v_item.is_active THEN
    RAISE EXCEPTION 'Barang "%" sedang nonaktif di Master Barang.', v_item.name;
  END IF;

  v_before := v_item.current_stock;
  IF v_before < p_quantity THEN
    RAISE EXCEPTION 'Stok "%" tidak mencukupi (tersedia: % %, diminta: % %). Silakan isi saldo awal terlebih dahulu melalui tab "Penyesuaian Stok" atau catat Barang Masuk.',
      v_item.name, v_before, v_item.unit, p_quantity, v_item.unit;
  END IF;

  v_after := v_before - p_quantity;

  UPDATE public.master_items
  SET current_stock = v_after,
      updated_at = now()
  WHERE id = v_item.id;

  INSERT INTO public.warehouse_transactions (
    tx_type, journal_type, status, tx_date,
    master_item_id, item_name, category_unit, unit_snapshot,
    quantity, target_store_id, receiver_name, notes, recorded_by_name
  ) VALUES (
    'out', 'OUT', 'SHIPPED', COALESCE(p_tx_date, (now() AT TIME ZONE 'Asia/Jakarta')::date),
    v_item.id, v_item.name, v_item.unit, v_item.unit,
    p_quantity, p_target_store_id,
    NULLIF(trim(COALESCE(p_receiver_name, '')), ''),
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    v_actor.actor_name
  ) RETURNING * INTO v_tx;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_tx.id::text, 'STOCK_OUT',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_before),
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_after, 'quantity', p_quantity, 'target_store_id', p_target_store_id, 'status', 'SHIPPED'),
    COALESCE(v_tx.notes, 'Distribusi barang keluar ke cabang')
  );

  RETURN to_jsonb(v_tx);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_record_stock_out(UUID, UUID, DATE, NUMERIC, TEXT, TEXT) TO authenticated;

-- 11. RPC: Atomic Stock Adjustment (Tab Penyesuaian Stok — Saldo Awal / Opname)
CREATE OR REPLACE FUNCTION public.warehouse_record_adjustment(
  p_master_item_id UUID,
  p_tx_date DATE,
  p_delta NUMERIC,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_item public.master_items%ROWTYPE;
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_before NUMERIC;
  v_after NUMERIC;
  v_tx public.warehouse_transactions%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang') THEN
    RAISE EXCEPTION 'Hanya Owner atau Manager yang dapat melakukan penyesuaian stok.';
  END IF;

  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'Selisih penyesuaian stok tidak boleh 0.';
  END IF;
  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Alasan / catatan penyesuaian stok wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_item FROM public.master_items WHERE id = p_master_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Barang tidak ditemukan di Master Barang.';
  END IF;

  v_before := v_item.current_stock;
  v_after := v_before + p_delta;

  IF p_delta < 0 AND v_after < 0 THEN
    RAISE EXCEPTION 'Penyesuaian pengurangan melebihi stok berjalan (% % → tidak boleh di bawah 0).', v_before, v_item.unit;
  END IF;

  UPDATE public.master_items
  SET current_stock = v_after,
      updated_at = now()
  WHERE id = v_item.id;

  INSERT INTO public.warehouse_transactions (
    tx_type, journal_type, status, tx_date,
    master_item_id, item_name, category_unit, unit_snapshot,
    quantity, notes, recorded_by_name
  ) VALUES (
    CASE WHEN p_delta > 0 THEN 'in' ELSE 'out' END,
    'ADJUST',
    'ACTIVE',
    COALESCE(p_tx_date, (now() AT TIME ZONE 'Asia/Jakarta')::date),
    v_item.id, v_item.name, v_item.unit, v_item.unit,
    abs(p_delta), v_clean_reason, v_actor.actor_name
  ) RETURNING * INTO v_tx;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_tx.id::text, 'ADJUST',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_before),
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_after, 'delta', p_delta),
    v_clean_reason
  );

  RETURN to_jsonb(v_tx);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_record_adjustment(UUID, DATE, NUMERIC, TEXT) TO authenticated;

-- 12. RPC: Atomic Void Transaction (creates VOID_REVERSAL journal & restores current_stock; ZERO hard delete!)
CREATE OR REPLACE FUNCTION public.warehouse_void_transaction(
  p_tx_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_tx public.warehouse_transactions%ROWTYPE;
  v_item public.master_items%ROWTYPE;
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_reversal_delta NUMERIC;
  v_before_stock NUMERIC;
  v_after_stock NUMERIC;
  v_rev_tx public.warehouse_transactions%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang') THEN
    RAISE EXCEPTION 'Hanya Owner atau Manager yang dapat melakukan Void transaksi gudang.';
  END IF;

  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Alasan Void wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_tx FROM public.warehouse_transactions WHERE id = p_tx_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi gudang tidak ditemukan.';
  END IF;
  IF v_tx.status = 'VOIDED' THEN
    RAISE EXCEPTION 'Transaksi ini sudah berstatus VOIDED.';
  END IF;
  IF v_tx.journal_type = 'VOID_REVERSAL' THEN
    RAISE EXCEPTION 'Jurnal balik (VOID_REVERSAL) tidak dapat di-void ulang.';
  END IF;

  SELECT * INTO v_item FROM public.master_items WHERE id = v_tx.master_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Master barang untuk transaksi ini tidak ditemukan.';
  END IF;

  -- Reversal delta restores stock back to before the original transaction
  v_reversal_delta := CASE WHEN v_tx.tx_type = 'in' THEN -v_tx.quantity ELSE v_tx.quantity END;
  v_before_stock := v_item.current_stock;
  v_after_stock := v_before_stock + v_reversal_delta;

  IF v_reversal_delta < 0 AND v_after_stock < 0 THEN
    RAISE EXCEPTION 'Void ditolak: sebagian stok "%" dari transaksi masuk ini sudah terpakai (stok tersedia: % %, butuh dibatalkan: % %).',
      v_item.name, v_before_stock, v_item.unit, v_tx.quantity, v_item.unit;
  END IF;

  UPDATE public.master_items
  SET current_stock = v_after_stock,
      updated_at = now()
  WHERE id = v_item.id;

  UPDATE public.warehouse_transactions
  SET status = 'VOIDED',
      void_reason = v_clean_reason,
      voided_by = v_actor.actor_id,
      voided_by_name = v_actor.actor_name,
      voided_at = now(),
      updated_at = now()
  WHERE id = v_tx.id;

  INSERT INTO public.warehouse_transactions (
    tx_type, journal_type, status, tx_date,
    master_item_id, item_name, category_unit, unit_snapshot,
    quantity, target_store_id, ref_tx_id, notes, recorded_by_name
  ) VALUES (
    CASE WHEN v_tx.tx_type = 'in' THEN 'out' ELSE 'in' END,
    'VOID_REVERSAL',
    'ACTIVE',
    (now() AT TIME ZONE 'Asia/Jakarta')::date,
    v_item.id, v_tx.item_name, COALESCE(v_tx.unit_snapshot, v_tx.category_unit), COALESCE(v_tx.unit_snapshot, v_tx.category_unit),
    v_tx.quantity, v_tx.target_store_id, v_tx.id,
    'Jurnal balik VOID: ' || v_clean_reason,
    v_actor.actor_name
  ) RETURNING * INTO v_rev_tx;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_tx.id::text, 'VOID',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('status', v_tx.status, 'quantity', v_tx.quantity, 'current_stock', v_before_stock),
    jsonb_build_object('status', 'VOIDED', 'reversal_tx_id', v_rev_tx.id, 'current_stock', v_after_stock),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'voided_tx_id', v_tx.id,
    'reversal_tx_id', v_rev_tx.id,
    'current_stock', v_after_stock
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_void_transaction(UUID, TEXT) TO authenticated;

-- 13. RPC: Limited Edit — strictly OWNER only, configurable window (default 7 days), mandatory reason, atomic stock delta
CREATE OR REPLACE FUNCTION public.warehouse_edit_transaction_owner(
  p_tx_id UUID,
  p_tx_date DATE,
  p_quantity NUMERIC,
  p_target_store_id UUID DEFAULT NULL,
  p_supplier TEXT DEFAULT NULL,
  p_receiver_name TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_reason TEXT DEFAULT NULL,
  p_edit_window_days INTEGER DEFAULT 7
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.warehouse_transactions%ROWTYPE;
  v_new public.warehouse_transactions%ROWTYPE;
  v_item public.master_items%ROWTYPE;
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_window_days INT := GREATEST(1, COALESCE(p_edit_window_days, 7));
  v_stock_delta NUMERIC;
  v_before_stock NUMERIC;
  v_after_stock NUMERIC;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Edit Terbatas transaksi gudang hanya diizinkan untuk role OWNER.';
  END IF;

  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Alasan perubahan wajib diisi minimal 3 karakter.';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Jumlah (Qty) harus lebih dari 0.';
  END IF;

  SELECT * INTO v_old FROM public.warehouse_transactions WHERE id = p_tx_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi gudang tidak ditemukan.';
  END IF;
  IF v_old.status = 'VOIDED' OR v_old.journal_type = 'VOID_REVERSAL' THEN
    RAISE EXCEPTION 'Transaksi VOIDED atau jurnal balik tidak dapat diedit.';
  END IF;
  IF now() > v_old.created_at + make_interval(days => v_window_days) THEN
    RAISE EXCEPTION 'Batas waktu Edit Terbatas (% hari sejak transaksi dibuat) telah terlewati.', v_window_days;
  END IF;

  SELECT * INTO v_item FROM public.master_items WHERE id = v_old.master_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Master barang untuk transaksi ini tidak ditemukan.';
  END IF;

  -- Stock delta: IN increasing qty adds stock; OUT increasing qty deducts more stock
  v_stock_delta := CASE
    WHEN v_old.tx_type = 'in' THEN (p_quantity - v_old.quantity)
    ELSE (v_old.quantity - p_quantity)
  END;

  v_before_stock := v_item.current_stock;
  v_after_stock := v_before_stock + v_stock_delta;

  IF v_stock_delta < 0 AND v_after_stock < 0 THEN
    RAISE EXCEPTION 'Perubahan jumlah menyebabkan stok "%" menjadi negatif (tersedia: % %).', v_item.name, v_before_stock, v_item.unit;
  END IF;

  IF v_stock_delta <> 0 THEN
    UPDATE public.master_items
    SET current_stock = v_after_stock,
        updated_at = now()
    WHERE id = v_item.id;
  END IF;

  UPDATE public.warehouse_transactions
  SET tx_date = COALESCE(p_tx_date, v_old.tx_date),
      quantity = p_quantity,
      target_store_id = CASE WHEN v_old.journal_type = 'OUT' THEN COALESCE(p_target_store_id, v_old.target_store_id) ELSE v_old.target_store_id END,
      supplier_or_source = CASE WHEN v_old.journal_type = 'IN' THEN NULLIF(trim(COALESCE(p_supplier, '')), '') ELSE v_old.supplier_or_source END,
      receiver_name = CASE WHEN v_old.journal_type = 'OUT' THEN NULLIF(trim(COALESCE(p_receiver_name, '')), '') ELSE v_old.receiver_name END,
      notes = NULLIF(trim(COALESCE(p_notes, '')), ''),
      updated_at = now()
  WHERE id = v_old.id
  RETURNING * INTO v_new;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_old.id::text, 'EDIT_LIMITED',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object(
      'tx_date', v_old.tx_date,
      'quantity', v_old.quantity,
      'target_store_id', v_old.target_store_id,
      'supplier_or_source', v_old.supplier_or_source,
      'receiver_name', v_old.receiver_name,
      'notes', v_old.notes,
      'current_stock', v_before_stock
    ),
    jsonb_build_object(
      'tx_date', v_new.tx_date,
      'quantity', v_new.quantity,
      'target_store_id', v_new.target_store_id,
      'supplier_or_source', v_new.supplier_or_source,
      'receiver_name', v_new.receiver_name,
      'notes', v_new.notes,
      'current_stock', v_after_stock
    ),
    v_clean_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_edit_transaction_owner(UUID, DATE, NUMERIC, UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) TO authenticated;

-- 14. RPC: Two-Way Receipt Confirmation (SHIPPED -> RECEIVED) for Target Branch Manager or Owner
CREATE OR REPLACE FUNCTION public.warehouse_confirm_receipt(
  p_tx_id UUID,
  p_receive_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_tx public.warehouse_transactions%ROWTYPE;
  v_updated public.warehouse_transactions%ROWTYPE;
  v_clean_notes TEXT := NULLIF(trim(COALESCE(p_receive_notes, '')), '');
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang') THEN
    RAISE EXCEPTION 'Hanya Manager cabang tujuan atau Owner yang dapat mengonfirmasi penerimaan barang.';
  END IF;

  SELECT * INTO v_tx FROM public.warehouse_transactions WHERE id = p_tx_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi pengiriman cabang tidak ditemukan.';
  END IF;
  IF v_tx.journal_type <> 'OUT' THEN
    RAISE EXCEPTION 'Hanya transaksi Barang Keluar ke Cabang yang dapat dikonfirmasi penerimaannya.';
  END IF;
  IF v_tx.status = 'VOIDED' THEN
    RAISE EXCEPTION 'Transaksi yang sudah dibatalkan (VOIDED) tidak dapat dikonfirmasi diterima.';
  END IF;
  IF v_tx.status = 'RECEIVED' THEN
    RAISE EXCEPTION 'Pengiriman ini sudah dikonfirmasi diterima sebelumnya.';
  END IF;

  IF NOT v_actor.is_owner THEN
    IF v_tx.target_store_id IS NULL OR NOT (SELECT private.can_access_store(v_tx.target_store_id)) THEN
      RAISE EXCEPTION 'Anda hanya dapat mengonfirmasi penerimaan untuk cabang penugasan Anda.';
    END IF;
  END IF;

  UPDATE public.warehouse_transactions
  SET status = 'RECEIVED',
      received_by = v_actor.actor_id,
      received_by_name = v_actor.actor_name,
      received_at = now(),
      receive_notes = v_clean_notes,
      receiver_name = COALESCE(NULLIF(trim(COALESCE(v_tx.receiver_name, '')), ''), v_actor.actor_name),
      updated_at = now()
  WHERE id = v_tx.id
  RETURNING * INTO v_updated;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_tx.id::text, 'CONFIRM_RECEIVED',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('status', v_tx.status, 'target_store_id', v_tx.target_store_id),
    jsonb_build_object('status', 'RECEIVED', 'received_by', v_actor.actor_id, 'received_by_name', v_actor.actor_name, 'received_at', v_updated.received_at, 'receive_notes', v_clean_notes),
    COALESCE(v_clean_notes, 'Konfirmasi barang diterima di cabang tujuan')
  );

  RETURN to_jsonb(v_updated);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_confirm_receipt(UUID, TEXT) TO authenticated;

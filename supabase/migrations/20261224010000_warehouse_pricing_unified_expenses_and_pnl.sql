-- ============================================================================
-- Laundry Pro 88 - Packages 1-6:
--   1) master_items.category & unit_price + warehouse_transactions.unit_price_snapshot
--   2) Unified expenses (OPEX Kasir / Pusat, Belanja Gudang/Shopee, Biaya Tetap Bulanan)
--      + Void Expense (audit to warehouse_audit_logs, zero hard delete)
--   3) fixed_expense_templates + monthly_pnl_overrides (non-destructive Income Statement)
-- Strictly additive migration (ZERO DROP / ZERO DELETE / ZERO alteration of public.audit_logs)
-- ============================================================================

-- 1. Extend public.master_items with category & editable unit_price
ALTER TABLE public.master_items
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Bahan Kimia',
  ADD COLUMN IF NOT EXISTS unit_price NUMERIC(12,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'master_items_unit_price_check'
      AND conrelid = 'public.master_items'::regclass
  ) THEN
    ALTER TABLE public.master_items
      ADD CONSTRAINT master_items_unit_price_check CHECK (unit_price >= 0);
  END IF;
END $$;

-- Safe backfill category for existing Plastik items (preserves Plastik 50 stock & unit)
UPDATE public.master_items
SET category = 'Kemasan'
WHERE name_normalized LIKE '%plastik%'
  AND category = 'Bahan Kimia';

-- 2. Extend public.warehouse_transactions with unit_price_snapshot & purchase metadata
ALTER TABLE public.warehouse_transactions
  ADD COLUMN IF NOT EXISTS unit_price_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS funding_channel TEXT,
  ADD COLUMN IF NOT EXISTS total_purchase_amount NUMERIC(12,2);

-- 3. Extend public.expenses additively (keeps existing CHECK constraints 100% intact)
--    Mapping:
--      LACI_KASIR     -> funding_source = 'cash_drawer'    (deducts CloseShift physical cash)
--      PUSAT_TRANSFER -> funding_source = 'owner_transfer' (does NOT touch CloseShift drawer)
--      SHOPEE         -> funding_source = 'owner_transfer' (does NOT touch CloseShift drawer)
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS expense_group TEXT NOT NULL DEFAULT 'OPEX',
  ADD COLUMN IF NOT EXISTS opex_category TEXT,
  ADD COLUMN IF NOT EXISTS funding_channel TEXT NOT NULL DEFAULT 'LACI_KASIR',
  ADD COLUMN IF NOT EXISTS vendor_name TEXT,
  ADD COLUMN IF NOT EXISTS is_central_warehouse BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS fixed_template_id UUID,
  ADD COLUMN IF NOT EXISTS period_month TEXT,
  ADD COLUMN IF NOT EXISTS warehouse_tx_id UUID,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN IF NOT EXISTS void_reason TEXT,
  ADD COLUMN IF NOT EXISTS voided_by UUID,
  ADD COLUMN IF NOT EXISTS voided_by_name TEXT,
  ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'expenses_group_check'
      AND conrelid = 'public.expenses'::regclass
  ) THEN
    ALTER TABLE public.expenses
      ADD CONSTRAINT expenses_group_check
      CHECK (expense_group = ANY (ARRAY['OPEX'::text, 'WAREHOUSE_PURCHASE'::text, 'FIXED_COST'::text]));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'expenses_funding_channel_check'
      AND conrelid = 'public.expenses'::regclass
  ) THEN
    ALTER TABLE public.expenses
      ADD CONSTRAINT expenses_funding_channel_check
      CHECK (funding_channel = ANY (ARRAY['LACI_KASIR'::text, 'PUSAT_TRANSFER'::text, 'SHOPEE'::text]));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'expenses_status_check'
      AND conrelid = 'public.expenses'::regclass
  ) THEN
    ALTER TABLE public.expenses
      ADD CONSTRAINT expenses_status_check
      CHECK (status = ANY (ARRAY['ACTIVE'::text, 'VOIDED'::text]));
  END IF;
END $$;

-- Safe idempotent backfill of existing production rows in public.expenses
UPDATE public.expenses
SET
  funding_channel = CASE
    WHEN funding_source = 'cash_drawer' THEN 'LACI_KASIR'
    ELSE 'PUSAT_TRANSFER'
  END,
  period_month = COALESCE(period_month, to_char(expense_date, 'YYYY-MM')),
  opex_category = COALESCE(
    NULLIF(trim(opex_category), ''),
    CASE
      WHEN category = 'gas' THEN 'Gas LPG'
      WHEN category = 'electricity' THEN 'Token Listrik'
      WHEN category = 'maintenance' THEN 'Servis / Perawatan'
      WHEN category = 'kasbon' THEN 'Kasbon'
      WHEN category = 'detergent' THEN 'Bahan Kimia'
      WHEN category = 'plastic' THEN 'Kemasan'
      WHEN category = 'other' AND COALESCE(custom_category, description, '') ILIKE '%galon%' THEN 'Air / Galon'
      WHEN category = 'other' AND COALESCE(custom_category, description, '') ILIKE '%air%' THEN 'Air / Galon'
      WHEN category = 'other' AND COALESCE(custom_category, description, '') ILIKE '%wifi%' THEN 'WiFi / Internet'
      WHEN category = 'other' AND COALESCE(custom_category, description, '') ILIKE '%gaji%' THEN 'Total Gaji Cabang'
      WHEN category = 'other' AND COALESCE(custom_category, description, '') ILIKE '%sewa%' THEN 'Sewa Ruko'
      ELSE COALESCE(NULLIF(trim(custom_category), ''), 'Lainnya')
    END
  )
WHERE opex_category IS NULL OR period_month IS NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_group_period
  ON public.expenses (expense_group, period_month, store_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_fixed_unique_active
  ON public.expenses (store_id, period_month, fixed_template_id)
  WHERE fixed_template_id IS NOT NULL AND status = 'ACTIVE';

-- 4. Table: public.fixed_expense_templates (Owner-only monthly recurring cost templates)
CREATE TABLE IF NOT EXISTS public.fixed_expense_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  name TEXT NOT NULL DEFAULT 'Sewa Ruko',
  opex_category TEXT NOT NULL DEFAULT 'Sewa Ruko',
  amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.fixed_expense_templates ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'fixed_expense_templates' AND policyname = 'fixed_expense_templates_owner_all'
  ) THEN
    CREATE POLICY fixed_expense_templates_owner_all
      ON public.fixed_expense_templates
      FOR ALL
      TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- Initial default Sewa Ruko templates (idempotent: only inserted if store has no Sewa Ruko template yet)
INSERT INTO public.fixed_expense_templates (store_id, name, opex_category, amount, notes, is_active)
SELECT s.id, 'Sewa Ruko', 'Sewa Ruko', v.amount, 'Acuan biaya sewa bulanan (editable oleh Owner)', true
FROM (
  VALUES
    ('20000000-0000-4000-8000-000000000001'::uuid, 4583333::numeric),
    ('20000000-0000-4000-8000-000000000003'::uuid, 4916667::numeric),
    ('20000000-0000-4000-8000-000000000002'::uuid, 4166667::numeric)
) AS v(store_id, amount)
JOIN public.stores s ON s.id = v.store_id
WHERE NOT EXISTS (
  SELECT 1 FROM public.fixed_expense_templates f
  WHERE f.store_id = s.id AND lower(f.name) = 'sewa ruko'
);

-- 5. Table: public.monthly_pnl_overrides (Non-destructive Owner manual edits for Income Statement)
CREATE TABLE IF NOT EXISTS public.monthly_pnl_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID REFERENCES public.stores(id) ON DELETE RESTRICT,
  scope_key TEXT NOT NULL,
  period_month TEXT NOT NULL,
  line_key TEXT NOT NULL,
  override_amount NUMERIC(14,2),
  tax_mode TEXT CHECK (tax_mode IS NULL OR tax_mode = ANY (ARRAY['none'::text, 'pct_revenue'::text, 'pct_ebt'::text, 'manual'::text])),
  tax_rate NUMERIC(8,4),
  note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID,
  updated_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT monthly_pnl_overrides_unique_key UNIQUE (scope_key, period_month, line_key)
);

ALTER TABLE public.monthly_pnl_overrides ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'monthly_pnl_overrides' AND policyname = 'monthly_pnl_overrides_owner_all'
  ) THEN
    CREATE POLICY monthly_pnl_overrides_owner_all
      ON public.monthly_pnl_overrides
      FOR ALL
      TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_monthly_pnl_overrides_lookup
  ON public.monthly_pnl_overrides (scope_key, period_month)
  WHERE is_active = true;

-- 6. RPC: Create Master Item v2 (with category & unit_price + atomic ADJUST if initial_stock > 0) — Owner only
CREATE OR REPLACE FUNCTION public.warehouse_create_master_item_v2(
  p_name TEXT,
  p_unit TEXT,
  p_category TEXT DEFAULT 'Bahan Kimia',
  p_unit_price NUMERIC DEFAULT 0,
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
  v_clean_cat TEXT := COALESCE(NULLIF(trim(COALESCE(p_category, '')), ''), 'Bahan Kimia');
  v_price NUMERIC := COALESCE(p_unit_price, 0);
  v_min NUMERIC := COALESCE(p_min_stock, 0);
  v_init NUMERIC := COALESCE(p_initial_stock, 0);
  v_item public.master_items%ROWTYPE;
  v_tx public.warehouse_transactions%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat menambahkan Master Barang baru.';
  END IF;

  IF v_clean_name = '' THEN RAISE EXCEPTION 'Nama barang wajib diisi.'; END IF;
  IF v_clean_unit = '' THEN RAISE EXCEPTION 'Satuan barang wajib diisi.'; END IF;
  IF v_price < 0 THEN RAISE EXCEPTION 'Harga acuan tidak boleh negatif.'; END IF;
  IF v_min < 0 THEN RAISE EXCEPTION 'Stok minimal tidak boleh negatif.'; END IF;
  IF v_init < 0 THEN RAISE EXCEPTION 'Stok awal tidak boleh negatif.'; END IF;

  IF EXISTS (SELECT 1 FROM public.master_items WHERE name_normalized = v_norm_name) THEN
    RAISE EXCEPTION 'Barang dengan nama "%" sudah terdaftar di Master Barang.', v_clean_name;
  END IF;

  INSERT INTO public.master_items (
    name, name_normalized, category, unit, unit_price, min_stock, current_stock, is_active
  ) VALUES (
    v_clean_name, v_norm_name, v_clean_cat, v_clean_unit, v_price, v_min, v_init, true
  ) RETURNING * INTO v_item;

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
      master_item_id, item_name, category_unit, unit_snapshot, unit_price_snapshot,
      quantity, notes, recorded_by_name
    ) VALUES (
      'in', 'ADJUST', 'ACTIVE', (now() AT TIME ZONE 'Asia/Jakarta')::date,
      v_item.id, v_item.name, v_item.unit, v_item.unit, v_item.unit_price,
      v_init, 'Saldo awal barang baru', v_actor.actor_name
    ) RETURNING * INTO v_tx;

    INSERT INTO public.warehouse_audit_logs (
      entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
    ) VALUES (
      'warehouse_transaction', v_tx.id::text, 'ADJUST',
      v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
      jsonb_build_object('current_stock', 0),
      jsonb_build_object('current_stock', v_init, 'tx_id', v_tx.id, 'quantity', v_init, 'unit_price_snapshot', v_item.unit_price),
      'Saldo awal barang baru'
    );
  END IF;

  RETURN to_jsonb(v_item);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_create_master_item_v2(TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC) TO authenticated;

-- 7. RPC: Update Master Item v2 (editable category, unit, unit_price, min_stock, is_active; NEVER alters current_stock or old tx snapshots!)
CREATE OR REPLACE FUNCTION public.warehouse_update_master_item_v2(
  p_item_id UUID,
  p_name TEXT,
  p_unit TEXT,
  p_category TEXT DEFAULT 'Bahan Kimia',
  p_unit_price NUMERIC DEFAULT 0,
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
  v_clean_cat TEXT := COALESCE(NULLIF(trim(COALESCE(p_category, '')), ''), 'Bahan Kimia');
  v_price NUMERIC := COALESCE(p_unit_price, 0);
  v_min NUMERIC := COALESCE(p_min_stock, 0);
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengubah Master Barang dan Harga Acuan.';
  END IF;

  SELECT * INTO v_old FROM public.master_items WHERE id = p_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Master barang tidak ditemukan.'; END IF;
  IF v_clean_name = '' OR v_clean_unit = '' THEN RAISE EXCEPTION 'Nama barang dan satuan wajib diisi.'; END IF;
  IF v_price < 0 THEN RAISE EXCEPTION 'Harga acuan tidak boleh negatif.'; END IF;
  IF v_min < 0 THEN RAISE EXCEPTION 'Stok minimal tidak boleh negatif.'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.master_items WHERE name_normalized = v_norm_name AND id <> p_item_id
  ) THEN
    RAISE EXCEPTION 'Nama barang "%" sudah dipakai barang lain.', v_clean_name;
  END IF;

  UPDATE public.master_items
  SET name = v_clean_name,
      name_normalized = v_norm_name,
      category = v_clean_cat,
      unit = v_clean_unit,
      unit_price = v_price,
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
    to_jsonb(v_old), to_jsonb(v_new),
    CASE
      WHEN v_old.unit_price <> v_new.unit_price THEN
        'Perbarui Master Barang & Harga Acuan (' || round(v_old.unit_price)::text || ' -> ' || round(v_new.unit_price)::text || ')'
      ELSE
        'Perbarui informasi Master Barang'
    END
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_update_master_item_v2(UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, BOOLEAN) TO authenticated;

-- 8. Update Bulk Import RPC in-place (same signature) to support optional category & unit_price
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
  v_clean_cat TEXT;
  v_price NUMERIC;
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
    v_clean_cat := COALESCE(NULLIF(trim(COALESCE(v_elem ->> 'category', '')), ''), 'Bahan Kimia');
    v_price := COALESCE(NULLIF(trim(COALESCE(v_elem ->> 'unit_price', '')), '')::numeric, 0);
    v_min := COALESCE(NULLIF(trim(COALESCE(v_elem ->> 'min_stock', '')), '')::numeric, 0);
    v_init := COALESCE(NULLIF(trim(COALESCE(v_elem ->> 'initial_stock', '')), '')::numeric, 0);

    IF v_clean_name = '' OR v_clean_unit = '' OR v_price < 0 OR v_min < 0 OR v_init < 0 THEN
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
        SET category = COALESCE(NULLIF(trim(COALESCE(v_elem ->> 'category', '')), ''), v_existing.category),
            unit = v_clean_unit,
            unit_price = CASE WHEN (v_elem ? 'unit_price') THEN v_price ELSE v_existing.unit_price END,
            min_stock = v_min,
            updated_at = now()
        WHERE id = v_existing.id;

        INSERT INTO public.warehouse_audit_logs (
          entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
        ) VALUES (
          'master_item', v_existing.id::text, 'IMPORT_ITEM',
          v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
          jsonb_build_object('category', v_existing.category, 'unit', v_existing.unit, 'unit_price', v_existing.unit_price, 'min_stock', v_existing.min_stock, 'current_stock', v_existing.current_stock),
          jsonb_build_object('category', v_clean_cat, 'unit', v_clean_unit, 'unit_price', v_price, 'min_stock', v_min, 'current_stock', v_existing.current_stock),
          'Import massal: perbarui satuan/harga acuan/stok minimal tanpa mengubah stok berjalan'
        );
        v_updated := v_updated + 1;
      ELSE
        v_skipped := v_skipped + 1;
      END IF;
      CONTINUE;
    END IF;

    INSERT INTO public.master_items (
      name, name_normalized, category, unit, unit_price, min_stock, current_stock, is_active
    ) VALUES (
      v_clean_name, v_norm_name, v_clean_cat, v_clean_unit, v_price, v_min, v_init, true
    ) RETURNING * INTO v_created;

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
        master_item_id, item_name, category_unit, unit_snapshot, unit_price_snapshot,
        quantity, notes, recorded_by_name
      ) VALUES (
        'in', 'ADJUST', 'ACTIVE', (now() AT TIME ZONE 'Asia/Jakarta')::date,
        v_created.id, v_created.name, v_created.unit, v_created.unit, v_created.unit_price,
        v_init, 'Saldo awal import', v_actor.actor_name
      ) RETURNING * INTO v_tx;

      INSERT INTO public.warehouse_audit_logs (
        entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
      ) VALUES (
        'warehouse_transaction', v_tx.id::text, 'ADJUST',
        v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
        jsonb_build_object('current_stock', 0),
        jsonb_build_object('current_stock', v_init, 'tx_id', v_tx.id, 'quantity', v_init, 'unit_price_snapshot', v_created.unit_price),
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

-- 9. Update Stock IN & Stock OUT RPCs in-place so they ALWAYS snapshot unit_price_snapshot!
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Barang tidak ditemukan di Master Barang.'; END IF;
  IF NOT v_item.is_active THEN RAISE EXCEPTION 'Barang "%" sedang nonaktif di Master Barang.', v_item.name; END IF;

  v_before := v_item.current_stock;
  v_after := v_before + p_quantity;

  UPDATE public.master_items SET current_stock = v_after, updated_at = now() WHERE id = v_item.id;

  INSERT INTO public.warehouse_transactions (
    tx_type, journal_type, status, tx_date,
    master_item_id, item_name, category_unit, unit_snapshot, unit_price_snapshot,
    quantity, supplier_or_source, notes, recorded_by_name
  ) VALUES (
    'in', 'IN', 'ACTIVE', COALESCE(p_tx_date, (now() AT TIME ZONE 'Asia/Jakarta')::date),
    v_item.id, v_item.name, v_item.unit, v_item.unit, v_item.unit_price,
    p_quantity, NULLIF(trim(COALESCE(p_supplier, '')), ''),
    NULLIF(trim(COALESCE(p_notes, '')), ''), v_actor.actor_name
  ) RETURNING * INTO v_tx;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_tx.id::text, 'STOCK_IN',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_before),
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_after, 'quantity', p_quantity, 'unit_price_snapshot', v_item.unit_price, 'supplier', v_tx.supplier_or_source),
    COALESCE(v_tx.notes, 'Barang masuk dari supplier')
  );

  RETURN to_jsonb(v_tx);
END;
$$;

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

  IF p_target_store_id IS NULL THEN RAISE EXCEPTION 'Cabang tujuan wajib dipilih.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stores WHERE id = p_target_store_id) THEN
    RAISE EXCEPTION 'Cabang tujuan tidak valid.';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Jumlah (Qty) barang keluar harus lebih dari 0.';
  END IF;

  SELECT * INTO v_item FROM public.master_items WHERE id = p_master_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Barang tidak ditemukan di Master Barang.'; END IF;
  IF NOT v_item.is_active THEN RAISE EXCEPTION 'Barang "%" sedang nonaktif di Master Barang.', v_item.name; END IF;

  v_before := v_item.current_stock;
  IF v_before < p_quantity THEN
    RAISE EXCEPTION 'Stok "%" tidak mencukupi (tersedia: % %, diminta: % %). Silakan isi saldo awal terlebih dahulu melalui tab "Penyesuaian Stok" atau catat Barang Masuk.',
      v_item.name, v_before, v_item.unit, p_quantity, v_item.unit;
  END IF;

  v_after := v_before - p_quantity;

  UPDATE public.master_items SET current_stock = v_after, updated_at = now() WHERE id = v_item.id;

  INSERT INTO public.warehouse_transactions (
    tx_type, journal_type, status, tx_date,
    master_item_id, item_name, category_unit, unit_snapshot, unit_price_snapshot,
    quantity, target_store_id, receiver_name, notes, recorded_by_name
  ) VALUES (
    'out', 'OUT', 'SHIPPED', COALESCE(p_tx_date, (now() AT TIME ZONE 'Asia/Jakarta')::date),
    v_item.id, v_item.name, v_item.unit, v_item.unit, v_item.unit_price,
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
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_after, 'quantity', p_quantity, 'unit_price_snapshot', v_item.unit_price, 'target_store_id', p_target_store_id, 'status', 'SHIPPED'),
    COALESCE(v_tx.notes, 'Distribusi barang keluar ke cabang')
  );

  RETURN to_jsonb(v_tx);
END;
$$;

-- 10. RPC: Void Expense (ZERO hard delete! Records audit in warehouse_audit_logs)
CREATE OR REPLACE FUNCTION public.expense_void_transaction(
  p_expense_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_exp public.expenses%ROWTYPE;
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang') THEN
    RAISE EXCEPTION 'Hanya Owner atau Manager yang dapat melakukan Void pengeluaran.';
  END IF;

  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Alasan Void pengeluaran wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Catatan pengeluaran tidak ditemukan.'; END IF;

  IF NOT v_actor.is_owner THEN
    IF NOT (SELECT private.can_access_store(v_exp.store_id)) THEN
      RAISE EXCEPTION 'Akses ditolak untuk cabang pengeluaran ini.';
    END IF;
    IF v_exp.expense_group IN ('WAREHOUSE_PURCHASE', 'FIXED_COST') THEN
      RAISE EXCEPTION 'Hanya Owner yang dapat melakukan Void pada Belanja Gudang/Shopee atau Biaya Tetap.';
    END IF;
  END IF;

  IF v_exp.status = 'VOIDED' THEN
    RAISE EXCEPTION 'Pengeluaran ini sudah berstatus VOIDED.';
  END IF;

  UPDATE public.expenses
  SET status = 'VOIDED',
      void_reason = v_clean_reason,
      voided_by = v_actor.actor_id,
      voided_by_name = v_actor.actor_name,
      voided_at = now(),
      updated_at = now()
  WHERE id = v_exp.id;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'expense', v_exp.id::text, 'VOID_EXPENSE',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('status', v_exp.status, 'amount', v_exp.amount, 'opex_category', v_exp.opex_category, 'funding_channel', v_exp.funding_channel, 'expense_group', v_exp.expense_group),
    jsonb_build_object('status', 'VOIDED', 'voided_by_name', v_actor.actor_name),
    v_clean_reason
  );

  RETURN jsonb_build_object('expense_id', v_exp.id, 'status', 'VOIDED');
END;
$$;

GRANT EXECUTE ON FUNCTION public.expense_void_transaction(UUID, TEXT) TO authenticated;

-- 11. RPC: Generate Monthly Fixed Expenses (Owner-only, 1-click, anti-duplicate per store + month + template)
CREATE OR REPLACE FUNCTION public.generate_monthly_fixed_expenses(
  p_period_month TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_tpl RECORD;
  v_exp_date DATE;
  v_created INT := 0;
  v_skipped INT := 0;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat men-generate Biaya Tetap Bulanan.';
  END IF;

  IF p_period_month IS NULL OR p_period_month !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Format bulan tidak valid (harus YYYY-MM).';
  END IF;

  v_exp_date := to_date(p_period_month || '-01', 'YYYY-MM-DD');

  FOR v_tpl IN
    SELECT f.*, s.name AS store_name, s.is_active AS store_is_active
    FROM public.fixed_expense_templates f
    JOIN public.stores s ON s.id = f.store_id
    WHERE f.is_active = true
      AND s.is_active = true
      AND f.amount > 0
  LOOP
    IF EXISTS (
      SELECT 1 FROM public.expenses e
      WHERE e.store_id = v_tpl.store_id
        AND e.period_month = p_period_month
        AND e.fixed_template_id = v_tpl.id
        AND e.status = 'ACTIVE'
    ) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.expenses (
      store_id, expense_date, category, custom_category,
      amount, description, funding_source,
      expense_group, opex_category, funding_channel,
      fixed_template_id, period_month, status,
      recorded_by_user_id, recorded_by_name
    ) VALUES (
      v_tpl.store_id, v_exp_date, 'other', v_tpl.name,
      v_tpl.amount, v_tpl.name || ' (' || p_period_month || ')' || COALESCE(' — ' || NULLIF(trim(v_tpl.notes), ''), ''),
      'owner_transfer',
      'FIXED_COST', v_tpl.opex_category, 'PUSAT_TRANSFER',
      v_tpl.id, p_period_month, 'ACTIVE',
      v_actor.actor_id, v_actor.actor_name
    );

    v_created := v_created + 1;
  END LOOP;

  IF v_created > 0 THEN
    INSERT INTO public.warehouse_audit_logs (
      entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
    ) VALUES (
      'fixed_expense', p_period_month, 'GENERATE_FIXED_COST',
      v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
      NULL, jsonb_build_object('period_month', p_period_month, 'created', v_created, 'skipped', v_skipped),
      'Generate Biaya Tetap Bulanan ' || p_period_month
    );
  END IF;

  RETURN jsonb_build_object('period_month', p_period_month, 'created', v_created, 'skipped', v_skipped);
END;
$$;

GRANT EXECUTE ON FUNCTION public.generate_monthly_fixed_expenses(TEXT) TO authenticated;

-- 12. RPCs: Upsert & Soft-Reset Monthly P&L Overrides (Owner-only, non-destructive)
CREATE OR REPLACE FUNCTION public.upsert_monthly_pnl_override(
  p_store_id UUID,
  p_period_month TEXT,
  p_line_key TEXT,
  p_override_amount NUMERIC DEFAULT NULL,
  p_tax_mode TEXT DEFAULT NULL,
  p_tax_rate NUMERIC DEFAULT NULL,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_scope TEXT := COALESCE(p_store_id::text, 'ALL');
  v_row public.monthly_pnl_overrides%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengedit penyesuaian Laporan Laba Rugi.';
  END IF;

  IF p_period_month IS NULL OR p_period_month !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Format bulan tidak valid (harus YYYY-MM).';
  END IF;
  IF trim(COALESCE(p_line_key, '')) = '' THEN
    RAISE EXCEPTION 'Kunci baris Laba Rugi wajib diisi.';
  END IF;

  INSERT INTO public.monthly_pnl_overrides (
    store_id, scope_key, period_month, line_key,
    override_amount, tax_mode, tax_rate, note,
    is_active, updated_by, updated_by_name, updated_at
  ) VALUES (
    p_store_id, v_scope, p_period_month, trim(p_line_key),
    p_override_amount, p_tax_mode, p_tax_rate, NULLIF(trim(COALESCE(p_note, '')), ''),
    true, v_actor.actor_id, v_actor.actor_name, now()
  )
  ON CONFLICT (scope_key, period_month, line_key)
  DO UPDATE SET
    override_amount = EXCLUDED.override_amount,
    tax_mode = EXCLUDED.tax_mode,
    tax_rate = EXCLUDED.tax_rate,
    note = EXCLUDED.note,
    is_active = true,
    updated_by = v_actor.actor_id,
    updated_by_name = v_actor.actor_name,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.upsert_monthly_pnl_override(UUID, TEXT, TEXT, NUMERIC, TEXT, NUMERIC, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.reset_monthly_pnl_override(
  p_store_id UUID,
  p_period_month TEXT,
  p_line_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_scope TEXT := COALESCE(p_store_id::text, 'ALL');
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mereset penyesuaian Laporan Laba Rugi.';
  END IF;

  UPDATE public.monthly_pnl_overrides
  SET is_active = false,
      updated_by = v_actor.actor_id,
      updated_by_name = v_actor.actor_name,
      updated_at = now()
  WHERE scope_key = v_scope
    AND period_month = p_period_month
    AND line_key = trim(p_line_key);

  RETURN jsonb_build_object('scope_key', v_scope, 'period_month', p_period_month, 'line_key', p_line_key, 'reset', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.reset_monthly_pnl_override(UUID, TEXT, TEXT) TO authenticated;

-- ============================================================================
-- Laundry Pro 88 - Update Distribusi Gudang Pusat -> Cabang
-- Additive / Null-Safe Migration ONLY (ZERO DROP, ZERO DELETE, ZERO overwrite RLS lama)
-- ============================================================================

-- 1. Tambah kolom nullable pada public.warehouse_transactions
ALTER TABLE public.warehouse_transactions
  ADD COLUMN IF NOT EXISTS target_role TEXT NULL,
  ADD COLUMN IF NOT EXISTS target_user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_user_name TEXT NULL,
  ADD COLUMN IF NOT EXISTS received_by_user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS received_by_role TEXT NULL,
  ADD COLUMN IF NOT EXISTS received_note TEXT NULL;

-- Constraint nilai target_role (hanya tambahkan jika belum ada; tetap izinkan NULL untuk data lama)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'warehouse_transactions_target_role_check'
      AND conrelid = 'public.warehouse_transactions'::regclass
  ) THEN
    ALTER TABLE public.warehouse_transactions
      ADD CONSTRAINT warehouse_transactions_target_role_check
      CHECK (target_role IS NULL OR target_role = ANY (ARRAY['ALL'::text, 'KASIR'::text, 'SETRIKA'::text]));
  END IF;
END $$;

-- Index untuk mempercepat query card Dashboard Cabang (SHIPPED per target_store_id)
CREATE INDEX IF NOT EXISTS idx_warehouse_tx_out_shipped_store
  ON public.warehouse_transactions (target_store_id, status, tx_date DESC)
  WHERE journal_type = 'OUT';

-- 2. Policy RLS aditif untuk staf cabang (Kasir / Setrika / Operator)
--    Hanya boleh SELECT transaksi barang keluar (OUT) yang ditujukan ke cabangnya sendiri.
--    TIDAK diberi izin INSERT, UPDATE, maupun DELETE.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'warehouse_transactions'
      AND policyname = 'warehouse_select_branch_staff_shipments'
  ) THEN
    CREATE POLICY warehouse_select_branch_staff_shipments
      ON public.warehouse_transactions
      FOR SELECT
      TO authenticated
      USING (
        journal_type = 'OUT'
        AND status IN ('SHIPPED', 'RECEIVED')
        AND target_store_id IS NOT NULL
        AND (SELECT private.current_app_role()) IN ('kasir', 'setrika', 'operator')
        AND (SELECT private.can_access_store(target_store_id))
      );
  END IF;
END $$;

-- 3. RPC Baru: Input Distribusi Barang Keluar dengan Target Divisi & Staf (Owner / Manager)
CREATE OR REPLACE FUNCTION public.warehouse_record_stock_out_v2(
  p_master_item_id UUID,
  p_target_store_id UUID,
  p_tx_date DATE,
  p_quantity NUMERIC,
  p_target_role TEXT DEFAULT 'ALL',
  p_target_user_id UUID DEFAULT NULL,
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
  v_target_role TEXT := upper(trim(COALESCE(NULLIF(p_target_role, ''), 'ALL')));
  v_target_user RECORD;
  v_target_user_name TEXT := NULL;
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
  IF v_target_role NOT IN ('ALL', 'KASIR', 'SETRIKA') THEN
    RAISE EXCEPTION 'Target Penerima / Divisi tidak valid (%).', v_target_role;
  END IF;

  -- Validasi opsional staf spesifik (harus aktif dan terikat cabang tujuan + cocok divisi)
  IF p_target_user_id IS NOT NULL THEN
    SELECT id, COALESCE(NULLIF(trim(full_name), ''), email) AS display_name, app_role, can_iron, store_id, is_active
    INTO v_target_user
    FROM public.users
    WHERE id = p_target_user_id;

    IF NOT FOUND OR COALESCE(v_target_user.is_active, false) = false THEN
      RAISE EXCEPTION 'Staf target tidak ditemukan atau sudah nonaktif.';
    END IF;
    IF v_target_user.store_id IS DISTINCT FROM p_target_store_id THEN
      RAISE EXCEPTION 'Staf target tidak terdaftar pada cabang tujuan yang dipilih.';
    END IF;
    IF v_target_role = 'KASIR' AND COALESCE(v_target_user.app_role, 'kasir') <> 'kasir' THEN
      RAISE EXCEPTION 'Staf target bukan bagian Kasir.';
    END IF;
    IF v_target_role = 'SETRIKA' AND NOT (
      COALESCE(v_target_user.app_role, '') IN ('setrika', 'operator')
      OR COALESCE(v_target_user.can_iron, false) = true
    ) THEN
      RAISE EXCEPTION 'Staf target bukan bagian Setrika / tidak memiliki akses setrika.';
    END IF;

    v_target_user_name := v_target_user.display_name;
  END IF;

  -- Lock & validasi stok atomik Gudang Pusat (identik dengan logika eksisting)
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
    quantity, target_store_id,
    target_role, target_user_id, target_user_name,
    receiver_name, notes, recorded_by_name
  ) VALUES (
    'out', 'OUT', 'SHIPPED', COALESCE(p_tx_date, (now() AT TIME ZONE 'Asia/Jakarta')::date),
    v_item.id, v_item.name, v_item.unit, v_item.unit, v_item.unit_price,
    p_quantity, p_target_store_id,
    v_target_role, p_target_user_id, v_target_user_name,
    v_target_user_name,
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    v_actor.actor_name
  ) RETURNING * INTO v_tx;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_tx.id::text, 'STOCK_OUT',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('item_name', v_item.name, 'current_stock', v_before),
    jsonb_build_object(
      'item_name', v_item.name,
      'current_stock', v_after,
      'quantity', p_quantity,
      'unit_price_snapshot', v_item.unit_price,
      'target_store_id', p_target_store_id,
      'target_role', v_target_role,
      'target_user_id', p_target_user_id,
      'target_user_name', v_target_user_name,
      'status', 'SHIPPED'
    ),
    COALESCE(v_tx.notes, 'Distribusi barang keluar ke cabang')
  );

  RETURN to_jsonb(v_tx);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_record_stock_out_v2(UUID, UUID, DATE, NUMERIC, TEXT, UUID, TEXT) TO authenticated;

-- 4. RPC Baru: Edit Terbatas Owner (mendukung update target_role & target_user_id saat status masih SHIPPED)
CREATE OR REPLACE FUNCTION public.warehouse_edit_transaction_owner_v2(
  p_tx_id UUID,
  p_tx_date DATE,
  p_quantity NUMERIC,
  p_target_store_id UUID DEFAULT NULL,
  p_supplier TEXT DEFAULT NULL,
  p_target_role TEXT DEFAULT NULL,
  p_target_user_id UUID DEFAULT NULL,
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
  v_eff_store_id UUID;
  v_eff_target_role TEXT;
  v_eff_target_user_id UUID;
  v_eff_target_user_name TEXT;
  v_target_user RECORD;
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
  IF NOT FOUND THEN RAISE EXCEPTION 'Transaksi gudang tidak ditemukan.'; END IF;
  IF v_old.status = 'VOIDED' OR v_old.journal_type = 'VOID_REVERSAL' THEN
    RAISE EXCEPTION 'Transaksi VOIDED atau jurnal balik tidak dapat diedit.';
  END IF;
  IF now() > v_old.created_at + make_interval(days => v_window_days) THEN
    RAISE EXCEPTION 'Batas waktu Edit Terbatas (% hari sejak transaksi dibuat) telah terlewati.', v_window_days;
  END IF;

  SELECT * INTO v_item FROM public.master_items WHERE id = v_old.master_item_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Master barang untuk transaksi ini tidak ditemukan.'; END IF;

  v_stock_delta := CASE
    WHEN v_old.tx_type = 'in' THEN (p_quantity - v_old.quantity)
    ELSE (v_old.quantity - p_quantity)
  END;

  v_before_stock := v_item.current_stock;
  v_after_stock := v_before_stock + v_stock_delta;

  IF v_stock_delta < 0 AND v_after_stock < 0 THEN
    RAISE EXCEPTION 'Perubahan jumlah menyebabkan stok "%" menjadi negatif (tersedia: % %).', v_item.name, v_before_stock, v_item.unit;
  END IF;

  v_eff_store_id := CASE WHEN v_old.journal_type = 'OUT' THEN COALESCE(p_target_store_id, v_old.target_store_id) ELSE v_old.target_store_id END;
  v_eff_target_role := v_old.target_role;
  v_eff_target_user_id := v_old.target_user_id;
  v_eff_target_user_name := v_old.target_user_name;

  -- Target penerima hanya boleh diubah selama status masih SHIPPED
  IF v_old.journal_type = 'OUT' AND v_old.status = 'SHIPPED' AND p_target_role IS NOT NULL THEN
    v_eff_target_role := upper(trim(COALESCE(NULLIF(p_target_role, ''), 'ALL')));
    IF v_eff_target_role NOT IN ('ALL', 'KASIR', 'SETRIKA') THEN
      RAISE EXCEPTION 'Target Penerima / Divisi tidak valid (%).', v_eff_target_role;
    END IF;
    v_eff_target_user_id := p_target_user_id;
    v_eff_target_user_name := NULL;

    IF p_target_user_id IS NOT NULL THEN
      SELECT id, COALESCE(NULLIF(trim(full_name), ''), email) AS display_name, app_role, can_iron, store_id, is_active
      INTO v_target_user
      FROM public.users
      WHERE id = p_target_user_id;

      IF NOT FOUND OR COALESCE(v_target_user.is_active, false) = false THEN
        RAISE EXCEPTION 'Staf target tidak ditemukan atau nonaktif.';
      END IF;
      IF v_target_user.store_id IS DISTINCT FROM v_eff_store_id THEN
        RAISE EXCEPTION 'Staf target tidak terdaftar pada cabang tujuan yang dipilih.';
      END IF;
      IF v_eff_target_role = 'KASIR' AND COALESCE(v_target_user.app_role, 'kasir') <> 'kasir' THEN
        RAISE EXCEPTION 'Staf target bukan bagian Kasir.';
      END IF;
      IF v_eff_target_role = 'SETRIKA' AND NOT (
        COALESCE(v_target_user.app_role, '') IN ('setrika', 'operator')
        OR COALESCE(v_target_user.can_iron, false) = true
      ) THEN
        RAISE EXCEPTION 'Staf target bukan bagian Setrika / tidak memiliki akses setrika.';
      END IF;
      v_eff_target_user_name := v_target_user.display_name;
    END IF;
  END IF;

  IF v_stock_delta <> 0 THEN
    UPDATE public.master_items SET current_stock = v_after_stock, updated_at = now() WHERE id = v_item.id;
  END IF;

  UPDATE public.warehouse_transactions
  SET tx_date = COALESCE(p_tx_date, v_old.tx_date),
      quantity = p_quantity,
      target_store_id = v_eff_store_id,
      supplier_or_source = CASE WHEN v_old.journal_type = 'IN' THEN NULLIF(trim(COALESCE(p_supplier, '')), '') ELSE v_old.supplier_or_source END,
      target_role = v_eff_target_role,
      target_user_id = v_eff_target_user_id,
      target_user_name = v_eff_target_user_name,
      receiver_name = CASE WHEN v_old.journal_type = 'OUT' AND v_old.status = 'SHIPPED' THEN v_eff_target_user_name ELSE v_old.receiver_name END,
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
      'target_role', v_old.target_role,
      'target_user_id', v_old.target_user_id,
      'target_user_name', v_old.target_user_name,
      'notes', v_old.notes,
      'current_stock', v_before_stock
    ),
    jsonb_build_object(
      'tx_date', v_new.tx_date,
      'quantity', v_new.quantity,
      'target_store_id', v_new.target_store_id,
      'target_role', v_new.target_role,
      'target_user_id', v_new.target_user_id,
      'target_user_name', v_new.target_user_name,
      'notes', v_new.notes,
      'current_stock', v_after_stock
    ),
    v_clean_reason
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.warehouse_edit_transaction_owner_v2(UUID, DATE, NUMERIC, UUID, TEXT, TEXT, UUID, TEXT, TEXT, INTEGER) TO authenticated;

-- 5. RPC Baru: Konfirmasi Penerimaan Atomik oleh Owner, Manager, Kasir, atau Bagian Setrika cabang tujuan
CREATE OR REPLACE FUNCTION public.confirm_warehouse_distribution(
  p_tx_id UUID,
  p_received_note TEXT DEFAULT NULL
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
  v_clean_note TEXT := NULLIF(trim(COALESCE(p_received_note, '')), '');
BEGIN
  SELECT * INTO v_actor FROM private.get_warehouse_actor();
  IF NOT FOUND OR v_actor.actor_role NOT IN ('owner', 'manager', 'kepala_cabang', 'kasir', 'setrika', 'operator') THEN
    RAISE EXCEPTION 'Akses ditolak: akun Anda tidak memiliki izin mengonfirmasi penerimaan distribusi gudang.';
  END IF;

  -- Row-level lock untuk mencegah race condition / klik ganda
  SELECT * INTO v_tx FROM public.warehouse_transactions WHERE id = p_tx_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi pengiriman cabang tidak ditemukan.';
  END IF;
  IF v_tx.journal_type <> 'OUT' THEN
    RAISE EXCEPTION 'Hanya transaksi Barang Keluar ke Cabang yang dapat dikonfirmasi penerimaannya.';
  END IF;
  IF v_tx.status = 'VOIDED' THEN
    RAISE EXCEPTION 'Pengiriman ini sudah dibatalkan (VOIDED) dan tidak dapat dikonfirmasi.';
  END IF;
  IF v_tx.status = 'RECEIVED' THEN
    RAISE EXCEPTION 'Pengiriman ini sudah dikonfirmasi diterima sebelumnya oleh %.', COALESCE(v_tx.received_by_name, 'staf cabang');
  END IF;
  IF v_tx.status <> 'SHIPPED' THEN
    RAISE EXCEPTION 'Status transaksi tidak valid untuk konfirmasi penerimaan (%).', v_tx.status;
  END IF;

  -- Validasi cabang tujuan (Owner bebas semua cabang miliknya; Manager & staf wajib akses cabang tujuan)
  IF NOT v_actor.is_owner THEN
    IF v_tx.target_store_id IS NULL OR NOT (SELECT private.can_access_store(v_tx.target_store_id)) THEN
      RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat mengonfirmasi kiriman yang ditujukan ke cabang Anda.';
    END IF;
  END IF;

  -- Isi kolom baru + sinkronkan kolom eksisting secara atomik dari profil server
  UPDATE public.warehouse_transactions
  SET status = 'RECEIVED',
      received_by = v_actor.actor_id,
      received_by_user_id = v_actor.actor_id,
      received_by_role = v_actor.actor_role,
      received_by_name = v_actor.actor_name,
      received_at = now(),
      receive_notes = v_clean_note,
      received_note = v_clean_note,
      receiver_name = COALESCE(NULLIF(trim(COALESCE(v_tx.receiver_name, '')), ''), v_actor.actor_name),
      updated_at = now()
  WHERE id = v_tx.id
  RETURNING * INTO v_updated;

  INSERT INTO public.warehouse_audit_logs (
    entity, entity_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    'warehouse_transaction', v_tx.id::text, 'CONFIRM_RECEIVED',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object(
      'status', v_tx.status,
      'target_store_id', v_tx.target_store_id,
      'target_role', v_tx.target_role,
      'target_user_id', v_tx.target_user_id,
      'target_user_name', v_tx.target_user_name
    ),
    jsonb_build_object(
      'status', 'RECEIVED',
      'received_by_user_id', v_actor.actor_id,
      'received_by_role', v_actor.actor_role,
      'received_by_name', v_actor.actor_name,
      'received_at', v_updated.received_at,
      'received_note', v_clean_note
    ),
    COALESCE(v_clean_note, 'Konfirmasi barang diterima di cabang tujuan')
  );

  RETURN to_jsonb(v_updated);
END;
$$;

GRANT EXECUTE ON FUNCTION public.confirm_warehouse_distribution(UUID, TEXT) TO authenticated;

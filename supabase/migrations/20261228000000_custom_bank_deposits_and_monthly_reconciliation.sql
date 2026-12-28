-- ============================================================================
-- Laundry Pro 88 - Setoran Bank Custom & Tutup Buku Bulanan (Tunai & QRIS)
-- Strictly ADDITIVE ONLY: zero DROP, zero overwrite policy lama
-- ============================================================================

-- Helper internal: Owner atau Manager aktif (non-Kasir/Setrika/Delivery)
CREATE OR REPLACE FUNCTION private.is_owner_or_manager()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = (SELECT auth.uid())
      AND u.is_active = true
      AND (
        (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
        OR COALESCE(u.app_role, '') IN ('manager', 'kepala_cabang')
      )
  );
$$;

-- 1. Tabel Header Setoran Tunai Bank Custom
CREATE TABLE IF NOT EXISTS public.custom_bank_deposits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deposit_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date),
  total_amount NUMERIC(14,2) NOT NULL CHECK (total_amount > 0),
  receipt_image_url TEXT NULL,
  notes TEXT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status = ANY (ARRAY['PENDING'::text, 'VERIFIED'::text, 'REJECTED'::text])
  ),
  rejection_reason TEXT NULL,
  created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  verified_by_name TEXT NULL,
  verified_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cbd_deposit_date_status
  ON public.custom_bank_deposits (deposit_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_cbd_created_by
  ON public.custom_bank_deposits (created_by, created_at DESC);

-- Guard trigger: created_at adalah waktu unggah asli server (immutable)
CREATE OR REPLACE FUNCTION private.guard_cbd_created_at_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.created_at := OLD.created_at;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_cbd_created_at_immutable'
      AND tgrelid = 'public.custom_bank_deposits'::regclass
  ) THEN
    CREATE TRIGGER trg_cbd_created_at_immutable
      BEFORE UPDATE ON public.custom_bank_deposits
      FOR EACH ROW
      EXECUTE FUNCTION private.guard_cbd_created_at_immutable();
  END IF;
END $$;

-- 2. Tabel Rincian Setoran per Cabang (1 struk ATM bisa 1 cabang atau gabungan PKY/CMN/PTR)
CREATE TABLE IF NOT EXISTS public.custom_bank_deposit_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deposit_id UUID NOT NULL REFERENCES public.custom_bank_deposits(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT custom_bank_deposit_items_unique UNIQUE (deposit_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_cbdi_deposit_id
  ON public.custom_bank_deposit_items (deposit_id);
CREATE INDEX IF NOT EXISTS idx_cbdi_branch_id
  ON public.custom_bank_deposit_items (branch_id, deposit_id);

-- 3. Tabel Tutup Buku & Rekonsiliasi Bulanan (Tunai & QRIS — 100% Khusus Owner)
CREATE TABLE IF NOT EXISTS public.monthly_reconciliations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  period_month INTEGER NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  period_year INTEGER NOT NULL CHECK (period_year BETWEEN 2020 AND 2100),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status = ANY (ARRAY['OPEN'::text, 'CLOSED'::text])),
  -- Bagian Tunai
  opening_cash_balance NUMERIC(14,2) NOT NULL DEFAULT 0,
  pos_cash_in_snapshot NUMERIC(14,2) NOT NULL DEFAULT 0,
  drawer_expenses_snapshot NUMERIC(14,2) NOT NULL DEFAULT 0,
  drawer_kasbon_snapshot NUMERIC(14,2) NOT NULL DEFAULT 0,
  verified_deposits_snapshot NUMERIC(14,2) NOT NULL DEFAULT 0,
  expected_remaining_cash NUMERIC(14,2) NOT NULL DEFAULT 0,
  actual_physical_cash NUMERIC(14,2) NULL,
  cash_variance NUMERIC(14,2) NULL,
  cash_notes TEXT NULL,
  -- Bagian QRIS
  pos_qris_in_snapshot NUMERIC(14,2) NOT NULL DEFAULT 0,
  qris_tx_count_snapshot INTEGER NOT NULL DEFAULT 0,
  qris_bank_settled NUMERIC(14,2) NOT NULL DEFAULT 0,
  qris_mdr_fee NUMERIC(14,2) NOT NULL DEFAULT 0,
  qris_pending_settlement NUMERIC(14,2) NOT NULL DEFAULT 0,
  qris_variance NUMERIC(14,2) NOT NULL DEFAULT 0,
  qris_notes TEXT NULL,
  -- Audit Kunci Tutup Buku
  closed_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  closed_by_name TEXT NULL,
  closed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT monthly_reconciliations_branch_period_unique UNIQUE (branch_id, period_month, period_year)
);

CREATE INDEX IF NOT EXISTS idx_mr_period_branch
  ON public.monthly_reconciliations (period_year DESC, period_month DESC, branch_id);

-- 4. RLS KETAT
ALTER TABLE public.custom_bank_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custom_bank_deposit_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_reconciliations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'custom_bank_deposits' AND policyname = 'cbd_owner_all'
  ) THEN
    CREATE POLICY cbd_owner_all ON public.custom_bank_deposits
      FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'custom_bank_deposits' AND policyname = 'cbd_manager_select'
  ) THEN
    CREATE POLICY cbd_manager_select ON public.custom_bank_deposits
      FOR SELECT TO authenticated
      USING (
        (SELECT private.is_owner_or_manager())
        AND (
          created_by = (SELECT auth.uid())
          OR EXISTS (
            SELECT 1
            FROM public.custom_bank_deposit_items i
            WHERE i.deposit_id = custom_bank_deposits.id
              AND (SELECT private.can_access_store(i.branch_id))
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'custom_bank_deposit_items' AND policyname = 'cbdi_owner_all'
  ) THEN
    CREATE POLICY cbdi_owner_all ON public.custom_bank_deposit_items
      FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'custom_bank_deposit_items' AND policyname = 'cbdi_manager_select'
  ) THEN
    CREATE POLICY cbdi_manager_select ON public.custom_bank_deposit_items
      FOR SELECT TO authenticated
      USING (
        (SELECT private.is_owner_or_manager())
        AND (SELECT private.can_access_store(branch_id))
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'monthly_reconciliations' AND policyname = 'mr_owner_all'
  ) THEN
    CREATE POLICY mr_owner_all ON public.monthly_reconciliations
      FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- Helper internal: cek apakah bulan untuk cabang tertentu sudah CLOSED
CREATE OR REPLACE FUNCTION private.is_reconciliation_month_closed(
  p_branch_id UUID,
  p_date DATE
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.monthly_reconciliations mr
    WHERE mr.branch_id = p_branch_id
      AND mr.period_month = EXTRACT(MONTH FROM p_date)::int
      AND mr.period_year = EXTRACT(YEAR FROM p_date)::int
      AND mr.status = 'CLOSED'
  );
$$;

-- Helper internal: hitung angka real-time Tunai & QRIS satu cabang pada bulan/tahun tertentu (WIB)
CREATE OR REPLACE FUNCTION private.compute_branch_monthly_metrics(
  p_branch_id UUID,
  p_period_month INTEGER,
  p_period_year INTEGER
)
RETURNS TABLE (
  pos_cash_in NUMERIC,
  drawer_expenses NUMERIC,
  drawer_kasbon NUMERIC,
  verified_deposits NUMERIC,
  pending_deposits NUMERIC,
  pos_qris_in NUMERIC,
  pos_qris_tx_count INTEGER
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_start DATE := make_date(p_period_year, p_period_month, 1);
  v_end DATE := (make_date(p_period_year, p_period_month, 1) + INTERVAL '1 month - 1 day')::date;
  v_cash_gross NUMERIC := 0;
  v_cash_refunds NUMERIC := 0;
  v_qris_gross NUMERIC := 0;
  v_qris_refunds NUMERIC := 0;
  v_qris_cnt INT := 0;
  v_exp_drawer NUMERIC := 0;
  v_kb_disbursed NUMERIC := 0;
  v_kb_void_ret NUMERIC := 0;
  v_dep_ver NUMERIC := 0;
  v_dep_pen NUMERIC := 0;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN lower(COALESCE(pe.ledger_bucket, pe.method, '')) = 'cash' THEN pe.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN lower(COALESCE(pe.ledger_bucket, pe.method, '')) = 'qris' THEN pe.amount ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE lower(COALESCE(pe.ledger_bucket, pe.method, '')) = 'qris')
  INTO v_cash_gross, v_qris_gross, v_qris_cnt
  FROM public.payment_events pe
  WHERE pe.store_id = p_branch_id
    AND (pe.paid_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN v_start AND v_end;

  SELECT
    COALESCE(SUM(CASE WHEN lower(COALESCE(r.ledger_bucket, r.refund_method, '')) = 'cash' THEN r.refund_amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN lower(COALESCE(r.ledger_bucket, r.refund_method, '')) = 'qris' THEN r.refund_amount ELSE 0 END), 0)
  INTO v_cash_refunds, v_qris_refunds
  FROM public.order_refunds r
  WHERE r.store_id = p_branch_id
    AND (r.refunded_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN v_start AND v_end;

  SELECT COALESCE(SUM(e.amount), 0)
  INTO v_exp_drawer
  FROM public.expenses e
  WHERE e.store_id = p_branch_id
    AND e.status = 'ACTIVE'
    AND e.funding_channel = 'LACI_KASIR'
    AND COALESCE(e.category, '') <> 'kasbon'
    AND e.expense_date BETWEEN v_start AND v_end;

  SELECT COALESCE(SUM(COALESCE(kr.approved_amount, kr.requested_amount, 0)), 0)
  INTO v_kb_disbursed
  FROM public.kasbon_requests kr
  WHERE kr.disburse_branch_id = p_branch_id
    AND kr.channel = 'CASH_DRAWER'
    AND kr.status IN ('DISBURSED', 'DEDUCTED')
    AND (COALESCE(kr.disbursed_at, kr.approved_at, kr.requested_at) AT TIME ZONE 'Asia/Jakarta')::date
      BETWEEN v_start AND v_end;

  SELECT COALESCE(SUM(kvr.amount), 0)
  INTO v_kb_void_ret
  FROM public.kasbon_void_returns kvr
  WHERE kvr.store_id = p_branch_id
    AND (kvr.created_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN v_start AND v_end;

  SELECT
    COALESCE(SUM(CASE WHEN d.status = 'VERIFIED' THEN i.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN d.status = 'PENDING' THEN i.amount ELSE 0 END), 0)
  INTO v_dep_ver, v_dep_pen
  FROM public.custom_bank_deposit_items i
  JOIN public.custom_bank_deposits d ON d.id = i.deposit_id
  WHERE i.branch_id = p_branch_id
    AND d.deposit_date BETWEEN v_start AND v_end;

  RETURN QUERY SELECT
    GREATEST(0, v_cash_gross - v_cash_refunds),
    v_exp_drawer,
    GREATEST(0, v_kb_disbursed - v_kb_void_ret),
    v_dep_ver,
    v_dep_pen,
    GREATEST(0, v_qris_gross - v_qris_refunds),
    v_qris_cnt;
END;
$$;

-- RPC 1: Input Setoran Custom (Owner & Manager)
CREATE OR REPLACE FUNCTION public.custom_deposit_submit(
  p_deposit_date DATE,
  p_items JSONB,
  p_receipt_image_url TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_is_owner BOOLEAN := (SELECT private.is_laundry_owner());
  v_is_allowed BOOLEAN := (SELECT private.is_owner_or_manager());
  v_actor_name TEXT;
  v_item JSONB;
  v_branch_id UUID;
  v_branch_name TEXT;
  v_amount NUMERIC;
  v_total NUMERIC := 0;
  v_count INT := 0;
  v_deposit public.custom_bank_deposits%ROWTYPE;
BEGIN
  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner atau Manager yang dapat menginput setoran bank.';
  END IF;
  IF p_deposit_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal setoran wajib diisi.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Isi minimal 1 nominal cabang untuk menyimpan setoran.';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_branch_id := (v_item ->> 'branch_id')::uuid;
    v_amount := COALESCE((v_item ->> 'amount')::numeric, 0);
    IF v_branch_id IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Nominal setiap cabang harus lebih dari Rp 0.';
    END IF;
    IF NOT v_is_owner AND NOT (SELECT private.can_access_store(v_branch_id)) THEN
      RAISE EXCEPTION 'Akses ditolak: Anda tidak memiliki akses ke salah satu cabang yang dipilih.';
    END IF;
    IF (SELECT private.is_reconciliation_month_closed(v_branch_id, p_deposit_date)) THEN
      SELECT name INTO v_branch_name FROM public.stores WHERE id = v_branch_id;
      RAISE EXCEPTION 'Pembukuan bulan tersebut sudah dikunci Owner (Cabang: %).', COALESCE(v_branch_name, v_branch_id::text);
    END IF;
    v_total := v_total + v_amount;
    v_count := v_count + 1;
  END LOOP;

  SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Staf')
  INTO v_actor_name
  FROM public.users
  WHERE id = auth.uid();

  INSERT INTO public.custom_bank_deposits (
    deposit_date, total_amount, receipt_image_url, notes,
    status, created_by, created_by_name
  ) VALUES (
    p_deposit_date,
    ROUND(v_total, 2),
    NULLIF(trim(COALESCE(p_receipt_image_url, '')), ''),
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    'PENDING',
    auth.uid(),
    COALESCE(v_actor_name, 'Staf')
  )
  RETURNING * INTO v_deposit;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    INSERT INTO public.custom_bank_deposit_items (deposit_id, branch_id, amount)
    VALUES (v_deposit.id, (v_item ->> 'branch_id')::uuid, ROUND((v_item ->> 'amount')::numeric, 2));
  END LOOP;

  RETURN jsonb_build_object(
    'id', v_deposit.id,
    'deposit_date', v_deposit.deposit_date,
    'total_amount', v_deposit.total_amount,
    'branch_count', v_count,
    'status', v_deposit.status,
    'created_at', v_deposit.created_at
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.custom_deposit_submit(DATE, JSONB, TEXT, TEXT) TO authenticated;

-- RPC 2: Verifikasi / Tolak Setoran (100% Khusus Owner)
CREATE OR REPLACE FUNCTION public.custom_deposit_review(
  p_deposit_id UUID,
  p_decision TEXT,
  p_rejection_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_dep public.custom_bank_deposits%ROWTYPE;
  v_dec TEXT := upper(trim(COALESCE(p_decision, '')));
  v_reason TEXT := NULLIF(trim(COALESCE(p_rejection_reason, '')), '');
  v_actor_name TEXT;
  v_closed_branch TEXT;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat memverifikasi atau menolak setoran bank.';
  END IF;
  IF v_dec NOT IN ('VERIFIED', 'REJECTED') THEN
    RAISE EXCEPTION 'Keputusan harus VERIFIED atau REJECTED.';
  END IF;
  IF v_dec = 'REJECTED' AND (v_reason IS NULL OR length(v_reason) < 3) THEN
    RAISE EXCEPTION 'Alasan penolakan wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_dep FROM public.custom_bank_deposits WHERE id = p_deposit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data setoran tidak ditemukan.'; END IF;

  SELECT s.name INTO v_closed_branch
  FROM public.custom_bank_deposit_items i
  JOIN public.stores s ON s.id = i.branch_id
  WHERE i.deposit_id = v_dep.id
    AND (SELECT private.is_reconciliation_month_closed(i.branch_id, v_dep.deposit_date))
  LIMIT 1;

  IF v_closed_branch IS NOT NULL THEN
    RAISE EXCEPTION 'Pembukuan bulan tersebut sudah dikunci Owner (Cabang: %). Buka kunci terlebih dahulu jika ingin mengubah status setoran.', v_closed_branch;
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Owner')
  INTO v_actor_name
  FROM public.users
  WHERE id = auth.uid();

  UPDATE public.custom_bank_deposits
  SET status = v_dec,
      rejection_reason = CASE WHEN v_dec = 'REJECTED' THEN v_reason ELSE NULL END,
      verified_by = auth.uid(),
      verified_by_name = COALESCE(v_actor_name, 'Owner'),
      verified_at = now(),
      updated_at = now()
  WHERE id = v_dep.id
  RETURNING * INTO v_dep;

  RETURN to_jsonb(v_dep);
END;
$$;
GRANT EXECUTE ON FUNCTION public.custom_deposit_review(UUID, TEXT, TEXT) TO authenticated;

-- RPC 3: Edit Tanggal / Nominal Setoran (100% Khusus Owner, selama bulan OPEN)
CREATE OR REPLACE FUNCTION public.custom_deposit_owner_edit(
  p_deposit_id UUID,
  p_deposit_date DATE,
  p_items JSONB,
  p_notes TEXT DEFAULT NULL,
  p_receipt_image_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_dep public.custom_bank_deposits%ROWTYPE;
  v_item JSONB;
  v_branch_id UUID;
  v_branch_name TEXT;
  v_amount NUMERIC;
  v_total NUMERIC := 0;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat mengedit setoran bank.';
  END IF;
  IF p_deposit_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal setoran wajib diisi.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Minimal 1 rincian cabang wajib diisi.';
  END IF;

  SELECT * INTO v_dep FROM public.custom_bank_deposits WHERE id = p_deposit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data setoran tidak ditemukan.'; END IF;

  SELECT s.name INTO v_branch_name
  FROM public.custom_bank_deposit_items i
  JOIN public.stores s ON s.id = i.branch_id
  WHERE i.deposit_id = v_dep.id
    AND (SELECT private.is_reconciliation_month_closed(i.branch_id, v_dep.deposit_date))
  LIMIT 1;
  IF v_branch_name IS NOT NULL THEN
    RAISE EXCEPTION 'Pembukuan bulan asal setoran sudah dikunci Owner (Cabang: %).', v_branch_name;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_branch_id := (v_item ->> 'branch_id')::uuid;
    v_amount := COALESCE((v_item ->> 'amount')::numeric, 0);
    IF v_branch_id IS NULL OR v_amount <= 0 THEN
      RAISE EXCEPTION 'Nominal setiap cabang harus lebih dari Rp 0.';
    END IF;
    IF (SELECT private.is_reconciliation_month_closed(v_branch_id, p_deposit_date)) THEN
      SELECT name INTO v_branch_name FROM public.stores WHERE id = v_branch_id;
      RAISE EXCEPTION 'Pembukuan bulan tujuan sudah dikunci Owner (Cabang: %).', COALESCE(v_branch_name, v_branch_id::text);
    END IF;
    v_total := v_total + v_amount;
  END LOOP;

  DELETE FROM public.custom_bank_deposit_items WHERE deposit_id = v_dep.id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    INSERT INTO public.custom_bank_deposit_items (deposit_id, branch_id, amount)
    VALUES (v_dep.id, (v_item ->> 'branch_id')::uuid, ROUND((v_item ->> 'amount')::numeric, 2));
  END LOOP;

  UPDATE public.custom_bank_deposits
  SET deposit_date = p_deposit_date,
      total_amount = ROUND(v_total, 2),
      notes = NULLIF(trim(COALESCE(p_notes, '')), ''),
      receipt_image_url = COALESCE(NULLIF(trim(COALESCE(p_receipt_image_url, '')), ''), receipt_image_url),
      updated_at = now()
  WHERE id = v_dep.id
  RETURNING * INTO v_dep;

  RETURN to_jsonb(v_dep);
END;
$$;
GRANT EXECUTE ON FUNCTION public.custom_deposit_owner_edit(UUID, DATE, JSONB, TEXT, TEXT) TO authenticated;

-- RPC 4: Ringkasan Saldo Berjalan & Tutup Buku Bulanan (100% Khusus Owner)
CREATE OR REPLACE FUNCTION public.monthly_reconciliation_live_summary(
  p_period_month INTEGER,
  p_period_year INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_prev_date DATE := (make_date(p_period_year, p_period_month, 1) - INTERVAL '1 month')::date;
  v_prev_month INT := EXTRACT(MONTH FROM v_prev_date)::int;
  v_prev_year INT := EXTRACT(YEAR FROM v_prev_date)::int;
  v_store RECORD;
  v_metrics RECORD;
  v_rec public.monthly_reconciliations%ROWTYPE;
  v_has_rec BOOLEAN;
  v_prev_actual NUMERIC;
  v_has_prev BOOLEAN;
  v_opening NUMERIC;
  v_pos_cash NUMERIC;
  v_exp_drawer NUMERIC;
  v_kb_drawer NUMERIC;
  v_ver_dep NUMERIC;
  v_expected_cash NUMERIC;
  v_actual_cash NUMERIC;
  v_cash_var NUMERIC;
  v_pos_qris NUMERIC;
  v_qris_cnt INT;
  v_qris_settled NUMERIC;
  v_qris_mdr NUMERIC;
  v_qris_pending NUMERIC;
  v_qris_var NUMERIC;
  v_rows JSONB := '[]'::jsonb;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat melihat Tutup Buku & Selisih Bulanan.';
  END IF;

  FOR v_store IN
    SELECT s.id, s.name, COALESCE(s.branch_code, '') AS branch_code
    FROM public.stores s
    WHERE s.is_active = true
       OR EXISTS (
         SELECT 1 FROM public.monthly_reconciliations mr
         WHERE mr.branch_id = s.id AND mr.period_month = p_period_month AND mr.period_year = p_period_year
       )
    ORDER BY s.id
  LOOP
    SELECT * INTO v_metrics
    FROM private.compute_branch_monthly_metrics(v_store.id, p_period_month, p_period_year);

    SELECT mr.actual_physical_cash
    INTO v_prev_actual
    FROM public.monthly_reconciliations mr
    WHERE mr.branch_id = v_store.id
      AND mr.period_month = v_prev_month
      AND mr.period_year = v_prev_year
      AND mr.actual_physical_cash IS NOT NULL
    LIMIT 1;
    v_has_prev := FOUND;

    SELECT * INTO v_rec
    FROM public.monthly_reconciliations mr
    WHERE mr.branch_id = v_store.id
      AND mr.period_month = p_period_month
      AND mr.period_year = p_period_year;
    v_has_rec := FOUND;

    IF v_has_rec AND v_rec.status = 'CLOSED' THEN
      v_opening := v_rec.opening_cash_balance;
      v_pos_cash := v_rec.pos_cash_in_snapshot;
      v_exp_drawer := v_rec.drawer_expenses_snapshot;
      v_kb_drawer := v_rec.drawer_kasbon_snapshot;
      v_ver_dep := v_rec.verified_deposits_snapshot;
      v_expected_cash := v_rec.expected_remaining_cash;
      v_actual_cash := v_rec.actual_physical_cash;
      v_cash_var := v_rec.cash_variance;
      v_pos_qris := v_rec.pos_qris_in_snapshot;
      v_qris_cnt := v_rec.qris_tx_count_snapshot;
      v_qris_settled := v_rec.qris_bank_settled;
      v_qris_mdr := v_rec.qris_mdr_fee;
      v_qris_pending := v_rec.qris_pending_settlement;
      v_qris_var := v_rec.qris_variance;
    ELSE
      v_opening := CASE
        WHEN v_has_prev THEN COALESCE(v_prev_actual, 0)
        WHEN v_has_rec THEN COALESCE(v_rec.opening_cash_balance, 0)
        ELSE 0
      END;
      v_pos_cash := COALESCE(v_metrics.pos_cash_in, 0);
      v_exp_drawer := COALESCE(v_metrics.drawer_expenses, 0);
      v_kb_drawer := COALESCE(v_metrics.drawer_kasbon, 0);
      v_ver_dep := COALESCE(v_metrics.verified_deposits, 0);
      v_expected_cash := v_opening + v_pos_cash - v_exp_drawer - v_kb_drawer - v_ver_dep;
      v_actual_cash := CASE WHEN v_has_rec THEN v_rec.actual_physical_cash ELSE NULL END;
      v_cash_var := CASE WHEN v_actual_cash IS NOT NULL THEN v_actual_cash - v_expected_cash ELSE NULL END;
      v_pos_qris := COALESCE(v_metrics.pos_qris_in, 0);
      v_qris_cnt := COALESCE(v_metrics.pos_qris_tx_count, 0);
      v_qris_settled := CASE WHEN v_has_rec THEN COALESCE(v_rec.qris_bank_settled, 0) ELSE 0 END;
      v_qris_mdr := CASE WHEN v_has_rec THEN COALESCE(v_rec.qris_mdr_fee, 0) ELSE 0 END;
      v_qris_pending := CASE WHEN v_has_rec THEN COALESCE(v_rec.qris_pending_settlement, 0) ELSE 0 END;
      v_qris_var := (v_qris_settled + v_qris_mdr + v_qris_pending) - v_pos_qris;
    END IF;

    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'reconciliation_id', CASE WHEN v_has_rec THEN v_rec.id ELSE NULL END,
      'branch_id', v_store.id,
      'branch_code', v_store.branch_code,
      'branch_name', v_store.name,
      'period_month', p_period_month,
      'period_year', p_period_year,
      'status', CASE WHEN v_has_rec THEN v_rec.status ELSE 'OPEN' END,
      'has_prev_month_balance', v_has_prev,
      'prev_month_actual_cash', v_prev_actual,
      'opening_cash_balance', v_opening,
      'pos_cash_in_snapshot', v_pos_cash,
      'drawer_expenses_snapshot', v_exp_drawer,
      'drawer_kasbon_snapshot', v_kb_drawer,
      'verified_deposits_snapshot', v_ver_dep,
      'pending_deposits_amount', COALESCE(v_metrics.pending_deposits, 0),
      'expected_remaining_cash', v_expected_cash,
      'actual_physical_cash', v_actual_cash,
      'cash_variance', v_cash_var,
      'cash_notes', CASE WHEN v_has_rec THEN v_rec.cash_notes ELSE NULL END,
      'pos_qris_in_snapshot', v_pos_qris,
      'qris_tx_count_snapshot', v_qris_cnt,
      'qris_bank_settled', v_qris_settled,
      'qris_mdr_fee', v_qris_mdr,
      'qris_pending_settlement', v_qris_pending,
      'qris_variance', v_qris_var,
      'qris_notes', CASE WHEN v_has_rec THEN v_rec.qris_notes ELSE NULL END,
      'closed_by_name', CASE WHEN v_has_rec THEN v_rec.closed_by_name ELSE NULL END,
      'closed_at', CASE WHEN v_has_rec THEN v_rec.closed_at ELSE NULL END
    ));
  END LOOP;

  RETURN v_rows;
END;
$$;
GRANT EXECUTE ON FUNCTION public.monthly_reconciliation_live_summary(INTEGER, INTEGER) TO authenticated;

-- RPC 5: Simpan Draft atau Kunci Tutup Buku Bulanan (100% Khusus Owner)
CREATE OR REPLACE FUNCTION public.monthly_reconciliation_save(
  p_branch_id UUID,
  p_period_month INTEGER,
  p_period_year INTEGER,
  p_opening_cash_balance NUMERIC,
  p_actual_physical_cash NUMERIC,
  p_cash_notes TEXT,
  p_qris_bank_settled NUMERIC,
  p_qris_mdr_fee NUMERIC,
  p_qris_pending_settlement NUMERIC,
  p_qris_notes TEXT,
  p_action TEXT DEFAULT 'SAVE_DRAFT'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_act TEXT := upper(trim(COALESCE(p_action, 'SAVE_DRAFT')));
  v_existing public.monthly_reconciliations%ROWTYPE;
  v_metrics RECORD;
  v_prev_date DATE := (make_date(p_period_year, p_period_month, 1) - INTERVAL '1 month')::date;
  v_prev_actual NUMERIC;
  v_opening NUMERIC;
  v_expected_cash NUMERIC;
  v_cash_var NUMERIC;
  v_qris_settled NUMERIC := GREATEST(0, COALESCE(p_qris_bank_settled, 0));
  v_qris_mdr NUMERIC := GREATEST(0, COALESCE(p_qris_mdr_fee, 0));
  v_qris_pending NUMERIC := GREATEST(0, COALESCE(p_qris_pending_settlement, 0));
  v_qris_var NUMERIC;
  v_actor_name TEXT;
  v_saved public.monthly_reconciliations%ROWTYPE;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat menyimpan atau mengunci Tutup Buku Bulanan.';
  END IF;
  IF v_act NOT IN ('SAVE_DRAFT', 'CLOSE') THEN
    RAISE EXCEPTION 'Aksi harus SAVE_DRAFT atau CLOSE.';
  END IF;
  IF v_act = 'CLOSE' AND p_actual_physical_cash IS NULL THEN
    RAISE EXCEPTION 'Isi Sisa Fisik Amplop Akhir Bulan terlebih dahulu sebelum mengunci Tutup Buku.';
  END IF;

  SELECT * INTO v_existing
  FROM public.monthly_reconciliations
  WHERE branch_id = p_branch_id
    AND period_month = p_period_month
    AND period_year = p_period_year
  FOR UPDATE;

  IF FOUND AND v_existing.status = 'CLOSED' THEN
    RAISE EXCEPTION 'Periode ini sudah dikunci (CLOSED). Klik Buka Kunci terlebih dahulu jika perlu revisi darurat.';
  END IF;

  SELECT mr.actual_physical_cash INTO v_prev_actual
  FROM public.monthly_reconciliations mr
  WHERE mr.branch_id = p_branch_id
    AND mr.period_month = EXTRACT(MONTH FROM v_prev_date)::int
    AND mr.period_year = EXTRACT(YEAR FROM v_prev_date)::int
    AND mr.actual_physical_cash IS NOT NULL
  LIMIT 1;

  v_opening := COALESCE(v_prev_actual, p_opening_cash_balance, 0);

  SELECT * INTO v_metrics
  FROM private.compute_branch_monthly_metrics(p_branch_id, p_period_month, p_period_year);

  v_expected_cash := ROUND(
    v_opening
    + COALESCE(v_metrics.pos_cash_in, 0)
    - COALESCE(v_metrics.drawer_expenses, 0)
    - COALESCE(v_metrics.drawer_kasbon, 0)
    - COALESCE(v_metrics.verified_deposits, 0),
    2
  );

  v_cash_var := CASE
    WHEN p_actual_physical_cash IS NOT NULL THEN ROUND(p_actual_physical_cash - v_expected_cash, 2)
    ELSE NULL
  END;

  v_qris_var := ROUND(
    (v_qris_settled + v_qris_mdr + v_qris_pending) - COALESCE(v_metrics.pos_qris_in, 0),
    2
  );

  SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Owner')
  INTO v_actor_name
  FROM public.users
  WHERE id = auth.uid();

  INSERT INTO public.monthly_reconciliations (
    branch_id, period_month, period_year, status,
    opening_cash_balance, pos_cash_in_snapshot, drawer_expenses_snapshot,
    drawer_kasbon_snapshot, verified_deposits_snapshot, expected_remaining_cash,
    actual_physical_cash, cash_variance, cash_notes,
    pos_qris_in_snapshot, qris_tx_count_snapshot,
    qris_bank_settled, qris_mdr_fee, qris_pending_settlement, qris_variance, qris_notes,
    closed_by, closed_by_name, closed_at, updated_at
  ) VALUES (
    p_branch_id, p_period_month, p_period_year,
    CASE WHEN v_act = 'CLOSE' THEN 'CLOSED' ELSE 'OPEN' END,
    v_opening, COALESCE(v_metrics.pos_cash_in, 0), COALESCE(v_metrics.drawer_expenses, 0),
    COALESCE(v_metrics.drawer_kasbon, 0), COALESCE(v_metrics.verified_deposits, 0), v_expected_cash,
    p_actual_physical_cash, v_cash_var, NULLIF(trim(COALESCE(p_cash_notes, '')), ''),
    COALESCE(v_metrics.pos_qris_in, 0), COALESCE(v_metrics.pos_qris_tx_count, 0),
    v_qris_settled, v_qris_mdr, v_qris_pending, v_qris_var, NULLIF(trim(COALESCE(p_qris_notes, '')), ''),
    CASE WHEN v_act = 'CLOSE' THEN auth.uid() ELSE NULL END,
    CASE WHEN v_act = 'CLOSE' THEN COALESCE(v_actor_name, 'Owner') ELSE NULL END,
    CASE WHEN v_act = 'CLOSE' THEN now() ELSE NULL END,
    now()
  )
  ON CONFLICT (branch_id, period_month, period_year) DO UPDATE SET
    status = EXCLUDED.status,
    opening_cash_balance = EXCLUDED.opening_cash_balance,
    pos_cash_in_snapshot = EXCLUDED.pos_cash_in_snapshot,
    drawer_expenses_snapshot = EXCLUDED.drawer_expenses_snapshot,
    drawer_kasbon_snapshot = EXCLUDED.drawer_kasbon_snapshot,
    verified_deposits_snapshot = EXCLUDED.verified_deposits_snapshot,
    expected_remaining_cash = EXCLUDED.expected_remaining_cash,
    actual_physical_cash = EXCLUDED.actual_physical_cash,
    cash_variance = EXCLUDED.cash_variance,
    cash_notes = EXCLUDED.cash_notes,
    pos_qris_in_snapshot = EXCLUDED.pos_qris_in_snapshot,
    qris_tx_count_snapshot = EXCLUDED.qris_tx_count_snapshot,
    qris_bank_settled = EXCLUDED.qris_bank_settled,
    qris_mdr_fee = EXCLUDED.qris_mdr_fee,
    qris_pending_settlement = EXCLUDED.qris_pending_settlement,
    qris_variance = EXCLUDED.qris_variance,
    qris_notes = EXCLUDED.qris_notes,
    closed_by = EXCLUDED.closed_by,
    closed_by_name = EXCLUDED.closed_by_name,
    closed_at = EXCLUDED.closed_at,
    updated_at = now()
  RETURNING * INTO v_saved;

  RETURN to_jsonb(v_saved);
END;
$$;
GRANT EXECUTE ON FUNCTION public.monthly_reconciliation_save(UUID, INTEGER, INTEGER, NUMERIC, NUMERIC, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT) TO authenticated;

-- RPC 6: Buka Kunci Tutup Buku Darurat (100% Khusus Owner)
CREATE OR REPLACE FUNCTION public.monthly_reconciliation_unlock(
  p_reconciliation_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_row public.monthly_reconciliations%ROWTYPE;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat membuka kunci Tutup Buku.';
  END IF;

  UPDATE public.monthly_reconciliations
  SET status = 'OPEN',
      closed_by = NULL,
      closed_by_name = NULL,
      closed_at = NULL,
      updated_at = now()
  WHERE id = p_reconciliation_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data tutup buku tidak ditemukan.';
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;
GRANT EXECUTE ON FUNCTION public.monthly_reconciliation_unlock(UUID) TO authenticated;

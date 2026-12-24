-- ============================================================================
-- Laundry Pro 88 - Wave A: Analytics/CRM/Forecasting + Bank & QRIS Reconciliation
-- Strictly additive migration (ZERO DROP / ZERO DELETE / ZERO POS schema changes)
-- Preserves existing audit_logs, warehouse_audit_logs, kasbon_audit_logs, & shift_closings.
-- ============================================================================

-- 1. CRM Settings (Editable default WA follow-up template, Owner-only)
CREATE TABLE IF NOT EXISTS public.crm_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  wa_followup_template TEXT NOT NULL DEFAULT 'Halo Kak {nama}, kami dari {cabang} kangen nih! Sudah {hari} hari sejak terakhir mencuci di tempat kami. Jika ada cucian menumpuk, yuk mampir atau hubungi kami — siap bantu bersih, wangi, & rapi!',
  updated_by UUID,
  updated_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.crm_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.crm_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'crm_settings' AND policyname = 'crm_settings_owner_all'
  ) THEN
    CREATE POLICY crm_settings_owner_all
      ON public.crm_settings FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- 2. CRM Follow-up Logs (Owner-only)
CREATE TABLE IF NOT EXISTS public.crm_followup_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  store_id UUID REFERENCES public.stores(id) ON DELETE RESTRICT,
  note TEXT,
  contacted_by UUID,
  contacted_by_name TEXT NOT NULL,
  contacted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_crm_followup_phone_time
  ON public.crm_followup_logs (customer_phone, contacted_at DESC);

ALTER TABLE public.crm_followup_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'crm_followup_logs' AND policyname = 'crm_followup_logs_owner_all'
  ) THEN
    CREATE POLICY crm_followup_logs_owner_all
      ON public.crm_followup_logs FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- 3. Bank Deposits (Multi-day & Multi-branch batch deposit header)
CREATE TABLE IF NOT EXISTS public.bank_deposits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deposit_code TEXT NOT NULL,
  deposit_date DATE NOT NULL DEFAULT CURRENT_DATE,
  bank_destination TEXT NOT NULL,
  expected_total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  system_expected_total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  actual_transferred_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  variance_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  branch_subtotals JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  proof_url TEXT,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (
    status = ANY (ARRAY['SUBMITTED'::text, 'VERIFIED'::text, 'REJECTED'::text])
  ),
  submitted_by UUID NOT NULL,
  submitted_by_name TEXT NOT NULL,
  submitted_role TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by UUID,
  verified_by_name TEXT,
  verified_at TIMESTAMPTZ,
  reject_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bank_deposits_date_status
  ON public.bank_deposits (deposit_date DESC, status);

-- 4. Bank Deposit Shifts (Join table with atomic anti-double-deposit unique index)
CREATE TABLE IF NOT EXISTS public.bank_deposit_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  deposit_id UUID NOT NULL REFERENCES public.bank_deposits(id) ON DELETE RESTRICT,
  shift_id UUID NOT NULL REFERENCES public.shift_closings(id) ON DELETE RESTRICT,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  branch_code TEXT NOT NULL,
  shift_closed_at TIMESTAMPTZ NOT NULL,
  cashier_name TEXT NOT NULL,
  opening_cash NUMERIC(12,2) NOT NULL DEFAULT 0,
  cash_expected NUMERIC(12,2) NOT NULL DEFAULT 0,
  cash_counted NUMERIC(12,2) NOT NULL DEFAULT 0,
  cash_diff NUMERIC(12,2) NOT NULL DEFAULT 0,
  expected_cash_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  system_expected_cash_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_deposit_shifts_unique_active
  ON public.bank_deposit_shifts (shift_id)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_bank_deposit_shifts_deposit
  ON public.bank_deposit_shifts (deposit_id, store_id);

ALTER TABLE public.bank_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_deposit_shifts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bank_deposits' AND policyname = 'bank_deposits_select_owner_or_manager'
  ) THEN
    CREATE POLICY bank_deposits_select_owner_or_manager
      ON public.bank_deposits FOR SELECT TO authenticated
      USING (
        (SELECT private.is_laundry_owner())
        OR submitted_by = (SELECT auth.uid())
        OR EXISTS (
          SELECT 1 FROM public.bank_deposit_shifts bds
          WHERE bds.deposit_id = bank_deposits.id
            AND (SELECT private.can_access_store(bds.store_id))
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bank_deposit_shifts' AND policyname = 'bank_deposit_shifts_select_owner_or_manager'
  ) THEN
    CREATE POLICY bank_deposit_shifts_select_owner_or_manager
      ON public.bank_deposit_shifts FOR SELECT TO authenticated
      USING (
        (SELECT private.is_laundry_owner())
        OR (SELECT private.can_access_store(store_id))
      );
  END IF;
END $$;

-- 5. QRIS / Non-Cash Settlements (Owner-only)
CREATE TABLE IF NOT EXISTS public.qris_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  store_id UUID REFERENCES public.stores(id) ON DELETE RESTRICT,
  payment_channel TEXT NOT NULL DEFAULT 'QRIS' CHECK (
    payment_channel = ANY (ARRAY['QRIS'::text, 'EDC'::text, 'TRANSFER'::text, 'ALL_NON_CASH'::text])
  ),
  pos_gross_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (pos_gross_amount >= 0),
  bank_settled_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (bank_settled_amount >= 0),
  mdr_fee_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (mdr_fee_amount >= 0),
  status TEXT NOT NULL DEFAULT 'VERIFIED' CHECK (status = ANY (ARRAY['VERIFIED'::text, 'VOIDED'::text])),
  notes TEXT,
  verified_by UUID,
  verified_by_name TEXT,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qris_settlements_period
  ON public.qris_settlements (period_end DESC, store_id, status);

ALTER TABLE public.qris_settlements ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'qris_settlements' AND policyname = 'qris_settlements_owner_all'
  ) THEN
    CREATE POLICY qris_settlements_owner_all
      ON public.qris_settlements FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- 6. Storage bucket for optional bank transfer proofs
INSERT INTO storage.buckets (id, name, public)
VALUES ('deposit-proofs', 'deposit-proofs', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'deposit_proofs_authenticated_insert'
  ) THEN
    CREATE POLICY deposit_proofs_authenticated_insert
      ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'deposit-proofs');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'deposit_proofs_authenticated_select'
  ) THEN
    CREATE POLICY deposit_proofs_authenticated_select
      ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'deposit-proofs');
  END IF;
END $$;

-- 7. RPC: Submit Multi-Day & Multi-Branch Bank Deposit (Manager for assigned stores, or Owner)
CREATE OR REPLACE FUNCTION public.bank_deposit_submit(
  p_shift_ids UUID[],
  p_deposit_date DATE,
  p_bank_destination TEXT,
  p_actual_transferred_amount NUMERIC,
  p_notes TEXT DEFAULT NULL,
  p_proof_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_actor_name TEXT;
  v_actor_role TEXT;
  v_is_owner BOOLEAN := false;
  v_clean_bank TEXT := trim(COALESCE(p_bank_destination, ''));
  v_clean_notes TEXT := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_shift_id UUID;
  v_sc public.shift_closings%ROWTYPE;
  v_expected_total NUMERIC := 0;
  v_sys_expected_total NUMERIC := 0;
  v_variance NUMERIC := 0;
  v_dep_code TEXT;
  v_seq INT;
  v_dep public.bank_deposits%ROWTYPE;
  v_subtotals JSONB;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi autentikasi tidak ditemukan.'; END IF;

  SELECT
    COALESCE(NULLIF(trim(u.full_name), ''), u.email, 'Pengguna'),
    CASE
      WHEN u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner' THEN 'owner'
      ELSE COALESCE(u.app_role, 'kasir')
    END,
    (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
  INTO v_actor_name, v_actor_role, v_is_owner
  FROM public.users u
  WHERE u.id = v_uid AND u.is_active = true
  LIMIT 1;

  IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'manager', 'kepala_cabang') THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Manager atau Owner yang dapat mengajukan Setoran Bank.';
  END IF;

  IF p_shift_ids IS NULL OR array_length(p_shift_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Pilih minimal 1 shift Tutup Shift untuk disetor.';
  END IF;
  IF v_clean_bank = '' THEN
    RAISE EXCEPTION 'Tujuan rekening / bank wajib diisi.';
  END IF;
  IF p_actual_transferred_amount IS NULL OR p_actual_transferred_amount < 0 THEN
    RAISE EXCEPTION 'Nominal aktual ditransfer tidak valid.';
  END IF;

  -- First pass: lock shifts, validate store ownership & anti-double-deposit, compute totals
  FOREACH v_shift_id IN ARRAY p_shift_ids
  LOOP
    SELECT * INTO v_sc FROM public.shift_closings WHERE id = v_shift_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Data Tutup Shift tidak ditemukan (%).', v_shift_id;
    END IF;

    IF NOT v_is_owner THEN
      IF NOT (SELECT private.can_access_store(v_sc.store_id)) THEN
        RAISE EXCEPTION 'Akses ditolak: Anda tidak memiliki otoritas cabang untuk shift % (%).', v_sc.branch_code, v_sc.cashier_name;
      END IF;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.bank_deposit_shifts bds
      WHERE bds.shift_id = v_shift_id AND bds.is_active = true
    ) THEN
      RAISE EXCEPTION 'Shift % (% - %) sudah termasuk dalam setoran aktif lain (anti dobel-setor).',
        v_sc.branch_code, v_sc.cashier_name, to_char(v_sc.closed_at AT TIME ZONE 'Asia/Jakarta', 'DD Mon YYYY');
    END IF;

    v_expected_total := v_expected_total + (COALESCE(v_sc.cash_counted, 0) - COALESCE(v_sc.opening_cash, 0));
    v_sys_expected_total := v_sys_expected_total + (COALESCE(v_sc.cash_expected, 0) - COALESCE(v_sc.opening_cash, 0));
  END LOOP;

  v_variance := p_actual_transferred_amount - v_expected_total;
  IF v_variance <> 0 AND (v_clean_notes IS NULL OR length(v_clean_notes) < 3) THEN
    RAISE EXCEPTION 'Terdapat selisih setoran sebesar Rp %. Catatan penjelasan wajib diisi minimal 3 karakter.', round(v_variance);
  END IF;

  SELECT COALESCE(count(*), 0) + 1 INTO v_seq
  FROM public.bank_deposits
  WHERE to_char(deposit_date, 'YYYY-MM') = to_char(COALESCE(p_deposit_date, CURRENT_DATE), 'YYYY-MM');

  v_dep_code := 'DEP-' || to_char(COALESCE(p_deposit_date, CURRENT_DATE), 'YYYYMM') || '-' || lpad(v_seq::text, 3, '0');

  INSERT INTO public.bank_deposits (
    deposit_code, deposit_date, bank_destination,
    expected_total_amount, system_expected_total_amount,
    actual_transferred_amount, variance_amount,
    notes, proof_url, status,
    submitted_by, submitted_by_name, submitted_role, submitted_at
  ) VALUES (
    v_dep_code, COALESCE(p_deposit_date, (now() AT TIME ZONE 'Asia/Jakarta')::date), v_clean_bank,
    v_expected_total, v_sys_expected_total,
    p_actual_transferred_amount, v_variance,
    v_clean_notes, NULLIF(trim(COALESCE(p_proof_url, '')), ''), 'SUBMITTED',
    v_uid, v_actor_name, v_actor_role, now()
  ) RETURNING * INTO v_dep;

  -- Second pass: insert join rows
  FOREACH v_shift_id IN ARRAY p_shift_ids
  LOOP
    SELECT * INTO v_sc FROM public.shift_closings WHERE id = v_shift_id;
    INSERT INTO public.bank_deposit_shifts (
      deposit_id, shift_id, store_id, branch_code, shift_closed_at, cashier_name,
      opening_cash, cash_expected, cash_counted, cash_diff,
      expected_cash_amount, system_expected_cash_amount, is_active
    ) VALUES (
      v_dep.id, v_sc.id, v_sc.store_id, v_sc.branch_code, v_sc.closed_at, v_sc.cashier_name,
      COALESCE(v_sc.opening_cash, 0), COALESCE(v_sc.cash_expected, 0),
      COALESCE(v_sc.cash_counted, 0), COALESCE(v_sc.cash_diff, 0),
      COALESCE(v_sc.cash_counted, 0) - COALESCE(v_sc.opening_cash, 0),
      COALESCE(v_sc.cash_expected, 0) - COALESCE(v_sc.opening_cash, 0),
      true
    );
  END LOOP;

  -- Compute clean per-branch subtotals snapshot
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'store_id', agg.store_id,
        'branch_code', agg.branch_code,
        'branch_name', agg.branch_name,
        'shift_count', agg.shift_count,
        'expected_amount', agg.expected_amount,
        'system_expected_amount', agg.system_expected_amount,
        'total_cash_diff', agg.total_cash_diff
      ) ORDER BY agg.branch_code
    ),
    '[]'::jsonb
  ) INTO v_subtotals
  FROM (
    SELECT
      bds.store_id,
      bds.branch_code,
      COALESCE(s.name, bds.branch_code) AS branch_name,
      count(*)::int AS shift_count,
      SUM(bds.expected_cash_amount) AS expected_amount,
      SUM(bds.system_expected_cash_amount) AS system_expected_amount,
      SUM(bds.cash_diff) AS total_cash_diff
    FROM public.bank_deposit_shifts bds
    LEFT JOIN public.stores s ON s.id = bds.store_id
    WHERE bds.deposit_id = v_dep.id AND bds.is_active = true
    GROUP BY bds.store_id, bds.branch_code, s.name
  ) agg;

  UPDATE public.bank_deposits
  SET branch_subtotals = v_subtotals, updated_at = now()
  WHERE id = v_dep.id
  RETURNING * INTO v_dep;

  RETURN to_jsonb(v_dep);
END;
$$;

GRANT EXECUTE ON FUNCTION public.bank_deposit_submit(UUID[], DATE, TEXT, NUMERIC, TEXT, TEXT) TO authenticated;

-- 8. RPC: Owner Verify or Reject Bank Deposit (REJECTED sets bank_deposit_shifts.is_active = false, ZERO hard delete)
CREATE OR REPLACE FUNCTION public.bank_deposit_review(
  p_deposit_id UUID,
  p_decision TEXT, -- 'VERIFIED' | 'REJECTED'
  p_reject_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_actor_name TEXT;
  v_is_owner BOOLEAN := false;
  v_dec TEXT := upper(trim(COALESCE(p_decision, '')));
  v_clean_reason TEXT := NULLIF(trim(COALESCE(p_reject_reason, '')), '');
  v_old public.bank_deposits%ROWTYPE;
  v_new public.bank_deposits%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi autentikasi tidak ditemukan.'; END IF;

  SELECT
    COALESCE(NULLIF(trim(u.full_name), ''), u.email, 'Owner'),
    (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
  INTO v_actor_name, v_is_owner
  FROM public.users u
  WHERE u.id = v_uid AND u.is_active = true
  LIMIT 1;

  IF NOT COALESCE(v_is_owner, false) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat memverifikasi atau menolak Setoran Bank.';
  END IF;

  IF v_dec NOT IN ('VERIFIED', 'REJECTED') THEN
    RAISE EXCEPTION 'Keputusan harus VERIFIED atau REJECTED.';
  END IF;

  SELECT * INTO v_old FROM public.bank_deposits WHERE id = p_deposit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data setoran bank tidak ditemukan.'; END IF;
  IF v_old.status <> 'SUBMITTED' THEN
    RAISE EXCEPTION 'Setoran ini sudah diproses (status: %).', v_old.status;
  END IF;

  IF v_dec = 'REJECTED' THEN
    IF v_clean_reason IS NULL OR length(v_clean_reason) < 3 THEN
      RAISE EXCEPTION 'Alasan penolakan / revisi wajib diisi minimal 3 karakter.';
    END IF;

    UPDATE public.bank_deposit_shifts
    SET is_active = false
    WHERE deposit_id = v_old.id;

    UPDATE public.bank_deposits
    SET status = 'REJECTED',
        reject_reason = v_clean_reason,
        verified_by = v_uid,
        verified_by_name = v_actor_name,
        verified_at = now(),
        updated_at = now()
    WHERE id = v_old.id
    RETURNING * INTO v_new;

    RETURN to_jsonb(v_new);
  END IF;

  UPDATE public.bank_deposits
  SET status = 'VERIFIED',
      verified_by = v_uid,
      verified_by_name = v_actor_name,
      verified_at = now(),
      updated_at = now()
  WHERE id = v_old.id
  RETURNING * INTO v_new;

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.bank_deposit_review(UUID, TEXT, TEXT) TO authenticated;

-- 9. RPC: Record QRIS / Non-Cash Settlement (Owner-only)
CREATE OR REPLACE FUNCTION public.qris_settlement_record(
  p_period_start DATE,
  p_period_end DATE,
  p_store_id UUID DEFAULT NULL,
  p_payment_channel TEXT DEFAULT 'QRIS',
  p_pos_gross_amount NUMERIC DEFAULT 0,
  p_bank_settled_amount NUMERIC DEFAULT 0,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_actor_name TEXT;
  v_is_owner BOOLEAN := false;
  v_ch TEXT := upper(trim(COALESCE(p_payment_channel, 'QRIS')));
  v_mdr NUMERIC;
  v_row public.qris_settlements%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi autentikasi tidak ditemukan.'; END IF;

  SELECT
    COALESCE(NULLIF(trim(u.full_name), ''), u.email, 'Owner'),
    (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
  INTO v_actor_name, v_is_owner
  FROM public.users u
  WHERE u.id = v_uid AND u.is_active = true
  LIMIT 1;

  IF NOT COALESCE(v_is_owner, false) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat mencatat rekonsiliasi QRIS / EDC.';
  END IF;
  IF v_ch NOT IN ('QRIS', 'EDC', 'TRANSFER', 'ALL_NON_CASH') THEN
    RAISE EXCEPTION 'Channel non-tunai tidak valid.';
  END IF;
  IF p_pos_gross_amount < 0 OR p_bank_settled_amount < 0 THEN
    RAISE EXCEPTION 'Nominal tidak boleh negatif.';
  END IF;

  v_mdr := GREATEST(0, COALESCE(p_pos_gross_amount, 0) - COALESCE(p_bank_settled_amount, 0));

  INSERT INTO public.qris_settlements (
    period_start, period_end, store_id, payment_channel,
    pos_gross_amount, bank_settled_amount, mdr_fee_amount,
    status, notes, verified_by, verified_by_name, verified_at
  ) VALUES (
    p_period_start, p_period_end, p_store_id, v_ch,
    p_pos_gross_amount, p_bank_settled_amount, v_mdr,
    'VERIFIED', NULLIF(trim(COALESCE(p_notes, '')), ''),
    v_uid, v_actor_name, now()
  ) RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.qris_settlement_record(DATE, DATE, UUID, TEXT, NUMERIC, NUMERIC, TEXT) TO authenticated;

-- 10. RPC: Idempotent Sync of Monthly VERIFIED QRIS/EDC MDR Fees to monthly_pnl_overrides (NEVER +=!)
CREATE OR REPLACE FUNCTION public.qris_sync_mdr_to_pnl(
  p_period_month TEXT,
  p_store_id UUID DEFAULT NULL,
  p_manual_other_bank_fee NUMERIC DEFAULT 0,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_actor_name TEXT;
  v_is_owner BOOLEAN := false;
  v_scope TEXT := COALESCE(p_store_id::text, 'ALL');
  v_mdr_total NUMERIC := 0;
  v_other_fee NUMERIC := GREATEST(0, COALESCE(p_manual_other_bank_fee, 0));
  v_final_total NUMERIC := 0;
  v_note TEXT;
  v_row public.monthly_pnl_overrides%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sesi autentikasi tidak ditemukan.'; END IF;

  SELECT
    COALESCE(NULLIF(trim(u.full_name), ''), u.email, 'Owner'),
    (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
  INTO v_actor_name, v_is_owner
  FROM public.users u
  WHERE u.id = v_uid AND u.is_active = true
  LIMIT 1;

  IF NOT COALESCE(v_is_owner, false) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat menyinkronkan biaya MDR ke Laba Rugi.';
  END IF;

  IF p_period_month IS NULL OR p_period_month !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Format bulan harus YYYY-MM.';
  END IF;

  -- Idempotent recomputation from VERIFIED qris_settlements (zero += accumulation!)
  SELECT COALESCE(SUM(qs.mdr_fee_amount), 0)
  INTO v_mdr_total
  FROM public.qris_settlements qs
  WHERE qs.status = 'VERIFIED'
    AND to_char(qs.period_end, 'YYYY-MM') = p_period_month
    AND (p_store_id IS NULL OR qs.store_id = p_store_id);

  v_final_total := v_mdr_total + v_other_fee;
  v_note := COALESCE(
    NULLIF(trim(COALESCE(p_note, '')), ''),
    'Sinkronisasi MDR QRIS/EDC (' || p_period_month || '): Rp ' || round(v_mdr_total)::text ||
      CASE WHEN v_other_fee > 0 THEN ' + Biaya Bank Manual: Rp ' || round(v_other_fee)::text ELSE '' END
  );

  INSERT INTO public.monthly_pnl_overrides (
    store_id, scope_key, period_month, line_key,
    override_amount, tax_mode, tax_rate, note,
    is_active, updated_by, updated_by_name, updated_at
  ) VALUES (
    p_store_id, v_scope, p_period_month, 'bank_interest',
    v_final_total, NULL, NULL, v_note,
    true, v_uid, v_actor_name, now()
  )
  ON CONFLICT (scope_key, period_month, line_key)
  DO UPDATE SET
    override_amount = EXCLUDED.override_amount,
    note = EXCLUDED.note,
    is_active = true,
    updated_by = v_uid,
    updated_by_name = v_actor_name,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'scope_key', v_scope,
    'period_month', p_period_month,
    'mdr_total', v_mdr_total,
    'manual_other_bank_fee', v_other_fee,
    'final_bank_interest_amount', v_final_total,
    'override_id', v_row.id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.qris_sync_mdr_to_pnl(TEXT, UUID, NUMERIC, TEXT) TO authenticated;

-- ============================================================================
-- Laundry Pro 88 - Kasbon Karyawan Management System (Packages 1-5)
-- Strictly additive migration (ZERO DROP / ZERO DELETE / ZERO seed overwrite)
-- Preserves public.audit_logs, public.warehouse_audit_logs, and existing POS tables.
-- ============================================================================

-- 1. Additive optional columns on public.users & public.shift_closings
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS kasbon_cap_override NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS is_kasbon_eligible BOOLEAN NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_kasbon_cap_override_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_kasbon_cap_override_check
      CHECK (kasbon_cap_override IS NULL OR kasbon_cap_override >= 0);
  END IF;
END $$;

ALTER TABLE public.shift_closings
  ADD COLUMN IF NOT EXISTS kasbon_cash_drawer NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS kasbon_void_returns NUMERIC(12,2) NOT NULL DEFAULT 0;

-- 2. Table: public.kasbon_settings (single-row config editable only by Owner)
CREATE TABLE IF NOT EXISTS public.kasbon_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  cutoff_start_day INTEGER NOT NULL DEFAULT 15 CHECK (cutoff_start_day BETWEEN 1 AND 31),
  cutoff_end_day INTEGER NOT NULL DEFAULT 31 CHECK (cutoff_end_day BETWEEN 1 AND 31),
  default_staff_cap NUMERIC(12,2) NOT NULL DEFAULT 500000 CHECK (default_staff_cap >= 0),
  default_manager_cap NUMERIC(12,2) NOT NULL DEFAULT 750000 CHECK (default_manager_cap >= 0),
  cash_drawer_max_amount NUMERIC(12,2) NOT NULL DEFAULT 150000 CHECK (cash_drawer_max_amount >= 0),
  min_drawer_reserve NUMERIC(12,2) NOT NULL DEFAULT 200000 CHECK (min_drawer_reserve >= 0),
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  updated_by UUID,
  updated_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.kasbon_settings (
  id, cutoff_start_day, cutoff_end_day,
  default_staff_cap, default_manager_cap,
  cash_drawer_max_amount, min_drawer_reserve, timezone
) VALUES (
  1, 15, 31, 500000, 750000, 150000, 200000, 'Asia/Jakarta'
) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.kasbon_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'kasbon_settings' AND policyname = 'kasbon_settings_select_authenticated'
  ) THEN
    CREATE POLICY kasbon_settings_select_authenticated
      ON public.kasbon_settings FOR SELECT TO authenticated USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'kasbon_settings' AND policyname = 'kasbon_settings_owner_write'
  ) THEN
    CREATE POLICY kasbon_settings_owner_write
      ON public.kasbon_settings FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- 3. Table: public.kasbon_requests
CREATE TABLE IF NOT EXISTS public.kasbon_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  employee_name TEXT NOT NULL,
  employee_role TEXT NOT NULL DEFAULT 'kasir',
  home_branch_id UUID REFERENCES public.stores(id) ON DELETE RESTRICT,
  disburse_branch_id UUID REFERENCES public.stores(id) ON DELETE RESTRICT,
  request_period TEXT NOT NULL,
  payroll_period TEXT NOT NULL,
  requested_amount NUMERIC(12,2) NOT NULL CHECK (requested_amount > 0),
  approved_amount NUMERIC(12,2) CHECK (approved_amount IS NULL OR approved_amount > 0),
  reason TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'HQ_TRANSFER' CHECK (channel = ANY (ARRAY['CASH_DRAWER'::text, 'HQ_TRANSFER'::text])),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status = ANY (ARRAY['PENDING'::text, 'APPROVED'::text, 'REJECTED'::text, 'CANCELLED'::text, 'DISBURSED'::text, 'DEDUCTED'::text, 'VOIDED'::text])
  ),
  is_emergency_override BOOLEAN NOT NULL DEFAULT false,
  override_reason TEXT,
  requested_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  requested_by_name TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by UUID,
  approved_by_name TEXT,
  approved_at TIMESTAMPTZ,
  approval_note TEXT,
  approval_proof_url TEXT,
  disbursed_by UUID,
  disbursed_by_name TEXT,
  disbursed_at TIMESTAMPTZ,
  shift_id UUID REFERENCES public.shift_closings(id) ON DELETE RESTRICT,
  handover_proof_url TEXT,
  deducted_by UUID,
  deducted_by_name TEXT,
  deducted_at TIMESTAMPTZ,
  void_reason TEXT,
  voided_by UUID,
  voided_by_name TEXT,
  voided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kasbon_requests_employee_period
  ON public.kasbon_requests (employee_id, request_period, status);

CREATE INDEX IF NOT EXISTS idx_kasbon_requests_payroll_status
  ON public.kasbon_requests (payroll_period, status);

CREATE INDEX IF NOT EXISTS idx_kasbon_requests_branch_channel_shift
  ON public.kasbon_requests (disburse_branch_id, channel, status, shift_id);

ALTER TABLE public.kasbon_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'kasbon_requests' AND policyname = 'kasbon_requests_select_scoped'
  ) THEN
    CREATE POLICY kasbon_requests_select_scoped
      ON public.kasbon_requests FOR SELECT TO authenticated
      USING (
        (SELECT private.is_laundry_owner())
        OR employee_id = (SELECT auth.uid())
        OR requested_by = (SELECT auth.uid())
        OR (
          channel = 'CASH_DRAWER'
          AND status IN ('APPROVED', 'DISBURSED', 'VOIDED')
          AND COALESCE(disburse_branch_id, home_branch_id) IS NOT NULL
          AND (SELECT private.can_access_store(COALESCE(disburse_branch_id, home_branch_id)))
        )
      );
  END IF;
END $$;

-- 4. Table: public.kasbon_void_returns (cash drawer return when a closed-shift CASH_DRAWER kasbon is voided)
CREATE TABLE IF NOT EXISTS public.kasbon_void_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kasbon_id UUID NOT NULL REFERENCES public.kasbon_requests(id) ON DELETE RESTRICT,
  store_id UUID NOT NULL REFERENCES public.stores(id) ON DELETE RESTRICT,
  employee_name TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  shift_id UUID REFERENCES public.shift_closings(id) ON DELETE RESTRICT,
  created_by UUID,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kasbon_void_returns_store_shift
  ON public.kasbon_void_returns (store_id, shift_id);

ALTER TABLE public.kasbon_void_returns ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'kasbon_void_returns' AND policyname = 'kasbon_void_returns_select_scoped'
  ) THEN
    CREATE POLICY kasbon_void_returns_select_scoped
      ON public.kasbon_void_returns FOR SELECT TO authenticated
      USING (
        (SELECT private.is_laundry_owner())
        OR (SELECT private.can_access_store(store_id))
      );
  END IF;
END $$;

-- 5. Table: public.kasbon_audit_logs (read strictly Owner-only)
CREATE TABLE IF NOT EXISTS public.kasbon_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kasbon_id UUID REFERENCES public.kasbon_requests(id) ON DELETE RESTRICT,
  action TEXT NOT NULL,
  actor_id UUID,
  actor_name TEXT NOT NULL,
  role TEXT NOT NULL,
  before_value JSONB,
  after_value JSONB,
  reason TEXT,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kasbon_audit_logs_ts
  ON public.kasbon_audit_logs (timestamp DESC);

ALTER TABLE public.kasbon_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'kasbon_audit_logs' AND policyname = 'kasbon_audit_logs_select_owner_only'
  ) THEN
    CREATE POLICY kasbon_audit_logs_select_owner_only
      ON public.kasbon_audit_logs FOR SELECT TO authenticated
      USING ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- 6. Storage bucket for optional kasbon proof photos (receipt / transfer proof)
INSERT INTO storage.buckets (id, name, public)
VALUES ('kasbon-proofs', 'kasbon-proofs', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'kasbon_proofs_authenticated_insert'
  ) THEN
    CREATE POLICY kasbon_proofs_authenticated_insert
      ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'kasbon-proofs');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'kasbon_proofs_public_select'
  ) THEN
    CREATE POLICY kasbon_proofs_public_select
      ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'kasbon-proofs');
  END IF;
END $$;

-- 7. Internal helpers for actor, effective cap, and cross-branch monthly usage
CREATE OR REPLACE FUNCTION private.get_kasbon_actor()
RETURNS TABLE(actor_id UUID, actor_name TEXT, actor_role TEXT, is_owner BOOLEAN, actor_store_id UUID)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    u.id,
    COALESCE(NULLIF(trim(u.full_name), ''), u.email, 'Pengguna'),
    CASE
      WHEN u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner' THEN 'owner'
      ELSE COALESCE(u.app_role, 'kasir')
    END,
    (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner'),
    u.store_id
  FROM public.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.kasbon_effective_cap(p_employee_id UUID)
RETURNS NUMERIC
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT COALESCE(
    u.kasbon_cap_override,
    CASE
      WHEN COALESCE(u.app_role, '') IN ('manager', 'kepala_cabang') THEN s.default_manager_cap
      ELSE s.default_staff_cap
    END
  )
  FROM public.users u
  CROSS JOIN public.kasbon_settings s
  WHERE u.id = p_employee_id AND s.id = 1
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.kasbon_used_amount(p_employee_id UUID, p_period TEXT)
RETURNS NUMERIC
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT COALESCE(SUM(
    CASE
      WHEN kr.status = 'PENDING' THEN kr.requested_amount
      WHEN kr.status IN ('APPROVED', 'DISBURSED', 'DEDUCTED') THEN COALESCE(kr.approved_amount, kr.requested_amount)
      ELSE 0
    END
  ), 0)
  FROM public.kasbon_requests kr
  WHERE kr.employee_id = p_employee_id
    AND kr.request_period = p_period
    AND kr.status IN ('PENDING', 'APPROVED', 'DISBURSED', 'DEDUCTED');
$$;

-- 8. RPC: Submit Kasbon Request (Self-service by any active employee, or on behalf by Owner)
CREATE OR REPLACE FUNCTION public.kasbon_submit_request(
  p_employee_id UUID,
  p_requested_amount NUMERIC,
  p_reason TEXT,
  p_disburse_branch_id UUID DEFAULT NULL,
  p_is_emergency_override BOOLEAN DEFAULT false,
  p_override_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_emp public.users%ROWTYPE;
  v_settings public.kasbon_settings%ROWTYPE;
  v_target_emp_id UUID;
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_clean_override TEXT := NULLIF(trim(COALESCE(p_override_reason, '')), '');
  v_local_now TIMESTAMP;
  v_day INT;
  v_last_day INT;
  v_end_day INT;
  v_period TEXT;
  v_cap NUMERIC;
  v_used NUMERIC;
  v_emp_role TEXT;
  v_suggested_channel TEXT;
  v_branch_id UUID;
  v_created public.kasbon_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun aktif tidak ditemukan.';
  END IF;

  SELECT * INTO v_settings FROM public.kasbon_settings WHERE id = 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pengaturan kasbon belum diinisialisasi.';
  END IF;

  v_target_emp_id := COALESCE(p_employee_id, v_actor.actor_id);
  IF NOT v_actor.is_owner AND v_target_emp_id <> v_actor.actor_id THEN
    RAISE EXCEPTION 'Anda hanya dapat mengajukan kasbon untuk akun Anda sendiri.';
  END IF;

  IF p_is_emergency_override AND NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat menggunakan Override Darurat.';
  END IF;

  IF p_is_emergency_override AND (v_clean_override IS NULL OR length(v_clean_override) < 3) THEN
    RAISE EXCEPTION 'Alasan Override Darurat wajib diisi minimal 3 karakter.';
  END IF;

  IF p_requested_amount IS NULL OR p_requested_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal pengajuan kasbon harus lebih dari Rp 0.';
  END IF;

  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Alasan / keperluan kasbon wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_emp FROM public.users WHERE id = v_target_emp_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data karyawan tidak ditemukan atau tidak aktif.';
  END IF;

  IF NOT COALESCE(v_emp.is_kasbon_eligible, true) AND NOT p_is_emergency_override THEN
    RAISE EXCEPTION 'Akun karyawan ini sedang dinonaktifkan dari fasilitas kasbon. Hubungi Owner.';
  END IF;

  -- Server-side cutoff validation in Asia/Jakarta timezone (NEVER device clock)
  v_local_now := now() AT TIME ZONE COALESCE(v_settings.timezone, 'Asia/Jakarta');
  v_day := extract(day FROM v_local_now)::int;
  v_last_day := extract(day FROM (date_trunc('month', v_local_now) + interval '1 month - 1 day'))::int;
  v_end_day := LEAST(v_settings.cutoff_end_day, v_last_day);
  v_period := to_char(v_local_now, 'YYYY-MM');

  IF (v_day < v_settings.cutoff_start_day OR v_day > v_end_day) AND NOT p_is_emergency_override THEN
    RAISE EXCEPTION 'Pengajuan kasbon reguler hanya dibuka tanggal % s.d. % setiap bulan (waktu server WIB saat ini tanggal %). Hubungi Owner jika darurat.',
      v_settings.cutoff_start_day, v_end_day, v_day;
  END IF;

  -- Cross-branch monthly cap validation across all 4 branches
  v_cap := COALESCE(private.kasbon_effective_cap(v_emp.id), v_settings.default_staff_cap);
  v_used := COALESCE(private.kasbon_used_amount(v_emp.id, v_period), 0);

  IF (v_used + p_requested_amount) > v_cap AND NOT p_is_emergency_override THEN
    RAISE EXCEPTION 'Pengajuan melebihi sisa plafon bulan %! Plafon: Rp %, sudah terpakai lintas cabang: Rp %, sisa: Rp %.',
      v_period, round(v_cap), round(v_used), round(GREATEST(0, v_cap - v_used));
  END IF;

  v_emp_role := CASE
    WHEN v_emp.role = 'laundry_owner' AND COALESCE(v_emp.app_role, 'owner') = 'owner' THEN 'owner'
    ELSE COALESCE(v_emp.app_role, 'kasir')
  END;

  v_suggested_channel := CASE
    WHEN p_requested_amount <= v_settings.cash_drawer_max_amount THEN 'CASH_DRAWER'
    ELSE 'HQ_TRANSFER'
  END;

  v_branch_id := COALESCE(p_disburse_branch_id, v_emp.store_id, v_actor.actor_store_id);

  INSERT INTO public.kasbon_requests (
    employee_id, employee_name, employee_role,
    home_branch_id, disburse_branch_id,
    request_period, payroll_period,
    requested_amount, approved_amount,
    reason, channel, status,
    is_emergency_override, override_reason,
    requested_by, requested_by_name, requested_at
  ) VALUES (
    v_emp.id,
    COALESCE(NULLIF(trim(v_emp.full_name), ''), v_emp.email),
    v_emp_role,
    v_emp.store_id,
    v_branch_id,
    v_period,
    v_period,
    p_requested_amount,
    NULL,
    v_clean_reason,
    v_suggested_channel,
    'PENDING',
    COALESCE(p_is_emergency_override, false),
    v_clean_override,
    v_actor.actor_id,
    v_actor.actor_name,
    now()
  ) RETURNING * INTO v_created;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    v_created.id,
    CASE WHEN v_created.is_emergency_override THEN 'SUBMIT_EMERGENCY_OVERRIDE' ELSE 'SUBMIT' END,
    v_actor.actor_id,
    v_actor.actor_name,
    v_actor.actor_role,
    jsonb_build_object('used_before', v_used, 'cap', v_cap),
    to_jsonb(v_created),
    COALESCE(v_clean_override, v_clean_reason)
  );

  RETURN to_jsonb(v_created);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_submit_request(UUID, NUMERIC, TEXT, UUID, BOOLEAN, TEXT) TO authenticated;

-- 9. RPC: Cancel Pending Kasbon (Self-cancel by requester/employee or Owner while PENDING)
CREATE OR REPLACE FUNCTION public.kasbon_cancel_pending(
  p_kasbon_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.kasbon_requests%ROWTYPE;
  v_new public.kasbon_requests%ROWTYPE;
  v_note TEXT := COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Dibatalkan oleh pengaju sebelum disetujui');
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun aktif tidak ditemukan.'; END IF;

  SELECT * INTO v_old FROM public.kasbon_requests WHERE id = p_kasbon_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data pengajuan kasbon tidak ditemukan.'; END IF;

  IF NOT v_actor.is_owner AND v_old.employee_id <> v_actor.actor_id AND v_old.requested_by <> v_actor.actor_id THEN
    RAISE EXCEPTION 'Anda hanya dapat membatalkan pengajuan kasbon milik sendiri.';
  END IF;

  IF v_old.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Hanya pengajuan berstatus PENDING yang dapat dibatalkan sendiri.';
  END IF;

  UPDATE public.kasbon_requests
  SET status = 'CANCELLED',
      approval_note = v_note,
      updated_at = now()
  WHERE id = v_old.id
  RETURNING * INTO v_new;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    v_old.id, 'CANCEL_PENDING',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('status', v_old.status, 'requested_amount', v_old.requested_amount),
    jsonb_build_object('status', 'CANCELLED'),
    v_note
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_cancel_pending(UUID, TEXT) TO authenticated;

-- 10. RPC: Owner Single-Door Review (APPROVE with editable approved_amount + channel, or REJECT)
CREATE OR REPLACE FUNCTION public.kasbon_review_request(
  p_kasbon_id UUID,
  p_decision TEXT, -- 'APPROVED' | 'REJECTED'
  p_approved_amount NUMERIC DEFAULT NULL,
  p_channel TEXT DEFAULT NULL, -- 'CASH_DRAWER' | 'HQ_TRANSFER'
  p_note TEXT DEFAULT NULL,
  p_approval_proof_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.kasbon_requests%ROWTYPE;
  v_new public.kasbon_requests%ROWTYPE;
  v_dec TEXT := upper(trim(COALESCE(p_decision, '')));
  v_clean_note TEXT := NULLIF(trim(COALESCE(p_note, '')), '');
  v_final_amt NUMERIC;
  v_final_channel TEXT;
  v_is_adjusted BOOLEAN := false;
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat menyetujui atau menolak pengajuan kasbon.';
  END IF;

  IF v_dec NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Keputusan harus APPROVED atau REJECTED.';
  END IF;

  SELECT * INTO v_old FROM public.kasbon_requests WHERE id = p_kasbon_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data pengajuan kasbon tidak ditemukan.'; END IF;
  IF v_old.status <> 'PENDING' THEN
    RAISE EXCEPTION 'Pengajuan ini sudah diproses (status saat ini: %).', v_old.status;
  END IF;

  IF v_dec = 'REJECTED' THEN
    IF v_clean_note IS NULL OR length(v_clean_note) < 3 THEN
      RAISE EXCEPTION 'Alasan penolakan wajib diisi minimal 3 karakter.';
    END IF;

    UPDATE public.kasbon_requests
    SET status = 'REJECTED',
        approved_by = v_actor.actor_id,
        approved_by_name = v_actor.actor_name,
        approved_at = now(),
        approval_note = v_clean_note,
        updated_at = now()
    WHERE id = v_old.id
    RETURNING * INTO v_new;

    INSERT INTO public.kasbon_audit_logs (
      kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
    ) VALUES (
      v_old.id, 'REJECT',
      v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
      jsonb_build_object('status', v_old.status, 'requested_amount', v_old.requested_amount),
      jsonb_build_object('status', 'REJECTED'),
      v_clean_note
    );

    RETURN to_jsonb(v_new);
  END IF;

  -- APPROVE path
  v_final_amt := COALESCE(p_approved_amount, v_old.requested_amount);
  IF v_final_amt <= 0 THEN
    RAISE EXCEPTION 'Nominal disetujui (approved_amount) harus lebih dari Rp 0.';
  END IF;

  v_final_channel := COALESCE(NULLIF(upper(trim(COALESCE(p_channel, ''))), ''), v_old.channel);
  IF v_final_channel NOT IN ('CASH_DRAWER', 'HQ_TRANSFER') THEN
    RAISE EXCEPTION 'Jalur pencairan harus CASH_DRAWER atau HQ_TRANSFER.';
  END IF;

  v_is_adjusted := (v_final_amt <> v_old.requested_amount);

  UPDATE public.kasbon_requests
  SET status = 'APPROVED',
      approved_amount = v_final_amt,
      channel = v_final_channel,
      approved_by = v_actor.actor_id,
      approved_by_name = v_actor.actor_name,
      approved_at = now(),
      approval_note = COALESCE(
        v_clean_note,
        CASE WHEN v_is_adjusted THEN 'Nominal disesuaikan Owner dari Rp ' || round(v_old.requested_amount)::text || ' menjadi Rp ' || round(v_final_amt)::text ELSE NULL END
      ),
      approval_proof_url = NULLIF(trim(COALESCE(p_approval_proof_url, '')), ''),
      updated_at = now()
  WHERE id = v_old.id
  RETURNING * INTO v_new;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    v_old.id,
    CASE WHEN v_is_adjusted THEN 'APPROVE_ADJUSTED' ELSE 'APPROVE' END,
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('status', v_old.status, 'requested_amount', v_old.requested_amount, 'channel', v_old.channel),
    jsonb_build_object('status', 'APPROVED', 'approved_amount', v_final_amt, 'channel', v_final_channel),
    COALESCE(v_new.approval_note, 'Disetujui oleh Owner')
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_review_request(UUID, TEXT, NUMERIC, TEXT, TEXT, TEXT) TO authenticated;

-- 11. RPC: Owner can switch channel of an APPROVED request (e.g. CASH_DRAWER -> HQ_TRANSFER if drawer cash insufficient)
CREATE OR REPLACE FUNCTION public.kasbon_update_channel(
  p_kasbon_id UUID,
  p_channel TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.kasbon_requests%ROWTYPE;
  v_new public.kasbon_requests%ROWTYPE;
  v_ch TEXT := upper(trim(COALESCE(p_channel, '')));
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengalihkan jalur pencairan kasbon.';
  END IF;
  IF v_ch NOT IN ('CASH_DRAWER', 'HQ_TRANSFER') THEN
    RAISE EXCEPTION 'Jalur pencairan harus CASH_DRAWER atau HQ_TRANSFER.';
  END IF;

  SELECT * INTO v_old FROM public.kasbon_requests WHERE id = p_kasbon_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data kasbon tidak ditemukan.'; END IF;
  IF v_old.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Jalur pencairan hanya dapat diubah saat status APPROVED.';
  END IF;

  UPDATE public.kasbon_requests
  SET channel = v_ch, updated_at = now()
  WHERE id = v_old.id
  RETURNING * INTO v_new;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    v_old.id, 'SWITCH_CHANNEL',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('channel', v_old.channel),
    jsonb_build_object('channel', v_ch),
    COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Pengalihan jalur pencairan oleh Owner')
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_update_channel(UUID, TEXT, TEXT) TO authenticated;

-- 12. RPC: Atomic Disbursement (Anti double-click, enforces min_drawer_reserve & disbursed_by, sets payroll_period in WIB)
CREATE OR REPLACE FUNCTION public.kasbon_disburse_request(
  p_kasbon_id UUID,
  p_disburse_branch_id UUID DEFAULT NULL,
  p_disbursed_by_id UUID DEFAULT NULL,
  p_estimated_drawer_cash NUMERIC DEFAULT NULL,
  p_handover_proof_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_settings public.kasbon_settings%ROWTYPE;
  v_old public.kasbon_requests%ROWTYPE;
  v_new public.kasbon_requests%ROWTYPE;
  v_final_amt NUMERIC;
  v_branch_id UUID;
  v_disburser_id UUID;
  v_disburser_name TEXT;
  v_local_now TIMESTAMP;
  v_payroll_period TEXT;
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun aktif tidak ditemukan.'; END IF;

  SELECT * INTO v_settings FROM public.kasbon_settings WHERE id = 1;
  SELECT * INTO v_old FROM public.kasbon_requests WHERE id = p_kasbon_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data kasbon tidak ditemukan.'; END IF;

  IF v_old.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Hanya kasbon berstatus APPROVED yang dapat dicairkan (status saat ini: %).', v_old.status;
  END IF;

  v_final_amt := COALESCE(v_old.approved_amount, v_old.requested_amount);
  v_local_now := now() AT TIME ZONE COALESCE(v_settings.timezone, 'Asia/Jakarta');
  v_payroll_period := to_char(v_local_now, 'YYYY-MM');

  IF v_old.channel = 'HQ_TRANSFER' THEN
    IF NOT v_actor.is_owner THEN
      RAISE EXCEPTION 'Pencairan jalur Transfer Pusat (HQ_TRANSFER) hanya dapat ditandai cair oleh Owner.';
    END IF;
    v_branch_id := COALESCE(p_disburse_branch_id, v_old.disburse_branch_id, v_old.home_branch_id);
    v_disburser_id := v_actor.actor_id;
    v_disburser_name := v_actor.actor_name;
  ELSE
    -- CASH_DRAWER path
    v_branch_id := COALESCE(p_disburse_branch_id, v_old.disburse_branch_id, v_old.home_branch_id, v_actor.actor_store_id);
    IF v_branch_id IS NULL THEN
      RAISE EXCEPTION 'Cabang pencairan laci kasir wajib ditentukan.';
    END IF;
    IF NOT v_actor.is_owner THEN
      IF v_actor.actor_role NOT IN ('kasir', 'manager', 'kepala_cabang') THEN
        RAISE EXCEPTION 'Hanya Kasir, Manager cabang, atau Owner yang dapat mencairkan kasbon dari laci kasir.';
      END IF;
      IF NOT (SELECT private.can_access_store(v_branch_id)) THEN
        RAISE EXCEPTION 'Anda tidak memiliki akses laci untuk cabang pencairan ini.';
      END IF;
    END IF;

    -- Enforce minimum drawer reserve (Rp 200.000 default)
    IF p_estimated_drawer_cash IS NULL THEN
      RAISE EXCEPTION 'Estimasi kas fisik laci shift aktif wajib disertakan untuk memvalidasi cadangan minimal laci (Rp %).', round(v_settings.min_drawer_reserve);
    END IF;
    IF (p_estimated_drawer_cash - v_final_amt) < v_settings.min_drawer_reserve THEN
      RAISE EXCEPTION 'Pencairan laci DITOLAK: sisa kas laci (Rp % - Rp % = Rp %) turun di bawah batas cadangan minimal laci (Rp %). Minta Owner mengalihkan jalur ke Transfer Pusat (HQ_TRANSFER).',
        round(p_estimated_drawer_cash), round(v_final_amt), round(p_estimated_drawer_cash - v_final_amt), round(v_settings.min_drawer_reserve);
    END IF;

    v_disburser_id := COALESCE(p_disbursed_by_id, v_actor.actor_id);
    SELECT COALESCE(NULLIF(trim(full_name), ''), email, v_actor.actor_name)
    INTO v_disburser_name
    FROM public.users
    WHERE id = v_disburser_id
    LIMIT 1;
    v_disburser_name := COALESCE(v_disburser_name, v_actor.actor_name);
  END IF;

  UPDATE public.kasbon_requests
  SET status = 'DISBURSED',
      approved_amount = v_final_amt,
      disburse_branch_id = v_branch_id,
      disbursed_by = v_disburser_id,
      disbursed_by_name = v_disburser_name,
      disbursed_at = now(),
      payroll_period = v_payroll_period,
      shift_id = NULL,
      handover_proof_url = NULLIF(trim(COALESCE(p_handover_proof_url, '')), ''),
      updated_at = now()
  WHERE id = v_old.id
  RETURNING * INTO v_new;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    v_old.id, 'DISBURSE',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('status', v_old.status),
    jsonb_build_object(
      'status', 'DISBURSED',
      'channel', v_new.channel,
      'approved_amount', v_final_amt,
      'disburse_branch_id', v_branch_id,
      'disbursed_by', v_disburser_id,
      'disbursed_by_name', v_disburser_name,
      'payroll_period', v_payroll_period
    ),
    CASE WHEN v_new.channel = 'CASH_DRAWER' THEN 'Dicairkan dari Laci Kasir oleh ' || v_disburser_name ELSE 'Dicairkan via Transfer Pusat (HQ_TRANSFER)' END
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_disburse_request(UUID, UUID, UUID, NUMERIC, TEXT) TO authenticated;

-- 13. RPC: Link open CASH_DRAWER kasbons & void returns to a newly closed shift_closings.id
CREATE OR REPLACE FUNCTION public.kasbon_link_closed_shift(
  p_store_id UUID,
  p_shift_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_linked_kasbon INT := 0;
  v_linked_returns INT := 0;
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'Akun aktif tidak ditemukan.'; END IF;
  IF NOT v_actor.is_owner AND NOT (SELECT private.can_access_store(p_store_id)) THEN
    RAISE EXCEPTION 'Akses ditolak untuk cabang ini.';
  END IF;

  UPDATE public.kasbon_requests
  SET shift_id = p_shift_id, updated_at = now()
  WHERE disburse_branch_id = p_store_id
    AND channel = 'CASH_DRAWER'
    AND status = 'DISBURSED'
    AND shift_id IS NULL;
  GET DIAGNOSTICS v_linked_kasbon = ROW_COUNT;

  UPDATE public.kasbon_void_returns
  SET shift_id = p_shift_id
  WHERE store_id = p_store_id
    AND shift_id IS NULL;
  GET DIAGNOSTICS v_linked_returns = ROW_COUNT;

  RETURN jsonb_build_object('linked_kasbon', v_linked_kasbon, 'linked_returns', v_linked_returns);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_link_closed_shift(UUID, UUID) TO authenticated;

-- 14. RPC: Mark Payroll Deducted (Owner-only, single or batch per employee; locks record read-only)
CREATE OR REPLACE FUNCTION public.kasbon_mark_deducted(
  p_kasbon_ids UUID[],
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_id UUID;
  v_row public.kasbon_requests%ROWTYPE;
  v_count INT := 0;
  v_total NUMERIC := 0;
  v_note TEXT := COALESCE(NULLIF(trim(COALESCE(p_note, '')), ''), 'Sudah dipotong gaji bulanan');
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat menandai kasbon sudah dipotong gaji.';
  END IF;
  IF p_kasbon_ids IS NULL OR array_length(p_kasbon_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Pilih minimal 1 kasbon untuk ditandai potong gaji.';
  END IF;

  FOREACH v_id IN ARRAY p_kasbon_ids
  LOOP
    SELECT * INTO v_row FROM public.kasbon_requests WHERE id = v_id FOR UPDATE;
    IF NOT FOUND OR v_row.status <> 'DISBURSED' THEN
      CONTINUE;
    END IF;

    UPDATE public.kasbon_requests
    SET status = 'DEDUCTED',
        deducted_by = v_actor.actor_id,
        deducted_by_name = v_actor.actor_name,
        deducted_at = now(),
        updated_at = now()
    WHERE id = v_row.id;

    INSERT INTO public.kasbon_audit_logs (
      kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
    ) VALUES (
      v_row.id, 'MARK_DEDUCTED',
      v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
      jsonb_build_object('status', 'DISBURSED', 'payroll_period', v_row.payroll_period),
      jsonb_build_object('status', 'DEDUCTED', 'approved_amount', COALESCE(v_row.approved_amount, v_row.requested_amount)),
      v_note
    );

    v_count := v_count + 1;
    v_total := v_total + COALESCE(v_row.approved_amount, v_row.requested_amount);
  END LOOP;

  RETURN jsonb_build_object('deducted_count', v_count, 'deducted_total', v_total);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_mark_deducted(UUID[], TEXT) TO authenticated;

-- 15. RPC: Owner Void Kasbon (Zero hard delete! Safe post-close-shift cash drawer return without touching old shift archive)
CREATE OR REPLACE FUNCTION public.kasbon_void_request(
  p_kasbon_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.kasbon_requests%ROWTYPE;
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_created_return BOOLEAN := false;
  v_amt NUMERIC;
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat melakukan Void kasbon.';
  END IF;
  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Alasan Void kasbon wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_old FROM public.kasbon_requests WHERE id = p_kasbon_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data kasbon tidak ditemukan.'; END IF;

  IF v_old.status IN ('VOIDED', 'CANCELLED', 'REJECTED') THEN
    RAISE EXCEPTION 'Kasbon ini sudah berstatus %.', v_old.status;
  END IF;
  IF v_old.status = 'DEDUCTED' THEN
    RAISE EXCEPTION 'Kasbon berstatus DEDUCTED sudah terkunci (sudah dipotong gaji) dan tidak dapat di-void.';
  END IF;

  v_amt := COALESCE(v_old.approved_amount, v_old.requested_amount);

  UPDATE public.kasbon_requests
  SET status = 'VOIDED',
      void_reason = v_clean_reason,
      voided_by = v_actor.actor_id,
      voided_by_name = v_actor.actor_name,
      voided_at = now(),
      updated_at = now()
  WHERE id = v_old.id;

  -- If CASH_DRAWER was already closed in an earlier shift, NEVER alter old shift_closings;
  -- record a cash-only return entry for the active open shift of that branch!
  IF v_old.status = 'DISBURSED' AND v_old.channel = 'CASH_DRAWER' AND v_old.shift_id IS NOT NULL AND v_old.disburse_branch_id IS NOT NULL THEN
    INSERT INTO public.kasbon_void_returns (
      kasbon_id, store_id, employee_name, amount, reason, shift_id, created_by, created_by_name
    ) VALUES (
      v_old.id, v_old.disburse_branch_id, v_old.employee_name, v_amt, v_clean_reason, NULL, v_actor.actor_id, v_actor.actor_name
    );
    v_created_return := true;
  END IF;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    v_old.id, 'VOID',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('status', v_old.status, 'channel', v_old.channel, 'shift_id', v_old.shift_id, 'amount', v_amt),
    jsonb_build_object('status', 'VOIDED', 'created_void_return_entry', v_created_return),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'kasbon_id', v_old.id,
    'status', 'VOIDED',
    'created_void_return_entry', v_created_return
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_void_request(UUID, TEXT) TO authenticated;

-- 16. RPCs: Owner Settings, Payroll Period Override, and Per-Employee Cap Override (all audited)
CREATE OR REPLACE FUNCTION public.kasbon_update_settings(
  p_cutoff_start_day INTEGER,
  p_cutoff_end_day INTEGER,
  p_default_staff_cap NUMERIC,
  p_default_manager_cap NUMERIC,
  p_cash_drawer_max_amount NUMERIC,
  p_min_drawer_reserve NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.kasbon_settings%ROWTYPE;
  v_new public.kasbon_settings%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengubah Pengaturan Kasbon.';
  END IF;

  IF p_cutoff_start_day < 1 OR p_cutoff_start_day > 31 OR p_cutoff_end_day < 1 OR p_cutoff_end_day > 31 THEN
    RAISE EXCEPTION 'Tanggal cut-off harus antara 1 s.d. 31.';
  END IF;
  IF p_cutoff_start_day > p_cutoff_end_day THEN
    RAISE EXCEPTION 'Tanggal mulai cut-off tidak boleh lebih besar dari tanggal akhir.';
  END IF;

  SELECT * INTO v_old FROM public.kasbon_settings WHERE id = 1 FOR UPDATE;

  UPDATE public.kasbon_settings
  SET cutoff_start_day = p_cutoff_start_day,
      cutoff_end_day = p_cutoff_end_day,
      default_staff_cap = GREATEST(0, p_default_staff_cap),
      default_manager_cap = GREATEST(0, p_default_manager_cap),
      cash_drawer_max_amount = GREATEST(0, p_cash_drawer_max_amount),
      min_drawer_reserve = GREATEST(0, p_min_drawer_reserve),
      updated_by = v_actor.actor_id,
      updated_by_name = v_actor.actor_name,
      updated_at = now()
  WHERE id = 1
  RETURNING * INTO v_new;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    NULL, 'UPDATE_SETTINGS',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    to_jsonb(v_old), to_jsonb(v_new), 'Pembaruan Pengaturan Kebijakan Kasbon'
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_update_settings(INTEGER, INTEGER, NUMERIC, NUMERIC, NUMERIC, NUMERIC) TO authenticated;

CREATE OR REPLACE FUNCTION public.kasbon_update_payroll_period(
  p_kasbon_id UUID,
  p_payroll_period TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.kasbon_requests%ROWTYPE;
  v_new public.kasbon_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengubah periode potong gaji kasbon.';
  END IF;
  IF p_payroll_period IS NULL OR p_payroll_period !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'Format periode potong gaji harus YYYY-MM.';
  END IF;

  SELECT * INTO v_old FROM public.kasbon_requests WHERE id = p_kasbon_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Data kasbon tidak ditemukan.'; END IF;
  IF v_old.status = 'DEDUCTED' THEN
    RAISE EXCEPTION 'Kasbon berstatus DEDUCTED sudah terkunci dan tidak dapat diubah periodenya.';
  END IF;

  UPDATE public.kasbon_requests
  SET payroll_period = p_payroll_period, updated_at = now()
  WHERE id = v_old.id
  RETURNING * INTO v_new;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    v_old.id, 'UPDATE_PAYROLL_PERIOD',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('payroll_period', v_old.payroll_period),
    jsonb_build_object('payroll_period', p_payroll_period),
    COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Penyesuaian periode potong gaji oleh Owner')
  );

  RETURN to_jsonb(v_new);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_update_payroll_period(UUID, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.kasbon_update_employee_cap(
  p_employee_id UUID,
  p_cap_override NUMERIC DEFAULT NULL,
  p_is_eligible BOOLEAN DEFAULT true,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_actor RECORD;
  v_old public.users%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM private.get_kasbon_actor();
  IF NOT FOUND OR NOT v_actor.is_owner THEN
    RAISE EXCEPTION 'Hanya Owner yang dapat mengubah plafon kasbon karyawan.';
  END IF;
  IF p_cap_override IS NOT NULL AND p_cap_override < 0 THEN
    RAISE EXCEPTION 'Plafon override tidak boleh negatif.';
  END IF;

  SELECT * INTO v_old FROM public.users WHERE id = p_employee_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Karyawan tidak ditemukan.'; END IF;

  UPDATE public.users
  SET kasbon_cap_override = p_cap_override,
      is_kasbon_eligible = COALESCE(p_is_eligible, true),
      updated_at = now()
  WHERE id = p_employee_id;

  INSERT INTO public.kasbon_audit_logs (
    kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
  ) VALUES (
    NULL, 'UPDATE_EMPLOYEE_CAP',
    v_actor.actor_id, v_actor.actor_name, v_actor.actor_role,
    jsonb_build_object('employee_id', v_old.id, 'full_name', v_old.full_name, 'kasbon_cap_override', v_old.kasbon_cap_override, 'is_kasbon_eligible', v_old.is_kasbon_eligible),
    jsonb_build_object('employee_id', v_old.id, 'full_name', v_old.full_name, 'kasbon_cap_override', p_cap_override, 'is_kasbon_eligible', COALESCE(p_is_eligible, true)),
    COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Penyesuaian plafon kasbon karyawan')
  );

  RETURN jsonb_build_object('employee_id', p_employee_id, 'kasbon_cap_override', p_cap_override, 'is_kasbon_eligible', COALESCE(p_is_eligible, true));
END;
$$;

GRANT EXECUTE ON FUNCTION public.kasbon_update_employee_cap(UUID, NUMERIC, BOOLEAN, TEXT) TO authenticated;

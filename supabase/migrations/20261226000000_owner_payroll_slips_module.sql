-- ============================================================================
-- Laundry Pro 88 - Modul Slip Gaji Bulanan (100% Khusus Owner)
-- Strictly ADDITIVE ONLY: zero DROP, zero DELETE, zero overwrite policy lama
-- ============================================================================

-- 1. Tabel Profil Gaji Pegawai (Setting Tarif & Komponen Tetap)
CREATE TABLE IF NOT EXISTS public.employee_payroll_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  position_label TEXT NOT NULL DEFAULT 'Karyawan',
  base_salary NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (base_salary >= 0),
  overtime_daily_rate NUMERIC(14,2) NOT NULL DEFAULT 50000 CHECK (overtime_daily_rate >= 0),
  overtime_hourly_rate NUMERIC(14,2) NOT NULL DEFAULT 5000 CHECK (overtime_hourly_rate >= 0),
  delivery_pickup_rate NUMERIC(14,2) NOT NULL DEFAULT 700 CHECK (delivery_pickup_rate >= 0),
  default_laundry_allowance NUMERIC(14,2) NOT NULL DEFAULT 100000 CHECK (default_laundry_allowance >= 0),
  default_attendance_bonus NUMERIC(14,2) NOT NULL DEFAULT 100000 CHECK (default_attendance_bonus >= 0),
  revenue_bonus_enabled BOOLEAN NOT NULL DEFAULT false,
  revenue_bonus_threshold NUMERIC(14,2) NOT NULL DEFAULT 35000000 CHECK (revenue_bonus_threshold >= 0),
  revenue_bonus_rates JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_epp_user_id
  ON public.employee_payroll_profiles (user_id);

-- 2. Tabel Header Periode Penggajian Bulanan
CREATE TABLE IF NOT EXISTS public.payroll_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_month INTEGER NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  period_year INTEGER NOT NULL CHECK (period_year BETWEEN 2020 AND 2100),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status = ANY (ARRAY['DRAFT'::text, 'FINALIZED'::text, 'PAID'::text])),
  total_payroll_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_by UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  finalized_at TIMESTAMPTZ NULL,
  paid_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payroll_periods_month_year_unique UNIQUE (period_month, period_year),
  CONSTRAINT payroll_periods_date_range_check CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_payroll_periods_ym
  ON public.payroll_periods (period_year DESC, period_month DESC);

-- 3. Tabel Slip Gaji Per Karyawan
CREATE TABLE IF NOT EXISTS public.payroll_slips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_period_id UUID NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  employee_name_snapshot TEXT NOT NULL,
  position_label_snapshot TEXT NOT NULL,
  branch_name_snapshot TEXT NULL,
  gross_salary NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_deductions NUMERIC(14,2) NOT NULL DEFAULT 0,
  net_salary_calculated NUMERIC(14,2) NOT NULL DEFAULT 0,
  rounded_take_home_pay NUMERIC(14,2) NOT NULL DEFAULT 0,
  rounding_diff NUMERIC(14,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status = ANY (ARRAY['DRAFT'::text, 'FINALIZED'::text, 'PAID'::text])),
  owner_notes TEXT NULL,
  paid_at TIMESTAMPTZ NULL,
  recorded_expense_id UUID NULL REFERENCES public.expenses(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payroll_slips_period_user_unique UNIQUE (payroll_period_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_payroll_slips_period
  ON public.payroll_slips (payroll_period_id, employee_name_snapshot);
CREATE INDEX IF NOT EXISTS idx_payroll_slips_user
  ON public.payroll_slips (user_id, created_at DESC);

-- 4. Tabel Rincian Baris Pendapatan & Potongan Slip
CREATE TABLE IF NOT EXISTS public.payroll_slip_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_slip_id UUID NOT NULL REFERENCES public.payroll_slips(id) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section = ANY (ARRAY['EARNING'::text, 'DEDUCTION'::text])),
  item_code TEXT NOT NULL,
  item_label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  quantity NUMERIC(14,2) NOT NULL DEFAULT 0,
  unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  source_type TEXT NOT NULL DEFAULT 'MANUAL' CHECK (
    source_type = ANY (ARRAY['AUTO_PRODUCTION'::text, 'AUTO_KASBON'::text, 'AUTO_REVENUE'::text, 'PROFILE_DEFAULT'::text, 'MANUAL'::text])
  ),
  is_overridden_by_owner BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payroll_slip_items_slip_sort
  ON public.payroll_slip_items (payroll_slip_id, section, sort_order);

-- 5. Kolom Additive pada Tabel Kasbon Eksisting (mencegah double-deduct antar bulan)
ALTER TABLE public.kasbon_requests
  ADD COLUMN IF NOT EXISTS deducted_in_payroll_slip_id UUID NULL
  REFERENCES public.payroll_slips(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_kasbon_deducted_slip
  ON public.kasbon_requests (deducted_in_payroll_slip_id)
  WHERE deducted_in_payroll_slip_id IS NOT NULL;

-- 6. RLS KETAT (100% KHUSUS OWNER — Non-Owner NOL akses SELECT/INSERT/UPDATE/DELETE)
ALTER TABLE public.employee_payroll_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_slips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_slip_items ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'employee_payroll_profiles' AND policyname = 'epp_owner_all'
  ) THEN
    CREATE POLICY epp_owner_all ON public.employee_payroll_profiles
      FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payroll_periods' AND policyname = 'payroll_periods_owner_all'
  ) THEN
    CREATE POLICY payroll_periods_owner_all ON public.payroll_periods
      FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payroll_slips' AND policyname = 'payroll_slips_owner_all'
  ) THEN
    CREATE POLICY payroll_slips_owner_all ON public.payroll_slips
      FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payroll_slip_items' AND policyname = 'payroll_slip_items_owner_all'
  ) THEN
    CREATE POLICY payroll_slip_items_owner_all ON public.payroll_slip_items
      FOR ALL TO authenticated
      USING ((SELECT private.is_laundry_owner()))
      WITH CHECK ((SELECT private.is_laundry_owner()));
  END IF;
END $$;

-- Helper internal: hitung ulang total slip & header periode
CREATE OR REPLACE FUNCTION private.recompute_payroll_slip_totals(
  p_slip_id UUID,
  p_custom_rounded_pay NUMERIC DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_slip public.payroll_slips%ROWTYPE;
  v_gross NUMERIC := 0;
  v_deduct NUMERIC := 0;
  v_net NUMERIC := 0;
  v_rounded NUMERIC := 0;
BEGIN
  SELECT * INTO v_slip FROM public.payroll_slips WHERE id = p_slip_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT
    COALESCE(SUM(CASE WHEN section = 'EARNING' THEN subtotal ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN section = 'DEDUCTION' THEN subtotal ELSE 0 END), 0)
  INTO v_gross, v_deduct
  FROM public.payroll_slip_items
  WHERE payroll_slip_id = p_slip_id;

  v_net := v_gross - v_deduct;

  IF p_custom_rounded_pay IS NOT NULL THEN
    v_rounded := p_custom_rounded_pay;
  ELSIF COALESCE(v_slip.rounding_diff, 0) = 0 THEN
    v_rounded := v_net;
  ELSE
    v_rounded := v_slip.rounded_take_home_pay;
  END IF;

  UPDATE public.payroll_slips
  SET gross_salary = v_gross,
      total_deductions = v_deduct,
      net_salary_calculated = v_net,
      rounded_take_home_pay = v_rounded,
      rounding_diff = v_rounded - v_net,
      updated_at = now()
  WHERE id = p_slip_id;

  UPDATE public.payroll_periods pp
  SET total_payroll_amount = COALESCE((
        SELECT SUM(ps.rounded_take_home_pay)
        FROM public.payroll_slips ps
        WHERE ps.payroll_period_id = pp.id
      ), 0),
      updated_at = now()
  WHERE pp.id = v_slip.payroll_period_id;
END;
$$;

-- Helper internal: sinkron status header periode mengikuti status slip di dalamnya
CREATE OR REPLACE FUNCTION private.sync_payroll_period_status(p_period_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_total INT;
  v_paid INT;
  v_final_or_paid INT;
BEGIN
  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE status = 'PAID'),
    COUNT(*) FILTER (WHERE status IN ('FINALIZED', 'PAID'))
  INTO v_total, v_paid, v_final_or_paid
  FROM public.payroll_slips
  WHERE payroll_period_id = p_period_id;

  IF v_total = 0 THEN RETURN; END IF;

  IF v_paid = v_total THEN
    UPDATE public.payroll_periods
    SET status = 'PAID',
        paid_at = COALESCE(paid_at, now()),
        finalized_at = COALESCE(finalized_at, now()),
        updated_at = now()
    WHERE id = p_period_id;
  ELSIF v_final_or_paid = v_total THEN
    UPDATE public.payroll_periods
    SET status = 'FINALIZED',
        finalized_at = COALESCE(finalized_at, now()),
        updated_at = now()
    WHERE id = p_period_id;
  ELSE
    UPDATE public.payroll_periods
    SET status = 'DRAFT',
        updated_at = now()
    WHERE id = p_period_id;
  END IF;
END;
$$;

-- ============================================================================
-- RPC 1: Upsert Profil Gaji Pegawai (Khusus Owner)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.payroll_upsert_employee_profile(
  p_user_id UUID,
  p_position_label TEXT,
  p_base_salary NUMERIC,
  p_overtime_daily_rate NUMERIC,
  p_overtime_hourly_rate NUMERIC,
  p_delivery_pickup_rate NUMERIC,
  p_default_laundry_allowance NUMERIC,
  p_default_attendance_bonus NUMERIC,
  p_revenue_bonus_enabled BOOLEAN,
  p_revenue_bonus_threshold NUMERIC,
  p_revenue_bonus_rates JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_row public.employee_payroll_profiles%ROWTYPE;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat mengatur profil gaji pegawai.';
  END IF;

  INSERT INTO public.employee_payroll_profiles (
    user_id, position_label, base_salary, overtime_daily_rate, overtime_hourly_rate,
    delivery_pickup_rate, default_laundry_allowance, default_attendance_bonus,
    revenue_bonus_enabled, revenue_bonus_threshold, revenue_bonus_rates, updated_at
  ) VALUES (
    p_user_id,
    COALESCE(NULLIF(trim(p_position_label), ''), 'Karyawan'),
    GREATEST(0, COALESCE(p_base_salary, 0)),
    GREATEST(0, COALESCE(p_overtime_daily_rate, 50000)),
    GREATEST(0, COALESCE(p_overtime_hourly_rate, 5000)),
    GREATEST(0, COALESCE(p_delivery_pickup_rate, 700)),
    GREATEST(0, COALESCE(p_default_laundry_allowance, 100000)),
    GREATEST(0, COALESCE(p_default_attendance_bonus, 100000)),
    COALESCE(p_revenue_bonus_enabled, false),
    GREATEST(0, COALESCE(p_revenue_bonus_threshold, 35000000)),
    COALESCE(p_revenue_bonus_rates, '{}'::jsonb),
    now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    position_label = EXCLUDED.position_label,
    base_salary = EXCLUDED.base_salary,
    overtime_daily_rate = EXCLUDED.overtime_daily_rate,
    overtime_hourly_rate = EXCLUDED.overtime_hourly_rate,
    delivery_pickup_rate = EXCLUDED.delivery_pickup_rate,
    default_laundry_allowance = EXCLUDED.default_laundry_allowance,
    default_attendance_bonus = EXCLUDED.default_attendance_bonus,
    revenue_bonus_enabled = EXCLUDED.revenue_bonus_enabled,
    revenue_bonus_threshold = EXCLUDED.revenue_bonus_threshold,
    revenue_bonus_rates = EXCLUDED.revenue_bonus_rates,
    updated_at = now()
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;
GRANT EXECUTE ON FUNCTION public.payroll_upsert_employee_profile(UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, NUMERIC, JSONB) TO authenticated;

-- ============================================================================
-- RPC 2: Generate / Refresh Draft Gaji Periode (Khusus Owner)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.payroll_generate_period_draft(
  p_period_month INTEGER,
  p_period_year INTEGER,
  p_start_date DATE,
  p_end_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_period public.payroll_periods%ROWTYPE;
  v_emp RECORD;
  v_prof public.employee_payroll_profiles%ROWTYPE;
  v_slip public.payroll_slips%ROWTYPE;
  v_is_new_slip BOOLEAN;
  v_ym TEXT := lpad(p_period_year::text, 4, '0') || '-' || lpad(p_period_month::text, 2, '0');
  v_rev_pky NUMERIC := 0;
  v_rev_cmn NUMERIC := 0;
  v_rev_ptr NUMERIC := 0;
  v_7kg_qty NUMERIC := 0;
  v_7kg_total NUMERIC := 0;
  v_4kg_qty NUMERIC := 0;
  v_4kg_total NUMERIC := 0;
  v_satuan_cnt NUMERIC := 0;
  v_satuan_total NUMERIC := 0;
  v_kasbon_total NUMERIC := 0;
  v_delivery_qty NUMERIC := 0;
  v_branch_code TEXT;
  v_branch_label TEXT;
  v_branch_rev NUMERIC;
  v_rate NUMERIC;
  v_pts NUMERIC;
  v_sort INT;
  v_created_count INT := 0;
  v_refreshed_count INT := 0;
  v_skipped_locked INT := 0;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat membuat atau menarik data slip gaji.';
  END IF;
  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'Tanggal akhir cut-off tidak boleh lebih awal dari tanggal mulai.';
  END IF;

  INSERT INTO public.payroll_periods (
    period_month, period_year, start_date, end_date, status, created_by
  ) VALUES (
    p_period_month, p_period_year, p_start_date, p_end_date, 'DRAFT', auth.uid()
  )
  ON CONFLICT (period_month, period_year) DO UPDATE SET
    start_date = CASE WHEN public.payroll_periods.status = 'DRAFT' THEN EXCLUDED.start_date ELSE public.payroll_periods.start_date END,
    end_date = CASE WHEN public.payroll_periods.status = 'DRAFT' THEN EXCLUDED.end_date ELSE public.payroll_periods.end_date END,
    updated_at = now()
  RETURNING * INTO v_period;

  SELECT
    COALESCE(SUM(CASE WHEN upper(COALESCE(s.branch_code, o.branch_code, '')) = 'PKY' THEN GREATEST(0, COALESCE(o.total_amount, 0) - COALESCE(o.refund_amount, 0)) ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN upper(COALESCE(s.branch_code, o.branch_code, '')) = 'CMN' THEN GREATEST(0, COALESCE(o.total_amount, 0) - COALESCE(o.refund_amount, 0)) ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN upper(COALESCE(s.branch_code, o.branch_code, '')) = 'PTR' THEN GREATEST(0, COALESCE(o.total_amount, 0) - COALESCE(o.refund_amount, 0)) ELSE 0 END), 0)
  INTO v_rev_pky, v_rev_cmn, v_rev_ptr
  FROM public.orders o
  LEFT JOIN public.stores s ON s.id = o.store_id
  WHERE o.execution_status <> 'cancelled'
    AND (o.order_date AT TIME ZONE 'Asia/Jakarta')::date BETWEEN v_period.start_date AND v_period.end_date;

  FOR v_emp IN
    SELECT
      u.id,
      COALESCE(NULLIF(trim(u.full_name), ''), u.email) AS emp_name,
      COALESCE(u.app_role, 'kasir') AS app_role,
      u.store_id,
      s.name AS store_name
    FROM public.users u
    LEFT JOIN public.stores s ON s.id = u.store_id
    WHERE u.is_active = true
      AND NOT (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
    ORDER BY u.full_name ASC
  LOOP
    INSERT INTO public.employee_payroll_profiles (
      user_id, position_label, base_salary, overtime_daily_rate, overtime_hourly_rate,
      delivery_pickup_rate, default_laundry_allowance, default_attendance_bonus,
      revenue_bonus_enabled, revenue_bonus_threshold, revenue_bonus_rates
    ) VALUES (
      v_emp.id,
      CASE v_emp.app_role
        WHEN 'manager' THEN 'Manager'
        WHEN 'kasir' THEN 'Kasir'
        WHEN 'setrika' THEN 'Setrika'
        WHEN 'delivery' THEN 'Delivery'
        ELSE initcap(v_emp.app_role)
      END,
      CASE WHEN v_emp.app_role IN ('manager', 'kasir') THEN 1500000 ELSE 0 END,
      50000, 5000, 700, 100000, 100000,
      CASE WHEN v_emp.app_role = 'manager' THEN true ELSE false END,
      35000000,
      CASE WHEN v_emp.app_role = 'manager'
        THEN '{"PKY": 25000, "CMN": 20000, "PTR": 20000}'::jsonb
        ELSE '{}'::jsonb
      END
    )
    ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_prof FROM public.employee_payroll_profiles WHERE user_id = v_emp.id;

    SELECT * INTO v_slip
    FROM public.payroll_slips
    WHERE payroll_period_id = v_period.id AND user_id = v_emp.id;

    IF FOUND THEN
      IF v_slip.status <> 'DRAFT' THEN
        v_skipped_locked := v_skipped_locked + 1;
        CONTINUE;
      END IF;
      v_is_new_slip := false;
      UPDATE public.payroll_slips
      SET employee_name_snapshot = v_emp.emp_name,
          position_label_snapshot = v_prof.position_label,
          branch_name_snapshot = v_emp.store_name,
          updated_at = now()
      WHERE id = v_slip.id;
      v_refreshed_count := v_refreshed_count + 1;
    ELSE
      v_is_new_slip := true;
      INSERT INTO public.payroll_slips (
        payroll_period_id, user_id, employee_name_snapshot,
        position_label_snapshot, branch_name_snapshot, status
      ) VALUES (
        v_period.id, v_emp.id, v_emp.emp_name,
        v_prof.position_label, v_emp.store_name, 'DRAFT'
      )
      RETURNING * INTO v_slip;
      v_created_count := v_created_count + 1;
    END IF;

    SELECT
      COUNT(*) FILTER (WHERE upper(pwu.service_name_snapshot) ~ '(^|[^0-9])7\s*KG'),
      COALESCE(SUM(COALESCE(pwu.adjusted_commission_amount, pwu.commission_amount_snapshot, 0))
        FILTER (WHERE upper(pwu.service_name_snapshot) ~ '(^|[^0-9])7\s*KG'), 0),
      COUNT(*) FILTER (WHERE upper(pwu.service_name_snapshot) ~ '(^|[^0-9])4\s*KG'),
      COALESCE(SUM(COALESCE(pwu.adjusted_commission_amount, pwu.commission_amount_snapshot, 0))
        FILTER (WHERE upper(pwu.service_name_snapshot) ~ '(^|[^0-9])4\s*KG'), 0),
      COUNT(*) FILTER (WHERE NOT (upper(pwu.service_name_snapshot) ~ '(^|[^0-9])[47]\s*KG')),
      COALESCE(SUM(COALESCE(pwu.adjusted_commission_amount, pwu.commission_amount_snapshot, 0))
        FILTER (WHERE NOT (upper(pwu.service_name_snapshot) ~ '(^|[^0-9])[47]\s*KG')), 0)
    INTO v_7kg_qty, v_7kg_total, v_4kg_qty, v_4kg_total, v_satuan_cnt, v_satuan_total
    FROM public.production_work_units pwu
    JOIN public.orders o ON o.id = pwu.order_id
    WHERE pwu.assigned_staff_id = v_emp.id
      AND pwu.status = 'COMPLETED'
      AND o.execution_status <> 'cancelled'
      AND (pwu.completed_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN v_period.start_date AND v_period.end_date;

    SELECT COALESCE(SUM(COALESCE(kr.approved_amount, kr.requested_amount, 0)), 0)
    INTO v_kasbon_total
    FROM public.kasbon_requests kr
    WHERE kr.employee_id = v_emp.id
      AND kr.status IN ('APPROVED', 'DISBURSED')
      AND kr.deducted_in_payroll_slip_id IS NULL
      AND kr.deducted_at IS NULL
      AND (
        (COALESCE(kr.disbursed_at, kr.approved_at, kr.requested_at) AT TIME ZONE 'Asia/Jakarta')::date
          BETWEEN v_period.start_date AND v_period.end_date
        OR kr.payroll_period = v_ym
      );

    SELECT COUNT(*)
    INTO v_delivery_qty
    FROM public.orders o
    WHERE o.is_delivery = true
      AND o.execution_status <> 'cancelled'
      AND lower(trim(COALESCE(o.delivery_assigned_to, ''))) = lower(trim(v_emp.emp_name))
      AND (o.order_date AT TIME ZONE 'Asia/Jakarta')::date BETWEEN v_period.start_date AND v_period.end_date;

    IF v_is_new_slip THEN
      IF v_prof.base_salary > 0 OR v_emp.app_role IN ('manager', 'kasir') THEN
        INSERT INTO public.payroll_slip_items (payroll_slip_id, section, item_code, item_label, sort_order, quantity, unit_price, subtotal, source_type)
        VALUES (v_slip.id, 'EARNING', 'BASE_SALARY', 'Gaji Pokok', 10, CASE WHEN v_prof.base_salary > 0 THEN 1 ELSE 0 END, v_prof.base_salary, v_prof.base_salary, 'PROFILE_DEFAULT');
      END IF;

      INSERT INTO public.payroll_slip_items (payroll_slip_id, section, item_code, item_label, sort_order, quantity, unit_price, subtotal, source_type)
      VALUES
        (v_slip.id, 'EARNING', 'OVERTIME_DAY', 'Lembur /hari', 50, 0, v_prof.overtime_daily_rate, 0, 'PROFILE_DEFAULT'),
        (v_slip.id, 'EARNING', 'OVERTIME_HOUR', 'Lembur /jam', 55, 0, v_prof.overtime_hourly_rate, 0, 'PROFILE_DEFAULT'),
        (v_slip.id, 'EARNING', 'DELIVERY_PICKUP', 'Delivery Pickup', 60, v_delivery_qty, v_prof.delivery_pickup_rate, v_delivery_qty * v_prof.delivery_pickup_rate, 'PROFILE_DEFAULT'),
        (v_slip.id, 'EARNING', 'BONUS_LAUNDRY', 'Bonus Jatah Cuci', 70, CASE WHEN v_prof.default_laundry_allowance > 0 THEN 1 ELSE 0 END, v_prof.default_laundry_allowance, v_prof.default_laundry_allowance, 'PROFILE_DEFAULT'),
        (v_slip.id, 'EARNING', 'BONUS_ATTENDANCE', 'Bonus Kerajinan', 75, CASE WHEN v_prof.default_attendance_bonus > 0 THEN 1 ELSE 0 END, v_prof.default_attendance_bonus, v_prof.default_attendance_bonus, 'PROFILE_DEFAULT'),
        (v_slip.id, 'DEDUCTION', 'DEDUCTION_KASBON_CUCI', 'Kasbon Cuci', 20, 0, 0, 0, 'MANUAL');
    END IF;

    IF v_prof.revenue_bonus_enabled THEN
      v_sort := 20;
      FOR v_branch_code, v_branch_label, v_branch_rev IN
        VALUES ('PKY', 'Bonus Omzet Pekayon', v_rev_pky),
               ('CMN', 'Bonus Omzet Caman', v_rev_cmn),
               ('PTR', 'Bonus Omzet Patriot', v_rev_ptr)
      LOOP
        v_rate := COALESCE((v_prof.revenue_bonus_rates ->> v_branch_code)::numeric, 0);
        IF v_rate > 0 THEN
          v_pts := FLOOR(GREATEST(0, v_branch_rev - v_prof.revenue_bonus_threshold) / 1000000.0);
          IF EXISTS (
            SELECT 1 FROM public.payroll_slip_items
            WHERE payroll_slip_id = v_slip.id AND item_code = 'REV_BONUS_' || v_branch_code
          ) THEN
            UPDATE public.payroll_slip_items
            SET quantity = v_pts,
                unit_price = v_rate,
                subtotal = v_pts * v_rate,
                updated_at = now()
            WHERE payroll_slip_id = v_slip.id
              AND item_code = 'REV_BONUS_' || v_branch_code
              AND source_type = 'AUTO_REVENUE'
              AND is_overridden_by_owner = false;
          ELSE
            INSERT INTO public.payroll_slip_items (payroll_slip_id, section, item_code, item_label, sort_order, quantity, unit_price, subtotal, source_type)
            VALUES (v_slip.id, 'EARNING', 'REV_BONUS_' || v_branch_code, v_branch_label, v_sort, v_pts, v_rate, v_pts * v_rate, 'AUTO_REVENUE');
          END IF;
        END IF;
        v_sort := v_sort + 2;
      END LOOP;
    END IF;

    -- 1) IRON_7KG
    IF EXISTS (SELECT 1 FROM public.payroll_slip_items WHERE payroll_slip_id = v_slip.id AND item_code = 'IRON_7KG') THEN
      UPDATE public.payroll_slip_items
      SET quantity = v_7kg_qty,
          unit_price = CASE WHEN v_7kg_qty > 0 THEN ROUND(v_7kg_total / v_7kg_qty, 2) ELSE 10500 END,
          subtotal = v_7kg_total,
          updated_at = now()
      WHERE payroll_slip_id = v_slip.id AND item_code = 'IRON_7KG' AND source_type = 'AUTO_PRODUCTION' AND is_overridden_by_owner = false;
    ELSE
      INSERT INTO public.payroll_slip_items (payroll_slip_id, section, item_code, item_label, sort_order, quantity, unit_price, subtotal, source_type)
      VALUES (v_slip.id, 'EARNING', 'IRON_7KG', 'Setrika 7 kg', 30, v_7kg_qty, CASE WHEN v_7kg_qty > 0 THEN ROUND(v_7kg_total / v_7kg_qty, 2) ELSE 10500 END, v_7kg_total, 'AUTO_PRODUCTION');
    END IF;

    -- 2) IRON_4KG
    IF EXISTS (SELECT 1 FROM public.payroll_slip_items WHERE payroll_slip_id = v_slip.id AND item_code = 'IRON_4KG') THEN
      UPDATE public.payroll_slip_items
      SET quantity = v_4kg_qty,
          unit_price = CASE WHEN v_4kg_qty > 0 THEN ROUND(v_4kg_total / v_4kg_qty, 2) ELSE 6000 END,
          subtotal = v_4kg_total,
          updated_at = now()
      WHERE payroll_slip_id = v_slip.id AND item_code = 'IRON_4KG' AND source_type = 'AUTO_PRODUCTION' AND is_overridden_by_owner = false;
    ELSE
      INSERT INTO public.payroll_slip_items (payroll_slip_id, section, item_code, item_label, sort_order, quantity, unit_price, subtotal, source_type)
      VALUES (v_slip.id, 'EARNING', 'IRON_4KG', 'Setrika 4 kg', 35, v_4kg_qty, CASE WHEN v_4kg_qty > 0 THEN ROUND(v_4kg_total / v_4kg_qty, 2) ELSE 6000 END, v_4kg_total, 'AUTO_PRODUCTION');
    END IF;

    -- 3) IRON_SATUAN
    IF EXISTS (SELECT 1 FROM public.payroll_slip_items WHERE payroll_slip_id = v_slip.id AND item_code = 'IRON_SATUAN') THEN
      UPDATE public.payroll_slip_items
      SET quantity = CASE WHEN v_satuan_total > 0 OR v_satuan_cnt > 0 THEN 1 ELSE 0 END,
          unit_price = v_satuan_total,
          subtotal = v_satuan_total,
          updated_at = now()
      WHERE payroll_slip_id = v_slip.id AND item_code = 'IRON_SATUAN' AND source_type = 'AUTO_PRODUCTION' AND is_overridden_by_owner = false;
    ELSE
      INSERT INTO public.payroll_slip_items (payroll_slip_id, section, item_code, item_label, sort_order, quantity, unit_price, subtotal, source_type)
      VALUES (v_slip.id, 'EARNING', 'IRON_SATUAN', 'Satuan (Sprei, Kemeja, Sepatu, Tas)', 40, CASE WHEN v_satuan_total > 0 OR v_satuan_cnt > 0 THEN 1 ELSE 0 END, v_satuan_total, v_satuan_total, 'AUTO_PRODUCTION');
    END IF;

    -- AUTO_KASBON
    IF EXISTS (SELECT 1 FROM public.payroll_slip_items WHERE payroll_slip_id = v_slip.id AND item_code = 'DEDUCTION_KASBON') THEN
      UPDATE public.payroll_slip_items
      SET quantity = CASE WHEN v_kasbon_total > 0 THEN 1 ELSE 0 END,
          unit_price = v_kasbon_total,
          subtotal = v_kasbon_total,
          updated_at = now()
      WHERE payroll_slip_id = v_slip.id AND item_code = 'DEDUCTION_KASBON' AND source_type = 'AUTO_KASBON' AND is_overridden_by_owner = false;
    ELSE
      INSERT INTO public.payroll_slip_items (payroll_slip_id, section, item_code, item_label, sort_order, quantity, unit_price, subtotal, source_type)
      VALUES (v_slip.id, 'DEDUCTION', 'DEDUCTION_KASBON', 'Potongan Kasbon', 10, CASE WHEN v_kasbon_total > 0 THEN 1 ELSE 0 END, v_kasbon_total, v_kasbon_total, 'AUTO_KASBON');
    END IF;

    PERFORM private.recompute_payroll_slip_totals(v_slip.id, NULL);
  END LOOP;

  RETURN jsonb_build_object(
    'period_id', v_period.id,
    'created_slips', v_created_count,
    'refreshed_slips', v_refreshed_count,
    'skipped_locked_slips', v_skipped_locked,
    'branch_revenues', jsonb_build_object('PKY', v_rev_pky, 'CMN', v_rev_cmn, 'PTR', v_rev_ptr)
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.payroll_generate_period_draft(INTEGER, INTEGER, DATE, DATE) TO authenticated;

-- ============================================================================
-- RPC 3: Simpan Perubahan Editor Slip Draft (Atomik, Khusus Owner)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.payroll_save_slip_draft(
  p_slip_id UUID,
  p_items JSONB,
  p_rounded_take_home_pay NUMERIC DEFAULT NULL,
  p_owner_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_slip public.payroll_slips%ROWTYPE;
  v_item JSONB;
  v_qty NUMERIC;
  v_price NUMERIC;
  v_sub NUMERIC;
  v_src TEXT;
  v_overridden BOOLEAN;
  v_idx INT := 0;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat mengedit slip gaji.';
  END IF;

  SELECT * INTO v_slip FROM public.payroll_slips WHERE id = p_slip_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Slip gaji tidak ditemukan.'; END IF;
  IF v_slip.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Slip berstatus % terkunci. Buka kunci terlebih dahulu jika ingin merevisi.', v_slip.status;
  END IF;

  DELETE FROM public.payroll_slip_items WHERE payroll_slip_id = p_slip_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb))
  LOOP
    v_idx := v_idx + 1;
    v_qty := GREATEST(0, COALESCE((v_item ->> 'quantity')::numeric, 0));
    v_price := GREATEST(0, COALESCE((v_item ->> 'unit_price')::numeric, 0));
    v_src := CASE WHEN upper(COALESCE(v_item ->> 'source_type', 'MANUAL')) IN ('AUTO_PRODUCTION', 'AUTO_KASBON', 'AUTO_REVENUE', 'PROFILE_DEFAULT', 'MANUAL')
      THEN upper(v_item ->> 'source_type')
      ELSE 'MANUAL'
    END;
    v_overridden := COALESCE((v_item ->> 'is_overridden_by_owner')::boolean, false);
    IF v_src = 'AUTO_PRODUCTION' AND NOT v_overridden AND (v_item ? 'subtotal') THEN
      v_sub := GREATEST(0, COALESCE((v_item ->> 'subtotal')::numeric, ROUND(v_qty * v_price, 2)));
    ELSE
      v_sub := ROUND(v_qty * v_price, 2);
    END IF;

    INSERT INTO public.payroll_slip_items (
      payroll_slip_id, section, item_code, item_label, sort_order,
      quantity, unit_price, subtotal, source_type, is_overridden_by_owner
    ) VALUES (
      p_slip_id,
      CASE WHEN upper(COALESCE(v_item ->> 'section', 'EARNING')) = 'DEDUCTION' THEN 'DEDUCTION' ELSE 'EARNING' END,
      COALESCE(NULLIF(trim(v_item ->> 'item_code'), ''), 'MANUAL_' || v_idx::text),
      COALESCE(NULLIF(trim(v_item ->> 'item_label'), ''), 'Item Tambahan'),
      COALESCE((v_item ->> 'sort_order')::int, v_idx * 10),
      v_qty,
      v_price,
      v_sub,
      v_src,
      v_overridden
    );
  END LOOP;

  UPDATE public.payroll_slips
  SET owner_notes = NULLIF(trim(COALESCE(p_owner_notes, '')), ''),
      updated_at = now()
  WHERE id = p_slip_id;

  PERFORM private.recompute_payroll_slip_totals(p_slip_id, p_rounded_take_home_pay);

  SELECT * INTO v_slip FROM public.payroll_slips WHERE id = p_slip_id;
  RETURN to_jsonb(v_slip);
END;
$$;
GRANT EXECUTE ON FUNCTION public.payroll_save_slip_draft(UUID, JSONB, NUMERIC, TEXT) TO authenticated;

-- ============================================================================
-- RPC 4: Finalisasi / Kunci atau Buka Kunci Slip (Khusus Owner)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.payroll_set_slip_status(
  p_slip_id UUID,
  p_new_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_slip public.payroll_slips%ROWTYPE;
  v_target TEXT := upper(trim(COALESCE(p_new_status, '')));
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat mengubah status slip gaji.';
  END IF;
  IF v_target NOT IN ('DRAFT', 'FINALIZED') THEN
    RAISE EXCEPTION 'Status harus DRAFT atau FINALIZED. Untuk pembayaran gunakan payroll_mark_slip_paid.';
  END IF;

  SELECT * INTO v_slip FROM public.payroll_slips WHERE id = p_slip_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Slip gaji tidak ditemukan.'; END IF;
  IF v_slip.status = 'PAID' THEN
    RAISE EXCEPTION 'Slip yang sudah dibayar (PAID) tidak dapat diubah statusnya.';
  END IF;

  UPDATE public.payroll_slips
  SET status = v_target, updated_at = now()
  WHERE id = p_slip_id
  RETURNING * INTO v_slip;

  PERFORM private.sync_payroll_period_status(v_slip.payroll_period_id);
  RETURN to_jsonb(v_slip);
END;
$$;
GRANT EXECUTE ON FUNCTION public.payroll_set_slip_status(UUID, TEXT) TO authenticated;

-- ============================================================================
-- RPC 5: Tandai Slip Sudah Dibayar (PAID) + Kunci Kasbon + Opsional Catat Pengeluaran
-- ============================================================================
CREATE OR REPLACE FUNCTION public.payroll_mark_slip_paid(
  p_slip_id UUID,
  p_record_expense BOOLEAN DEFAULT false,
  p_expense_store_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_slip public.payroll_slips%ROWTYPE;
  v_period public.payroll_periods%ROWTYPE;
  v_actor_name TEXT;
  v_ym TEXT;
  v_kb RECORD;
  v_deducted_count INT := 0;
  v_deducted_total NUMERIC := 0;
  v_expense_id UUID := NULL;
  v_target_store_id UUID;
  v_emp_store_id UUID;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat menandai slip gaji sudah dibayar.';
  END IF;

  SELECT * INTO v_slip FROM public.payroll_slips WHERE id = p_slip_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Slip gaji tidak ditemukan.'; END IF;
  IF v_slip.status = 'PAID' THEN
    RAISE EXCEPTION 'Slip ini sudah berstatus PAID.';
  END IF;

  SELECT * INTO v_period FROM public.payroll_periods WHERE id = v_slip.payroll_period_id;
  v_ym := lpad(v_period.period_year::text, 4, '0') || '-' || lpad(v_period.period_month::text, 2, '0');

  SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Owner')
  INTO v_actor_name
  FROM public.users
  WHERE id = auth.uid();

  UPDATE public.payroll_slips
  SET status = 'PAID',
      paid_at = now(),
      updated_at = now()
  WHERE id = p_slip_id
  RETURNING * INTO v_slip;

  FOR v_kb IN
    SELECT * FROM public.kasbon_requests
    WHERE employee_id = v_slip.user_id
      AND status IN ('APPROVED', 'DISBURSED')
      AND deducted_in_payroll_slip_id IS NULL
      AND deducted_at IS NULL
      AND (
        (COALESCE(disbursed_at, approved_at, requested_at) AT TIME ZONE 'Asia/Jakarta')::date
          BETWEEN v_period.start_date AND v_period.end_date
        OR payroll_period = v_ym
      )
    FOR UPDATE
  LOOP
    UPDATE public.kasbon_requests
    SET status = 'DEDUCTED',
        deducted_in_payroll_slip_id = v_slip.id,
        deducted_by = auth.uid(),
        deducted_by_name = v_actor_name,
        deducted_at = now(),
        updated_at = now()
    WHERE id = v_kb.id;

    INSERT INTO public.kasbon_audit_logs (
      kasbon_id, action, actor_id, actor_name, role, before_value, after_value, reason
    ) VALUES (
      v_kb.id, 'MARK_DEDUCTED',
      auth.uid(), v_actor_name, 'owner',
      jsonb_build_object('status', v_kb.status, 'payroll_period', v_kb.payroll_period),
      jsonb_build_object('status', 'DEDUCTED', 'deducted_in_payroll_slip_id', v_slip.id),
      'Otomatis dipotong pada Slip Gaji periode ' || v_ym
    );

    v_deducted_count := v_deducted_count + 1;
    v_deducted_total := v_deducted_total + COALESCE(v_kb.approved_amount, v_kb.requested_amount, 0);
  END LOOP;

  IF COALESCE(p_record_expense, false) = true
     AND v_slip.recorded_expense_id IS NULL
     AND v_slip.rounded_take_home_pay > 0 THEN
    SELECT store_id INTO v_emp_store_id FROM public.users WHERE id = v_slip.user_id;
    v_target_store_id := COALESCE(
      p_expense_store_id,
      v_emp_store_id,
      (SELECT id FROM public.stores WHERE is_active = true ORDER BY id LIMIT 1)
    );

    INSERT INTO public.expenses (
      store_id, expense_date, category, custom_category, opex_category,
      expense_group, employee_name, amount, description,
      funding_source, funding_channel, is_central_warehouse,
      period_month, recorded_by_user_id, recorded_by_name, status
    ) VALUES (
      v_target_store_id,
      (now() AT TIME ZONE 'Asia/Jakarta')::date,
      'other',
      'Gaji Karyawan',
      'Gaji Karyawan',
      'FIXED_COST',
      v_slip.employee_name_snapshot,
      v_slip.rounded_take_home_pay,
      'Pembayaran Slip Gaji ' || v_slip.employee_name_snapshot || ' (' || v_slip.position_label_snapshot || ') periode ' || v_ym,
      'owner_transfer',
      'PUSAT_TRANSFER',
      (p_expense_store_id IS NULL AND v_emp_store_id IS NULL),
      v_ym,
      auth.uid(),
      v_actor_name,
      'ACTIVE'
    )
    RETURNING id INTO v_expense_id;

    UPDATE public.payroll_slips
    SET recorded_expense_id = v_expense_id, updated_at = now()
    WHERE id = v_slip.id;
  END IF;

  PERFORM private.sync_payroll_period_status(v_slip.payroll_period_id);

  RETURN jsonb_build_object(
    'slip_id', v_slip.id,
    'status', 'PAID',
    'kasbon_deducted_count', v_deducted_count,
    'kasbon_deducted_total', v_deducted_total,
    'recorded_expense_id', v_expense_id
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.payroll_mark_slip_paid(UUID, BOOLEAN, UUID) TO authenticated;

-- ============================================================================
-- RPC 6: Rincian Audit Slip (Satuan, Kasbon, & Omzet Cabang — Khusus Owner)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.payroll_get_slip_audit_details(p_slip_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_slip public.payroll_slips%ROWTYPE;
  v_period public.payroll_periods%ROWTYPE;
  v_ym TEXT;
  v_satuan JSONB;
  v_kasbon JSONB;
  v_revenues JSONB;
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat melihat rincian audit slip gaji.';
  END IF;

  SELECT * INTO v_slip FROM public.payroll_slips WHERE id = p_slip_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Slip gaji tidak ditemukan.'; END IF;
  SELECT * INTO v_period FROM public.payroll_periods WHERE id = v_slip.payroll_period_id;
  v_ym := lpad(v_period.period_year::text, 4, '0') || '-' || lpad(v_period.period_month::text, 2, '0');

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.completed_at DESC), '[]'::jsonb)
  INTO v_satuan
  FROM (
    SELECT
      pwu.id,
      o.order_code,
      o.customer_name,
      s.branch_code,
      pwu.service_name_snapshot AS service_name,
      pwu.service_category_snapshot AS service_category,
      pwu.normal_unit_price_snapshot AS normal_price,
      pwu.commission_type_snapshot AS commission_type,
      pwu.commission_value_snapshot AS commission_value,
      COALESCE(pwu.adjusted_commission_amount, pwu.commission_amount_snapshot, 0) AS final_commission,
      (pwu.adjusted_commission_amount IS NOT NULL) AS is_adjusted,
      pwu.adjustment_note,
      pwu.completed_at
    FROM public.production_work_units pwu
    JOIN public.orders o ON o.id = pwu.order_id
    LEFT JOIN public.stores s ON s.id = pwu.store_id
    WHERE pwu.assigned_staff_id = v_slip.user_id
      AND pwu.status = 'COMPLETED'
      AND o.execution_status <> 'cancelled'
      AND NOT (upper(pwu.service_name_snapshot) ~ '(^|[^0-9])[47]\s*KG')
      AND (pwu.completed_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN v_period.start_date AND v_period.end_date
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(k) ORDER BY k.effective_date DESC), '[]'::jsonb)
  INTO v_kasbon
  FROM (
    SELECT
      kr.id,
      kr.status,
      kr.channel,
      COALESCE(kr.approved_amount, kr.requested_amount, 0) AS amount,
      kr.reason,
      kr.payroll_period,
      COALESCE(kr.disbursed_at, kr.approved_at, kr.requested_at) AS effective_date,
      (kr.deducted_in_payroll_slip_id = v_slip.id) AS linked_to_this_slip
    FROM public.kasbon_requests kr
    WHERE kr.employee_id = v_slip.user_id
      AND (
        kr.deducted_in_payroll_slip_id = v_slip.id
        OR (
          kr.status IN ('APPROVED', 'DISBURSED')
          AND kr.deducted_in_payroll_slip_id IS NULL
          AND kr.deducted_at IS NULL
          AND (
            (COALESCE(kr.disbursed_at, kr.approved_at, kr.requested_at) AT TIME ZONE 'Asia/Jakarta')::date
              BETWEEN v_period.start_date AND v_period.end_date
            OR kr.payroll_period = v_ym
          )
        )
      )
  ) k;

  SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::jsonb)
  INTO v_revenues
  FROM (
    SELECT
      s.id AS store_id,
      s.branch_code,
      s.name AS store_name,
      COALESCE(SUM(GREATEST(0, COALESCE(o.total_amount, 0) - COALESCE(o.refund_amount, 0))), 0) AS net_revenue
    FROM public.stores s
    LEFT JOIN public.orders o
      ON o.store_id = s.id
      AND o.execution_status <> 'cancelled'
      AND (o.order_date AT TIME ZONE 'Asia/Jakarta')::date BETWEEN v_period.start_date AND v_period.end_date
    WHERE s.is_active = true
    GROUP BY s.id, s.branch_code, s.name
    ORDER BY s.branch_code
  ) r;

  RETURN jsonb_build_object(
    'satuan_units', v_satuan,
    'kasbon_items', v_kasbon,
    'branch_revenues', v_revenues
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.payroll_get_slip_audit_details(UUID) TO authenticated;

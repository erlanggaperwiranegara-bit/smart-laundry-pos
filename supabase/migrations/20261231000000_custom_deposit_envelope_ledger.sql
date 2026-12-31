-- 1. Kolom additive & null-safe pada custom_bank_deposits (riwayat lama 100% aman)
ALTER TABLE public.custom_bank_deposits
  ADD COLUMN IF NOT EXISTS actual_bank_amount NUMERIC NULL,
  ADD COLUMN IF NOT EXISTS envelope_used_amount NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS envelope_usage_type TEXT NULL,
  ADD COLUMN IF NOT EXISTS envelope_usage_note TEXT NULL,
  ADD COLUMN IF NOT EXISTS deposit_kind TEXT NOT NULL DEFAULT 'BRANCH_DEPOSIT';

-- Backfill ringan: setoran lama yang belum punya actual_bank_amount disamakan dengan total_amount
UPDATE public.custom_bank_deposits
SET actual_bank_amount = total_amount
WHERE actual_bank_amount IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cbd_envelope_usage_type') THEN
    ALTER TABLE public.custom_bank_deposits
      ADD CONSTRAINT chk_cbd_envelope_usage_type
      CHECK (
        envelope_usage_type IS NULL
        OR envelope_usage_type IN ('KASBON', 'OPERASIONAL', 'OWNER_CASH', 'LAINNYA')
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cbd_deposit_kind') THEN
    ALTER TABLE public.custom_bank_deposits
      ADD CONSTRAINT chk_cbd_deposit_kind
      CHECK (deposit_kind IN ('BRANCH_DEPOSIT', 'ENVELOPE_SETTLEMENT'));
  END IF;
END $$;

-- 2. RPC Ringkasan Saldo Amplop Live (Owner & Manager)
CREATE OR REPLACE FUNCTION public.get_deposit_envelope_balance()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_verified_balance NUMERIC := 0;
  v_pending_delta NUMERIC := 0;
  v_pending_usage_count INT := 0;
  v_pending_usage_amount NUMERIC := 0;
  v_pending_kasbon_count INT := 0;
  v_pending_kasbon_amount NUMERIC := 0;
  v_by_staff JSONB := '[]'::jsonb;
BEGIN
  IF NOT (SELECT private.is_owner_or_manager()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner atau Manager yang dapat melihat saldo amplop setoran.';
  END IF;

  SELECT
    COALESCE(SUM(
      CASE WHEN status = 'VERIFIED'
        THEN COALESCE(total_amount, 0) - COALESCE(actual_bank_amount, total_amount, 0) - COALESCE(envelope_used_amount, 0)
        ELSE 0 END
    ), 0),
    COALESCE(SUM(
      CASE WHEN status = 'PENDING'
        THEN COALESCE(total_amount, 0) - COALESCE(actual_bank_amount, total_amount, 0) - COALESCE(envelope_used_amount, 0)
        ELSE 0 END
    ), 0),
    COUNT(*) FILTER (WHERE status = 'PENDING' AND COALESCE(envelope_used_amount, 0) > 0),
    COALESCE(SUM(COALESCE(envelope_used_amount, 0)) FILTER (WHERE status = 'PENDING' AND COALESCE(envelope_used_amount, 0) > 0), 0),
    COUNT(*) FILTER (WHERE status = 'PENDING' AND COALESCE(envelope_used_amount, 0) > 0 AND envelope_usage_type = 'KASBON'),
    COALESCE(SUM(COALESCE(envelope_used_amount, 0)) FILTER (WHERE status = 'PENDING' AND COALESCE(envelope_used_amount, 0) > 0 AND envelope_usage_type = 'KASBON'), 0)
  INTO
    v_verified_balance,
    v_pending_delta,
    v_pending_usage_count,
    v_pending_usage_amount,
    v_pending_kasbon_count,
    v_pending_kasbon_amount
  FROM public.custom_bank_deposits;

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_by_staff
  FROM (
    SELECT
      created_by_name AS staff_name,
      ROUND(COALESCE(SUM(
        CASE WHEN status = 'VERIFIED'
          THEN COALESCE(total_amount, 0) - COALESCE(actual_bank_amount, total_amount, 0) - COALESCE(envelope_used_amount, 0)
          ELSE 0 END
      ), 0), 2) AS verified_balance,
      ROUND(COALESCE(SUM(
        CASE WHEN status = 'PENDING'
          THEN COALESCE(total_amount, 0) - COALESCE(actual_bank_amount, total_amount, 0) - COALESCE(envelope_used_amount, 0)
          ELSE 0 END
      ), 0), 2) AS pending_delta
    FROM public.custom_bank_deposits
    WHERE status IN ('VERIFIED', 'PENDING')
    GROUP BY created_by_name
    HAVING
      COALESCE(SUM(CASE WHEN status IN ('VERIFIED', 'PENDING')
        THEN COALESCE(total_amount, 0) - COALESCE(actual_bank_amount, total_amount, 0) - COALESCE(envelope_used_amount, 0)
        ELSE 0 END), 0) <> 0
    ORDER BY created_by_name ASC
  ) t;

  RETURN jsonb_build_object(
    'verified_balance', ROUND(v_verified_balance, 2),
    'pending_delta', ROUND(v_pending_delta, 2),
    'projected_balance', ROUND(v_verified_balance + v_pending_delta, 2),
    'pending_usage_count', v_pending_usage_count,
    'pending_usage_amount', ROUND(v_pending_usage_amount, 2),
    'pending_kasbon_count', v_pending_kasbon_count,
    'pending_kasbon_amount', ROUND(v_pending_kasbon_amount, 2),
    'by_staff', v_by_staff
  );
END;
$function$;

-- 3. RPC Input Setoran v2 (mendukung nominal masuk BCA aktual + opsional pemakaian sisa amplop + mode setor sisa amplop)
CREATE OR REPLACE FUNCTION public.custom_deposit_submit_v2(
  p_deposit_date date,
  p_items jsonb,
  p_actual_bank_amount numeric DEFAULT NULL,
  p_envelope_used_amount numeric DEFAULT 0,
  p_envelope_usage_type text DEFAULT NULL,
  p_envelope_usage_note text DEFAULT NULL,
  p_deposit_kind text DEFAULT 'BRANCH_DEPOSIT',
  p_receipt_image_url text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_is_owner BOOLEAN := (SELECT private.is_laundry_owner());
  v_is_allowed BOOLEAN := (SELECT private.is_owner_or_manager());
  v_kind TEXT := upper(trim(COALESCE(p_deposit_kind, 'BRANCH_DEPOSIT')));
  v_usage_type TEXT := NULLIF(upper(trim(COALESCE(p_envelope_usage_type, ''))), '');
  v_usage_note TEXT := NULLIF(trim(COALESCE(p_envelope_usage_note, '')), '');
  v_used NUMERIC := ROUND(COALESCE(p_envelope_used_amount, 0), 2);
  v_actor_name TEXT;
  v_item JSONB;
  v_branch_id UUID;
  v_branch_name TEXT;
  v_amount NUMERIC;
  v_total NUMERIC := 0;
  v_actual NUMERIC;
  v_count INT := 0;
  v_avail_envelope NUMERIC := 0;
  v_deposit public.custom_bank_deposits%ROWTYPE;
BEGIN
  IF NOT v_is_allowed THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner atau Manager yang dapat menginput setoran bank.';
  END IF;
  IF p_deposit_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal setoran wajib diisi.';
  END IF;
  IF v_kind NOT IN ('BRANCH_DEPOSIT', 'ENVELOPE_SETTLEMENT') THEN
    RAISE EXCEPTION 'Jenis setoran tidak valid.';
  END IF;
  IF v_used < 0 THEN
    RAISE EXCEPTION 'Nominal pemakaian sisa amplop tidak boleh negatif.';
  END IF;
  IF v_used > 0 THEN
    IF v_usage_type IS NULL OR v_usage_type NOT IN ('KASBON', 'OPERASIONAL', 'OWNER_CASH', 'LAINNYA') THEN
      RAISE EXCEPTION 'Pilih keperluan pemakaian sisa amplop (Kasbon / Operasional / Serah Tunai Owner / Lainnya).';
    END IF;
    IF v_usage_note IS NULL OR length(v_usage_note) < 3 THEN
      RAISE EXCEPTION 'Keterangan pemakaian sisa amplop wajib diisi minimal 3 karakter.';
    END IF;
  ELSE
    v_usage_type := NULL;
    v_usage_note := NULL;
  END IF;

  IF v_kind = 'BRANCH_DEPOSIT' THEN
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
      RAISE EXCEPTION 'Isi minimal 1 nominal cabang untuk menyimpan setoran cabang.';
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
  END IF;

  v_total := ROUND(v_total, 2);
  v_actual := ROUND(COALESCE(p_actual_bank_amount, v_total), 2);

  IF v_actual < 0 THEN
    RAISE EXCEPTION 'Nominal aktual masuk rekening BCA tidak boleh negatif.';
  END IF;
  IF v_kind = 'ENVELOPE_SETTLEMENT' AND (v_actual + v_used) <= 0 THEN
    RAISE EXCEPTION 'Isi nominal setor ke BCA atau nominal pemakaian dari sisa amplop lebih dari Rp 0.';
  END IF;

  SELECT COALESCE(SUM(
    COALESCE(total_amount, 0) - COALESCE(actual_bank_amount, total_amount, 0) - COALESCE(envelope_used_amount, 0)
  ), 0)
  INTO v_avail_envelope
  FROM public.custom_bank_deposits
  WHERE status IN ('VERIFIED', 'PENDING');

  IF (v_actual + v_used) > (v_total + GREATEST(0, v_avail_envelope) + 0.01) THEN
    RAISE EXCEPTION 'Nominal masuk BCA + pemakaian amplop (Rp %) melebihi total uang cabang + saldo amplop tersedia (Rp %).',
      ROUND(v_actual + v_used, 0), ROUND(v_total + GREATEST(0, v_avail_envelope), 0);
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), email, 'Staf')
  INTO v_actor_name
  FROM public.users
  WHERE id = auth.uid();

  INSERT INTO public.custom_bank_deposits (
    deposit_date, total_amount, actual_bank_amount,
    envelope_used_amount, envelope_usage_type, envelope_usage_note, deposit_kind,
    receipt_image_url, notes, status, created_by, created_by_name
  ) VALUES (
    p_deposit_date,
    v_total,
    v_actual,
    v_used,
    v_usage_type,
    v_usage_note,
    v_kind,
    NULLIF(trim(COALESCE(p_receipt_image_url, '')), ''),
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    'PENDING',
    auth.uid(),
    COALESCE(v_actor_name, 'Staf')
  )
  RETURNING * INTO v_deposit;

  IF v_kind = 'BRANCH_DEPOSIT' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
      INSERT INTO public.custom_bank_deposit_items (deposit_id, branch_id, amount)
      VALUES (v_deposit.id, (v_item ->> 'branch_id')::uuid, ROUND((v_item ->> 'amount')::numeric, 2));
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'id', v_deposit.id,
    'deposit_date', v_deposit.deposit_date,
    'total_amount', v_deposit.total_amount,
    'actual_bank_amount', v_deposit.actual_bank_amount,
    'envelope_used_amount', v_deposit.envelope_used_amount,
    'envelope_delta', ROUND(v_total - v_actual - v_used, 2),
    'branch_count', v_count,
    'status', v_deposit.status,
    'created_at', v_deposit.created_at
  );
END;
$function$;

-- 4. RPC Edit Setoran Owner v2 (mendukung koreksi nominal masuk BCA aktual & pemakaian sisa amplop)
CREATE OR REPLACE FUNCTION public.custom_deposit_owner_edit_v2(
  p_deposit_id uuid,
  p_deposit_date date,
  p_items jsonb,
  p_actual_bank_amount numeric DEFAULT NULL,
  p_envelope_used_amount numeric DEFAULT 0,
  p_envelope_usage_type text DEFAULT NULL,
  p_envelope_usage_note text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_receipt_image_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_dep public.custom_bank_deposits%ROWTYPE;
  v_item JSONB;
  v_branch_id UUID;
  v_branch_name TEXT;
  v_amount NUMERIC;
  v_total NUMERIC := 0;
  v_actual NUMERIC;
  v_used NUMERIC := ROUND(COALESCE(p_envelope_used_amount, 0), 2);
  v_usage_type TEXT := NULLIF(upper(trim(COALESCE(p_envelope_usage_type, ''))), '');
  v_usage_note TEXT := NULLIF(trim(COALESCE(p_envelope_usage_note, '')), '');
BEGIN
  IF NOT (SELECT private.is_laundry_owner()) THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Owner yang dapat mengedit setoran bank.';
  END IF;
  IF p_deposit_date IS NULL THEN
    RAISE EXCEPTION 'Tanggal setoran wajib diisi.';
  END IF;
  IF v_used < 0 THEN
    RAISE EXCEPTION 'Nominal pemakaian sisa amplop tidak boleh negatif.';
  END IF;
  IF v_used > 0 THEN
    IF v_usage_type IS NULL OR v_usage_type NOT IN ('KASBON', 'OPERASIONAL', 'OWNER_CASH', 'LAINNYA') THEN
      RAISE EXCEPTION 'Pilih keperluan pemakaian sisa amplop.';
    END IF;
    IF v_usage_note IS NULL OR length(v_usage_note) < 3 THEN
      RAISE EXCEPTION 'Keterangan pemakaian sisa amplop wajib diisi minimal 3 karakter.';
    END IF;
  ELSE
    v_usage_type := NULL;
    v_usage_note := NULL;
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

  IF COALESCE(v_dep.deposit_kind, 'BRANCH_DEPOSIT') = 'BRANCH_DEPOSIT' THEN
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
      RAISE EXCEPTION 'Minimal 1 rincian cabang wajib diisi.';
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
  END IF;

  v_total := ROUND(v_total, 2);
  v_actual := ROUND(COALESCE(p_actual_bank_amount, v_total), 2);
  IF v_actual < 0 THEN
    RAISE EXCEPTION 'Nominal aktual masuk rekening BCA tidak boleh negatif.';
  END IF;

  UPDATE public.custom_bank_deposits
  SET deposit_date = p_deposit_date,
      total_amount = v_total,
      actual_bank_amount = v_actual,
      envelope_used_amount = v_used,
      envelope_usage_type = v_usage_type,
      envelope_usage_note = v_usage_note,
      notes = NULLIF(trim(COALESCE(p_notes, '')), ''),
      receipt_image_url = COALESCE(NULLIF(trim(COALESCE(p_receipt_image_url, '')), ''), receipt_image_url),
      updated_at = now()
  WHERE id = v_dep.id
  RETURNING * INTO v_dep;

  RETURN to_jsonb(v_dep);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_deposit_envelope_balance() TO authenticated;
GRANT EXECUTE ON FUNCTION public.custom_deposit_submit_v2(date, jsonb, numeric, numeric, text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.custom_deposit_owner_edit_v2(uuid, date, jsonb, numeric, numeric, text, text, text, text) TO authenticated;

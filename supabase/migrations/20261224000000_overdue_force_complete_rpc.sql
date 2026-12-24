-- ============================================================================
-- Laundry Pro 88 - Overdue & Order History: Force Complete + Bulk Cleanup RPCs
-- Strictly additive migration (ZERO DROP / ZERO DELETE / ZERO seed changes)
-- Uses existing public.audit_logs table without modifying its schema.
-- ============================================================================

-- 1. Additive nullable column on public.orders to mark Piutang / Write-off cleanly
--    without altering orders_payment_status_check or inflating cash/revenue ledgers.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS write_off_at TIMESTAMPTZ;

-- 2. Single-order Force Complete RPC (Role: Manager for assigned branch, or Owner)
CREATE OR REPLACE FUNCTION public.force_complete_order(
  p_order_id UUID,
  p_reason TEXT,
  p_unpaid_mode TEXT DEFAULT NULL,        -- 'paid_on_pickup' | 'write_off' (required if remaining > 0)
  p_payment_method TEXT DEFAULT NULL      -- 'cash' | 'qris' | 'edc' | 'transfer' (required if paid_on_pickup)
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
  v_order public.orders%ROWTYPE;
  v_store_name TEXT;
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_remaining NUMERIC;
  v_now TIMESTAMPTZ := now();
  v_method TEXT := lower(trim(COALESCE(p_payment_method, '')));
  v_bucket TEXT;
  v_order_code TEXT;
  v_settlement_label TEXT := 'already_paid';
  v_new_payment_status TEXT;
  v_new_payment_method TEXT;
  v_new_payment_amount NUMERIC;
  v_new_payment_notes TEXT;
  v_new_write_off_at TIMESTAMPTZ;
  v_audit_entry JSONB;
  v_existing_logs JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesi autentikasi tidak ditemukan.';
  END IF;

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
    RAISE EXCEPTION 'Akses ditolak: hanya Manager atau Owner yang dapat menggunakan aksi Selesaikan Order.';
  END IF;

  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Alasan wajib diisi minimal 3 karakter.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order tidak ditemukan.';
  END IF;

  IF NOT v_is_owner THEN
    IF NOT (SELECT private.can_access_store(v_order.store_id)) THEN
      RAISE EXCEPTION 'Akses ditolak: Anda tidak memiliki akses ke cabang order ini.';
    END IF;
  END IF;

  IF v_order.execution_status = 'completed' THEN
    RAISE EXCEPTION 'Order ini sudah berstatus Selesai / Diambil.';
  END IF;
  IF v_order.execution_status = 'cancelled' THEN
    RAISE EXCEPTION 'Order yang sudah dibatalkan tidak dapat diselesaikan.';
  END IF;

  SELECT name INTO v_store_name FROM public.stores WHERE id = v_order.store_id;
  v_order_code := COALESCE(NULLIF(trim(v_order.order_code), ''), upper(left(v_order.id::text, 8)));

  v_remaining := GREATEST(0, COALESCE(v_order.total_amount, 0) - COALESCE(v_order.payment_amount, 0));
  v_new_payment_status := v_order.payment_status;
  v_new_payment_method := v_order.payment_method;
  v_new_payment_amount := COALESCE(v_order.payment_amount, 0);
  v_new_payment_notes := v_order.payment_notes;
  v_new_write_off_at := v_order.write_off_at;

  IF v_remaining > 0 THEN
    IF COALESCE(p_unpaid_mode, '') NOT IN ('paid_on_pickup', 'write_off') THEN
      RAISE EXCEPTION 'Order masih memiliki sisa tagihan Rp %. Pilih pelunasan (Lunas saat diambil) atau Tandai Piutang / Write-off.', v_remaining;
    END IF;

    IF p_unpaid_mode = 'paid_on_pickup' THEN
      IF v_method NOT IN ('cash', 'qris', 'edc', 'transfer') THEN
        RAISE EXCEPTION 'Metode pembayaran pelunasan wajib dipilih (Cash, QRIS, EDC, atau Transfer).';
      END IF;
      v_bucket := v_method;
      v_settlement_label := 'paid_on_pickup';
      v_new_payment_status := 'completed';
      v_new_payment_method := v_method;
      v_new_payment_amount := v_order.total_amount;
      v_new_write_off_at := NULL;

      INSERT INTO public.payment_events (
        order_id, order_code, store_id, customer_name,
        amount, method, ledger_bucket, kind, paid_at, cashier_name
      ) VALUES (
        v_order.id,
        v_order_code,
        v_order.store_id,
        v_order.customer_name,
        v_remaining,
        v_method,
        v_bucket,
        CASE WHEN COALESCE(v_order.payment_amount, 0) > 0 THEN 'settlement' ELSE 'full' END,
        v_now,
        v_actor_name
      );
    ELSE
      -- Piutang / Write-off: DO NOT insert payment_events and DO NOT change payment_status to completed
      v_settlement_label := 'write_off';
      v_new_write_off_at := v_now;
      v_new_payment_notes := CASE
        WHEN COALESCE(trim(v_order.payment_notes), '') = '' THEN
          '[PIUTANG/WRITE-OFF] Sisa Rp ' || round(v_remaining)::text || ' — ' || v_clean_reason
        ELSE
          v_order.payment_notes || E'\n[PIUTANG/WRITE-OFF] Sisa Rp ' || round(v_remaining)::text || ' — ' || v_clean_reason
      END;
    END IF;
  END IF;

  v_existing_logs := CASE
    WHEN jsonb_typeof(v_order.manager_audit_logs) = 'array' THEN v_order.manager_audit_logs
    ELSE '[]'::jsonb
  END;

  v_audit_entry := jsonb_build_object(
    'id', gen_random_uuid()::text,
    'actor_name', v_actor_name,
    'actor_role', CASE WHEN v_is_owner THEN 'Owner' ELSE 'Manager' END,
    'action', 'force_complete',
    'action_label', 'Selesaikan Order Paksa',
    'reason', v_clean_reason,
    'detail', CASE
      WHEN v_remaining > 0 AND v_settlement_label = 'paid_on_pickup' THEN
        'Status ' || v_order.execution_status || ' -> completed • Pelunasan Rp ' || round(v_remaining)::text || ' (' || upper(v_method) || ')'
      WHEN v_remaining > 0 AND v_settlement_label = 'write_off' THEN
        'Status ' || v_order.execution_status || ' -> completed • Ditandai Piutang / Write-off (Sisa Rp ' || round(v_remaining)::text || ')'
      ELSE
        'Status ' || v_order.execution_status || ' -> completed (Sudah Lunas)'
    END,
    'created_at', v_now
  );

  UPDATE public.orders
  SET execution_status = 'completed',
      completed_at = v_now,
      payment_status = v_new_payment_status,
      payment_method = v_new_payment_method,
      payment_amount = v_new_payment_amount,
      payment_notes = v_new_payment_notes,
      write_off_at = v_new_write_off_at,
      manager_audit_logs = jsonb_build_array(v_audit_entry) || v_existing_logs,
      updated_at = v_now
  WHERE id = v_order.id;

  INSERT INTO public.audit_logs (
    store_id, actor_id, actor_name, action, target_type, target_id, details
  ) VALUES (
    v_order.store_id,
    v_uid,
    v_actor_name,
    'order_force_completed',
    'order',
    v_order.id::text,
    jsonb_build_object(
      'order_code', v_order_code,
      'customer_name', v_order.customer_name,
      'store_name', COALESCE(v_store_name, ''),
      'actor_role', v_actor_role,
      'previous_status', v_order.execution_status,
      'new_status', 'completed',
      'reason', v_clean_reason,
      'remaining_before', v_remaining,
      'unpaid_settlement_mode', v_settlement_label,
      'payment_method', CASE WHEN v_settlement_label = 'paid_on_pickup' THEN v_method ELSE NULL END,
      'completed_at', v_now
    )
  );

  RETURN jsonb_build_object(
    'order_id', v_order.id,
    'order_code', v_order_code,
    'previous_status', v_order.execution_status,
    'new_status', 'completed',
    'unpaid_settlement_mode', v_settlement_label,
    'remaining_settled', CASE WHEN v_settlement_label = 'paid_on_pickup' THEN v_remaining ELSE 0 END,
    'remaining_write_off', CASE WHEN v_settlement_label = 'write_off' THEN v_remaining ELSE 0 END,
    'completed_at', v_now
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.force_complete_order(UUID, TEXT, TEXT, TEXT) TO authenticated;

-- 3. Bulk Force Complete RPC (Strictly OWNER only!)
CREATE OR REPLACE FUNCTION public.bulk_force_complete_orders(
  p_order_ids UUID[],
  p_reason TEXT,
  p_unpaid_mode TEXT DEFAULT NULL,        -- 'paid_on_pickup' | 'write_off' (applied if any selected order has remaining > 0)
  p_payment_method TEXT DEFAULT NULL      -- 'cash' | 'qris' | 'edc' | 'transfer' (required if paid_on_pickup)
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
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_oid UUID;
  v_order public.orders%ROWTYPE;
  v_store_name TEXT;
  v_order_code TEXT;
  v_remaining NUMERIC;
  v_now TIMESTAMPTZ := now();
  v_batch_id TEXT := gen_random_uuid()::text;
  v_method TEXT := lower(trim(COALESCE(p_payment_method, '')));
  v_completed_count INT := 0;
  v_skipped_count INT := 0;
  v_settled_count INT := 0;
  v_write_off_count INT := 0;
  v_settled_total NUMERIC := 0;
  v_write_off_total NUMERIC := 0;
  v_settlement_label TEXT;
  v_new_payment_status TEXT;
  v_new_payment_method TEXT;
  v_new_payment_amount NUMERIC;
  v_new_payment_notes TEXT;
  v_new_write_off_at TIMESTAMPTZ;
  v_existing_logs JSONB;
  v_audit_entry JSONB;
  v_codes TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesi autentikasi tidak ditemukan.';
  END IF;

  SELECT
    COALESCE(NULLIF(trim(u.full_name), ''), u.email, 'Owner'),
    (u.role = 'laundry_owner' AND COALESCE(u.app_role, 'owner') = 'owner')
  INTO v_actor_name, v_is_owner
  FROM public.users u
  WHERE u.id = v_uid AND u.is_active = true
  LIMIT 1;

  IF NOT COALESCE(v_is_owner, false) THEN
    RAISE EXCEPTION 'Akses ditolak: aksi Selesaikan Massal (Bulk Action) hanya diizinkan untuk role OWNER.';
  END IF;

  IF length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Alasan wajib diisi minimal 3 karakter.';
  END IF;

  IF p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Pilih minimal 1 order untuk diselesaikan.';
  END IF;

  FOREACH v_oid IN ARRAY p_order_ids
  LOOP
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = v_oid
    FOR UPDATE;

    IF NOT FOUND OR v_order.execution_status IN ('completed', 'cancelled') THEN
      v_skipped_count := v_skipped_count + 1;
      CONTINUE;
    END IF;

    SELECT name INTO v_store_name FROM public.stores WHERE id = v_order.store_id;
    v_order_code := COALESCE(NULLIF(trim(v_order.order_code), ''), upper(left(v_order.id::text, 8)));

    v_remaining := GREATEST(0, COALESCE(v_order.total_amount, 0) - COALESCE(v_order.payment_amount, 0));
    v_settlement_label := 'already_paid';
    v_new_payment_status := v_order.payment_status;
    v_new_payment_method := v_order.payment_method;
    v_new_payment_amount := COALESCE(v_order.payment_amount, 0);
    v_new_payment_notes := v_order.payment_notes;
    v_new_write_off_at := v_order.write_off_at;

    IF v_remaining > 0 THEN
      IF COALESCE(p_unpaid_mode, '') NOT IN ('paid_on_pickup', 'write_off') THEN
        RAISE EXCEPTION 'Order % masih memiliki sisa tagihan Rp %. Pilih perlakuan order belum lunas terlebih dahulu.', v_order_code, v_remaining;
      END IF;

      IF p_unpaid_mode = 'paid_on_pickup' THEN
        IF v_method NOT IN ('cash', 'qris', 'edc', 'transfer') THEN
          RAISE EXCEPTION 'Metode pembayaran pelunasan wajib dipilih (Cash, QRIS, EDC, atau Transfer).';
        END IF;
        v_settlement_label := 'paid_on_pickup';
        v_new_payment_status := 'completed';
        v_new_payment_method := v_method;
        v_new_payment_amount := v_order.total_amount;
        v_new_write_off_at := NULL;
        v_settled_count := v_settled_count + 1;
        v_settled_total := v_settled_total + v_remaining;

        INSERT INTO public.payment_events (
          order_id, order_code, store_id, customer_name,
          amount, method, ledger_bucket, kind, paid_at, cashier_name
        ) VALUES (
          v_order.id,
          v_order_code,
          v_order.store_id,
          v_order.customer_name,
          v_remaining,
          v_method,
          v_method,
          CASE WHEN COALESCE(v_order.payment_amount, 0) > 0 THEN 'settlement' ELSE 'full' END,
          v_now,
          v_actor_name
        );
      ELSE
        v_settlement_label := 'write_off';
        v_new_write_off_at := v_now;
        v_write_off_count := v_write_off_count + 1;
        v_write_off_total := v_write_off_total + v_remaining;
        v_new_payment_notes := CASE
          WHEN COALESCE(trim(v_order.payment_notes), '') = '' THEN
            '[PIUTANG/WRITE-OFF] Sisa Rp ' || round(v_remaining)::text || ' — ' || v_clean_reason
          ELSE
            v_order.payment_notes || E'\n[PIUTANG/WRITE-OFF] Sisa Rp ' || round(v_remaining)::text || ' — ' || v_clean_reason
        END;
      END IF;
    END IF;

    v_existing_logs := CASE
      WHEN jsonb_typeof(v_order.manager_audit_logs) = 'array' THEN v_order.manager_audit_logs
      ELSE '[]'::jsonb
    END;

    v_audit_entry := jsonb_build_object(
      'id', gen_random_uuid()::text,
      'actor_name', v_actor_name,
      'actor_role', 'Owner',
      'action', 'bulk_force_complete',
      'action_label', 'Selesaikan Massal (Owner)',
      'reason', v_clean_reason,
      'detail', CASE
        WHEN v_remaining > 0 AND v_settlement_label = 'paid_on_pickup' THEN
          'Bulk ' || v_order.execution_status || ' -> completed • Pelunasan Rp ' || round(v_remaining)::text || ' (' || upper(v_method) || ')'
        WHEN v_remaining > 0 AND v_settlement_label = 'write_off' THEN
          'Bulk ' || v_order.execution_status || ' -> completed • Piutang / Write-off (Sisa Rp ' || round(v_remaining)::text || ')'
        ELSE
          'Bulk ' || v_order.execution_status || ' -> completed (Sudah Lunas)'
      END,
      'created_at', v_now
    );

    UPDATE public.orders
    SET execution_status = 'completed',
        completed_at = v_now,
        payment_status = v_new_payment_status,
        payment_method = v_new_payment_method,
        payment_amount = v_new_payment_amount,
        payment_notes = v_new_payment_notes,
        write_off_at = v_new_write_off_at,
        manager_audit_logs = jsonb_build_array(v_audit_entry) || v_existing_logs,
        updated_at = v_now
    WHERE id = v_order.id;

    INSERT INTO public.audit_logs (
      store_id, actor_id, actor_name, action, target_type, target_id, details
    ) VALUES (
      v_order.store_id,
      v_uid,
      v_actor_name,
      'order_bulk_force_completed',
      'order',
      v_order.id::text,
      jsonb_build_object(
        'batch_id', v_batch_id,
        'order_code', v_order_code,
        'customer_name', v_order.customer_name,
        'store_name', COALESCE(v_store_name, ''),
        'actor_role', 'owner',
        'previous_status', v_order.execution_status,
        'new_status', 'completed',
        'reason', v_clean_reason,
        'remaining_before', v_remaining,
        'unpaid_settlement_mode', v_settlement_label,
        'payment_method', CASE WHEN v_settlement_label = 'paid_on_pickup' THEN v_method ELSE NULL END,
        'completed_at', v_now
      )
    );

    v_completed_count := v_completed_count + 1;
    v_codes := array_append(v_codes, v_order_code);
  END LOOP;

  RETURN jsonb_build_object(
    'batch_id', v_batch_id,
    'completed_count', v_completed_count,
    'skipped_count', v_skipped_count,
    'settled_count', v_settled_count,
    'settled_total', v_settled_total,
    'write_off_count', v_write_off_count,
    'write_off_total', v_write_off_total,
    'order_codes', to_jsonb(v_codes)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.bulk_force_complete_orders(UUID[], TEXT, TEXT, TEXT) TO authenticated;

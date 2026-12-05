CREATE OR REPLACE FUNCTION public.admin_deduct_crypto_balance(
  p_user_id uuid,
  p_currency text,
  p_amount numeric,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_role text;
  v_currency text := upper(trim(coalesce(p_currency, '')));
  v_reason text := trim(coalesce(p_reason, ''));
  v_balance_before numeric;
  v_balance_after numeric;
BEGIN
  SELECT role INTO v_role
  FROM public.admin_users
  WHERE user_id = v_admin_id;

  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'finance') THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required' USING ERRCODE = '22023';
  END IF;
  IF v_currency NOT IN ('USDT', 'USDC', 'TON') THEN
    RAISE EXCEPTION 'Currency must be USDT, USDC, or TON' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Deduction amount must be greater than zero' USING ERRCODE = '22023';
  END IF;
  IF v_reason = '' THEN
    RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
  END IF;

  SELECT balance INTO v_balance_before
  FROM public.crypto_wallets
  WHERE user_id = p_user_id AND currency = v_currency
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Crypto wallet not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_balance_before < p_amount THEN
    RAISE EXCEPTION 'Deduction exceeds available % balance', v_currency USING ERRCODE = '22023';
  END IF;

  v_balance_after := v_balance_before - p_amount;

  UPDATE public.crypto_wallets
  SET balance = v_balance_after, updated_at = now()
  WHERE user_id = p_user_id AND currency = v_currency;

  INSERT INTO public.wallet_audit_logs(user_id, action, details)
  VALUES (
    p_user_id,
    'admin_crypto_balance_deduction',
    jsonb_build_object(
      'admin_id', v_admin_id,
      'currency', v_currency,
      'amount', -p_amount,
      'balance_before', v_balance_before,
      'balance_after', v_balance_after,
      'reason', v_reason
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'currency', v_currency,
    'amount_deducted', p_amount,
    'balance_before', v_balance_before,
    'balance_after', v_balance_after
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_deduct_crypto_balance(uuid, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_deduct_crypto_balance(uuid, text, numeric, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reconcile_global_balances(
  p_user_id uuid DEFAULT NULL,
  p_apply boolean DEFAULT false,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reason text := trim(coalesce(p_reason, ''));
  v_users_analyzed integer;
  v_profiles jsonb;
  v_crypto jsonb;
  v_profile_updates integer := 0;
  v_crypto_updates integer := 0;
  v_user record;
  v_wallet record;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'This reconciliation endpoint is restricted to service_role' USING ERRCODE = '42501';
  END IF;
  IF p_apply AND v_reason = '' THEN
    RAISE EXCEPTION 'A reason is required before applying reconciliation' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_users_analyzed
  FROM public.profiles p
  WHERE p_user_id IS NULL OR p.id = p_user_id;
  IF p_user_id IS NOT NULL AND v_users_analyzed = 0 THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', p.id,
    'current_fcx', coalesce(p.wallet_balance, 0),
    'ledger_fcx', f.ledger_balance,
    'fcx_delta', f.ledger_balance - coalesce(p.wallet_balance, 0),
    'crypto', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'currency', c.currency,
        'current_balance', c.current_balance,
        'ledger_balance', c.ledger_balance,
        'delta', c.ledger_balance - c.current_balance
      ) ORDER BY c.currency)
      FROM (
        SELECT currencies.currency,
          coalesce(w.balance, 0) AS current_balance,
          coalesce((SELECT sum(s.token_amount) FROM public.swap_requests s
            WHERE s.user_id = p.id AND upper(s.target_currency) = currencies.currency
              AND s.status IN ('approved', 'completed')), 0)
          - coalesce((SELECT sum(r.amount) FROM public.crypto_withdrawal_requests r
            WHERE r.user_id = p.id AND upper(r.currency) = currencies.currency
              AND r.status <> 'rejected'), 0)
          + coalesce((SELECT sum((a.details->>'amount')::numeric) FROM public.wallet_audit_logs a
            WHERE a.user_id = p.id AND a.action = 'admin_crypto_balance_deduction'
              AND upper(a.details->>'currency') = currencies.currency), 0) AS ledger_balance
        FROM (
          SELECT cw.currency FROM public.crypto_wallets cw WHERE cw.user_id = p.id
          UNION SELECT upper(s.target_currency) FROM public.swap_requests s WHERE s.user_id = p.id
          UNION SELECT upper(r.currency) FROM public.crypto_withdrawal_requests r WHERE r.user_id = p.id
          UNION SELECT upper(a.details->>'currency') FROM public.wallet_audit_logs a
            WHERE a.user_id = p.id AND a.action = 'admin_crypto_balance_deduction'
        ) currencies
        LEFT JOIN public.crypto_wallets w ON w.user_id = p.id AND w.currency = currencies.currency
      ) c
    ), '[]'::jsonb)
  )), '[]'::jsonb)
  INTO v_profiles
  FROM public.profiles p
  CROSS JOIN LATERAL (
    SELECT coalesce((SELECT sum(t.amount) FROM public.transactions t
      WHERE t.user_id = p.id AND t.ledger_status = 'confirmed'), 0)
      + coalesce((SELECT sum(x.amount) FROM public.fcx_transactions x
        WHERE x.user_id = p.id AND x.status = 'completed'), 0) AS ledger_balance
  ) f
  WHERE p_user_id IS NULL OR p.id = p_user_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', c.user_id,
    'currency', c.currency,
    'current_balance', c.current_balance,
    'ledger_balance', c.ledger_balance,
    'delta', c.ledger_balance - c.current_balance
  ) ORDER BY c.user_id, c.currency), '[]'::jsonb)
  INTO v_crypto
  FROM (
    SELECT p.id AS user_id, currencies.currency,
      coalesce(w.balance, 0) AS current_balance,
      coalesce((SELECT sum(s.token_amount) FROM public.swap_requests s
        WHERE s.user_id = p.id AND upper(s.target_currency) = currencies.currency
          AND s.status IN ('approved', 'completed')), 0)
      - coalesce((SELECT sum(r.amount) FROM public.crypto_withdrawal_requests r
        WHERE r.user_id = p.id AND upper(r.currency) = currencies.currency
          AND r.status <> 'rejected'), 0)
      + coalesce((SELECT sum((a.details->>'amount')::numeric) FROM public.wallet_audit_logs a
        WHERE a.user_id = p.id AND a.action = 'admin_crypto_balance_deduction'
          AND upper(a.details->>'currency') = currencies.currency), 0) AS ledger_balance
    FROM public.profiles p
    CROSS JOIN LATERAL (
      SELECT cw.currency FROM public.crypto_wallets cw WHERE cw.user_id = p.id
      UNION SELECT upper(s.target_currency) FROM public.swap_requests s WHERE s.user_id = p.id
      UNION SELECT upper(r.currency) FROM public.crypto_withdrawal_requests r WHERE r.user_id = p.id
      UNION SELECT upper(a.details->>'currency') FROM public.wallet_audit_logs a
        WHERE a.user_id = p.id AND a.action = 'admin_crypto_balance_deduction'
    ) currencies
    LEFT JOIN public.crypto_wallets w ON w.user_id = p.id AND w.currency = currencies.currency
    WHERE p_user_id IS NULL OR p.id = p_user_id
  ) c;

  IF p_apply THEN
    FOR v_user IN
      SELECT p.id, coalesce(p.wallet_balance, 0) AS current_balance,
        coalesce((SELECT sum(t.amount) FROM public.transactions t
          WHERE t.user_id = p.id AND t.ledger_status = 'confirmed'), 0)
        + coalesce((SELECT sum(x.amount) FROM public.fcx_transactions x
          WHERE x.user_id = p.id AND x.status = 'completed'), 0) AS ledger_balance,
        (SELECT count(*) FROM public.transactions t
          WHERE t.user_id = p.id AND t.ledger_status = 'confirmed')
        + (SELECT count(*) FROM public.fcx_transactions x
          WHERE x.user_id = p.id AND x.status = 'completed') AS fcx_ledger_count
      FROM public.profiles p
      WHERE p_user_id IS NULL OR p.id = p_user_id
      FOR UPDATE
    LOOP
      IF v_user.ledger_balance < 0 THEN
        RAISE EXCEPTION 'Cannot reconcile user %: FCX ledger balance is negative', v_user.id USING ERRCODE = '22023';
      END IF;
      IF v_user.current_balance <> 0 AND v_user.fcx_ledger_count = 0 THEN
        RAISE EXCEPTION 'Cannot reconcile user %: nonzero FCX balance has no supporting ledger history', v_user.id USING ERRCODE = '22023';
      END IF;

      UPDATE public.profiles SET wallet_balance = v_user.ledger_balance, updated_at = now()
      WHERE id = v_user.id AND abs(coalesce(wallet_balance, 0) - v_user.ledger_balance) > 0.00000001;
      IF FOUND THEN
        v_profile_updates := v_profile_updates + 1;
        INSERT INTO public.wallet_audit_logs(user_id, action, details)
        VALUES (v_user.id, 'balance_reconciliation_fcx', jsonb_build_object(
          'before', v_user.current_balance, 'after', v_user.ledger_balance,
          'delta', v_user.ledger_balance - v_user.current_balance,
          'reason', v_reason, 'source', 'confirmed transactions + completed fcx_transactions'
        ));
      END IF;

      PERFORM 1 FROM public.crypto_wallets cw WHERE cw.user_id = v_user.id FOR UPDATE;
      FOR v_wallet IN
        SELECT currencies.currency, coalesce(w.balance, 0) AS current_balance,
          coalesce((SELECT sum(s.token_amount) FROM public.swap_requests s
            WHERE s.user_id = v_user.id AND upper(s.target_currency) = currencies.currency
              AND s.status IN ('approved', 'completed')), 0)
          - coalesce((SELECT sum(r.amount) FROM public.crypto_withdrawal_requests r
            WHERE r.user_id = v_user.id AND upper(r.currency) = currencies.currency
              AND r.status <> 'rejected'), 0)
          + coalesce((SELECT sum((a.details->>'amount')::numeric) FROM public.wallet_audit_logs a
            WHERE a.user_id = v_user.id AND a.action = 'admin_crypto_balance_deduction'
              AND upper(a.details->>'currency') = currencies.currency), 0) AS ledger_balance,
          (SELECT count(*) FROM public.swap_requests s
            WHERE s.user_id = v_user.id AND upper(s.target_currency) = currencies.currency
              AND s.status IN ('approved', 'completed'))
          + (SELECT count(*) FROM public.wallet_audit_logs a
            WHERE a.user_id = v_user.id AND a.action = 'admin_crypto_balance_deduction'
              AND upper(a.details->>'currency') = currencies.currency) AS history_count
        FROM (
          SELECT cw.currency FROM public.crypto_wallets cw WHERE cw.user_id = v_user.id
          UNION SELECT upper(s.target_currency) FROM public.swap_requests s WHERE s.user_id = v_user.id
          UNION SELECT upper(r.currency) FROM public.crypto_withdrawal_requests r WHERE r.user_id = v_user.id
          UNION SELECT upper(a.details->>'currency') FROM public.wallet_audit_logs a
            WHERE a.user_id = v_user.id AND a.action = 'admin_crypto_balance_deduction'
        ) currencies
        LEFT JOIN public.crypto_wallets w ON w.user_id = v_user.id AND w.currency = currencies.currency
      LOOP
        IF v_wallet.ledger_balance < 0 THEN
          RAISE EXCEPTION 'Cannot reconcile user % %: crypto ledger balance is negative', v_user.id, v_wallet.currency USING ERRCODE = '22023';
        END IF;
        IF v_wallet.current_balance <> 0 AND v_wallet.history_count = 0 THEN
          RAISE EXCEPTION 'Cannot reconcile user % %: nonzero crypto balance has no supporting credit or deduction history', v_user.id, v_wallet.currency USING ERRCODE = '22023';
        END IF;
        IF abs(v_wallet.ledger_balance - v_wallet.current_balance) > 0.00000001 THEN
          INSERT INTO public.crypto_wallets(user_id, currency, balance)
          VALUES (v_user.id, v_wallet.currency, v_wallet.ledger_balance)
          ON CONFLICT (user_id, currency) DO UPDATE
          SET balance = EXCLUDED.balance, updated_at = now();
          v_crypto_updates := v_crypto_updates + 1;
          INSERT INTO public.wallet_audit_logs(user_id, action, details)
          VALUES (v_user.id, 'balance_reconciliation_crypto', jsonb_build_object(
            'currency', v_wallet.currency, 'before', v_wallet.current_balance,
            'after', v_wallet.ledger_balance, 'delta', v_wallet.ledger_balance - v_wallet.current_balance,
            'reason', v_reason,
            'source', 'approved swaps - non-rejected withdrawals + admin crypto deductions'
          ));
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'dry_run', NOT p_apply,
    'applied', p_apply,
    'reason', nullif(v_reason, ''),
    'users_analyzed', v_users_analyzed,
    'profile_updates', v_profile_updates,
    'crypto_wallet_updates', v_crypto_updates,
    'profiles', v_profiles,
    'crypto_wallets', v_crypto,
    'source_policy', jsonb_build_object(
      'fcx', 'confirmed public.transactions plus completed public.fcx_transactions',
      'crypto', 'approved/completed swap token_amount minus non-rejected crypto withdrawals plus signed admin_crypto_balance_deduction audit entries'
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_global_balances(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_global_balances(uuid, boolean, text) TO service_role;

NOTIFY pgrst, 'reload schema';
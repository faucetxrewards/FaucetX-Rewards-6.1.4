CREATE OR REPLACE FUNCTION public.get_user_balance_ledger_history(
  p_user_id uuid,
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_result jsonb;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required' USING ERRCODE = '22023';
  END IF;

  IF auth.role() IS DISTINCT FROM 'service_role'
     AND auth.uid() IS DISTINCT FROM p_user_id THEN
    SELECT role INTO v_role
    FROM public.admin_users
    WHERE user_id = auth.uid();

    IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'finance') THEN
      RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT jsonb_build_object(
    'user_id', p.id,
    'balances', jsonb_build_object(
      'fcx', jsonb_build_object(
        'wallet', coalesce(p.wallet_balance, 0),
        'earned', coalesce(p.earned_balance, 0),
        'promotional', coalesce(p.promotional_balance, 0)
      ),
      'crypto', coalesce((
        SELECT jsonb_object_agg(w.currency, coalesce(w.balance, 0))
        FROM public.crypto_wallets w
        WHERE w.user_id = p.id
      ), '{}'::jsonb)
    ),
    'history', coalesce((
      SELECT jsonb_agg(to_jsonb(history_row) ORDER BY history_row.created_at DESC, history_row.entry_id DESC)
      FROM (
        SELECT *
        FROM (
          SELECT
            t.id::text AS entry_id,
            t.created_at,
            'FCX'::text AS asset,
            t.type AS entry_type,
            t.amount,
            t.ledger_status AS status,
            t.balance_type,
            t.reference_id::text AS reference_id,
            t.description
          FROM public.transactions t
          WHERE t.user_id = p.id

          UNION ALL

          SELECT
            x.id::text,
            x.created_at,
            'FCX'::text,
            x.type,
            x.amount,
            x.status,
            NULL::text,
            x.reference_id,
            x.description
          FROM public.fcx_transactions x
          WHERE x.user_id = p.id

          UNION ALL

          SELECT
            s.id::text,
            s.created_at,
            upper(s.target_currency),
            'swap_credit'::text,
            CASE WHEN s.status IN ('approved', 'completed') THEN coalesce(s.token_amount, 0) ELSE 0 END,
            s.status,
            NULL::text,
            s.id::text,
            'FCX swap crypto credit'::text
          FROM public.swap_requests s
          WHERE s.user_id = p.id

          UNION ALL

          SELECT
            w.id::text,
            w.created_at,
            w.currency,
            'crypto_withdrawal'::text,
            CASE WHEN w.status = 'rejected' THEN w.amount ELSE -w.amount END,
            w.status,
            NULL::text,
            w.id::text,
            'Crypto withdrawal'::text
          FROM public.crypto_withdrawal_requests w
          WHERE w.user_id = p.id
        ) all_history
        ORDER BY created_at DESC, entry_id DESC
        LIMIT v_limit
      ) history_row
    ), '[]'::jsonb)
  )
  INTO v_result
  FROM public.profiles p
  WHERE p.id = p_user_id;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_balance_ledger_history(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_balance_ledger_history(uuid, integer) TO authenticated, service_role;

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
  v_role text;
  v_reason text := trim(coalesce(p_reason, ''));
  v_profiles jsonb;
  v_crypto jsonb;
  v_users_analyzed integer;
  v_profile_updates integer := 0;
  v_crypto_updates integer := 0;
  v_user record;
  v_wallet record;
  v_fcx_ledger_count bigint;
  v_fcx_expected numeric;
  v_crypto_expected numeric;
  v_crypto_current numeric;
  v_crypto_credit_count bigint;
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
    'ledger_fcx', coalesce((
      SELECT sum(t.amount) FROM public.transactions t
      WHERE t.user_id = p.id AND t.ledger_status = 'confirmed'
    ), 0) + coalesce((
      SELECT sum(x.amount) FROM public.fcx_transactions x
      WHERE x.user_id = p.id AND x.status = 'completed'
    ), 0),
    'fcx_delta', coalesce((
      SELECT sum(t.amount) FROM public.transactions t
      WHERE t.user_id = p.id AND t.ledger_status = 'confirmed'
    ), 0) + coalesce((
      SELECT sum(x.amount) FROM public.fcx_transactions x
      WHERE x.user_id = p.id AND x.status = 'completed'
    ), 0) - coalesce(p.wallet_balance, 0),
    'crypto', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'currency', c.currency,
        'current_balance', c.current_balance,
        'ledger_balance', c.ledger_balance,
        'delta', c.ledger_balance - c.current_balance
      ) ORDER BY c.currency)
      FROM (
        SELECT
          currencies.currency,
          coalesce(w.balance, 0) AS current_balance,
          coalesce((
            SELECT sum(s.token_amount)
            FROM public.swap_requests s
            WHERE s.user_id = p.id
              AND upper(s.target_currency) = currencies.currency
              AND s.status IN ('approved', 'completed')
          ), 0) - coalesce((
            SELECT sum(r.amount)
            FROM public.crypto_withdrawal_requests r
            WHERE r.user_id = p.id
              AND upper(r.currency) = currencies.currency
              AND r.status <> 'rejected'
          ), 0) AS ledger_balance
        FROM (
          SELECT cw.currency FROM public.crypto_wallets cw WHERE cw.user_id = p.id
          UNION
          SELECT upper(s.target_currency) FROM public.swap_requests s WHERE s.user_id = p.id
          UNION
          SELECT upper(r.currency) FROM public.crypto_withdrawal_requests r WHERE r.user_id = p.id
        ) currencies
        LEFT JOIN public.crypto_wallets w
          ON w.user_id = p.id AND w.currency = currencies.currency
      ) c
    ), '[]'::jsonb)
  )), '[]'::jsonb)
  INTO v_profiles
  FROM public.profiles p
  WHERE p_user_id IS NULL OR p.id = p_user_id;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'currency', currency,
    'current_balance', current_balance,
    'ledger_balance', ledger_balance,
    'delta', ledger_balance - current_balance
  ) ORDER BY user_id, currency), '[]'::jsonb)
  INTO v_crypto
  FROM (
    SELECT
      p.id AS user_id,
      currencies.currency,
      coalesce(w.balance, 0) AS current_balance,
      coalesce((
        SELECT sum(s.token_amount)
        FROM public.swap_requests s
        WHERE s.user_id = p.id
          AND upper(s.target_currency) = currencies.currency
          AND s.status IN ('approved', 'completed')
      ), 0) - coalesce((
        SELECT sum(r.amount)
        FROM public.crypto_withdrawal_requests r
        WHERE r.user_id = p.id
          AND upper(r.currency) = currencies.currency
          AND r.status <> 'rejected'
      ), 0) AS ledger_balance
    FROM public.profiles p
    CROSS JOIN LATERAL (
      SELECT cw.currency FROM public.crypto_wallets cw WHERE cw.user_id = p.id
      UNION
      SELECT upper(s.target_currency) FROM public.swap_requests s WHERE s.user_id = p.id
      UNION
      SELECT upper(r.currency) FROM public.crypto_withdrawal_requests r WHERE r.user_id = p.id
    ) currencies
    LEFT JOIN public.crypto_wallets w
      ON w.user_id = p.id AND w.currency = currencies.currency
    WHERE p_user_id IS NULL OR p.id = p_user_id
  ) crypto_report;

  IF p_apply THEN
    FOR v_user IN
      SELECT p.id, coalesce(p.wallet_balance, 0) AS current_balance,
        coalesce((SELECT sum(t.amount) FROM public.transactions t WHERE t.user_id = p.id AND t.ledger_status = 'confirmed'), 0)
        + coalesce((SELECT sum(x.amount) FROM public.fcx_transactions x WHERE x.user_id = p.id AND x.status = 'completed'), 0) AS ledger_balance
      FROM public.profiles p
      WHERE p_user_id IS NULL OR p.id = p_user_id
      FOR UPDATE
    LOOP
      SELECT
        (SELECT count(*) FROM public.transactions t WHERE t.user_id = v_user.id AND t.ledger_status = 'confirmed')
        + (SELECT count(*) FROM public.fcx_transactions x WHERE x.user_id = v_user.id AND x.status = 'completed')
      INTO v_fcx_ledger_count;

      IF v_user.ledger_balance < 0 THEN
        RAISE EXCEPTION 'Cannot reconcile user %: FCX ledger balance is negative', v_user.id USING ERRCODE = '22023';
      END IF;
      IF v_user.current_balance <> 0 AND v_fcx_ledger_count = 0 THEN
        RAISE EXCEPTION 'Cannot reconcile user %: nonzero FCX balance has no supporting ledger history', v_user.id USING ERRCODE = '22023';
      END IF;

      PERFORM 1
      FROM public.crypto_wallets cw
      WHERE cw.user_id = v_user.id
      FOR UPDATE;

      FOR v_wallet IN
        SELECT currencies.currency, coalesce(w.balance, 0) AS current_balance
        FROM (
          SELECT cw.currency FROM public.crypto_wallets cw WHERE cw.user_id = v_user.id
          UNION
          SELECT upper(s.target_currency) FROM public.swap_requests s WHERE s.user_id = v_user.id
          UNION
          SELECT upper(r.currency) FROM public.crypto_withdrawal_requests r WHERE r.user_id = v_user.id
        ) currencies
        LEFT JOIN public.crypto_wallets w
          ON w.user_id = v_user.id AND w.currency = currencies.currency
      LOOP
        SELECT
          coalesce((SELECT sum(s.token_amount) FROM public.swap_requests s
            WHERE s.user_id = v_user.id AND upper(s.target_currency) = v_wallet.currency
              AND s.status IN ('approved', 'completed')), 0)
          - coalesce((SELECT sum(r.amount) FROM public.crypto_withdrawal_requests r
            WHERE r.user_id = v_user.id AND upper(r.currency) = v_wallet.currency
              AND r.status <> 'rejected'), 0),
          (SELECT count(*) FROM public.swap_requests s
            WHERE s.user_id = v_user.id AND upper(s.target_currency) = v_wallet.currency
              AND s.status IN ('approved', 'completed'))
        INTO v_crypto_expected, v_crypto_credit_count;

        IF v_crypto_expected < 0 THEN
          RAISE EXCEPTION 'Cannot reconcile user % %: crypto ledger balance is negative', v_user.id, v_wallet.currency USING ERRCODE = '22023';
        END IF;
        IF v_wallet.current_balance <> 0 AND v_crypto_credit_count = 0 THEN
          RAISE EXCEPTION 'Cannot reconcile user % %: nonzero crypto balance has no supporting ledger history', v_user.id, v_wallet.currency USING ERRCODE = '22023';
        END IF;
      END LOOP;
    END LOOP;

    FOR v_user IN
      SELECT p.id,
        coalesce(p.wallet_balance, 0) AS current_balance,
        coalesce((SELECT sum(t.amount) FROM public.transactions t WHERE t.user_id = p.id AND t.ledger_status = 'confirmed'), 0)
        + coalesce((SELECT sum(x.amount) FROM public.fcx_transactions x WHERE x.user_id = p.id AND x.status = 'completed'), 0) AS ledger_balance
      FROM public.profiles p
      WHERE p_user_id IS NULL OR p.id = p_user_id
    LOOP
      IF abs(v_user.ledger_balance - v_user.current_balance) > 0.00000001 THEN
        UPDATE public.profiles
        SET wallet_balance = v_user.ledger_balance, updated_at = now()
        WHERE id = v_user.id;
        v_profile_updates := v_profile_updates + 1;

        INSERT INTO public.wallet_audit_logs(user_id, action, details)
        VALUES (v_user.id, 'balance_reconciliation_fcx', jsonb_build_object(
          'before', v_user.current_balance,
          'after', v_user.ledger_balance,
          'delta', v_user.ledger_balance - v_user.current_balance,
          'reason', v_reason,
          'source', 'confirmed transactions + completed fcx_transactions'
        ));
      END IF;

      FOR v_wallet IN
        SELECT currencies.currency,
          coalesce(w.balance, 0) AS current_balance,
          coalesce((SELECT sum(s.token_amount) FROM public.swap_requests s
            WHERE s.user_id = v_user.id AND upper(s.target_currency) = currencies.currency
              AND s.status IN ('approved', 'completed')), 0)
          - coalesce((SELECT sum(r.amount) FROM public.crypto_withdrawal_requests r
            WHERE r.user_id = v_user.id AND upper(r.currency) = currencies.currency
              AND r.status <> 'rejected'), 0) AS ledger_balance
        FROM (
          SELECT cw.currency FROM public.crypto_wallets cw WHERE cw.user_id = v_user.id
          UNION
          SELECT upper(s.target_currency) FROM public.swap_requests s WHERE s.user_id = v_user.id
          UNION
          SELECT upper(r.currency) FROM public.crypto_withdrawal_requests r WHERE r.user_id = v_user.id
        ) currencies
        LEFT JOIN public.crypto_wallets w
          ON w.user_id = v_user.id AND w.currency = currencies.currency
      LOOP
        IF abs(v_wallet.ledger_balance - v_wallet.current_balance) > 0.00000001 THEN
          INSERT INTO public.crypto_wallets(user_id, currency, balance)
          VALUES (v_user.id, v_wallet.currency, v_wallet.ledger_balance)
          ON CONFLICT (user_id, currency) DO UPDATE
          SET balance = EXCLUDED.balance, updated_at = now();
          v_crypto_updates := v_crypto_updates + 1;

          INSERT INTO public.wallet_audit_logs(user_id, action, details)
          VALUES (v_user.id, 'balance_reconciliation_crypto', jsonb_build_object(
            'currency', v_wallet.currency,
            'before', v_wallet.current_balance,
            'after', v_wallet.ledger_balance,
            'delta', v_wallet.ledger_balance - v_wallet.current_balance,
            'reason', v_reason,
            'source', 'approved swaps - non-rejected crypto withdrawals'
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
      'crypto', 'approved/completed swap token_amount minus non-rejected crypto withdrawal amounts; rejected withdrawals are refunded and excluded from net debits'
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_global_balances(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_global_balances(uuid, boolean, text) TO service_role;

NOTIFY pgrst, 'reload schema';

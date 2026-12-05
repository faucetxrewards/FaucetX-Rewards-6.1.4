-- Safe, service-role-only global reconciliation helpers.
-- These functions do not perform blind balance resets. They compute the exact
-- FCX delta and crypto wallet totals, and they only mutate the FCX profile
-- balance when an explicit apply flag is set by the service role.
-- Crypto wallet rows remain read-only in this migration because they represent
-- external wallet state and require a separate policy decision before any write.

CREATE OR REPLACE FUNCTION public.balance_reconciliation_report(p_user_id uuid DEFAULT NULL)
RETURNS TABLE (
  user_id uuid,
  profile_wallet_balance numeric,
  profile_earned_balance numeric,
  profile_promotional_balance numeric,
  ledger_confirmed_net numeric,
  wallet_delta numeric,
  crypto_wallet_total numeric,
  crypto_wallet_count integer,
  requires_review boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH user_totals AS (
    SELECT
      p.id AS user_id,
      COALESCE(p.wallet_balance, 0) AS profile_wallet_balance,
      COALESCE(p.earned_balance, 0) AS profile_earned_balance,
      COALESCE(p.promotional_balance, 0) AS profile_promotional_balance,
      COALESCE(SUM(t.amount) FILTER (
        WHERE t.ledger_status = 'confirmed'
      ), 0) AS ledger_confirmed_net,
      COALESCE(SUM(cw.balance) FILTER (
        WHERE cw.currency IN ('USDT', 'USDC', 'TON')
      ), 0) AS crypto_wallet_total,
      COUNT(DISTINCT cw.id)::int AS crypto_wallet_count
    FROM public.profiles AS p
    LEFT JOIN public.transactions AS t
      ON t.user_id = p.id
     AND t.ledger_status = 'confirmed'
    LEFT JOIN public.crypto_wallets AS cw
      ON cw.user_id = p.id
    WHERE p_user_id IS NULL OR p.id = p_user_id
    GROUP BY
      p.id,
      p.wallet_balance,
      p.earned_balance,
      p.promotional_balance
  )
  SELECT
    user_id,
    profile_wallet_balance,
    profile_earned_balance,
    profile_promotional_balance,
    ledger_confirmed_net,
    profile_wallet_balance - ledger_confirmed_net AS wallet_delta,
    crypto_wallet_total,
    crypto_wallet_count,
    (ABS(profile_wallet_balance - ledger_confirmed_net) > 0.0001 OR crypto_wallet_count > 0) AS requires_review
  FROM user_totals
  ORDER BY ABS(profile_wallet_balance - ledger_confirmed_net) DESC, user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.balance_reconciliation_report(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.balance_reconciliation_report(uuid) TO service_role;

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
  v_recon_count integer := 0;
  v_mismatch_count integer := 0;
  v_total_delta numeric := 0;
  v_updated_count integer := 0;
  v_crypto_total numeric := 0;
  v_crypto_rows integer := 0;
  v_reason text;
BEGIN
  v_role := current_setting('role', true);
  IF v_role IS NULL OR v_role <> 'service_role' THEN
    RAISE EXCEPTION 'This reconciliation endpoint is restricted to service_role';
  END IF;

  v_reason := trim(COALESCE(p_reason, ''));
  IF p_apply AND v_reason = '' THEN
    RAISE EXCEPTION 'A reason is required before applying any reconciliation update';
  END IF;

  WITH user_totals AS (
    SELECT
      p.id AS user_id,
      COALESCE(p.wallet_balance, 0) AS profile_wallet_balance,
      COALESCE(SUM(t.amount) FILTER (WHERE t.ledger_status = 'confirmed'), 0) AS ledger_confirmed_net,
      COALESCE(SUM(cw.balance) FILTER (WHERE cw.currency IN ('USDT', 'USDC', 'TON')), 0) AS crypto_wallet_total,
      COUNT(DISTINCT cw.id)::int AS crypto_wallet_count
    FROM public.profiles AS p
    LEFT JOIN public.transactions AS t
      ON t.user_id = p.id
     AND t.ledger_status = 'confirmed'
    LEFT JOIN public.crypto_wallets AS cw
      ON cw.user_id = p.id
    WHERE p_user_id IS NULL OR p.id = p_user_id
    GROUP BY p.id, p.wallet_balance
  )
  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE ABS(profile_wallet_balance - ledger_confirmed_net) > 0.0001),
    COALESCE(SUM(profile_wallet_balance - ledger_confirmed_net), 0),
    COALESCE(SUM(crypto_wallet_total), 0),
    COALESCE(SUM(crypto_wallet_count), 0)
  INTO
    v_recon_count,
    v_mismatch_count,
    v_total_delta,
    v_crypto_total,
    v_crypto_rows
  FROM (
    SELECT
      profile_wallet_balance,
      ledger_confirmed_net,
      crypto_wallet_total,
      crypto_wallet_count
    FROM (
      SELECT
        p.id AS user_id,
        COALESCE(p.wallet_balance, 0) AS profile_wallet_balance,
        COALESCE(SUM(t.amount) FILTER (WHERE t.ledger_status = 'confirmed'), 0) AS ledger_confirmed_net,
        COALESCE(SUM(cw.balance) FILTER (WHERE cw.currency IN ('USDT', 'USDC', 'TON')), 0) AS crypto_wallet_total,
        COUNT(DISTINCT cw.id)::int AS crypto_wallet_count
      FROM public.profiles AS p
      LEFT JOIN public.transactions AS t
        ON t.user_id = p.id
       AND t.ledger_status = 'confirmed'
      LEFT JOIN public.crypto_wallets AS cw
        ON cw.user_id = p.id
      WHERE p_user_id IS NULL OR p.id = p_user_id
      GROUP BY p.id, p.wallet_balance
    ) AS scoped
  ) AS scoped_agg;

  IF p_apply THEN
    WITH expected AS (
      SELECT
        p.id AS user_id,
        COALESCE(SUM(t.amount) FILTER (WHERE t.ledger_status = 'confirmed'), 0) AS expected_wallet_balance
      FROM public.profiles AS p
      LEFT JOIN public.transactions AS t
        ON t.user_id = p.id
       AND t.ledger_status = 'confirmed'
      WHERE p_user_id IS NULL OR p.id = p_user_id
      GROUP BY p.id
    )
    UPDATE public.profiles AS p
    SET wallet_balance = e.expected_wallet_balance,
        updated_at = now()
    FROM expected AS e
    WHERE p.id = e.user_id
      AND ABS(COALESCE(p.wallet_balance, 0) - e.expected_wallet_balance) > 0.0001;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'dry_run', NOT p_apply,
    'apply', p_apply,
    'reason', v_reason,
    'users_analyzed', v_recon_count,
    'fcx_mismatches', v_mismatch_count,
    'fcx_total_delta', v_total_delta,
    'crypto_wallet_total', v_crypto_total,
    'crypto_wallet_rows', v_crypto_rows,
    'profiles_updated', v_updated_count,
    'warning', 'FCX profile balances are rewritten only when p_apply = true. Crypto wallet rows are reported but left untouched because they represent external wallet state and require an explicit policy before mutation.'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_global_balances(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_global_balances(uuid, boolean, text) TO service_role;

CREATE OR REPLACE FUNCTION public.get_mining_boost_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_max_ads integer;
  v_completed_ads integer := 0;
  v_session public.mining_sessions%ROWTYPE;
  v_last_boost_at timestamptz;
  v_started_today boolean := false;
  v_boosted_today boolean := false;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RETURN jsonb_build_object('completed', false, 'error', 'Unauthorized request');
  END IF;

  SELECT COALESCE(max_ads_per_session, 0)
  INTO v_max_ads
  FROM public.platform_settings
  WHERE id = 1;

  SELECT *
  INTO v_session
  FROM public.mining_sessions
  WHERE user_id = p_user_id
  ORDER BY started_at DESC
  LIMIT 1;

  IF FOUND THEN
    v_started_today := v_session.started_at >= date_trunc('day', now());

    SELECT
      GREATEST(
        COALESCE(v_session.ads_watched, 0),
        (count(*) FILTER (WHERE rewarded))::integer
      ),
      max(verified_at) FILTER (WHERE rewarded)
    INTO v_completed_ads, v_last_boost_at
    FROM public.ad_views
    WHERE mining_session_id = v_session.id;

    v_boosted_today := v_last_boost_at >= date_trunc('day', now());
  END IF;

  RETURN jsonb_build_object(
    'completed',
      COALESCE(v_max_ads, 0) = 0
      OR (
        COALESCE(v_completed_ads, 0) >= COALESCE(v_max_ads, 0)
        AND (v_started_today OR v_boosted_today)
      ),
    'requiredAds', COALESCE(v_max_ads, 0),
    'completedAds', COALESCE(v_completed_ads, 0),
    'sessionId', v_session.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_mining_boost_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mining_boost_status(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_withdrawal(
  p_user_id uuid,
  p_currency text,
  p_network text,
  p_amount numeric,
  p_address text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_eligibility jsonb;
  v_mining_status jsonb;
  v_balance numeric;
  v_currency text := upper(trim(p_currency));
  v_next_withdrawal_at timestamptz;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RETURN json_build_object('success', false, 'error', 'Unauthorized withdrawal request');
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal amount must be greater than zero');
  END IF;
  IF v_currency NOT IN ('USDT', 'USDC', 'TON') THEN
    RETURN json_build_object('success', false, 'error', 'Only USDT, USDC, and TON can be withdrawn. FCX must be swapped first');
  END IF;
  IF nullif(btrim(p_network), '') IS NULL OR nullif(btrim(p_address), '') IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Network and wallet address are required');
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Profile not found');
  END IF;

  v_mining_status := public.get_mining_boost_status(p_user_id);
  IF COALESCE((v_mining_status->>'completed')::boolean, false) = false THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Complete today''s mining ad boost session before withdrawing',
      'miningBoost', v_mining_status
    );
  END IF;

  v_eligibility := public.get_withdrawal_eligibility(p_user_id, v_currency, p_amount);
  IF COALESCE((v_eligibility->>'allowed')::boolean, false) = false THEN
    RETURN json_build_object(
      'success', false,
      'error', COALESCE(v_eligibility->>'reason', 'Withdrawal is not available'),
      'eligibility', v_eligibility
    );
  END IF;

  SELECT balance INTO v_balance
  FROM public.crypto_wallets
  WHERE user_id = p_user_id AND currency = v_currency
  FOR UPDATE;
  IF v_balance IS NULL OR v_balance < p_amount THEN
    RETURN json_build_object('success', false, 'error', 'Insufficient ' || v_currency || ' balance');
  END IF;

  UPDATE public.crypto_wallets
  SET balance = balance - p_amount, updated_at = now()
  WHERE user_id = p_user_id AND currency = v_currency;

  INSERT INTO public.crypto_withdrawal_requests (
    user_id, currency, network, amount, wallet_address, status
  ) VALUES (
    p_user_id, v_currency, btrim(p_network), p_amount, btrim(p_address), 'pending'
  );

  v_next_withdrawal_at := now() + interval '24 hours';
  UPDATE public.profiles
  SET next_withdrawal_available_at = v_next_withdrawal_at,
      updated_at = now()
  WHERE id = p_user_id;

  RETURN json_build_object(
    'success', true,
    'nextWithdrawalAt', v_next_withdrawal_at,
    'eligibility', jsonb_set(v_eligibility, '{nextWithdrawalAt}', to_jsonb(v_next_withdrawal_at))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_withdrawal(uuid, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_withdrawal(uuid, text, text, numeric, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

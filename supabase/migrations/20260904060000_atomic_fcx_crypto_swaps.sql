ALTER TABLE public.swap_requests
  ADD COLUMN IF NOT EXISTS target_price_usd numeric(24, 12) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS token_amount numeric(24, 12);

UPDATE public.swap_requests
SET token_amount = estimated_usd / NULLIF(target_price_usd, 0)
WHERE token_amount IS NULL;

ALTER TABLE public.swap_requests
  ALTER COLUMN token_amount SET NOT NULL;

CREATE OR REPLACE FUNCTION public.execute_fcx_crypto_swap(
  p_user_id uuid,
  p_fcx_amount numeric,
  p_target_currency text,
  p_target_price_usd numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings record;
  v_balance numeric;
  v_daily_total numeric;
  v_currency text := lower(trim(p_target_currency));
  v_fee numeric;
  v_amount_after_fee numeric;
  v_estimated_usd numeric;
  v_token_amount numeric;
  v_new_balance numeric;
  v_swap_id uuid;
BEGIN
  IF p_fcx_amount IS NULL OR p_fcx_amount <= 0 THEN
    RAISE EXCEPTION 'Invalid FCX amount';
  END IF;
  IF v_currency NOT IN ('usdt', 'usdc', 'ton') THEN
    RAISE EXCEPTION 'Target currency must be USDT, USDC, or TON';
  END IF;
  IF p_target_price_usd IS NULL OR p_target_price_usd <= 0 THEN
    RAISE EXCEPTION 'Live target price is unavailable';
  END IF;

  SELECT exchange_rate_fcx_usd, min_swap_fcx, max_daily_swap_fcx, swap_fee_percent
  INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Platform settings not found';
  END IF;
  IF p_fcx_amount < COALESCE(v_settings.min_swap_fcx, 100) THEN
    RAISE EXCEPTION 'Minimum swap is % FCX', COALESCE(v_settings.min_swap_fcx, 100);
  END IF;

  SELECT wallet_balance
  INTO v_balance
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;
  IF v_balance < p_fcx_amount THEN
    RAISE EXCEPTION 'Insufficient FCX balance';
  END IF;

  SELECT COALESCE(sum(fcx_amount), 0)
  INTO v_daily_total
  FROM public.swap_requests
  WHERE user_id = p_user_id
    AND status = 'approved'
    AND created_at >= date_trunc('day', now());

  IF v_daily_total + p_fcx_amount > COALESCE(v_settings.max_daily_swap_fcx, 10000) THEN
    RAISE EXCEPTION 'Daily swap limit is % FCX', COALESCE(v_settings.max_daily_swap_fcx, 10000);
  END IF;

  v_fee := p_fcx_amount * (COALESCE(v_settings.swap_fee_percent, 5) / 100);
  v_amount_after_fee := p_fcx_amount - v_fee;
  v_estimated_usd := v_amount_after_fee * COALESCE(v_settings.exchange_rate_fcx_usd, 0.001);
  v_token_amount := v_estimated_usd / p_target_price_usd;
  v_new_balance := v_balance - p_fcx_amount;

  UPDATE public.profiles
  SET wallet_balance = v_new_balance, updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.crypto_wallets (user_id, currency, balance)
  VALUES (p_user_id, upper(v_currency), v_token_amount)
  ON CONFLICT (user_id, currency) DO UPDATE
  SET balance = COALESCE(public.crypto_wallets.balance, 0) + EXCLUDED.balance,
      updated_at = now();

  INSERT INTO public.swap_requests (
    user_id, fcx_amount, fee, amount_after_fee, exchange_rate,
    estimated_usd, target_currency, target_price_usd, token_amount,
    status, processed_by, processed_at
  )
  VALUES (
    p_user_id, p_fcx_amount, v_fee, v_amount_after_fee,
    COALESCE(v_settings.exchange_rate_fcx_usd, 0.001),
    v_estimated_usd, v_currency, p_target_price_usd, v_token_amount,
    'approved', p_user_id, now()
  )
  RETURNING id INTO v_swap_id;

  INSERT INTO public.fcx_transactions (
    user_id, type, amount, balance_after, description, reference_id, status
  )
  VALUES (
    p_user_id, 'swap_out', -p_fcx_amount, v_new_balance,
    'Swap ' || p_fcx_amount || ' FCX → ' || upper(v_currency),
    v_swap_id::text, 'completed'
  );

  INSERT INTO public.wallet_audit_logs (user_id, action, details)
  VALUES (
    p_user_id,
    'swap_approved',
    jsonb_build_object(
      'swap_id', v_swap_id,
      'fcx_amount', p_fcx_amount,
      'estimated_usd', v_estimated_usd,
      'token_amount', v_token_amount,
      'target', v_currency,
      'target_price_usd', p_target_price_usd
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'swap', jsonb_build_object(
      'id', v_swap_id,
      'fcx_amount', p_fcx_amount,
      'fee', v_fee,
      'amount_after_fee', v_amount_after_fee,
      'exchange_rate', COALESCE(v_settings.exchange_rate_fcx_usd, 0.001),
      'estimated_usd', v_estimated_usd,
      'target_currency', v_currency,
      'target_price_usd', p_target_price_usd,
      'token_amount', v_token_amount,
      'status', 'approved'
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.execute_fcx_crypto_swap(uuid, numeric, text, numeric)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_fcx_crypto_swap(uuid, numeric, text, numeric)
TO service_role;

NOTIFY pgrst, 'reload schema';
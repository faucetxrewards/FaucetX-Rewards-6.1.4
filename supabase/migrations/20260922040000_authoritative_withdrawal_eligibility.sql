-- Authoritative progressive withdrawal eligibility.
-- Additive only: no balances, users, or financial history are rewritten.

CREATE TABLE IF NOT EXISTS public.withdrawal_success_events (
  source text NOT NULL CHECK (source IN ('fcx', 'crypto', 'manual')),
  withdrawal_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  amount numeric(24, 8) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, withdrawal_id)
);

CREATE INDEX IF NOT EXISTS idx_withdrawal_success_events_user
  ON public.withdrawal_success_events(user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.get_withdrawal_eligibility(
  p_user_id uuid,
  p_currency text DEFAULT NULL,
  p_amount numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_level public.user_withdrawal_levels%ROWTYPE;
  v_current_settings public.withdrawal_level_settings%ROWTYPE;
  v_next_settings public.withdrawal_level_settings%ROWTYPE;
  v_active_referrals integer := 0;
  v_available numeric := 0;
  v_currency text := upper(nullif(trim(p_currency), ''));
  v_current_level integer := 0;
  v_minimum numeric;
  v_cooldown boolean := false;
  v_allowed boolean := true;
  v_reason text := NULL;
BEGIN
  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'User not found',
      'level', 0,
      'minimumWithdrawal', 0,
      'successfulWithdrawalsAtLevel', 0,
      'withdrawalsRequiredAtLevel', 0,
      'activeReferrals', 0,
      'activeReferralsRequiredForNextLevel', 0,
      'nextLevel', NULL,
      'cooldownActive', false,
      'nextWithdrawalAt', NULL,
      'earnedBalance', 0,
      'availableToWithdraw', 0
    );
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);
  PERFORM public.complete_level_upgrade_if_ready(p_user_id);

  SELECT * INTO v_level
  FROM public.user_withdrawal_levels
  WHERE user_id = p_user_id;

  v_current_level := COALESCE(v_level.current_level, 0);

  SELECT * INTO v_current_settings
  FROM public.withdrawal_level_settings
  WHERE level = v_current_level
  LIMIT 1;

  SELECT * INTO v_next_settings
  FROM public.withdrawal_level_settings
  WHERE level = v_current_level + 1
  LIMIT 1;

  SELECT count(*) INTO v_active_referrals
  FROM public.referral_relationships
  WHERE referrer_user_id = p_user_id
    AND status = 'ACTIVE';

  IF v_currency IS NOT NULL THEN
    IF v_currency NOT IN ('USDT', 'USDC', 'TON') THEN
      v_allowed := false;
      v_reason := 'Only USDT, USDC, and TON can be withdrawn';
    ELSE
      SELECT COALESCE(balance, 0) INTO v_available
      FROM public.crypto_wallets
      WHERE user_id = p_user_id AND currency = v_currency;
    END IF;
  END IF;

  v_minimum := COALESCE(v_current_settings.minimum_withdrawal, 0.05);
  v_cooldown := v_profile.next_withdrawal_available_at IS NOT NULL
    AND now() < v_profile.next_withdrawal_available_at;

  IF v_allowed AND COALESCE(v_profile.is_banned, false) THEN
    v_allowed := false;
    v_reason := 'Account is banned';
  ELSIF v_allowed AND v_cooldown THEN
    v_allowed := false;
    v_reason := 'Withdrawal cooldown active';
  ELSIF v_allowed
    AND COALESCE(v_level.upgrade_required, false)
    AND v_current_level < 5 THEN
    v_allowed := false;
    v_reason := format(
      'Complete %s more active referral(s) to unlock Level %s',
      GREATEST(0, COALESCE(v_next_settings.required_active_referrals, 0) - v_active_referrals),
      v_current_level + 1
    );
  ELSIF v_allowed AND p_amount IS NOT NULL AND p_amount < v_minimum THEN
    v_allowed := false;
    v_reason := format('Minimum withdrawal for Lv.%s is $%s', v_current_level, to_char(v_minimum, 'FM999999990.00'));
  ELSIF v_allowed AND p_amount IS NOT NULL AND v_currency IS NOT NULL AND v_available < p_amount THEN
    v_allowed := false;
    v_reason := format('Insufficient %s balance', v_currency);
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'reason', v_reason,
    'level', v_current_level,
    'minimumWithdrawal', v_minimum,
    'successfulWithdrawalsAtLevel', COALESCE(v_level.successful_withdrawals_at_level, 0),
    'withdrawalsRequiredAtLevel', COALESCE(v_current_settings.withdrawals_before_upgrade, 5),
    'activeReferrals', v_active_referrals,
    'activeReferralsRequiredForNextLevel', CASE WHEN v_current_level < 5 THEN COALESCE(v_next_settings.required_active_referrals, 0) ELSE 0 END,
    'nextLevel', CASE WHEN v_current_level < 5 THEN v_current_level + 1 ELSE NULL END,
    'cooldownActive', v_cooldown,
    'nextWithdrawalAt', v_profile.next_withdrawal_available_at,
    'earnedBalance', COALESCE(v_profile.earned_balance, 0),
    'availableToWithdraw', v_available
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_successful_withdrawal_once(
  p_user_id uuid,
  p_amount numeric,
  p_status text,
  p_source text,
  p_withdrawal_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_level public.user_withdrawal_levels%ROWTYPE;
  v_settings public.withdrawal_level_settings%ROWTYPE;
  v_new_count integer;
BEGIN
  IF p_status NOT IN ('approved', 'paid', 'completed', 'success') THEN
    RETURN jsonb_build_object('success', false, 'counted', false, 'reason', 'Non-final status');
  END IF;

  INSERT INTO public.withdrawal_success_events(source, withdrawal_id, user_id, amount)
  VALUES (p_source, p_withdrawal_id, p_user_id, p_amount)
  ON CONFLICT (source, withdrawal_id) DO NOTHING;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'counted', false, 'reason', 'Already counted');
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);
  SELECT * INTO v_level
  FROM public.user_withdrawal_levels
  WHERE user_id = p_user_id
  FOR UPDATE;

  SELECT * INTO v_settings
  FROM public.withdrawal_level_settings
  WHERE level = COALESCE(v_level.current_level, 0)
  LIMIT 1;

  v_new_count := COALESCE(v_level.successful_withdrawals_at_level, 0) + 1;

  UPDATE public.user_withdrawal_levels
  SET successful_withdrawals_at_level = v_new_count,
      upgrade_required = CASE
        WHEN current_level < 5 AND v_new_count >= COALESCE(v_settings.withdrawals_before_upgrade, 5)
        THEN true
        ELSE upgrade_required
      END,
      updated_at = now()
  WHERE user_id = p_user_id;

  UPDATE public.profiles
  SET last_successful_withdrawal_at = now(),
      next_withdrawal_available_at = now() + interval '24 hours',
      successful_withdrawals_total = COALESCE(successful_withdrawals_total, 0) + 1,
      withdrawal_level_updated_at = now()
  WHERE id = p_user_id;

  PERFORM public.complete_level_upgrade_if_ready(p_user_id);

  RETURN jsonb_build_object('success', true, 'counted', true, 'successfulWithdrawalsAtLevel', v_new_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_successful_fcx_withdrawal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('approved', 'paid', 'completed')
     AND OLD.status IS DISTINCT FROM NEW.status
     AND NEW.processed_by IS NOT NULL THEN
    PERFORM public.record_successful_withdrawal_once(
      NEW.user_id, NEW.amount_fcx, NEW.status, 'fcx', NEW.id
    );
  END IF;
  RETURN NEW;
END;
$$;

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
  v_balance numeric;
  v_currency text := upper(trim(p_currency));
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

  INSERT INTO public.crypto_withdrawal_requests(user_id, currency, network, amount, wallet_address, status)
  VALUES (p_user_id, v_currency, btrim(p_network), p_amount, btrim(p_address), 'pending');

  RETURN json_build_object('success', true, 'eligibility', v_eligibility);
END;
$function$;

-- FCX is not a withdrawal coin. Keep the legacy RPC name available for old
-- clients, but make it fail closed instead of creating a direct-FCX payout.
CREATE OR REPLACE FUNCTION public.request_withdrawal(
  p_amount_fcx numeric,
  p_currency text,
  p_wallet_address text
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'success', false,
    'error', 'FCX cannot be withdrawn directly. Swap earned FCX into USDT, USDC, or TON first.'
  );
$$;

REVOKE ALL ON FUNCTION public.request_withdrawal(numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_withdrawal(numeric, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.process_crypto_withdrawal(
  p_request_id uuid,
  p_status text,
  p_admin_id uuid,
  p_tx_hash text DEFAULT NULL,
  p_admin_note text DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_request public.crypto_withdrawal_requests%ROWTYPE;
  v_new_balance numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id) THEN
    RETURN json_build_object('success', false, 'error_code', 'unauthorized', 'error', 'Admin access required');
  END IF;
  IF p_status NOT IN ('completed', 'rejected') THEN
    RETURN json_build_object('success', false, 'error_code', 'invalid_status', 'error', 'Status must be completed or rejected');
  END IF;

  SELECT * INTO v_request FROM public.crypto_withdrawal_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error_code', 'not_found', 'error', 'Crypto withdrawal not found');
  END IF;
  IF v_request.status <> 'pending' THEN
    RETURN json_build_object('success', false, 'error_code', 'already_processed', 'error', 'Withdrawal was already processed', 'status', v_request.status);
  END IF;

  IF p_status = 'rejected' THEN
    UPDATE public.crypto_wallets
    SET balance = balance + v_request.amount, updated_at = now()
    WHERE user_id = v_request.user_id AND currency = v_request.currency
    RETURNING balance INTO v_new_balance;
    IF NOT FOUND THEN
      RETURN json_build_object('success', false, 'error_code', 'wallet_not_found', 'error', 'Crypto wallet could not be restored');
    END IF;
  END IF;

  UPDATE public.crypto_withdrawal_requests
  SET status = p_status,
      tx_hash = CASE WHEN p_status = 'completed' THEN nullif(btrim(p_tx_hash), '') ELSE NULL END,
      admin_note = nullif(btrim(p_admin_note), ''),
      processed_by = p_admin_id,
      processed_at = now()
  WHERE id = p_request_id;

  IF p_status = 'completed' THEN
    PERFORM public.record_successful_withdrawal_once(
      v_request.user_id, v_request.amount, 'completed', 'crypto', v_request.id
    );
  END IF;

  INSERT INTO public.wallet_audit_logs(user_id, action, details)
  VALUES (
    v_request.user_id,
    CASE WHEN p_status = 'rejected' THEN 'crypto_withdrawal_rejected' ELSE 'crypto_withdrawal_completed' END,
    jsonb_build_object('withdrawal_id', v_request.id, 'currency', v_request.currency, 'amount', v_request.amount, 'network', v_request.network, 'admin_id', p_admin_id, 'refunded_balance', CASE WHEN p_status = 'rejected' THEN v_new_balance ELSE NULL END)
  );

  RETURN json_build_object('success', true, 'status', p_status, 'withdrawal_id', p_request_id);
END;
$function$;

-- Ensure FCX conversion also consumes only earned balance. Existing values are
-- unchanged; this affects only future swaps.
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
  IF p_fcx_amount IS NULL OR p_fcx_amount <= 0 THEN RAISE EXCEPTION 'Invalid FCX amount'; END IF;
  IF v_currency NOT IN ('usdt', 'usdc', 'ton') THEN RAISE EXCEPTION 'Target currency must be USDT, USDC, or TON'; END IF;
  IF p_target_price_usd IS NULL OR p_target_price_usd <= 0 THEN RAISE EXCEPTION 'Live target price is unavailable'; END IF;

  SELECT exchange_rate_fcx_usd, min_swap_fcx, max_daily_swap_fcx, swap_fee_percent INTO v_settings
  FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Platform settings not found'; END IF;
  IF p_fcx_amount < COALESCE(v_settings.min_swap_fcx, 100) THEN RAISE EXCEPTION 'Minimum swap is % FCX', COALESCE(v_settings.min_swap_fcx, 100); END IF;

  SELECT earned_balance INTO v_balance FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile not found'; END IF;
  IF v_balance < p_fcx_amount THEN RAISE EXCEPTION 'Insufficient Earned Balance'; END IF;

  SELECT COALESCE(sum(fcx_amount), 0) INTO v_daily_total
  FROM public.swap_requests WHERE user_id = p_user_id AND status = 'approved' AND created_at >= date_trunc('day', now());
  IF v_daily_total + p_fcx_amount > COALESCE(v_settings.max_daily_swap_fcx, 10000) THEN RAISE EXCEPTION 'Daily swap limit is % FCX', COALESCE(v_settings.max_daily_swap_fcx, 10000); END IF;

  v_fee := p_fcx_amount * (COALESCE(v_settings.swap_fee_percent, 5) / 100);
  v_amount_after_fee := p_fcx_amount - v_fee;
  v_estimated_usd := v_amount_after_fee * COALESCE(v_settings.exchange_rate_fcx_usd, 0.001);
  v_token_amount := v_estimated_usd / p_target_price_usd;
  v_new_balance := v_balance - p_fcx_amount;

  UPDATE public.profiles SET earned_balance = v_new_balance, updated_at = now() WHERE id = p_user_id;
  INSERT INTO public.crypto_wallets(user_id, currency, balance) VALUES (p_user_id, upper(v_currency), v_token_amount)
  ON CONFLICT (user_id, currency) DO UPDATE SET balance = COALESCE(public.crypto_wallets.balance, 0) + EXCLUDED.balance, updated_at = now();
  INSERT INTO public.swap_requests(user_id, fcx_amount, fee, amount_after_fee, exchange_rate, estimated_usd, target_currency, target_price_usd, token_amount, status, processed_by, processed_at)
  VALUES (p_user_id, p_fcx_amount, v_fee, v_amount_after_fee, COALESCE(v_settings.exchange_rate_fcx_usd, 0.001), v_estimated_usd, v_currency, p_target_price_usd, v_token_amount, 'approved', p_user_id, now()) RETURNING id INTO v_swap_id;
  INSERT INTO public.fcx_transactions(user_id, type, amount, balance_after, description, reference_id, status)
  VALUES (p_user_id, 'swap_out', -p_fcx_amount, v_new_balance, 'Swap ' || p_fcx_amount || ' FCX → ' || upper(v_currency), v_swap_id::text, 'completed');
  INSERT INTO public.wallet_audit_logs(user_id, action, details)
  VALUES (p_user_id, 'swap_approved', jsonb_build_object('swap_id', v_swap_id, 'fcx_amount', p_fcx_amount, 'estimated_usd', v_estimated_usd, 'token_amount', v_token_amount, 'target', v_currency, 'target_price_usd', p_target_price_usd, 'balance_type', 'earned'));

  RETURN jsonb_build_object('success', true, 'swap', jsonb_build_object('id', v_swap_id, 'fcx_amount', p_fcx_amount, 'fee', v_fee, 'amount_after_fee', v_amount_after_fee, 'exchange_rate', COALESCE(v_settings.exchange_rate_fcx_usd, 0.001), 'estimated_usd', v_estimated_usd, 'target_currency', v_currency, 'target_price_usd', p_target_price_usd, 'token_amount', v_token_amount, 'status', 'approved'));
END;
$$;

REVOKE ALL ON FUNCTION public.get_withdrawal_eligibility(uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_withdrawal_eligibility(uuid, text, numeric) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';

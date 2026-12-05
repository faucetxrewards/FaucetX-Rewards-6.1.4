-- Add per-level maximum withdrawal limits without changing existing balances or history.
-- Production default: each level's maximum equals its configured minimum.

ALTER TABLE public.withdrawal_level_settings
  ADD COLUMN IF NOT EXISTS maximum_withdrawal numeric(20,4);

UPDATE public.withdrawal_level_settings
SET maximum_withdrawal = minimum_withdrawal
WHERE maximum_withdrawal IS NULL;

ALTER TABLE public.withdrawal_level_settings
  ALTER COLUMN maximum_withdrawal SET NOT NULL;

ALTER TABLE public.withdrawal_level_settings
  DROP CONSTRAINT IF EXISTS withdrawal_level_settings_maximum_check;

ALTER TABLE public.withdrawal_level_settings
  ADD CONSTRAINT withdrawal_level_settings_maximum_check
  CHECK (maximum_withdrawal >= minimum_withdrawal);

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
  v_maximum numeric;
  v_cooldown boolean := false;
  v_allowed boolean := true;
  v_reason text := NULL;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'allowed', false, 'reason', 'User not found', 'level', 0,
      'minimumWithdrawal', 0, 'maximumWithdrawal', 0,
      'successfulWithdrawalsAtLevel', 0, 'withdrawalsRequiredAtLevel', 0,
      'activeReferrals', 0, 'activeReferralsRequiredForNextLevel', 0,
      'nextLevel', NULL, 'cooldownActive', false, 'nextWithdrawalAt', NULL,
      'earnedBalance', 0, 'availableToWithdraw', 0
    );
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);
  PERFORM public.complete_level_upgrade_if_ready(p_user_id);

  SELECT * INTO v_level FROM public.user_withdrawal_levels WHERE user_id = p_user_id;
  v_current_level := COALESCE(v_level.current_level, 0);

  SELECT * INTO v_current_settings FROM public.withdrawal_level_settings WHERE level = v_current_level LIMIT 1;
  SELECT * INTO v_next_settings FROM public.withdrawal_level_settings WHERE level = v_current_level + 1 LIMIT 1;

  SELECT count(*) INTO v_active_referrals
  FROM public.referral_relationships
  WHERE referrer_user_id = p_user_id AND status = 'ACTIVE';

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
  v_maximum := COALESCE(v_current_settings.maximum_withdrawal, v_minimum);
  v_cooldown := v_profile.next_withdrawal_available_at IS NOT NULL
    AND now() < v_profile.next_withdrawal_available_at;

  IF v_allowed AND COALESCE(v_profile.is_banned, false) THEN
    v_allowed := false; v_reason := 'Account is banned';
  ELSIF v_allowed AND v_cooldown THEN
    v_allowed := false; v_reason := 'Withdrawal cooldown active';
  ELSIF v_allowed AND COALESCE(v_level.upgrade_required, false) AND v_current_level < 5 THEN
    v_allowed := false;
    v_reason := format('Complete %s more active referral(s) to unlock Level %s', GREATEST(0, COALESCE(v_next_settings.required_active_referrals, 0) - v_active_referrals), v_current_level + 1);
  ELSIF v_allowed AND p_amount IS NOT NULL AND p_amount < v_minimum THEN
    v_allowed := false;
    v_reason := format('Minimum withdrawal for Lv.%s is $%s', v_current_level, to_char(v_minimum, 'FM999999990.00'));
  ELSIF v_allowed AND p_amount IS NOT NULL AND p_amount > v_maximum THEN
    v_allowed := false;
    v_reason := format('Maximum withdrawal for Lv.%s is $%s', v_current_level, to_char(v_maximum, 'FM999999990.00'));
  ELSIF v_allowed AND p_amount IS NOT NULL AND v_currency IS NOT NULL AND v_available < p_amount THEN
    v_allowed := false;
    v_reason := format('Insufficient %s balance', v_currency);
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'reason', v_reason,
    'level', v_current_level,
    'minimumWithdrawal', v_minimum,
    'maximumWithdrawal', v_maximum,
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
    RETURN json_build_object('success', false, 'error', COALESCE(v_eligibility->>'reason', 'Withdrawal is not available'), 'eligibility', v_eligibility);
  END IF;

  SELECT balance INTO v_balance
  FROM public.crypto_wallets
  WHERE user_id = p_user_id AND currency = v_currency
  FOR UPDATE;
  IF v_balance IS NULL OR v_balance < p_amount THEN
    RETURN json_build_object('success', false, 'error', 'Insufficient ' || v_currency || ' balance');
  END IF;

  UPDATE public.crypto_wallets SET balance = balance - p_amount, updated_at = now()
  WHERE user_id = p_user_id AND currency = v_currency;
  INSERT INTO public.crypto_withdrawal_requests(user_id, currency, network, amount, wallet_address, status)
  VALUES (p_user_id, v_currency, btrim(p_network), p_amount, btrim(p_address), 'pending');

  RETURN json_build_object('success', true, 'eligibility', v_eligibility);
END;
$function$;

REVOKE ALL ON FUNCTION public.get_withdrawal_eligibility(uuid, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_withdrawal_eligibility(uuid, text, numeric) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.submit_withdrawal(uuid, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_withdrawal(uuid, text, text, numeric, text) TO authenticated;
NOTIFY pgrst, 'reload schema';

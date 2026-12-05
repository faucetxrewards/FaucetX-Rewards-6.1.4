-- Configure the successful-withdrawal cooldown as exactly 24 hours.
-- Additive and non-destructive: no balances or withdrawal records are changed.

ALTER TABLE public.withdrawal_level_settings
  ADD COLUMN IF NOT EXISTS cooldown_hours numeric(6,2) NOT NULL DEFAULT 24;

ALTER TABLE public.withdrawal_level_settings
  DROP CONSTRAINT IF EXISTS withdrawal_level_settings_cooldown_hours_check;

ALTER TABLE public.withdrawal_level_settings
  ADD CONSTRAINT withdrawal_level_settings_cooldown_hours_check
  CHECK (cooldown_hours > 0);

UPDATE public.withdrawal_level_settings
SET cooldown_hours = 24
WHERE cooldown_hours IS NULL OR cooldown_hours <= 0;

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
    RETURN jsonb_build_object('allowed', false, 'reason', 'User not found', 'level', 0, 'minimumWithdrawal', 0, 'maximumWithdrawal', 0, 'cooldownHours', 24, 'successfulWithdrawalsAtLevel', 0, 'withdrawalsRequiredAtLevel', 0, 'activeReferrals', 0, 'activeReferralsRequiredForNextLevel', 0, 'nextLevel', NULL, 'cooldownActive', false, 'nextWithdrawalAt', NULL, 'earnedBalance', 0, 'availableToWithdraw', 0);
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);
  PERFORM public.complete_level_upgrade_if_ready(p_user_id);
  SELECT * INTO v_level FROM public.user_withdrawal_levels WHERE user_id = p_user_id;
  v_current_level := COALESCE(v_level.current_level, 0);
  SELECT * INTO v_current_settings FROM public.withdrawal_level_settings WHERE level = v_current_level LIMIT 1;
  SELECT * INTO v_next_settings FROM public.withdrawal_level_settings WHERE level = v_current_level + 1 LIMIT 1;
  SELECT count(*) INTO v_active_referrals FROM public.referral_relationships WHERE referrer_user_id = p_user_id AND status = 'ACTIVE';

  IF v_currency IS NOT NULL THEN
    IF v_currency NOT IN ('USDT', 'USDC', 'TON') THEN
      v_allowed := false; v_reason := 'Only USDT, USDC, and TON can be withdrawn';
    ELSE
      SELECT COALESCE(balance, 0) INTO v_available FROM public.crypto_wallets WHERE user_id = p_user_id AND currency = v_currency;
    END IF;
  END IF;

  v_minimum := COALESCE(v_current_settings.minimum_withdrawal, 0.05);
  v_maximum := COALESCE(v_current_settings.maximum_withdrawal, v_minimum);
  v_cooldown := v_profile.next_withdrawal_available_at IS NOT NULL AND now() < v_profile.next_withdrawal_available_at;

  IF v_allowed AND COALESCE(v_profile.is_banned, false) THEN
    v_allowed := false; v_reason := 'Account is banned';
  ELSIF v_allowed AND v_cooldown THEN
    v_allowed := false; v_reason := 'Withdrawal cooldown active';
  ELSIF v_allowed AND COALESCE(v_level.upgrade_required, false) AND v_current_level < 5 THEN
    v_allowed := false; v_reason := format('Complete %s more active referral(s) to unlock Level %s', GREATEST(0, COALESCE(v_next_settings.required_active_referrals, 0) - v_active_referrals), v_current_level + 1);
  ELSIF v_allowed AND p_amount IS NOT NULL AND p_amount < v_minimum THEN
    v_allowed := false; v_reason := format('Minimum withdrawal for Lv.%s is $%s', v_current_level, to_char(v_minimum, 'FM999999990.00'));
  ELSIF v_allowed AND p_amount IS NOT NULL AND p_amount > v_maximum THEN
    v_allowed := false; v_reason := format('Maximum withdrawal for Lv.%s is $%s', v_current_level, to_char(v_maximum, 'FM999999990.00'));
  ELSIF v_allowed AND p_amount IS NOT NULL AND v_currency IS NOT NULL AND v_available < p_amount THEN
    v_allowed := false; v_reason := format('Insufficient %s balance', v_currency);
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'reason', v_reason,
    'level', v_current_level,
    'minimumWithdrawal', v_minimum,
    'maximumWithdrawal', v_maximum,
    'cooldownHours', COALESCE(v_current_settings.cooldown_hours, 24),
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
  v_cooldown interval;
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
  SELECT * INTO v_level FROM public.user_withdrawal_levels WHERE user_id = p_user_id FOR UPDATE;
  SELECT * INTO v_settings FROM public.withdrawal_level_settings WHERE level = COALESCE(v_level.current_level, 0) LIMIT 1;
  v_new_count := COALESCE(v_level.successful_withdrawals_at_level, 0) + 1;
  v_cooldown := make_interval(secs => (COALESCE(v_settings.cooldown_hours, 24) * 3600)::double precision);

  UPDATE public.user_withdrawal_levels
  SET successful_withdrawals_at_level = v_new_count,
      upgrade_required = CASE WHEN current_level < 5 AND v_new_count >= COALESCE(v_settings.withdrawals_before_upgrade, 5) THEN true ELSE upgrade_required END,
      updated_at = now()
  WHERE user_id = p_user_id;

  UPDATE public.profiles
  SET last_successful_withdrawal_at = now(),
      next_withdrawal_available_at = now() + v_cooldown,
      successful_withdrawals_total = COALESCE(successful_withdrawals_total, 0) + 1,
      withdrawal_level_updated_at = now()
  WHERE id = p_user_id;

  PERFORM public.complete_level_upgrade_if_ready(p_user_id);
  RETURN jsonb_build_object('success', true, 'counted', true, 'successfulWithdrawalsAtLevel', v_new_count, 'nextWithdrawalAt', now() + v_cooldown);
END;
$$;

NOTIFY pgrst, 'reload schema';

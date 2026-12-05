-- PostgreSQL's make_interval(hours => ...) requires an integer, while
-- cooldown_hours is numeric so fractional-hour settings remain supported.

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
      next_withdrawal_available_at = CASE
        WHEN next_withdrawal_available_at IS NULL OR next_withdrawal_available_at <= now()
        THEN now() + v_cooldown
        ELSE next_withdrawal_available_at
      END,
      successful_withdrawals_total = COALESCE(successful_withdrawals_total, 0) + 1,
      withdrawal_level_updated_at = now()
  WHERE id = p_user_id;

  PERFORM public.complete_level_upgrade_if_ready(p_user_id);
  RETURN jsonb_build_object('success', true, 'counted', true, 'successfulWithdrawalsAtLevel', v_new_count);
END;
$$;

NOTIFY pgrst, 'reload schema';
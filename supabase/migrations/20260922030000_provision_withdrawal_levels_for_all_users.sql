-- Provision progressive withdrawal state for every existing and future user.
-- Existing referrals remain eligibility data; no user is exempt from the ladder.

UPDATE public.profiles
SET withdrawal_level = COALESCE(withdrawal_level, 0),
    upgrade_required = COALESCE(upgrade_required, false),
    successful_withdrawals_total = COALESCE(successful_withdrawals_total, 0),
    withdrawal_level_updated_at = COALESCE(withdrawal_level_updated_at, now())
WHERE withdrawal_level IS NULL
   OR upgrade_required IS NULL
   OR successful_withdrawals_total IS NULL
   OR withdrawal_level_updated_at IS NULL;

INSERT INTO public.user_withdrawal_levels (
  user_id,
  current_level,
  successful_withdrawals_at_level,
  upgrade_required,
  level_unlocked_at,
  updated_at
)
SELECT
  p.id,
  COALESCE(p.withdrawal_level, 0),
  0,
  false,
  COALESCE(p.withdrawal_level_updated_at, now()),
  now()
FROM public.profiles p
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.provision_withdrawal_level_for_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.user_withdrawal_levels (
    user_id,
    current_level,
    successful_withdrawals_at_level,
    upgrade_required,
    level_unlocked_at,
    updated_at
  ) VALUES (
    NEW.id,
    0,
    0,
    false,
    now(),
    now()
  ) ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS provision_withdrawal_level_for_profile_trigger ON public.profiles;
CREATE TRIGGER provision_withdrawal_level_for_profile_trigger
AFTER INSERT ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.provision_withdrawal_level_for_profile();

-- This RPC may create missing state for safety, so it must be VOLATILE rather
-- than STABLE. All current rows are provisioned above; the fallback handles
-- profiles created during a rolling deployment.
CREATE OR REPLACE FUNCTION public.get_user_withdrawal_summary(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_level public.user_withdrawal_levels%ROWTYPE;
  v_settings public.withdrawal_level_settings%ROWTYPE;
  v_next_settings public.withdrawal_level_settings%ROWTYPE;
  v_active_referrals integer;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found');
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);
  SELECT * INTO v_level FROM public.user_withdrawal_levels WHERE user_id = p_user_id;

  SELECT * INTO v_settings
  FROM public.withdrawal_level_settings
  WHERE level = COALESCE(v_level.current_level, 0)
  LIMIT 1;

  SELECT * INTO v_next_settings
  FROM public.withdrawal_level_settings
  WHERE level = COALESCE(v_level.current_level, 0) + 1
  LIMIT 1;

  SELECT count(*) INTO v_active_referrals
  FROM public.referral_relationships
  WHERE referrer_user_id = p_user_id AND status = 'ACTIVE';

  RETURN jsonb_build_object(
    'success', true,
    'user_id', p_user_id,
    'current_level', COALESCE(v_level.current_level, 0),
    'minimum_withdrawal', COALESCE(v_settings.minimum_withdrawal, 0.05),
    'successful_withdrawals_at_level', COALESCE(v_level.successful_withdrawals_at_level, 0),
    'withdrawals_before_upgrade', COALESCE(v_settings.withdrawals_before_upgrade, 5),
    'required_active_referrals', COALESCE(v_next_settings.required_active_referrals, 0),
    'active_referrals', COALESCE(v_active_referrals, 0),
    'next_level', CASE WHEN COALESCE(v_level.current_level, 0) < 5 THEN COALESCE(v_level.current_level, 0) + 1 ELSE NULL END,
    'upgrade_required', COALESCE(v_level.upgrade_required, false),
    'cooldown_until', v_profile.next_withdrawal_available_at,
    'last_successful_withdrawal_at', v_profile.last_successful_withdrawal_at
  );
END;
$$;

NOTIFY pgrst, 'reload schema';

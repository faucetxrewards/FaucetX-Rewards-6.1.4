REVOKE INSERT, UPDATE ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT UPDATE (faucetx_handle) ON TABLE public.profiles TO authenticated;

DROP POLICY IF EXISTS "insert_own_profile" ON public.profiles;

REVOKE INSERT, UPDATE ON TABLE public.mining_sessions FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS "insert_own_mining" ON public.mining_sessions;
DROP POLICY IF EXISTS "update_own_mining" ON public.mining_sessions;

CREATE OR REPLACE FUNCTION public.start_mining()
RETURNS public.mining_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_session public.mining_sessions%ROWTYPE;
  v_started_at timestamptz := now();
  v_base_reward numeric(20, 4);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND OR v_settings.mining_duration_hours <= 0 OR v_settings.base_mining_reward <= 0 THEN
    RAISE EXCEPTION 'Mining is not configured';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.mining_sessions
    WHERE user_id = v_user_id
      AND status IN ('active', 'completed')
      AND claimed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'An unclaimed mining session already exists';
  END IF;

  v_base_reward := v_settings.base_mining_reward * coalesce(v_profile.mining_power, 1);
  IF v_base_reward <= 0 THEN
    RAISE EXCEPTION 'Invalid mining reward';
  END IF;

  INSERT INTO public.mining_sessions (
    user_id, started_at, ends_at, base_reward, boost_multiplier, total_reward,
    ads_watched, status
  ) VALUES (
    v_user_id,
    v_started_at,
    v_started_at + make_interval(secs => v_settings.mining_duration_hours * 3600),
    v_base_reward,
    1,
    v_base_reward,
    0,
    'active'
  )
  RETURNING * INTO v_session;

  RETURN v_session;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_mining(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_session public.mining_sessions%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_reward numeric(20, 4);
  v_max_base_reward numeric(20, 4);
  v_max_reward numeric(20, 4);
  v_new_balance numeric(20, 4);
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  SELECT * INTO v_session
  FROM public.mining_sessions
  WHERE id = p_session_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Session not found');
  END IF;
  IF v_session.user_id <> v_user_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not your session');
  END IF;
  IF v_session.status = 'claimed' OR v_session.claimed_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already claimed');
  END IF;
  IF v_session.status NOT IN ('active', 'completed') OR now() < v_session.ends_at THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining not finished');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining is not configured');
  END IF;

  v_max_base_reward := v_settings.base_mining_reward * coalesce(v_profile.mining_power, 1);
  v_max_reward := v_max_base_reward * (
    1 + coalesce(v_settings.max_ads_per_session, 0) * coalesce(v_settings.ad_boost_multiplier, 0)
  );
  v_reward := v_session.total_reward;

  IF v_session.base_reward <= 0
     OR v_session.base_reward > v_max_base_reward
     OR v_session.boost_multiplier < 1
     OR v_session.ads_watched < 0
     OR v_session.ads_watched > coalesce(v_settings.max_ads_per_session, 0)
    OR abs(v_session.total_reward - v_session.base_reward * v_session.boost_multiplier) > 0.0001
     OR v_reward <= 0
     OR v_reward > v_max_reward THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid mining reward');
  END IF;

  UPDATE public.mining_sessions
  SET status = 'claimed', claimed_at = now()
  WHERE id = p_session_id;

  UPDATE public.profiles
  SET earned_balance = coalesce(earned_balance, 0) + v_reward,
      total_earned = coalesce(total_earned, 0) + v_reward,
      total_mines = coalesce(total_mines, 0) + 1
  WHERE id = v_user_id
  RETURNING wallet_balance INTO v_new_balance;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, balance_type, description, reference_id
  ) VALUES (
    v_user_id, 'mining', v_reward, v_new_balance, 'earned',
    'Mining reward claimed', p_session_id::text
  );

  RETURN jsonb_build_object('success', true, 'reward', v_reward, 'new_balance', v_new_balance);
END;
$$;

REVOKE ALL ON FUNCTION public.start_mining() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_mining() TO authenticated;
REVOKE ALL ON FUNCTION public.claim_mining(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_mining(uuid) TO authenticated;

DO $$
BEGIN
  IF to_regprocedure('public.credit_fcx_balance(uuid,numeric,text,text,text,text,jsonb)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.credit_fcx_balance(uuid,numeric,text,text,text,text,jsonb) FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.credit_fcx_balance(uuid,numeric,text,text,text,text,jsonb) TO service_role';
  END IF;
END;
$$;

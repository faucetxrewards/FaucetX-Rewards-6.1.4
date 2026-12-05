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
  v_reward numeric(20, 4);
  v_new_earned_balance numeric(20, 4);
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

  v_reward := v_session.total_reward;
  IF v_session.base_reward <= 0
     OR v_session.boost_multiplier < 1
     OR v_session.ads_watched < 0
     OR abs(v_session.total_reward - v_session.base_reward * v_session.boost_multiplier) > 0.0001
     OR v_reward <= 0 THEN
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
  RETURNING earned_balance INTO v_new_earned_balance;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, balance_type, description, reference_id
  ) VALUES (
    v_user_id, 'mining', v_reward, v_new_earned_balance, 'earned',
    'Mining reward claimed', p_session_id::text
  );

  RETURN jsonb_build_object('success', true, 'reward', v_reward, 'new_balance', v_new_earned_balance);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_mining(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_mining(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
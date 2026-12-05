CREATE OR REPLACE FUNCTION public.settle_mining_boost_if_ready(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_boost public.mining_boost_sessions%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_new_balance numeric(20, 4);
BEGIN
  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE id = p_session_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session not found');
  END IF;
  IF v_boost.completion_status = 'completed' THEN
    RETURN jsonb_build_object('success', true, 'completed', true, 'duplicate', true, 'reward', v_boost.reward_fcx);
  END IF;
  IF v_boost.completion_status <> 'pending'
    OR v_boost.adsgram_status <> 'completed'
    OR v_boost.monetag_started_at IS NULL
    OR v_boost.monetag_callback_received_at IS NULL
    OR v_boost.monetag_status <> 'pending'
  THEN
    RETURN jsonb_build_object('success', true, 'completed', false, 'message', 'Monetag completion callback is pending');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_boost.user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;

  UPDATE public.mining_boost_sessions
  SET monetag_status = 'completed',
      completion_status = 'completed',
      completed_at = now()
  WHERE id = v_boost.id
    AND completion_status = 'pending';
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session was already settled');
  END IF;

  UPDATE public.profiles
  SET earned_balance = COALESCE(earned_balance, 0) + v_boost.reward_fcx,
      total_earned = COALESCE(total_earned, 0) + v_boost.reward_fcx,
      updated_at = now()
  WHERE id = v_boost.user_id
  RETURNING earned_balance INTO v_new_balance;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, balance_type, description, reference_id, metadata
  ) VALUES (
    v_boost.user_id, 'mining', v_boost.reward_fcx, v_new_balance, 'earned',
    'Adsgram and Monetag mining boost reward', v_boost.id::text,
    jsonb_build_object(
      'mining_session_id', v_boost.mining_session_id,
      'adsgram_status', 'completed',
      'monetag_status', 'completed',
      'completion_status', 'completed'
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'completed', true,
    'reward', v_boost.reward_fcx,
    'earned_balance', v_new_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_mining_boost_if_ready(uuid) FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';

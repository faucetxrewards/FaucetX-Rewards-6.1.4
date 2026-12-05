CREATE OR REPLACE FUNCTION public.begin_mining_boost_monetag(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_boost public.mining_boost_sessions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE id = p_session_id AND user_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session not found');
  END IF;
  IF v_boost.completion_status <> 'pending'
    OR v_boost.adsgram_status <> 'completed'
    OR v_boost.adsgram_started_at IS NULL
    OR v_boost.monetag_status <> 'pending'
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag is not ready for this session');
  END IF;
  IF v_boost.monetag_callback_received_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'started', false, 'completion_recorded', true);
  END IF;
  IF v_boost.monetag_started_at IS NOT NULL
    AND v_boost.monetag_started_at > now() - interval '2 minutes'
  THEN
    RETURN jsonb_build_object(
      'success', true,
      'started', false,
      'retry_after', v_boost.monetag_started_at + interval '2 minutes'
    );
  END IF;

  UPDATE public.mining_boost_sessions
  SET monetag_started_at = now()
  WHERE id = p_session_id;
  RETURN jsonb_build_object(
    'success', true,
    'started', true,
    'resumed', v_boost.monetag_started_at IS NOT NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_mining_boost_monetag_callback(
  p_session_id uuid,
  p_status text,
  p_event_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_boost public.mining_boost_sessions%ROWTYPE;
  v_new_balance numeric(20, 4);
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('completed', 'failed', 'unavailable') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid Monetag status');
  END IF;
  IF p_event_id IS NOT NULL AND (length(p_event_id) = 0 OR length(p_event_id) > 256) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid Monetag event id');
  END IF;
  IF p_status = 'completed' AND p_event_id IS DISTINCT FROM p_session_id::text THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag completion is not bound to this session');
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE id = p_session_id AND user_id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session not found');
  END IF;
  IF p_event_id IS NOT NULL AND p_event_id <> v_boost.id::text THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag event does not match this session');
  END IF;
  IF v_boost.completion_status = 'completed' THEN
    RETURN jsonb_build_object(
      'success', true,
      'completed', true,
      'duplicate', true,
      'reward', v_boost.reward_fcx
    );
  END IF;
  IF v_boost.completion_status <> 'pending'
    OR v_boost.adsgram_status <> 'completed'
    OR v_boost.adsgram_started_at IS NULL
    OR v_boost.monetag_status <> 'pending'
    OR v_boost.monetag_started_at IS NULL
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag is out of order for this session');
  END IF;

  IF p_status <> 'completed' THEN
    UPDATE public.mining_boost_sessions
    SET monetag_status = p_status,
        completion_status = 'failed',
        monetag_event_id = COALESCE(p_event_id, monetag_event_id)
    WHERE id = p_session_id;
    RETURN jsonb_build_object('success', true, 'completed', false, 'completion_status', 'failed');
  END IF;

  PERFORM 1
  FROM public.profiles
  WHERE id = v_boost.user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;

  UPDATE public.mining_boost_sessions
  SET monetag_status = 'completed',
      completion_status = 'completed',
      monetag_callback_received_at = COALESCE(monetag_callback_received_at, now()),
      monetag_event_id = p_event_id,
      completed_at = now()
  WHERE id = p_session_id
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

REVOKE ALL ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.begin_mining_boost_monetag(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_mining_boost_monetag(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

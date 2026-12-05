DROP INDEX IF EXISTS public.mining_boost_sessions_one_completed_per_mining_session_idx;

UPDATE public.platform_settings
SET mining_boost_enabled = true
WHERE id = 1
  AND COALESCE(mining_boost_reward, 0) > 0;

CREATE OR REPLACE FUNCTION public.start_mining_boost_session(p_mining_session_id uuid)
RETURNS public.mining_boost_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_mining public.mining_sessions%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_boost public.mining_boost_sessions%ROWTYPE;
  v_completed_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_mining
  FROM public.mining_sessions
  WHERE id = p_mining_session_id AND user_id = v_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_mining.status <> 'active' THEN
    RAISE EXCEPTION 'Mining session is not active';
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND OR NOT COALESCE(v_settings.mining_boost_enabled, false) THEN
    RAISE EXCEPTION 'Mining Boost is disabled';
  END IF;
  IF COALESCE(v_settings.mining_boost_reward, 0) <= 0 THEN
    RAISE EXCEPTION 'Mining Boost reward is not configured';
  END IF;
  IF COALESCE(v_settings.max_ads_per_session, 0) <= 0 THEN
    RAISE EXCEPTION 'Mining Boost ad limit has been reached';
  END IF;
  IF NOT COALESCE(v_settings.adsgram_enabled, false)
    OR NULLIF(btrim(COALESCE(v_settings.adsgram_block_id, '')), '') IS NULL
    OR NOT COALESCE(v_settings.monetag_enabled, false)
    OR NULLIF(btrim(COALESCE(v_settings.monetag_zone_id, '')), '') IS NULL
    OR NULLIF(btrim(COALESCE(v_settings.monetag_sdk_url, '')), '') IS NULL
  THEN
    RAISE EXCEPTION 'Configure and enable both Adsgram and Monetag in Economy settings';
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE mining_session_id = p_mining_session_id
    AND completion_status = 'pending'
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF FOUND THEN
    RETURN v_boost;
  END IF;

  SELECT count(*)::integer INTO v_completed_count
  FROM public.mining_boost_sessions
  WHERE mining_session_id = p_mining_session_id
    AND completion_status = 'completed';
  IF v_completed_count >= v_settings.max_ads_per_session THEN
    RAISE EXCEPTION 'Mining Boost ad limit has been reached';
  END IF;

  INSERT INTO public.mining_boost_sessions (
    user_id, mining_session_id, adsgram_status, monetag_status,
    reward_fcx, fallback_enabled, completion_status
  ) VALUES (
    v_user_id, p_mining_session_id, 'pending', 'pending',
    v_settings.mining_boost_reward, false, 'pending'
  )
  RETURNING * INTO v_boost;
  RETURN v_boost;
END;
$$;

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
    RETURN jsonb_build_object('success', true, 'completed', false, 'message', 'Monetag completion verification is pending');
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
    'success', true, 'completed', true,
    'reward', v_boost.reward_fcx, 'earned_balance', v_new_balance
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.begin_mining_boost_adsgram(p_session_id uuid)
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
  IF v_boost.completion_status <> 'pending' OR v_boost.adsgram_status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adsgram is not ready for this session');
  END IF;
  IF v_boost.adsgram_started_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'started', false);
  END IF;

  UPDATE public.mining_boost_sessions
  SET adsgram_started_at = now()
  WHERE id = p_session_id;
  RETURN jsonb_build_object('success', true, 'started', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_mining_boost_adsgram_result(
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
  v_boost public.mining_boost_sessions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  IF p_status NOT IN ('completed', 'failed', 'unavailable') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid Adsgram status');
  END IF;
  IF p_event_id IS NOT NULL AND (length(p_event_id) = 0 OR length(p_event_id) > 256) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid Adsgram event id');
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE id = p_session_id AND user_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session not found');
  END IF;
  IF v_boost.completion_status <> 'pending'
    OR v_boost.adsgram_status <> 'pending'
    OR v_boost.adsgram_started_at IS NULL
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adsgram result cannot be replayed');
  END IF;

  UPDATE public.mining_boost_sessions
  SET adsgram_status = p_status,
      adsgram_event_id = p_event_id,
      monetag_status = CASE WHEN p_status = 'completed' THEN 'pending' ELSE 'skipped' END,
      completion_status = CASE WHEN p_status = 'completed' THEN 'pending' ELSE 'failed' END
  WHERE id = p_session_id
  RETURNING * INTO v_boost;

  RETURN jsonb_build_object(
    'success', true,
    'adsgram_status', v_boost.adsgram_status,
    'monetag_status', v_boost.monetag_status,
    'fallback_enabled', false,
    'completion_status', v_boost.completion_status
  );
END;
$$;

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
    OR v_boost.monetag_status <> 'pending'
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag is not ready for this session');
  END IF;
  IF v_boost.monetag_started_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'started', false);
  END IF;

  UPDATE public.mining_boost_sessions
  SET monetag_started_at = now()
  WHERE id = p_session_id;
  RETURN jsonb_build_object('success', true, 'started', true);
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
  v_boost public.mining_boost_sessions%ROWTYPE;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  IF p_status NOT IN ('completed', 'failed', 'unavailable') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid Monetag status');
  END IF;
  IF p_event_id IS NOT NULL AND (length(p_event_id) = 0 OR length(p_event_id) > 256) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid Monetag event id');
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE id = p_session_id AND user_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session not found');
  END IF;
  IF v_boost.completion_status = 'completed' THEN
    RETURN jsonb_build_object('success', true, 'completed', true, 'reward', v_boost.reward_fcx);
  END IF;
  IF v_boost.completion_status <> 'pending'
    OR v_boost.adsgram_status <> 'completed'
    OR v_boost.monetag_status <> 'pending'
    OR v_boost.monetag_started_at IS NULL
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag is out of order for this session');
  END IF;

  IF p_status = 'completed' THEN
    UPDATE public.mining_boost_sessions
    SET monetag_callback_received_at = COALESCE(monetag_callback_received_at, now()),
        monetag_event_id = COALESCE(p_event_id, monetag_event_id)
    WHERE id = p_session_id;
    SELECT public.settle_mining_boost_if_ready(p_session_id) INTO v_result;
    RETURN v_result;
  END IF;

  UPDATE public.mining_boost_sessions
  SET monetag_status = p_status,
      completion_status = 'failed',
      monetag_event_id = COALESCE(p_event_id, monetag_event_id)
  WHERE id = p_session_id;
  RETURN jsonb_build_object('success', true, 'completed', false, 'completion_status', 'failed');
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_mining_boost_postback(
  p_session_id uuid,
  p_event_id text,
  p_reward_event_type text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_boost public.mining_boost_sessions%ROWTYPE;
  v_result jsonb;
BEGIN
  IF NULLIF(btrim(p_event_id), '') IS NULL OR length(p_event_id) > 256 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid Monetag event id');
  END IF;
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
  IF v_boost.completion_status <> 'pending' OR v_boost.monetag_started_at IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag postback is not rewardable');
  END IF;
  IF p_reward_event_type IS DISTINCT FROM 'valued' THEN
    UPDATE public.mining_boost_sessions
    SET monetag_status = 'failed',
        completion_status = 'failed',
        monetag_event_id = p_event_id,
        monetag_postback_received_at = COALESCE(monetag_postback_received_at, now())
    WHERE id = p_session_id;
    RETURN jsonb_build_object('success', true, 'completed', false, 'completion_status', 'failed');
  END IF;

  UPDATE public.mining_boost_sessions
  SET monetag_postback_received_at = COALESCE(monetag_postback_received_at, now()),
      monetag_event_id = COALESCE(p_event_id, monetag_event_id)
  WHERE id = p_session_id;
  SELECT public.settle_mining_boost_if_ready(p_session_id) INTO v_result;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.start_mining_boost_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_mining_boost_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.settle_mining_boost_if_ready(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.begin_mining_boost_adsgram(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_mining_boost_adsgram(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.record_mining_boost_adsgram_result(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_mining_boost_adsgram_result(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.begin_mining_boost_monetag(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_mining_boost_monetag(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.settle_mining_boost_postback(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_mining_boost_postback(uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

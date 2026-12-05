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
  v_reward numeric(20, 4);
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
  IF NOT COALESCE(v_settings.monetag_enabled, false)
    OR NULLIF(btrim(COALESCE(v_settings.monetag_zone_id, '')), '') IS NULL
    OR NULLIF(btrim(COALESCE(v_settings.monetag_sdk_url, '')), '') IS NULL
  THEN
    RAISE EXCEPTION 'Configure and enable Monetag in Economy settings';
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE mining_session_id = p_mining_session_id
    AND completion_status = 'completed'
  ORDER BY created_at DESC
  LIMIT 1;
  IF FOUND THEN
    RETURN v_boost;
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE mining_session_id = p_mining_session_id
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF FOUND THEN
    IF v_boost.completion_status = 'pending' THEN
      RETURN v_boost;
    END IF;
    IF v_boost.completion_status <> 'failed'
      OR (
        v_boost.monetag_started_at IS NOT NULL
        AND v_boost.monetag_status NOT IN ('failed', 'unavailable')
      )
    THEN
      RETURN v_boost;
    END IF;
    v_reward := v_boost.reward_fcx;
  ELSE
    v_reward := v_settings.mining_boost_reward;
  END IF;

  INSERT INTO public.mining_boost_sessions (
    user_id, mining_session_id, adsgram_status, monetag_status,
    reward_fcx, fallback_enabled, completion_status
  ) VALUES (
    v_user_id, p_mining_session_id, 'skipped', 'pending',
    v_reward, false, 'pending'
  )
  RETURNING * INTO v_boost;
  RETURN v_boost;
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
    OR v_boost.monetag_status <> 'pending'
    OR v_boost.monetag_started_at IS NULL
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag is out of order for this session');
  END IF;

  IF p_status = 'completed' THEN
    UPDATE public.mining_boost_sessions
    SET adsgram_status = 'skipped',
        monetag_callback_received_at = COALESCE(monetag_callback_received_at, now()),
        monetag_event_id = COALESCE(p_event_id, monetag_event_id)
    WHERE id = p_session_id;
    SELECT public.settle_mining_boost_if_ready(p_session_id) INTO v_result;
    RETURN v_result;
  END IF;

  UPDATE public.mining_boost_sessions
  SET adsgram_status = 'skipped',
      monetag_status = p_status,
      completion_status = 'failed',
      monetag_callback_received_at = COALESCE(monetag_callback_received_at, now()),
      monetag_event_id = COALESCE(p_event_id, monetag_event_id)
  WHERE id = p_session_id;
  RETURN jsonb_build_object('success', true, 'completed', false, 'completion_status', 'failed');
END;
$$;

REVOKE ALL ON FUNCTION public.start_mining_boost_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_mining_boost_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

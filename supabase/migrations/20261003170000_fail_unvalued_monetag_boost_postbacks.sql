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
  IF v_boost.completion_status <> 'pending'
    OR v_boost.monetag_started_at IS NULL
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag postback is not rewardable');
  END IF;

  IF p_reward_event_type IS DISTINCT FROM 'valued' THEN
    UPDATE public.mining_boost_sessions
    SET adsgram_status = 'skipped',
        monetag_status = 'failed',
        completion_status = 'failed',
        monetag_event_id = p_event_id,
        monetag_postback_received_at = COALESCE(monetag_postback_received_at, now())
    WHERE id = p_session_id;
    RETURN jsonb_build_object(
      'success', true,
      'completed', false,
      'completion_status', 'failed',
      'error', 'Monetag event was not valued'
    );
  END IF;

  UPDATE public.mining_boost_sessions
  SET monetag_postback_received_at = COALESCE(monetag_postback_received_at, now()),
      monetag_event_id = COALESCE(p_event_id, monetag_event_id)
  WHERE id = p_session_id;
  SELECT public.settle_mining_boost_if_ready(p_session_id) INTO v_result;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.settle_mining_boost_postback(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_mining_boost_postback(uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

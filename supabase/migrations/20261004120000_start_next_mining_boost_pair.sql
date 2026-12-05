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

REVOKE ALL ON FUNCTION public.start_mining_boost_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_mining_boost_session(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

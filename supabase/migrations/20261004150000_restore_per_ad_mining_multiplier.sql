ALTER TABLE public.mining_boost_sessions
  ADD COLUMN IF NOT EXISTS boost_multiplier numeric(10, 4);

ALTER TABLE public.platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_mining_boost_reward_check;
ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_mining_boost_reward_check
  CHECK (mining_boost_reward >= 0);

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
  IF NOT FOUND OR v_mining.status <> 'active' OR v_mining.claimed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Mining session is not active';
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND OR NOT COALESCE(v_settings.mining_boost_enabled, false) THEN
    RAISE EXCEPTION 'Mining Boost is disabled';
  END IF;
  IF COALESCE(v_settings.ad_boost_multiplier, 0) <= 0 THEN
    RAISE EXCEPTION 'Mining Boost multiplier is not configured';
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
  IF GREATEST(COALESCE(v_mining.ads_watched, 0), v_completed_count) >= v_settings.max_ads_per_session THEN
    RAISE EXCEPTION 'Mining Boost ad limit has been reached';
  END IF;

  INSERT INTO public.mining_boost_sessions (
    user_id, mining_session_id, adsgram_status, monetag_status,
    reward_fcx, fallback_enabled, completion_status, boost_multiplier
  ) VALUES (
    v_user_id, p_mining_session_id, 'pending', 'pending',
    v_mining.base_reward * v_settings.ad_boost_multiplier,
    false, 'pending', v_settings.ad_boost_multiplier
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
  v_user_id uuid := auth.uid();
  v_boost public.mining_boost_sessions%ROWTYPE;
  v_mining public.mining_sessions%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_new_balance numeric(20, 4);
  v_new_multiplier numeric(10, 4);
  v_completed_count integer;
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
  WHERE id = p_session_id AND user_id = v_user_id;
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
      'reward', v_boost.reward_fcx,
      'credited_to', CASE WHEN v_boost.boost_multiplier IS NULL THEN 'earned_balance' ELSE 'mining_reward' END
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
    WHERE id = p_session_id
      AND completion_status = 'pending'
      AND monetag_status = 'pending';
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session was already settled');
    END IF;
    RETURN jsonb_build_object('success', true, 'completed', false, 'completion_status', 'failed');
  END IF;

  IF v_boost.boost_multiplier IS NOT NULL THEN
    SELECT * INTO v_mining
    FROM public.mining_sessions
    WHERE id = v_boost.mining_session_id AND user_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND OR v_mining.status <> 'active' OR v_mining.claimed_at IS NOT NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Mining session is no longer active');
    END IF;

    SELECT * INTO v_boost
    FROM public.mining_boost_sessions
    WHERE id = p_session_id AND user_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session not found');
    END IF;
    IF v_boost.completion_status = 'completed' THEN
      RETURN jsonb_build_object(
        'success', true,
        'completed', true,
        'duplicate', true,
        'reward', v_boost.reward_fcx,
        'credited_to', 'mining_reward'
      );
    END IF;
    IF v_boost.completion_status <> 'pending'
      OR v_boost.adsgram_status <> 'completed'
      OR v_boost.monetag_status <> 'pending'
      OR v_boost.monetag_started_at IS NULL
    THEN
      RETURN jsonb_build_object('success', false, 'error', 'Monetag is out of order for this session');
    END IF;

    SELECT * INTO v_settings
    FROM public.platform_settings
    WHERE id = 1;
    IF NOT FOUND OR v_boost.boost_multiplier <= 0
      OR abs(v_boost.reward_fcx - v_mining.base_reward * v_boost.boost_multiplier) > 0.0001
    THEN
      RETURN jsonb_build_object('success', false, 'error', 'Mining Boost no longer matches its configured multiplier');
    END IF;

    SELECT count(*)::integer INTO v_completed_count
    FROM public.mining_boost_sessions
    WHERE mining_session_id = v_boost.mining_session_id
      AND completion_status = 'completed';
    IF GREATEST(COALESCE(v_mining.ads_watched, 0), v_completed_count) >= COALESCE(v_settings.max_ads_per_session, 0) THEN
      RETURN jsonb_build_object('success', false, 'error', 'Mining Boost ad limit has been reached');
    END IF;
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

  -- Finish legacy fixed-reward pairs already in progress during this rollout.
  IF v_boost.boost_multiplier IS NULL THEN
    UPDATE public.profiles
    SET earned_balance = COALESCE(earned_balance, 0) + v_boost.reward_fcx,
        total_earned = COALESCE(total_earned, 0) + v_boost.reward_fcx,
        updated_at = now()
    WHERE id = v_boost.user_id
    RETURNING earned_balance INTO v_new_balance;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
    END IF;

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
      'earned_balance', v_new_balance,
      'credited_to', 'earned_balance'
    );
  END IF;

  v_new_multiplier := v_mining.boost_multiplier + v_boost.boost_multiplier;
  UPDATE public.mining_sessions
  SET ads_watched = ads_watched + 1,
      boost_multiplier = v_new_multiplier,
      total_reward = base_reward * v_new_multiplier
  WHERE id = v_mining.id
    AND user_id = v_user_id
    AND status = 'active'
    AND claimed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mining session is no longer active';
  END IF;

  UPDATE public.profiles
  SET total_ads_watched = COALESCE(total_ads_watched, 0) + 1,
      updated_at = now()
  WHERE id = v_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'completed', true,
    'reward', v_boost.reward_fcx,
    'boost_multiplier', v_boost.boost_multiplier,
    'total_reward', v_mining.base_reward * v_new_multiplier,
    'credited_to', 'mining_reward'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.start_mining_boost_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_mining_boost_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

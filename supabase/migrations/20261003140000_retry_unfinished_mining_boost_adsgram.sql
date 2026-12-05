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
  v_adsgram_status text;
  v_monetag_status text;
  v_completion_status text;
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
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF FOUND THEN
    IF v_boost.completion_status = 'failed'
      AND v_boost.monetag_started_at IS NULL
      AND v_boost.monetag_status = 'skipped'
      AND v_boost.adsgram_status IN ('failed', 'unavailable')
    THEN
      v_adsgram_status := CASE
        WHEN COALESCE(v_settings.adsgram_enabled, false)
          AND NULLIF(btrim(COALESCE(v_settings.adsgram_block_id, '')), '') IS NOT NULL
          THEN 'pending'
        ELSE 'unavailable'
      END;
      v_monetag_status := CASE
        WHEN v_adsgram_status = 'pending'
          OR COALESCE(v_settings.mining_boost_adsgram_fallback_enabled, false)
          THEN 'pending'
        ELSE 'skipped'
      END;
      v_completion_status := CASE
        WHEN v_monetag_status = 'pending' THEN 'pending'
        ELSE 'failed'
      END;

      UPDATE public.mining_boost_sessions
      SET adsgram_status = v_adsgram_status,
          adsgram_event_id = NULL,
          adsgram_started_at = NULL,
          monetag_status = v_monetag_status,
          fallback_enabled = COALESCE(v_settings.mining_boost_adsgram_fallback_enabled, false),
          completion_status = v_completion_status
      WHERE id = v_boost.id
      RETURNING * INTO v_boost;
    END IF;
    RETURN v_boost;
  END IF;

  v_adsgram_status := CASE
    WHEN COALESCE(v_settings.adsgram_enabled, false)
      AND NULLIF(btrim(COALESCE(v_settings.adsgram_block_id, '')), '') IS NOT NULL
      THEN 'pending'
    ELSE 'unavailable'
  END;
  v_monetag_status := CASE
    WHEN v_adsgram_status = 'pending'
      OR COALESCE(v_settings.mining_boost_adsgram_fallback_enabled, false)
      THEN 'pending'
    ELSE 'skipped'
  END;
  v_completion_status := CASE
    WHEN v_monetag_status = 'pending' THEN 'pending'
    ELSE 'failed'
  END;

  INSERT INTO public.mining_boost_sessions (
    user_id, mining_session_id, adsgram_status, monetag_status,
    reward_fcx, fallback_enabled, completion_status
  ) VALUES (
    v_user_id, p_mining_session_id, v_adsgram_status, v_monetag_status,
    v_settings.mining_boost_reward,
    COALESCE(v_settings.mining_boost_adsgram_fallback_enabled, false),
    v_completion_status
  )
  RETURNING * INTO v_boost;
  RETURN v_boost;
END;
$$;

REVOKE ALL ON FUNCTION public.start_mining_boost_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_mining_boost_session(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

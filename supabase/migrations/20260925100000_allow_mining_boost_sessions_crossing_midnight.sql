-- A mining session may start before midnight and finish its configured boosts
-- after midnight. Treat that as today's completed session.

CREATE OR REPLACE FUNCTION public.get_mining_boost_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_max_ads integer;
  v_session public.mining_sessions%ROWTYPE;
  v_last_boost_at timestamptz;
  v_started_today boolean := false;
  v_boosted_today boolean := false;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RETURN jsonb_build_object('completed', false, 'error', 'Unauthorized request');
  END IF;

  SELECT COALESCE(max_ads_per_session, 0)
  INTO v_max_ads
  FROM public.platform_settings
  WHERE id = 1;

  SELECT *
  INTO v_session
  FROM public.mining_sessions
  WHERE user_id = p_user_id
  ORDER BY started_at DESC
  LIMIT 1;

  IF FOUND THEN
    v_started_today := v_session.started_at >= date_trunc('day', now());

    SELECT max(verified_at)
    INTO v_last_boost_at
    FROM public.ad_views
    WHERE mining_session_id = v_session.id
      AND rewarded = true;

    v_boosted_today := v_last_boost_at >= date_trunc('day', now());
  END IF;

  RETURN jsonb_build_object(
    'completed', COALESCE(v_max_ads, 0) = 0 OR (
      COALESCE(v_session.ads_watched, 0) >= COALESCE(v_max_ads, 0)
      AND (v_started_today OR v_boosted_today)
    ),
    'requiredAds', COALESCE(v_max_ads, 0),
    'completedAds', COALESCE(v_session.ads_watched, 0),
    'sessionId', v_session.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_mining_boost_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_mining_boost_status(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
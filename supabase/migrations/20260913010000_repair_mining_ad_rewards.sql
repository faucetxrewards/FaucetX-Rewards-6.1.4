-- Make enabled ad providers award one mining boost per verified ad view.
CREATE OR REPLACE FUNCTION public.verify_ad_view(p_ad_view_id uuid, p_provider text)
RETURNS jsonb AS $$
DECLARE
  v_ad public.ad_views%ROWTYPE;
  v_session public.mining_sessions%ROWTYPE;
  v_reward numeric(20,4);
  v_boost numeric(10,4);
  v_base numeric(20,4);
  v_max_ads int;
  v_current_ads int;
  v_adsgram_enabled boolean;
  v_monetag_enabled boolean;
  v_ready boolean;
BEGIN
  SELECT * INTO v_ad
  FROM public.ad_views
  WHERE id = p_ad_view_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Ad view not found');
  END IF;
  IF v_ad.user_id != auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not your ad view');
  END IF;
  IF v_ad.rewarded THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already rewarded');
  END IF;

  SELECT COALESCE(adsgram_enabled, false), COALESCE(monetag_enabled, false)
    INTO v_adsgram_enabled, v_monetag_enabled
  FROM public.platform_settings
  WHERE id = 1;

  IF NOT v_adsgram_enabled AND NOT v_monetag_enabled THEN
    RETURN jsonb_build_object('success', false, 'error', 'All ad networks unavailable');
  END IF;

  IF p_provider = 'adsgram' THEN
    IF NOT v_adsgram_enabled THEN
      RETURN jsonb_build_object('success', false, 'error', 'Adsgram is disabled');
    END IF;
    UPDATE public.ad_views SET adsgram_verified = true WHERE id = p_ad_view_id;
  ELSIF p_provider = 'monetag' THEN
    IF NOT v_monetag_enabled THEN
      RETURN jsonb_build_object('success', false, 'error', 'Monetag is disabled');
    END IF;
    UPDATE public.ad_views SET monetag_verified = true WHERE id = p_ad_view_id;
  ELSE
    RETURN jsonb_build_object('success', false, 'error', 'Invalid provider');
  END IF;

  SELECT * INTO v_ad FROM public.ad_views WHERE id = p_ad_view_id;
  v_ready := (v_adsgram_enabled AND v_ad.adsgram_verified)
    OR (v_monetag_enabled AND v_ad.monetag_verified);

  IF v_ready THEN
    SELECT ad_boost_multiplier, base_mining_reward, max_ads_per_session
      INTO v_boost, v_base, v_max_ads
    FROM public.platform_settings
    WHERE id = 1;

    IF v_ad.mining_session_id IS NOT NULL THEN
      SELECT * INTO v_session
      FROM public.mining_sessions
      WHERE id = v_ad.mining_session_id
      FOR UPDATE;
      IF NOT FOUND OR v_session.status <> 'active' THEN
        RETURN jsonb_build_object('success', false, 'error', 'Mining session is not active');
      END IF;
      v_current_ads := v_session.ads_watched;

      IF v_current_ads >= v_max_ads THEN
        RETURN jsonb_build_object('success', false, 'error', 'Maximum ads reached for this session');
      END IF;
    END IF;

    v_reward := v_boost * v_base;

    UPDATE public.ad_views
    SET rewarded = true, reward_amount = v_reward, verified_at = now()
    WHERE id = p_ad_view_id AND NOT rewarded;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'Ad view was already rewarded');
    END IF;

    IF v_ad.mining_session_id IS NOT NULL THEN
      UPDATE public.mining_sessions
      SET ads_watched = ads_watched + 1,
          boost_multiplier = boost_multiplier + v_boost,
          total_reward = base_reward * (boost_multiplier + v_boost)
      WHERE id = v_ad.mining_session_id;
    END IF;

    UPDATE public.profiles
    SET total_ads_watched = COALESCE(total_ads_watched, 0) + 1
    WHERE id = v_ad.user_id;

    RETURN jsonb_build_object('success', true, 'rewarded', true, 'reward', v_reward);
  END IF;

  RETURN jsonb_build_object('success', true, 'rewarded', false, 'message', 'Waiting for enabled provider');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
CREATE OR REPLACE FUNCTION public.verify_ad_view(
  p_ad_view_id uuid,
  p_provider text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ad public.ad_views%ROWTYPE;
  v_session public.mining_sessions%ROWTYPE;
  v_reward numeric(20,4);
  v_boost numeric(10,4);
  v_base numeric(20,4);
  v_max_ads int;
  v_current_ads int;
  v_adsgram_enabled boolean;
  v_monetag_enabled boolean;
  v_ready boolean;
BEGIN
  SELECT *
  INTO v_ad
  FROM public.ad_views
  WHERE id = p_ad_view_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Ad view not found'
    );
  END IF;

  IF v_ad.user_id != auth.uid() THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Not your ad view'
    );
  END IF;

  IF v_ad.rewarded THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Already rewarded'
    );
  END IF;

  SELECT
    COALESCE(adsgram_enabled, false),
    COALESCE(monetag_enabled, false)
  INTO
    v_adsgram_enabled,
    v_monetag_enabled
  FROM public.platform_settings
  WHERE id = 1;

  IF NOT v_adsgram_enabled AND NOT v_monetag_enabled THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'All ad networks unavailable'
    );
  END IF;

  IF p_provider = 'adsgram' THEN
    IF NOT v_adsgram_enabled THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Adsgram is disabled'
      );
    END IF;

    UPDATE public.ad_views
    SET adsgram_verified = true
    WHERE id = p_ad_view_id;

  ELSIF p_provider = 'monetag' THEN
    IF NOT v_monetag_enabled THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Monetag is disabled'
      );
    END IF;

    UPDATE public.ad_views
    SET monetag_verified = true
    WHERE id = p_ad_view_id;

  ELSE
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Invalid provider'
    );
  END IF;

  SELECT *
  INTO v_ad
  FROM public.ad_views
  WHERE id = p_ad_view_id;

  v_ready :=
    (v_adsgram_enabled AND v_ad.adsgram_verified)
    OR
    (v_monetag_enabled AND v_ad.monetag_verified);

  IF v_ready THEN
    SELECT
      ad_boost_multiplier,
      base_mining_reward,
      max_ads_per_session
    INTO
      v_boost,
      v_base,
      v_max_ads
    FROM public.platform_settings
    WHERE id = 1;

    IF v_ad.mining_session_id IS NOT NULL THEN
      SELECT *
      INTO v_session
      FROM public.mining_sessions
      WHERE id = v_ad.mining_session_id
      FOR UPDATE;

      IF NOT FOUND OR v_session.status <> 'active' THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'Mining session is not active'
        );
      END IF;

      v_current_ads := v_session.ads_watched;

      IF v_current_ads >= v_max_ads THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'Maximum ads reached for this session'
        );
      END IF;
    END IF;

    v_reward := v_boost * v_base;

    UPDATE public.ad_views
    SET
      rewarded = true,
      reward_amount = v_reward,
      verified_at = now()
    WHERE id = p_ad_view_id
      AND NOT rewarded;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Ad view was already rewarded'
      );
    END IF;

    IF v_ad.mining_session_id IS NOT NULL THEN
      UPDATE public.mining_sessions
      SET
        ads_watched = ads_watched + 1,
        boost_multiplier = boost_multiplier + v_boost,
        total_reward = base_reward * (boost_multiplier + v_boost)
      WHERE id = v_ad.mining_session_id;
    END IF;

    UPDATE public.profiles
    SET total_ads_watched = COALESCE(total_ads_watched, 0) + 1
    WHERE id = v_ad.user_id;

    RETURN jsonb_build_object(
      'success', true,
      'rewarded', true,
      'reward', v_reward
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'rewarded', false,
    'message', 'Waiting for enabled provider'
  );
END;
$$;

REVOKE EXECUTE
ON FUNCTION public.verify_ad_view(uuid, text)
FROM PUBLIC;

GRANT EXECUTE
ON FUNCTION public.verify_ad_view(uuid, text)
TO authenticated;

NOTIFY pgrst, 'reload schema';
REVOKE EXECUTE ON FUNCTION public.verify_ad_view(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_ad_view(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
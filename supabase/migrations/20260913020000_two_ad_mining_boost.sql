ALTER TABLE public.ad_views
  ADD COLUMN IF NOT EXISTS completion_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completion_provider text,
  ADD COLUMN IF NOT EXISTS completion_event_ids text[] NOT NULL DEFAULT '{}';

DROP FUNCTION IF EXISTS public.verify_ad_view(uuid, text);

CREATE OR REPLACE FUNCTION public.verify_ad_view(
  p_ad_view_id uuid,
  p_provider text,
  p_event_id text DEFAULT NULL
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
  v_max_ads integer;
  v_adsgram_enabled boolean;
  v_monetag_enabled boolean;
  v_completion_count integer;
BEGIN
  SELECT * INTO v_ad
  FROM public.ad_views
  WHERE id = p_ad_view_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Ad view not found');
  END IF;
  IF v_ad.user_id <> auth.uid() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not your ad view');
  END IF;
  IF v_ad.rewarded THEN
    RETURN jsonb_build_object('success', true, 'rewarded', true, 'reward', v_ad.reward_amount);
  END IF;
  IF v_ad.mining_session_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining reward ledger required');
  END IF;
  IF p_event_id IS NOT NULL AND p_event_id = ANY(COALESCE(v_ad.completion_event_ids, '{}'::text[])) THEN
    RETURN jsonb_build_object('success', true, 'rewarded', v_ad.rewarded, 'reward', v_ad.reward_amount, 'message', 'Ad event already verified');
  END IF;

  SELECT COALESCE(adsgram_enabled, false), COALESCE(monetag_enabled, false)
  INTO v_adsgram_enabled, v_monetag_enabled
  FROM public.platform_settings WHERE id = 1;

  IF p_provider = 'adsgram' AND NOT v_adsgram_enabled THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adsgram is disabled');
  ELSIF p_provider = 'monetag' AND NOT v_monetag_enabled THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag is disabled');
  ELSIF p_provider NOT IN ('adsgram', 'monetag') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid provider');
  END IF;

  IF v_ad.completion_provider IS NOT NULL AND v_ad.completion_provider <> p_provider THEN
    RETURN jsonb_build_object('success', false, 'error', 'Ad provider sequence changed');
  END IF;

  v_completion_count := LEAST(COALESCE(v_ad.completion_count, 0) + 1, 2);
  UPDATE public.ad_views
  SET completion_count = v_completion_count,
      completion_provider = p_provider,
      completion_event_ids = CASE
        WHEN p_event_id IS NULL THEN completion_event_ids
        ELSE array_append(completion_event_ids, p_event_id)
      END,
      adsgram_verified = adsgram_verified OR p_provider = 'adsgram',
      monetag_verified = monetag_verified OR p_provider = 'monetag'
  WHERE id = p_ad_view_id;

  IF v_completion_count < 2 THEN
    RETURN jsonb_build_object('success', true, 'rewarded', false, 'message', 'Ad 1 of 2 verified');
  END IF;

  SELECT * INTO v_session
  FROM public.mining_sessions
  WHERE id = v_ad.mining_session_id
  FOR UPDATE;
  IF NOT FOUND OR v_session.status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining session is not active');
  END IF;

  SELECT ad_boost_multiplier, base_mining_reward, max_ads_per_session
  INTO v_boost, v_base, v_max_ads
  FROM public.platform_settings WHERE id = 1;
  IF v_session.ads_watched >= v_max_ads THEN
    RETURN jsonb_build_object('success', false, 'error', 'Maximum ads reached for this session');
  END IF;

  v_reward := v_boost * v_base;
  UPDATE public.ad_views
  SET rewarded = true, reward_amount = v_reward, verified_at = now()
  WHERE id = p_ad_view_id AND NOT rewarded;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'rewarded', true, 'reward', v_reward);
  END IF;

  UPDATE public.mining_sessions
  SET ads_watched = ads_wat  ALTER TABLE public.ad_views
    ADD COLUMN IF NOT EXISTS completion_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS completion_provider text,
    ADD COLUMN IF NOT EXISTS completion_event_ids text[] NOT NULL DEFAULT '{}';
  
  DROP FUNCTION IF EXISTS public.verify_ad_view(uuid, text);
  
  CREATE OR REPLACE FUNCTION public.verify_ad_view(
    p_ad_view_id uuid,
    p_provider text,
    p_event_id text DEFAULT NULL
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
    v_max_ads integer;
    v_adsgram_enabled boolean;
    v_monetag_enabled boolean;
    v_completion_count integer;
  BEGIN
    SELECT * INTO v_ad
    FROM public.ad_views
    WHERE id = p_ad_view_id
    FOR UPDATE;
  
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'Ad view not found');
    END IF;
  
    IF v_ad.user_id <> auth.uid() THEN
      RETURN jsonb_build_object('success', false, 'error', 'Not your ad view');
    END IF;
  
    IF v_ad.rewarded THEN
      RETURN jsonb_build_object(
        'success', true,
        'rewarded', true,
        'reward', v_ad.reward_amount
      );
    END IF;
  
    IF v_ad.mining_session_id IS NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Mining reward ledger required'
      );
    END IF;
  
    IF p_event_id IS NOT NULL
       AND p_event_id = ANY(COALESCE(v_ad.completion_event_ids, '{}'::text[])) THEN
      RETURN jsonb_build_object(
        'success', true,
        'rewarded', v_ad.rewarded,
        'reward', v_ad.reward_amount,
        'message', 'Ad event already verified'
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
  
    IF p_provider = 'adsgram' AND NOT v_adsgram_enabled THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Adsgram is disabled'
      );
    ELSIF p_provider = 'monetag' AND NOT v_monetag_enabled THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Monetag is disabled'
      );
    ELSIF p_provider NOT IN ('adsgram', 'monetag') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Invalid provider'
      );
    END IF;
  
    IF v_ad.completion_provider IS NOT NULL
       AND v_ad.completion_provider <> p_provider THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Ad provider sequence changed'
      );
    END IF;
  
    v_completion_count :=
      LEAST(COALESCE(v_ad.completion_count, 0) + 1, 2);
  
    UPDATE public.ad_views
    SET
      completion_count = v_completion_count,
      completion_provider = p_provider,
      completion_event_ids = CASE
        WHEN p_event_id IS NULL THEN completion_event_ids
        ELSE array_append(completion_event_ids, p_event_id)
      END,
      adsgram_verified =
        adsgram_verified OR p_provider = 'adsgram',
      monetag_verified =
        monetag_verified OR p_provider = 'monetag'
    WHERE id = p_ad_view_id;
  
    IF v_completion_count < 2 THEN
      RETURN jsonb_build_object(
        'success', true,
        'rewarded', false,
        'message', 'Ad 1 of 2 verified'
      );
    END IF;
  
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
  
    IF v_session.ads_watched >= v_max_ads THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Maximum ads reached for this session'
      );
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
        'success', true,
        'rewarded', true,
        'reward', v_reward
      );
    END IF;
  
    UPDATE public.mining_sessions
    SET
      ads_watched = ads_watched + 1,
      boost_multiplier = boost_multiplier + v_boost,
      total_reward = base_reward * (boost_multiplier + v_boost)
    WHERE id = v_ad.mining_session_id;
  
    UPDATE public.profiles
    SET total_ads_watched = COALESCE(total_ads_watched, 0) + 1
    WHERE id = v_ad.user_id;
  
    RETURN jsonb_build_object(
      'success', true,
      'rewarded', true,
      'reward', v_reward
    );
  END;
  $$;
  
  GRANT EXECUTE
  ON FUNCTION public.verify_ad_view(uuid, text, text)
  TO authenticated;
  
  NOTIFY pgrst, 'reload schema';ched + 1,
      boost_multiplier = boost_multiplier + v_boost,
      total_reward = base_reward * (boost_multiplier + v_boost)
  WHERE id = v_ad.mining_session_id;

  UPDATE public.profiles
  SET total_ads_watched = COALESCE(total_ads_watched, 0) + 1
  WHERE id = v_ad.user_id;

  RETURN jsonb_build_object('success', true, 'rewarded', true, 'reward', v_reward);
END;
$$;

GRANT EXECUTE ON FUNCTION public.verify_ad_view(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS mining_boost_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS mining_boost_reward numeric(20, 4) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS mining_boost_adsgram_fallback_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_mining_boost_reward_check;
ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_mining_boost_reward_check
  CHECK (mining_boost_reward >= 0 AND (NOT mining_boost_enabled OR mining_boost_reward > 0));

CREATE TABLE IF NOT EXISTS public.mining_boost_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mining_session_id uuid NOT NULL REFERENCES public.mining_sessions(id) ON DELETE RESTRICT,
  adsgram_status text NOT NULL DEFAULT 'pending'
    CHECK (adsgram_status IN ('pending', 'completed', 'failed', 'unavailable', 'skipped')),
  monetag_status text NOT NULL DEFAULT 'pending'
    CHECK (monetag_status IN ('pending', 'completed', 'failed', 'unavailable', 'skipped')),
  reward_fcx numeric(20, 4) NOT NULL CHECK (reward_fcx > 0),
  fallback_enabled boolean NOT NULL DEFAULT false,
  completion_status text NOT NULL DEFAULT 'pending'
    CHECK (completion_status IN ('pending', 'completed', 'failed')),
  adsgram_event_id text,
  monetag_event_id text,
  monetag_started_at timestamptz,
  monetag_callback_received_at timestamptz,
  monetag_postback_received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS mining_boost_sessions_user_history_idx
  ON public.mining_boost_sessions(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS mining_boost_sessions_one_pending_per_mining_session_idx
  ON public.mining_boost_sessions(mining_session_id)
  WHERE completion_status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS mining_boost_sessions_one_completed_per_mining_session_idx
  ON public.mining_boost_sessions(mining_session_id)
  WHERE completion_status = 'completed';

ALTER TABLE public.mining_boost_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS mining_boost_sessions_read_own ON public.mining_boost_sessions;
CREATE POLICY mining_boost_sessions_read_own
  ON public.mining_boost_sessions
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid())
  );
REVOKE INSERT, UPDATE, DELETE ON public.mining_boost_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mining_boost_sessions TO authenticated;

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
  v_monetag_status text := 'pending';
  v_completion_status text := 'pending';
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
  IF NOT FOUND OR NOT v_settings.mining_boost_enabled THEN
    RAISE EXCEPTION 'Mining Boost is disabled';
  END IF;
  IF v_settings.mining_boost_reward <= 0 OR NOT v_settings.monetag_enabled THEN
    RAISE EXCEPTION 'Mining Boost is not configured';
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE mining_session_id = p_mining_session_id
    AND completion_status = 'completed'
  LIMIT 1;
  IF FOUND THEN
    RETURN v_boost;
  END IF;

  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE mining_session_id = p_mining_session_id
    AND completion_status = 'pending'
  FOR UPDATE;
  IF FOUND THEN
    RETURN v_boost;
  END IF;

  v_adsgram_status := CASE
    WHEN COALESCE(v_settings.adsgram_enabled, false)
      AND NULLIF(btrim(COALESCE(v_settings.adsgram_block_id, '')), '') IS NOT NULL
      THEN 'pending'
    ELSE 'unavailable'
  END;

  IF v_adsgram_status <> 'pending' AND NOT v_settings.mining_boost_adsgram_fallback_enabled THEN
    v_monetag_status := 'skipped';
    v_completion_status := 'failed';
  END IF;

  INSERT INTO public.mining_boost_sessions (
    user_id,
    mining_session_id,
    adsgram_status,
    monetag_status,
    reward_fcx,
    fallback_enabled,
    completion_status
  ) VALUES (
    v_user_id,
    p_mining_session_id,
    v_adsgram_status,
    v_monetag_status,
    v_settings.mining_boost_reward,
    v_settings.mining_boost_adsgram_fallback_enabled,
    v_completion_status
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
    OR (
      v_boost.adsgram_status <> 'completed'
      AND NOT (
         v_boost.fallback_enabled
         AND v_boost.adsgram_status IN ('failed', 'unavailable')
      )
    )
    OR v_boost.monetag_callback_received_at IS NULL
    OR v_boost.monetag_postback_received_at IS NULL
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
  WHERE id = v_boost.id;

  UPDATE public.profiles
  SET earned_balance = COALESCE(earned_balance, 0) + v_boost.reward_fcx,
      total_earned = COALESCE(total_earned, 0) + v_boost.reward_fcx,
      updated_at = now()
  WHERE id = v_boost.user_id
  RETURNING earned_balance INTO v_new_balance;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, balance_type, description, reference_id, metadata
  ) VALUES (
    v_boost.user_id,
    'mining',
    v_boost.reward_fcx,
    v_new_balance,
    'earned',
    'Two-ad mining boost reward',
    v_boost.id::text,
    jsonb_build_object(
      'mining_session_id', v_boost.mining_session_id,
      'adsgram_status', v_boost.adsgram_status,
      'monetag_status', 'completed',
      'completion_status', 'completed'
    )
  );

  RETURN jsonb_build_object('success', true, 'completed', true, 'reward', v_boost.reward_fcx, 'earned_balance', v_new_balance);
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
  IF v_boost.completion_status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session is no longer active');
  END IF;
  IF v_boost.adsgram_status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adsgram result was already recorded');
  END IF;

  UPDATE public.mining_boost_sessions
  SET adsgram_status = p_status,
      adsgram_event_id = p_event_id,
      monetag_status = CASE
        WHEN p_status = 'completed' OR fallback_enabled THEN 'pending'
        ELSE 'skipped'
      END,
      completion_status = CASE
        WHEN p_status = 'completed' OR fallback_enabled THEN 'pending'
        ELSE 'failed'
      END
  WHERE id = p_session_id
  RETURNING * INTO v_boost;

  RETURN jsonb_build_object(
    'success', true,
    'adsgram_status', v_boost.adsgram_status,
    'monetag_status', v_boost.monetag_status,
    'fallback_enabled', v_boost.fallback_enabled,
    'completion_status', v_boost.completion_status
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
    OR (
      v_boost.adsgram_status <> 'completed'
      AND NOT (v_boost.fallback_enabled AND v_boost.adsgram_status IN ('failed', 'unavailable'))
    )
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
    OR v_boost.monetag_status <> 'pending'
    OR v_boost.monetag_callback_received_at IS NOT NULL
    OR (
      v_boost.adsgram_status <> 'completed'
      AND NOT (v_boost.fallback_enabled AND v_boost.adsgram_status IN ('failed', 'unavailable'))
    )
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
    OR p_reward_event_type <> 'valued'
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'Monetag postback is not rewardable');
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
REVOKE ALL ON FUNCTION public.record_mining_boost_adsgram_result(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_mining_boost_adsgram_result(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_mining_boost_monetag_callback(uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.begin_mining_boost_monetag(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_mining_boost_monetag(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.settle_mining_boost_postback(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_mining_boost_postback(uuid, text, text) TO service_role;

CREATE OR REPLACE VIEW public.public_settings_view AS
SELECT exchange_rate_fcx_usd, mining_duration_hours, base_mining_reward, ad_boost_multiplier,
  daily_bonus_base, daily_bonus_max, referral_reward_referrer, referral_reward_referred,
  min_withdrawal_fcx, min_swap_fcx, max_daily_swap_fcx, swap_fee_percent,
  withdrawal_fee_percent, max_mining_level, adsgram_enabled, monetag_enabled,
  adsgram_block_id, monetag_zone_id, monetag_sdk_url, max_ads_per_session,
  nowpayments_enabled, min_deposit_usd, platform_fee_percent, maintenance_mode,
  advertising_enabled, signup_bonus, referral_enabled, referral_reward_type,
  referral_reward_amount, referral_qualification_requirement, referral_max_reward,
  referral_multi_level_enabled, referral_level_2_reward, rewarded_popup_enabled,
  rewarded_popup_global_cooldown_seconds, rewarded_popup_individual_cooldown_seconds,
  rewarded_popup_default_reward, rewarded_popup_max_ads, weekly_leaderboard_enabled,
  weekly_leaderboard_reward_pool, weekly_leaderboard_first_reward,
  weekly_leaderboard_second_reward, weekly_leaderboard_third_reward,
  weekly_leaderboard_4_10_reward, weekly_leaderboard_participation_reward,
  cpx_enabled, cpx_reward_share, cpx_min_reward, cpx_max_reward,
  cpx_daily_reward_limit, cpx_cache_seconds,
  telegram_official_channel_url, telegram_payment_channel_url,
  mining_boost_enabled, mining_boost_reward, mining_boost_adsgram_fallback_enabled
FROM public.platform_settings
WHERE id = 1;

ALTER VIEW public.public_settings_view OWNER TO postgres;
GRANT SELECT ON public.public_settings_view TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

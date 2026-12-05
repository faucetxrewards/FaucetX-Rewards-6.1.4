CREATE TABLE public.adsgram_task_callback_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'approved', 'rejected'))
);

CREATE INDEX adsgram_task_callback_reviews_user_received_idx
  ON public.adsgram_task_callback_reviews (user_id, received_at DESC);

CREATE INDEX adsgram_task_callback_reviews_pending_idx
  ON public.adsgram_task_callback_reviews (received_at DESC)
  WHERE status = 'pending_review';

ALTER TABLE public.adsgram_task_callback_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.adsgram_task_callback_reviews FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.adsgram_task_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_today text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_day_start timestamptz := date_trunc('day', timezone('UTC', now())) AT TIME ZONE 'UTC';
  v_completed_count integer := 0;
  v_callback_count integer := 0;
  v_pending_count integer := 0;
  v_attempt_count integer := 0;
  v_last_callback_at timestamptz;
  v_last_claim_at timestamptz;
  v_last_session_at timestamptz;
  v_cooldown_until timestamptz;
  v_status text;
  v_reason text;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;
  IF v_profile.is_banned OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is unavailable for rewards');
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task configuration is unavailable');
  END IF;

  SELECT count(*)::integer
  INTO v_completed_count
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id
    AND task_key = 'adsgram_task'
    AND period_key LIKE v_today || ':adsgram:%';

  SELECT
    count(*)::integer,
    count(*) FILTER (WHERE status = 'pending_review')::integer,
    max(received_at)
  INTO v_callback_count, v_pending_count, v_last_callback_at
  FROM public.adsgram_task_callback_reviews
  WHERE user_id = p_user_id
    AND received_at >= v_day_start;

  SELECT max(created_at)
  INTO v_last_claim_at
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id AND task_key = 'adsgram_task';

  v_attempt_count := greatest(v_callback_count, v_completed_count);
  v_last_session_at := greatest(v_last_callback_at, v_last_claim_at);
  IF v_last_session_at IS NOT NULL THEN
    v_cooldown_until := v_last_session_at + interval '3 minutes';
  END IF;

  IF NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_adsgram_task_enabled
     OR v_settings.daily_adsgram_task_reward <= 0
     OR NULLIF(btrim(v_settings.adsgram_task_block_id), '') IS NULL THEN
    v_status := 'unavailable';
    v_reason := 'Sponsored Task mission is not enabled or configured.';
  ELSIF v_completed_count >= v_settings.daily_adsgram_task_daily_limit THEN
    v_status := 'claimed';
    v_reason := 'The daily Adsgram Task completion limit has been reached.';
  ELSIF v_attempt_count >= v_settings.daily_adsgram_task_daily_limit THEN
    v_status := 'verification_pending';
    v_reason := 'All daily sessions are awaiting review. No FCX has been credited.';
  ELSIF v_cooldown_until IS NOT NULL AND v_cooldown_until > now() THEN
    v_status := 'in_progress';
    v_reason := 'The next Adsgram Task session is cooling down.';
  ELSIF v_pending_count > 0 THEN
    v_status := 'verification_pending';
    v_reason := 'The callback was recorded for manual review. No FCX has been credited.';
  ELSE
    v_status := 'not_started';
    v_reason := NULL;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', v_status,
    'reason', v_reason,
    'period', v_today,
    'completionCount', v_completed_count,
    'pendingReviewCount', v_pending_count,
    'attemptCount', v_attempt_count,
    'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
    'remainingCompletions', greatest(v_settings.daily_adsgram_task_daily_limit - v_attempt_count, 0),
    'cooldownUntil', CASE
      WHEN v_status = 'in_progress' THEN v_cooldown_until
      ELSE NULL
    END,
    'cooldownSeconds', CASE
      WHEN v_status = 'in_progress' THEN greatest(ceil(extract(epoch FROM (v_cooldown_until - now())))::integer, 0)
      ELSE 0
    END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_adsgram_task_callback(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_today text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_day_start timestamptz := date_trunc('day', timezone('UTC', now())) AT TIME ZONE 'UTC';
  v_callback_count integer := 0;
  v_completed_count integer := 0;
  v_attempt_count integer := 0;
  v_last_callback_at timestamptz;
  v_last_claim_at timestamptz;
  v_last_session_at timestamptz;
  v_review_id uuid;
  v_cooldown_until timestamptz;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_user');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND
     OR NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_adsgram_task_enabled
     OR v_settings.daily_adsgram_task_reward <= 0
     OR NULLIF(btrim(v_settings.adsgram_task_block_id), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;
  IF v_settings.daily_adsgram_task_daily_limit < 1
     OR v_settings.daily_adsgram_task_daily_limit > 10 THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_task_limit');
  END IF;

  SELECT count(*)::integer, max(received_at)
  INTO v_callback_count, v_last_callback_at
  FROM public.adsgram_task_callback_reviews
  WHERE user_id = p_user_id
    AND received_at >= v_day_start;

  SELECT count(*)::integer, max(created_at)
  INTO v_completed_count, v_last_claim_at
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id
    AND task_key = 'adsgram_task'
    AND period_key LIKE v_today || ':adsgram:%';

  v_attempt_count := greatest(v_callback_count, v_completed_count);
  v_last_session_at := greatest(v_last_callback_at, v_last_claim_at);

  IF v_attempt_count >= v_settings.daily_adsgram_task_daily_limit THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'daily_limit',
      'attemptCount', v_attempt_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit
    );
  END IF;

  IF v_last_session_at IS NOT NULL
     AND v_last_session_at + interval '3 minutes' > now() THEN
    v_cooldown_until := v_last_session_at + interval '3 minutes';
    RETURN jsonb_build_object(
      'success', false,
      'code', 'cooldown',
      'attemptCount', v_attempt_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
      'cooldownUntil', v_cooldown_until,
      'cooldownSeconds', greatest(ceil(extract(epoch FROM (v_cooldown_until - now())))::integer, 0)
    );
  END IF;

  INSERT INTO public.adsgram_task_callback_reviews (user_id)
  VALUES (p_user_id)
  RETURNING id INTO v_review_id;

  RETURN jsonb_build_object(
    'success', true,
    'accepted', true,
    'code', 'pending_review',
    'reviewId', v_review_id,
    'attemptCount', v_attempt_count + 1,
    'pendingReviewCount', (SELECT count(*)::integer
      FROM public.adsgram_task_callback_reviews
      WHERE user_id = p_user_id
        AND received_at >= v_day_start
        AND status = 'pending_review'),
    'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
    'cooldownUntil', now() + interval '3 minutes',
    'cooldownSeconds', 180,
    'credited', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adsgram_task_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_adsgram_task_callback(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adsgram_task_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_adsgram_task_callback(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_adsgram_task_reward(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'success', false,
    'credited', false,
    'code', 'manual_review_required'
  );
$$;

REVOKE ALL ON FUNCTION public.complete_adsgram_task_reward(uuid) FROM PUBLIC, anon, authenticated, service_role;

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
    count(*) FILTER (WHERE received_at >= v_day_start)::integer,
    count(*) FILTER (
      WHERE received_at >= v_day_start AND status = 'pending_review'
    )::integer,
    max(received_at)
  INTO v_callback_count, v_pending_count, v_last_callback_at
  FROM public.adsgram_task_callback_reviews
  WHERE user_id = p_user_id;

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
    v_reason := 'The daily Adsgram Task session limit has been used.';
  ELSIF v_cooldown_until IS NOT NULL AND v_cooldown_until > now() THEN
    v_status := 'in_progress';
    v_reason := 'The next Adsgram Task session is cooling down.';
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

CREATE OR REPLACE FUNCTION public.complete_adsgram_task_reward(p_user_id uuid)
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
  v_cooldown_until timestamptz;
  v_completion_number integer;
  v_period_key text;
  v_reward numeric(20, 4);
  v_claim_id uuid;
  v_wallet_after numeric(20, 4);
  v_earned_after numeric(20, 4);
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

  SELECT
    count(*) FILTER (WHERE received_at >= v_day_start)::integer,
    max(received_at)
  INTO v_callback_count, v_last_callback_at
  FROM public.adsgram_task_callback_reviews
  WHERE user_id = p_user_id;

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
      'success', true,
      'credited', false,
      'code', 'daily_limit',
      'attemptCount', v_attempt_count,
      'completionCount', v_completed_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit
    );
  END IF;

  IF v_last_session_at IS NOT NULL
     AND v_last_session_at + interval '3 minutes' > now() THEN
    v_cooldown_until := v_last_session_at + interval '3 minutes';
    RETURN jsonb_build_object(
      'success', true,
      'credited', false,
      'code', 'cooldown',
      'attemptCount', v_attempt_count,
      'completionCount', v_completed_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
      'cooldownUntil', v_cooldown_until,
      'cooldownSeconds', greatest(ceil(extract(epoch FROM (v_cooldown_until - now())))::integer, 0)
    );
  END IF;

  v_completion_number := v_attempt_count + 1;
  v_period_key := v_today || ':adsgram:' || v_completion_number::text;
  v_reward := v_settings.daily_adsgram_task_reward;

  INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount)
  VALUES (p_user_id, 'adsgram_task', v_period_key, v_reward)
  ON CONFLICT (user_id, task_key, period_key) DO NOTHING
  RETURNING id INTO v_claim_id;

  IF v_claim_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', true,
      'credited', false,
      'code', 'already_processed',
      'attemptCount', v_attempt_count,
      'completionCount', v_completed_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit
    );
  END IF;

  v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
  v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;
  UPDATE public.profiles
  SET wallet_balance = v_wallet_after,
      earned_balance = v_earned_after,
      total_earned = COALESCE(total_earned, 0) + v_reward,
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.transactions
    (user_id, type, amount, balance_after, balance_type, description, reference_id, metadata, ledger_status)
  VALUES
    (p_user_id, 'task', v_reward, v_wallet_after, 'earned',
     'Adsgram sponsored task reward', v_claim_id::text,
     jsonb_build_object(
       'daily_mission', 'adsgram_task',
       'period', v_today,
       'completion_number', v_completion_number,
       'daily_limit', v_settings.daily_adsgram_task_daily_limit,
       'verification_policy', 'shared_static_secret_replay_risk_accepted'
     ),
     'confirmed');

  v_cooldown_until := now() + interval '3 minutes';
  RETURN jsonb_build_object(
    'success', true,
    'credited', true,
    'code', 'credited',
    'reward', v_reward,
    'attemptCount', v_completion_number,
    'completionCount', v_completed_count + 1,
    'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
    'cooldownUntil', CASE
      WHEN v_completion_number < v_settings.daily_adsgram_task_daily_limit THEN v_cooldown_until
      ELSE NULL
    END,
    'cooldownSeconds', CASE
      WHEN v_completion_number < v_settings.daily_adsgram_task_daily_limit THEN 180
      ELSE 0
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adsgram_task_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_adsgram_task_reward(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adsgram_task_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_adsgram_task_reward(uuid) TO service_role;

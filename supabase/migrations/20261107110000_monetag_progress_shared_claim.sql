DROP INDEX IF EXISTS public.daily_monetag_task_one_active_user_idx;
CREATE UNIQUE INDEX daily_monetag_task_one_active_user_idx
  ON public.daily_monetag_task_sessions (user_id)
  WHERE status IN ('READY', 'PENDING');

CREATE OR REPLACE FUNCTION public.monetag_daily_task_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_day_start timestamptz := date_trunc('day', timezone('UTC', now())) AT TIME ZONE 'UTC';
  v_day_end timestamptz := (date_trunc('day', timezone('UTC', now())) + interval '1 day') AT TIME ZONE 'UTC';
  v_completion_count integer := 0;
  v_unclaimed_count integer := 0;
  v_limit integer;
  v_reward numeric(20, 4);
  v_last_verified timestamptz;
  v_session public.daily_monetag_task_sessions%ROWTYPE;
  v_configured boolean;
  v_status text;
  v_reason text;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task configuration is unavailable');
  END IF;

  UPDATE public.daily_monetag_task_sessions
  SET status = 'EXPIRED'
  WHERE user_id = p_user_id
    AND status IN ('READY', 'PENDING')
    AND expires_at <= now();

  SELECT count(*)::integer,
         count(*) FILTER (WHERE status = 'VERIFIED')::integer
  INTO v_completion_count, v_unclaimed_count
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id
    AND status IN ('VERIFIED', 'CLAIMED')
    AND verified_at >= v_day_start
    AND verified_at < v_day_end;

  SELECT max(verified_at) INTO v_last_verified
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id
    AND status IN ('VERIFIED', 'CLAIMED');

  SELECT * INTO v_session
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id AND status IN ('READY', 'PENDING')
  ORDER BY created_at DESC
  LIMIT 1;

  v_limit := v_settings.daily_monetag_task_daily_limit;
  v_reward := v_settings.daily_monetag_task_reward;
  v_configured :=
    v_settings.daily_missions_enabled
    AND v_settings.daily_monetag_task_enabled
    AND v_reward > 0
    AND NULLIF(btrim(v_settings.monetag_zone_id), '') IS NOT NULL
    AND NULLIF(btrim(v_settings.monetag_sdk_url), '') IS NOT NULL
    AND v_limit BETWEEN 1 AND 10;

  IF v_profile.is_banned
     OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review')
     OR COALESCE(v_profile.risk_score, 0) >= 60 THEN
    v_status := 'unavailable';
    v_reason := 'This account is not eligible for the sponsored task.';
  ELSIF v_completion_count >= v_limit AND v_unclaimed_count > 0 THEN
    v_status := 'reward_available';
    v_reason := 'Daily progress target reached. Claim your verified daily task rewards below.';
  ELSIF v_completion_count >= v_limit THEN
    v_status := 'completed';
    v_reason := 'The daily Monetag task limit has been reached.';
  ELSIF NOT v_configured THEN
    v_status := 'unavailable';
    v_reason := 'The Monetag Rewarded Popup task is disabled or not configured.';
  ELSIF v_session.id IS NOT NULL AND v_session.status = 'PENDING' THEN
    v_status := 'verification_pending';
  ELSIF v_session.id IS NOT NULL AND v_session.status = 'READY' THEN
    v_status := 'available';
  ELSIF v_last_verified IS NOT NULL
        AND v_last_verified + interval '3 minutes' > now() THEN
    v_status := 'cooldown';
    v_reason := 'The three-minute Monetag task cooldown is active.';
  ELSIF EXISTS (
    SELECT 1 FROM public.daily_monetag_task_sessions
    WHERE user_id = p_user_id AND status = 'EXPIRED'
      AND created_at >= v_day_start
  ) THEN
    v_status := 'expired';
    v_reason := 'Monetag verification expired. You can start another session when eligible.';
  ELSE
    v_status := 'available';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'enabled', v_configured OR v_session.id IS NOT NULL OR v_unclaimed_count > 0,
    'status', v_status,
    'reason', v_reason,
    'reward', v_reward,
    'completionCount', v_completion_count,
    'dailyLimit', v_limit,
    'remainingCompletions', greatest(v_limit - v_completion_count, 0),
    'cooldownSeconds', CASE
      WHEN v_last_verified IS NOT NULL
           AND v_last_verified + interval '3 minutes' > now()
        THEN greatest(ceil(extract(epoch FROM (v_last_verified + interval '3 minutes' - now())))::integer, 0)
      ELSE 0
    END,
    'sessionId', v_session.id,
    'ymid', CASE WHEN v_session.status = 'READY' THEN v_session.ymid ELSE NULL END,
    'expiresAt', v_session.expires_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.start_monetag_daily_task(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_day_start timestamptz := date_trunc('day', timezone('UTC', now())) AT TIME ZONE 'UTC';
  v_day_end timestamptz := (date_trunc('day', timezone('UTC', now())) + interval '1 day') AT TIME ZONE 'UTC';
  v_count integer;
  v_last_verified timestamptz;
  v_session public.daily_monetag_task_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review')
     OR COALESCE(v_profile.risk_score, 0) >= 60
     OR v_profile.telegram_id IS NULL OR v_profile.telegram_id <= 0 THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_monetag_task_enabled
     OR v_settings.daily_monetag_task_reward <= 0
     OR NULLIF(btrim(v_settings.monetag_zone_id), '') IS NULL
     OR NULLIF(btrim(v_settings.monetag_sdk_url), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;
  IF v_settings.daily_monetag_task_daily_limit NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_task_limit');
  END IF;

  UPDATE public.daily_monetag_task_sessions
  SET status = 'EXPIRED'
  WHERE user_id = p_user_id AND status IN ('READY', 'PENDING') AND expires_at <= now();

  SELECT count(*)::integer INTO v_count
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id
    AND status IN ('VERIFIED', 'CLAIMED')
    AND verified_at >= v_day_start
    AND verified_at < v_day_end;
  SELECT max(verified_at) INTO v_last_verified
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id
    AND status IN ('VERIFIED', 'CLAIMED');
  IF v_count >= v_settings.daily_monetag_task_daily_limit THEN
    RETURN jsonb_build_object(
      'success', false, 'code', 'daily_limit',
      'completionCount', v_count, 'dailyLimit', v_settings.daily_monetag_task_daily_limit
    );
  END IF;

  SELECT * INTO v_session
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id AND status IN ('READY', 'PENDING')
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true, 'sessionId', v_session.id, 'ymid', v_session.ymid,
      'status', v_session.status, 'expiresAt', v_session.expires_at
    );
  END IF;

  IF v_last_verified IS NOT NULL
     AND v_last_verified + interval '3 minutes' > now() THEN
    RETURN jsonb_build_object(
      'success', false, 'code', 'cooldown',
      'cooldownSeconds', greatest(ceil(extract(epoch FROM (v_last_verified + interval '3 minutes' - now())))::integer, 0)
    );
  END IF;

  INSERT INTO public.daily_monetag_task_sessions
    (user_id, ymid, expires_at, reward_amount, monetag_zone_id)
  VALUES (
    p_user_id, gen_random_uuid()::text, now() + interval '10 minutes',
    v_settings.daily_monetag_task_reward, v_settings.monetag_zone_id
  )
  RETURNING * INTO v_session;

  RETURN jsonb_build_object(
    'success', true, 'sessionId', v_session.id, 'ymid', v_session.ymid,
    'status', v_session.status, 'expiresAt', v_session.expires_at,
    'reward', v_session.reward_amount
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_monetag_daily_task_rewards(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_session public.daily_monetag_task_sessions%ROWTYPE;
  v_day text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_day_start timestamptz := date_trunc('day', timezone('UTC', now())) AT TIME ZONE 'UTC';
  v_day_end timestamptz := (date_trunc('day', timezone('UTC', now())) + interval '1 day') AT TIME ZONE 'UTC';
  v_count integer;
  v_claim_id uuid;
  v_claimed_count integer := 0;
  v_total_reward numeric(20, 4) := 0;
  v_wallet_after numeric(20, 4);
  v_earned_after numeric(20, 4);
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review')
     OR COALESCE(v_profile.risk_score, 0) >= 60 THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR v_settings.daily_monetag_task_daily_limit NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;

  SELECT count(*)::integer INTO v_count
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id
    AND status IN ('VERIFIED', 'CLAIMED')
    AND verified_at >= v_day_start
    AND verified_at < v_day_end;
  IF v_count < v_settings.daily_monetag_task_daily_limit THEN
    RETURN jsonb_build_object(
      'success', false, 'code', 'not_ready',
      'completionCount', v_count,
      'dailyLimit', v_settings.daily_monetag_task_daily_limit
    );
  END IF;

  v_wallet_after := COALESCE(v_profile.wallet_balance, 0);
  v_earned_after := COALESCE(v_profile.earned_balance, 0);

  FOR v_session IN
    SELECT * FROM public.daily_monetag_task_sessions
    WHERE user_id = p_user_id
      AND status = 'VERIFIED'
      AND verified_at >= v_day_start
      AND verified_at < v_day_end
    ORDER BY verified_at, id
    FOR UPDATE
  LOOP
    INSERT INTO public.daily_mission_claims
      (user_id, task_key, period_key, reward_amount, source_reference_id)
    VALUES (
      p_user_id, 'monetag_task', v_day || ':monetag:' || v_session.id::text,
      v_session.reward_amount, v_session.id
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_claim_id;

    UPDATE public.daily_monetag_task_sessions
    SET status = 'CLAIMED', claimed_at = COALESCE(claimed_at, now())
    WHERE id = v_session.id;

    IF v_claim_id IS NULL THEN
      CONTINUE;
    END IF;

    v_claimed_count := v_claimed_count + 1;
    v_total_reward := v_total_reward + v_session.reward_amount;
    v_wallet_after := v_wallet_after + v_session.reward_amount;
    v_earned_after := v_earned_after + v_session.reward_amount;

    INSERT INTO public.transactions (
      user_id, type, amount, balance_after, balance_type, description,
      reference_id, metadata, ledger_status
    )
    VALUES (
      p_user_id, 'task', v_session.reward_amount, v_wallet_after, 'earned',
      'Daily mission: Monetag Rewarded Popup', v_claim_id::text,
      jsonb_build_object(
        'daily_mission', 'monetag_task',
        'provider', 'monetag',
        'session_id', v_session.id,
        'ymid', v_session.ymid,
        'period', v_day,
        'daily_limit', v_settings.daily_monetag_task_daily_limit,
        'verification', 'valued_postback'
      ),
      'confirmed'
    );
  END LOOP;

  IF v_claimed_count = 0 THEN
    RETURN jsonb_build_object(
      'success', true, 'duplicate', true, 'totalReward', 0,
      'completionCount', v_count,
      'dailyLimit', v_settings.daily_monetag_task_daily_limit
    );
  END IF;

  UPDATE public.profiles
  SET wallet_balance = v_wallet_after,
      earned_balance = v_earned_after,
      total_earned = COALESCE(total_earned, 0) + v_total_reward,
      updated_at = now()
  WHERE id = p_user_id;

  RETURN jsonb_build_object(
    'success', true,
    'totalReward', v_total_reward,
    'claimedCount', v_claimed_count,
    'completionCount', v_count,
    'dailyLimit', v_settings.daily_monetag_task_daily_limit,
    'walletBalance', v_wallet_after
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_monetag_daily_task(
  p_user_id uuid,
  p_session_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status
  FROM public.daily_monetag_task_sessions
  WHERE id = p_session_id AND user_id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'unknown_session');
  END IF;
  IF v_status NOT IN ('VERIFIED', 'CLAIMED') THEN
    RETURN jsonb_build_object('success', false, 'code', 'not_verified');
  END IF;
  RETURN public.claim_monetag_daily_task_rewards(p_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_monetag_daily_task_postback(
  p_ymid text,
  p_zone_id text,
  p_sub_zone_id text,
  p_event_type text,
  p_reward_event_type text,
  p_telegram_id bigint,
  p_request_var text,
  p_estimated_price numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.platform_settings%ROWTYPE;
  v_session public.daily_monetag_task_sessions%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_day_start timestamptz := date_trunc('day', timezone('UTC', now())) AT TIME ZONE 'UTC';
  v_day_end timestamptz := (date_trunc('day', timezone('UTC', now())) + interval '1 day') AT TIME ZONE 'UTC';
  v_completion_count integer;
BEGIN
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR NULLIF(btrim(v_settings.monetag_zone_id), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;
  IF p_reward_event_type IS DISTINCT FROM 'valued' THEN
    RETURN jsonb_build_object('success', false, 'code', 'not_valued');
  END IF;
  IF p_ymid IS NULL OR length(p_ymid) > 128
     OR p_zone_id IS DISTINCT FROM v_settings.monetag_zone_id
     OR (NULLIF(btrim(v_settings.daily_monetag_task_sub_zone_id), '') IS NOT NULL
         AND p_event_type = 'impression'
         AND p_sub_zone_id IS DISTINCT FROM v_settings.daily_monetag_task_sub_zone_id)
     OR p_request_var IS DISTINCT FROM 'visit_sponsored_task'
     OR p_sub_zone_id IS NULL OR btrim(p_sub_zone_id) = '' OR length(p_sub_zone_id) > 128
     OR p_event_type IS NULL OR length(p_event_type) > 128
     OR p_telegram_id IS NULL OR p_telegram_id <= 0
     OR p_estimated_price IS NULL OR p_estimated_price < 0 THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_postback');
  END IF;

  SELECT * INTO v_session
  FROM public.daily_monetag_task_sessions
  WHERE ymid = p_ymid
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'unknown_ymid');
  END IF;
  IF p_zone_id IS DISTINCT FROM v_session.monetag_zone_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_postback');
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_session.user_id;
  IF NOT FOUND OR v_profile.telegram_id IS DISTINCT FROM p_telegram_id THEN
    RETURN jsonb_build_object('success', false, 'code', 'telegram_user_mismatch');
  END IF;
  IF v_session.status = 'CLAIMED' OR v_session.status = 'VERIFIED' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'status', v_session.status);
  END IF;
  IF v_session.status NOT IN ('READY', 'PENDING') OR v_session.expires_at <= now() THEN
    UPDATE public.daily_monetag_task_sessions SET status = 'EXPIRED'
    WHERE id = v_session.id AND status IN ('READY', 'PENDING');
    RETURN jsonb_build_object('success', false, 'code', 'expired');
  END IF;
  IF v_profile.is_banned OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review')
     OR COALESCE(v_profile.risk_score, 0) >= 60 THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT count(*)::integer INTO v_completion_count
  FROM public.daily_monetag_task_sessions
  WHERE user_id = v_session.user_id
    AND status IN ('VERIFIED', 'CLAIMED')
    AND verified_at >= v_day_start
    AND verified_at < v_day_end;
  IF v_completion_count >= v_settings.daily_monetag_task_daily_limit THEN
    UPDATE public.daily_monetag_task_sessions
    SET status = 'EXPIRED'
    WHERE id = v_session.id;
    RETURN jsonb_build_object('success', false, 'code', 'daily_limit');
  END IF;

  UPDATE public.daily_monetag_task_sessions
  SET status = 'VERIFIED',
      verified_at = now(),
      monetag_zone_id = p_zone_id,
      monetag_sub_zone_id = p_sub_zone_id,
      monetag_event_type = p_event_type,
      monetag_reward_event_type = p_reward_event_type,
      monetag_telegram_id = p_telegram_id,
      monetag_request_var = p_request_var,
      monetag_estimated_price = p_estimated_price,
      postback_received_at = now()
  WHERE id = v_session.id;

  RETURN jsonb_build_object('success', true, 'duplicate', false, 'status', 'VERIFIED');
END;
$$;

REVOKE ALL ON FUNCTION public.claim_monetag_daily_task_rewards(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_monetag_daily_task_rewards(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

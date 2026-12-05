ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS daily_monetag_task_sub_zone_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS daily_monetag_task_daily_limit integer NOT NULL DEFAULT 2;

ALTER TABLE public.platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_daily_monetag_task_daily_limit_check,
  ADD CONSTRAINT platform_settings_daily_monetag_task_daily_limit_check
    CHECK (daily_monetag_task_daily_limit BETWEEN 1 AND 10);

CREATE TABLE IF NOT EXISTS public.daily_monetag_task_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  ymid text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'READY'
    CHECK (status IN ('READY', 'PENDING', 'VERIFIED', 'CLAIMED', 'EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  opened_at timestamptz,
  expires_at timestamptz NOT NULL,
  verified_at timestamptz,
  claimed_at timestamptz,
  reward_amount numeric(20, 4) NOT NULL CHECK (reward_amount > 0),
  monetag_zone_id text,
  monetag_sub_zone_id text,
  monetag_event_type text,
  monetag_reward_event_type text,
  monetag_telegram_id bigint,
  monetag_request_var text,
  monetag_estimated_price numeric,
  postback_received_at timestamptz
);

CREATE INDEX IF NOT EXISTS daily_monetag_task_sessions_user_created_idx
  ON public.daily_monetag_task_sessions (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS daily_monetag_task_one_active_user_idx
  ON public.daily_monetag_task_sessions (user_id)
  WHERE status IN ('READY', 'PENDING', 'VERIFIED');

ALTER TABLE public.daily_monetag_task_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_monetag_task_sessions FROM PUBLIC, anon, authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS daily_mission_claims_monetag_source_uidx
  ON public.daily_mission_claims (source_reference_id)
  WHERE task_key = 'adsgram_task' AND period_key LIKE '%:monetag:%';

CREATE OR REPLACE FUNCTION public.monetag_daily_task_status(p_user_id uuid)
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
  v_completion_count integer := 0;
  v_limit integer;
  v_reward numeric(20, 4);
  v_last_claim timestamptz;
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

  SELECT count(*)::integer INTO v_completion_count
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id
    AND task_key = 'adsgram_task'
    AND period_key LIKE v_today || ':monetag:%';

  SELECT max(created_at) INTO v_last_claim
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id AND task_key = 'adsgram_task'
    AND period_key LIKE '%:monetag:%';

  SELECT * INTO v_session
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id AND status IN ('READY', 'PENDING', 'VERIFIED')
  ORDER BY created_at DESC
  LIMIT 1;

  v_limit := v_settings.daily_monetag_task_daily_limit;
  v_reward := v_settings.daily_adsgram_task_reward;
  v_configured :=
    v_settings.daily_missions_enabled
    AND v_settings.daily_adsgram_task_enabled
    AND v_settings.monetag_enabled
    AND v_reward > 0
    AND NULLIF(btrim(v_settings.monetag_zone_id), '') IS NOT NULL
    AND NULLIF(btrim(v_settings.monetag_sdk_url), '') IS NOT NULL;

  IF v_profile.is_banned
     OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    v_status := 'unavailable';
    v_reason := 'This account is not eligible for the sponsored task.';
  ELSIF v_session.id IS NOT NULL AND v_session.status = 'VERIFIED' THEN
    v_status := 'reward_available';
    IF v_completion_count >= v_limit THEN
      v_reason := 'The daily limit is reached. This verified reward will be claimable after 00:00 UTC.';
    ELSIF v_last_claim IS NOT NULL AND v_last_claim + interval '3 minutes' > now() THEN
      v_reason := 'The three-minute cooldown is active. The verified reward remains available.';
    END IF;
  ELSIF v_session.id IS NOT NULL AND v_session.status = 'PENDING' THEN
    v_status := 'verification_pending';
  ELSIF NOT v_configured THEN
    v_status := 'unavailable';
    v_reason := 'The Monetag sponsored task is disabled or not configured.';
  ELSIF v_completion_count >= v_limit THEN
    v_status := 'completed';
    v_reason := 'The daily sponsored task limit has been reached.';
  ELSIF v_session.id IS NOT NULL AND v_session.status = 'READY' THEN
    v_status := 'available';
  ELSIF v_last_claim IS NOT NULL AND v_last_claim + interval '3 minutes' > now() THEN
    v_status := 'cooldown';
    v_reason := 'The three-minute sponsored task cooldown is active.';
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
    'enabled', v_configured OR v_session.id IS NOT NULL,
    'status', v_status,
    'reason', v_reason,
    'reward', v_reward,
    'completionCount', v_completion_count,
    'dailyLimit', v_limit,
    'remainingCompletions', greatest(v_limit - v_completion_count, 0),
    'cooldownSeconds', CASE
      WHEN v_last_claim IS NOT NULL AND v_last_claim + interval '3 minutes' > now()
        THEN greatest(ceil(extract(epoch FROM (v_last_claim + interval '3 minutes' - now())))::integer, 0)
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
  v_today text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_count integer;
  v_last_claim timestamptz;
  v_session public.daily_monetag_task_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review')
     OR v_profile.telegram_id IS NULL OR v_profile.telegram_id <= 0 THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_adsgram_task_enabled
     OR NOT v_settings.monetag_enabled
     OR v_settings.daily_adsgram_task_reward <= 0
     OR NULLIF(btrim(v_settings.monetag_zone_id), '') IS NULL
     OR NULLIF(btrim(v_settings.monetag_sdk_url), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;
  IF v_settings.daily_monetag_task_daily_limit < 1
     OR v_settings.daily_monetag_task_daily_limit > 10 THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_task_limit');
  END IF;

  UPDATE public.daily_monetag_task_sessions
  SET status = 'EXPIRED'
  WHERE user_id = p_user_id AND status IN ('READY', 'PENDING') AND expires_at <= now();

  SELECT * INTO v_session
  FROM public.daily_monetag_task_sessions
  WHERE user_id = p_user_id AND status IN ('READY', 'PENDING', 'VERIFIED')
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true, 'sessionId', v_session.id, 'ymid', v_session.ymid,
      'status', v_session.status, 'expiresAt', v_session.expires_at
    );
  END IF;

  SELECT count(*)::integer INTO v_count
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id AND task_key = 'adsgram_task'
    AND period_key LIKE v_today || ':monetag:%';
  IF v_count >= v_settings.daily_monetag_task_daily_limit THEN
    RETURN jsonb_build_object(
      'success', false, 'code', 'daily_limit',
      'completionCount', v_count, 'dailyLimit', v_settings.daily_monetag_task_daily_limit
    );
  END IF;

  SELECT max(created_at) INTO v_last_claim
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id AND task_key = 'adsgram_task'
    AND period_key LIKE '%:monetag:%';
  IF v_last_claim IS NOT NULL AND v_last_claim + interval '3 minutes' > now() THEN
    RETURN jsonb_build_object(
      'success', false, 'code', 'cooldown',
      'cooldownSeconds', greatest(ceil(extract(epoch FROM (v_last_claim + interval '3 minutes' - now())))::integer, 0)
    );
  END IF;

  INSERT INTO public.daily_monetag_task_sessions
    (user_id, ymid, expires_at, reward_amount, monetag_zone_id)
  VALUES (
    p_user_id, gen_random_uuid()::text, now() + interval '10 minutes',
    v_settings.daily_adsgram_task_reward, v_settings.monetag_zone_id
  )
  RETURNING * INTO v_session;

  RETURN jsonb_build_object(
    'success', true, 'sessionId', v_session.id, 'ymid', v_session.ymid,
    'status', v_session.status, 'expiresAt', v_session.expires_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.open_monetag_daily_task(
  p_user_id uuid,
  p_session_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.daily_monetag_task_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_session
  FROM public.daily_monetag_task_sessions
  WHERE id = p_session_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'unknown_session');
  END IF;
  IF v_session.status = 'VERIFIED' THEN
    RETURN jsonb_build_object('success', true, 'status', 'VERIFIED');
  END IF;
  IF v_session.status = 'PENDING' THEN
    RETURN jsonb_build_object('success', true, 'status', 'PENDING');
  END IF;
  IF v_session.status <> 'READY' OR v_session.expires_at <= now() THEN
    UPDATE public.daily_monetag_task_sessions SET status = 'EXPIRED'
    WHERE id = p_session_id AND status = 'READY';
    RETURN jsonb_build_object('success', false, 'code', 'expired');
  END IF;

  UPDATE public.daily_monetag_task_sessions
  SET status = 'PENDING', opened_at = now()
  WHERE id = p_session_id;
  RETURN jsonb_build_object('success', true, 'status', 'PENDING');
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_monetag_daily_task(p_user_id uuid, p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_session public.daily_monetag_task_sessions%ROWTYPE;
  v_today text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_count integer;
  v_last_claim timestamptz;
  v_claim_id uuid;
  v_wallet_after numeric(20, 4);
  v_earned_after numeric(20, 4);
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT * INTO v_session
  FROM public.daily_monetag_task_sessions
  WHERE id = p_session_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'unknown_session');
  END IF;
  IF v_session.status = 'CLAIMED' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'reward', v_session.reward_amount);
  END IF;
  IF v_session.status <> 'VERIFIED' THEN
    RETURN jsonb_build_object('success', false, 'code', 'not_verified');
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR v_settings.daily_monetag_task_daily_limit NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;

  SELECT count(*)::integer INTO v_count
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id AND task_key = 'adsgram_task'
    AND period_key LIKE v_today || ':monetag:%';
  IF v_count >= v_settings.daily_monetag_task_daily_limit THEN
    RETURN jsonb_build_object(
      'success', false, 'code', 'daily_limit',
      'completionCount', v_count, 'dailyLimit', v_settings.daily_monetag_task_daily_limit
    );
  END IF;

  SELECT max(created_at) INTO v_last_claim
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id AND task_key = 'adsgram_task'
    AND period_key LIKE '%:monetag:%';
  IF v_last_claim IS NOT NULL AND v_last_claim + interval '3 minutes' > now() THEN
    RETURN jsonb_build_object(
      'success', false, 'code', 'cooldown',
      'cooldownSeconds', greatest(ceil(extract(epoch FROM (v_last_claim + interval '3 minutes' - now())))::integer, 0)
    );
  END IF;

  INSERT INTO public.daily_mission_claims
    (user_id, task_key, period_key, reward_amount, source_reference_id)
  VALUES
    (p_user_id, 'adsgram_task', v_today || ':monetag:' || v_session.id::text,
     v_session.reward_amount, v_session.id)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_claim_id;
  IF v_claim_id IS NULL THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'reward', v_session.reward_amount);
  END IF;

  v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_session.reward_amount;
  v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_session.reward_amount;
  UPDATE public.profiles
  SET wallet_balance = v_wallet_after,
      earned_balance = v_earned_after,
      total_earned = COALESCE(total_earned, 0) + v_session.reward_amount,
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, balance_type, description,
    reference_id, metadata, ledger_status
  )
  VALUES (
    p_user_id, 'task', v_session.reward_amount, v_wallet_after, 'earned',
    'Daily mission: Monetag sponsored task', v_claim_id::text,
    jsonb_build_object(
      'daily_mission', 'adsgram_task',
      'provider', 'monetag',
      'session_id', v_session.id,
      'ymid', v_session.ymid,
      'period', v_today,
      'daily_limit', v_settings.daily_monetag_task_daily_limit,
      'verification', 'valued_postback'
    ),
    'confirmed'
  );

  UPDATE public.daily_monetag_task_sessions
  SET status = 'CLAIMED', claimed_at = now()
  WHERE id = p_session_id;

  RETURN jsonb_build_object(
    'success', true, 'reward', v_session.reward_amount,
    'completionCount', v_count + 1,
    'dailyLimit', v_settings.daily_monetag_task_daily_limit,
    'walletBalance', v_wallet_after
  );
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
BEGIN
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR NOT v_settings.monetag_enabled
     OR NULLIF(btrim(v_settings.monetag_zone_id), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;
  IF p_reward_event_type IS DISTINCT FROM 'valued' THEN
    RETURN jsonb_build_object('success', false, 'code', 'not_valued');
  END IF;
  IF p_ymid IS NULL OR length(p_ymid) > 128
     OR p_zone_id IS DISTINCT FROM v_settings.monetag_zone_id
     OR p_sub_zone_id IS DISTINCT FROM v_settings.daily_monetag_task_sub_zone_id
     OR p_request_var IS DISTINCT FROM 'visit_sponsored_task'
     OR p_sub_zone_id IS NULL OR length(p_sub_zone_id) > 128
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
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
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

REVOKE ALL ON FUNCTION public.monetag_daily_task_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_monetag_daily_task(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.open_monetag_daily_task(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_monetag_daily_task(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_monetag_daily_task_postback(text, text, text, text, text, bigint, text, numeric)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.monetag_daily_task_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_monetag_daily_task(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.open_monetag_daily_task(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_monetag_daily_task(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_monetag_daily_task_postback(text, text, text, text, text, bigint, text, numeric)
  TO service_role;

NOTIFY pgrst, 'reload schema';

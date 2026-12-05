CREATE TABLE public.adsgram_task_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_date date NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'cancelled', 'claimed')),
  claimed_at timestamptz,
  claim_id uuid REFERENCES public.daily_mission_claims(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX adsgram_task_sessions_user_period_idx
  ON public.adsgram_task_sessions (user_id, period_date, started_at DESC);

ALTER TABLE public.adsgram_task_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.adsgram_task_sessions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.start_adsgram_task_session(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_today date := timezone('UTC', now())::date;
  v_attempt_count integer := 0;
  v_completion_count integer := 0;
  v_active_session public.adsgram_task_sessions%ROWTYPE;
  v_session_id uuid;
  v_session_ends_at timestamptz;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_user');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_adsgram_task_enabled
     OR v_settings.daily_adsgram_task_reward <= 0
     OR NULLIF(btrim(v_settings.adsgram_task_block_id), '') IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;
  IF v_settings.daily_adsgram_task_daily_limit < 1
     OR v_settings.daily_adsgram_task_daily_limit > 10 THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_task_limit');
  END IF;

  UPDATE public.adsgram_task_sessions
  SET status = 'cancelled'
  WHERE user_id = p_user_id
    AND period_date < v_today
    AND status = 'active';

  SELECT count(*)::integer INTO v_attempt_count
  FROM public.adsgram_task_sessions
  WHERE user_id = p_user_id
    AND period_date = v_today
    AND status <> 'cancelled';

  SELECT count(*)::integer INTO v_completion_count
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id
    AND task_key = 'adsgram_task'
    AND period_key LIKE to_char(v_today, 'YYYY-MM-DD') || ':adsgram:%';

  SELECT * INTO v_active_session
  FROM public.adsgram_task_sessions
  WHERE user_id = p_user_id
    AND period_date = v_today
    AND status = 'active'
    AND started_at > now() - interval '1 minute'
  ORDER BY started_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    v_session_ends_at := v_active_session.started_at + interval '1 minute';
    RETURN jsonb_build_object(
      'success', true,
      'code', 'in_progress',
      'sessionId', v_active_session.id,
      'sessionEndsAt', v_session_ends_at,
      'attemptCount', v_attempt_count,
      'completionCount', v_completion_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit
    );
  END IF;

  IF v_attempt_count >= v_settings.daily_adsgram_task_daily_limit THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'daily_limit',
      'attemptCount', v_attempt_count,
      'completionCount', v_completion_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit
    );
  END IF;

  INSERT INTO public.adsgram_task_sessions (user_id, period_date)
  VALUES (p_user_id, v_today)
  RETURNING id, started_at + interval '1 minute'
  INTO v_session_id, v_session_ends_at;

  RETURN jsonb_build_object(
    'success', true,
    'code', 'started',
    'sessionId', v_session_id,
    'sessionEndsAt', v_session_ends_at,
    'attemptCount', v_attempt_count + 1,
    'completionCount', v_completion_count,
    'dailyLimit', v_settings.daily_adsgram_task_daily_limit
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_adsgram_task_session(
  p_user_id uuid,
  p_session_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_session public.adsgram_task_sessions%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_session_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_request');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT * INTO v_session
  FROM public.adsgram_task_sessions
  WHERE id = p_session_id
    AND user_id = p_user_id
    AND status = 'active'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'code', 'session_not_active');
  END IF;

  IF v_session.started_at <= now() - interval '1 minute' THEN
    RETURN jsonb_build_object(
      'success', true,
      'code', 'claimable',
      'cancelled', false,
      'sessionEndsAt', v_session.started_at + interval '1 minute'
    );
  END IF;

  UPDATE public.adsgram_task_sessions
  SET status = 'cancelled'
  WHERE id = v_session.id;

  RETURN jsonb_build_object(
    'success', true,
    'code', 'cancelled',
    'cancelled', true,
    'sessionEndsAt', v_session.started_at + interval '1 minute'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.adsgram_task_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_today date := timezone('UTC', now())::date;
  v_completion_count integer := 0;
  v_attempt_count integer := 0;
  v_claimable_count integer := 0;
  v_session_id uuid;
  v_session_ends_at timestamptz;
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
  INTO v_completion_count
  FROM public.daily_mission_claims
  WHERE user_id = p_user_id
    AND task_key = 'adsgram_task'
    AND period_key LIKE to_char(v_today, 'YYYY-MM-DD') || ':adsgram:%';

  SELECT
    count(*) FILTER (WHERE status <> 'cancelled')::integer,
    count(*) FILTER (
      WHERE status = 'active' AND started_at <= now() - interval '1 minute'
    )::integer,
    max(started_at + interval '1 minute') FILTER (
      WHERE status = 'active' AND started_at > now() - interval '1 minute'
    )
  INTO v_attempt_count, v_claimable_count, v_session_ends_at
  FROM public.adsgram_task_sessions
  WHERE user_id = p_user_id
    AND period_date = v_today;

  SELECT id INTO v_session_id
  FROM public.adsgram_task_sessions
  WHERE user_id = p_user_id
    AND period_date = v_today
    AND status = 'active'
    AND started_at > now() - interval '1 minute'
  ORDER BY started_at DESC
  LIMIT 1;

  IF NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_adsgram_task_enabled
     OR v_settings.daily_adsgram_task_reward <= 0
     OR NULLIF(btrim(v_settings.adsgram_task_block_id), '') IS NULL THEN
    v_status := 'unavailable';
    v_reason := 'Sponsored Task mission is not enabled or configured.';
  ELSIF v_claimable_count > 0 THEN
    v_status := 'claimable';
    v_reason := 'The one-minute Adsgram Task session is complete. Claim your reward.';
  ELSIF v_session_ends_at IS NOT NULL THEN
    v_status := 'in_progress';
    v_reason := 'Stay on the sponsored task destination until the one-minute timer ends.';
  ELSIF v_completion_count >= v_settings.daily_adsgram_task_daily_limit THEN
    v_status := 'claimed';
    v_reason := 'The daily Adsgram Task completion limit has been reached.';
  ELSE
    v_status := 'not_started';
    v_reason := NULL;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', v_status,
    'reason', v_reason,
    'period', to_char(v_today, 'YYYY-MM-DD'),
    'completionCount', v_completion_count,
    'claimableCount', v_claimable_count,
    'attemptCount', v_attempt_count,
    'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
    'remainingCompletions', greatest(v_settings.daily_adsgram_task_daily_limit - v_attempt_count, 0),
    'sessionId', v_session_id,
    'sessionEndsAt', v_session_ends_at,
    'cooldownUntil', v_session_ends_at,
    'cooldownSeconds', CASE
      WHEN v_session_ends_at IS NOT NULL
        THEN greatest(ceil(extract(epoch FROM (v_session_ends_at - now())))::integer, 0)
      ELSE 0
    END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_adsgram_task_reward(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'success', false,
    'credited', false,
    'code', 'callback_disabled'
  );
$$;

REVOKE ALL ON FUNCTION public.start_adsgram_task_session(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_adsgram_task_session(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.adsgram_task_status(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_adsgram_task_reward(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_adsgram_task_session(uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_adsgram_task_session(uuid, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.adsgram_task_status(uuid)
  TO service_role;

DO $migration$
DECLARE
  v_definition text;
  v_declarations text;
  v_adsgram_branch text;
  v_fixed_definition text;
BEGIN
  SELECT pg_get_functiondef(
    'public.claim_daily_missions(uuid,boolean)'::regprocedure
  ) INTO v_definition;

  v_declarations := '  v_boost_id uuid;';
  IF (length(v_definition) - length(replace(v_definition, v_declarations, '')))
      / length(v_declarations) <> 1 THEN
    RAISE EXCEPTION 'Daily mission claim declarations changed; timed Adsgram migration aborted';
  END IF;

  v_adsgram_branch := $old$
  IF NOT v_settings.daily_adsgram_task_enabled THEN
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'adsgram_task', 'reason', 'Mission is disabled.'));
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'adsgram_task', 'reason', 'No documented server-verifiable, idempotent Adsgram Task completion callback is configured.'));
  END IF;$old$;
  IF (length(v_definition) - length(replace(v_definition, v_adsgram_branch, '')))
      / length(v_adsgram_branch) <> 1 THEN
    RAISE EXCEPTION 'Daily mission Adsgram branch changed; timed Adsgram migration aborted';
  END IF;

  v_fixed_definition := replace(
    v_definition,
    v_declarations,
    $new$  v_adsgram_session public.adsgram_task_sessions%ROWTYPE;
  v_adsgram_slot integer;
  v_adsgram_claimed boolean := false;
  v_boost_id uuid;$new$
  );

  v_fixed_definition := replace(
    v_fixed_definition,
    v_adsgram_branch,
    $new$  IF NOT v_settings.daily_adsgram_task_enabled
     OR v_settings.daily_adsgram_task_reward <= 0
     OR NULLIF(btrim(v_settings.adsgram_task_block_id), '') IS NULL THEN
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'adsgram_task', 'reason', 'Mission is disabled or not configured.'));
  ELSE
    SELECT count(*)::integer + 1 INTO v_adsgram_slot
    FROM public.daily_mission_claims
    WHERE user_id = p_user_id
      AND task_key = 'adsgram_task'
      AND period_key LIKE v_today || ':adsgram:%';

    FOR v_adsgram_session IN
      SELECT * FROM public.adsgram_task_sessions
      WHERE user_id = p_user_id
        AND period_date = (now() AT TIME ZONE 'UTC')::date
        AND status = 'active'
        AND started_at <= now() - interval '1 minute'
      ORDER BY started_at
      FOR UPDATE
    LOOP
      v_reward := v_settings.daily_adsgram_task_reward;
      INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount)
      VALUES (
        p_user_id,
        'adsgram_task',
        v_today || ':adsgram:' || v_adsgram_slot::text,
        v_reward
      )
      ON CONFLICT (user_id, task_key, period_key) DO NOTHING
      RETURNING id INTO v_claim_id;

      IF v_claim_id IS NOT NULL THEN
        v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
        v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;
        UPDATE public.profiles
        SET wallet_balance = v_wallet_after,
            earned_balance = v_earned_after,
            total_earned = COALESCE(total_earned, 0) + v_reward,
            updated_at = now()
        WHERE id = p_user_id;
        INSERT INTO public.transactions
          (user_id, type, amount, balance_after, balance_type, description,
           reference_id, metadata, ledger_status)
        VALUES
          (p_user_id, 'task', v_reward, v_wallet_after, 'earned',
           'Daily mission: Adsgram sponsored task', v_claim_id,
           jsonb_build_object(
             'daily_mission', 'adsgram_task',
             'period', v_today,
             'session_id', v_adsgram_session.id,
             'session_started_at', v_adsgram_session.started_at,
             'minimum_duration_seconds', 60
           ),
           'confirmed');
        UPDATE public.adsgram_task_sessions
        SET status = 'claimed', claimed_at = now(), claim_id = v_claim_id
        WHERE id = v_adsgram_session.id;
        v_profile.wallet_balance := v_wallet_after;
        v_profile.earned_balance := v_earned_after;
        v_claims := v_claims || jsonb_build_array(
          jsonb_build_object('id', 'adsgram_task', 'reward', v_reward)
        );
        v_total := v_total + v_reward;
        v_adsgram_claimed := true;
        v_adsgram_slot := v_adsgram_slot + 1;
      END IF;
    END LOOP;

    IF NOT v_adsgram_claimed THEN
      v_unavailable := v_unavailable || jsonb_build_array(
        jsonb_build_object(
          'id', 'adsgram_task',
          'reason', 'Complete the one-minute Adsgram Task session before claiming.'
        )
      );
    END IF;
  END IF;$new$
  );
  EXECUTE v_fixed_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.claim_daily_missions(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_daily_missions(uuid, boolean)
  TO service_role;

NOTIFY pgrst, 'reload schema';

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS daily_channel_visit_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_channel_visit_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS daily_channel_visit_reward numeric(20, 4) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS daily_channel_visit_duration_seconds integer NOT NULL DEFAULT 15;

ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_daily_channel_visit_reward_check
    CHECK (daily_channel_visit_reward >= 0),
  ADD CONSTRAINT platform_settings_daily_channel_visit_duration_check
    CHECK (daily_channel_visit_duration_seconds BETWEEN 5 AND 300),
  ADD CONSTRAINT platform_settings_daily_channel_visit_url_check
    CHECK (
      daily_channel_visit_url = ''
      OR daily_channel_visit_url ~* '^https://t[.]me/FaucetX_officials(/[0-9]{1,20})?/?$'
    );

ALTER TABLE public.daily_mission_claims
  DROP CONSTRAINT daily_mission_claims_task_key_check,
  ADD CONSTRAINT daily_mission_claims_task_key_check
    CHECK (task_key IN (
      'channel_follow',
      'channel_reaction',
      'channel_visit',
      'mining_boost',
      'adsgram_task',
      'referral_milestone'
    ));

CREATE TABLE public.daily_mission_visit_sessions (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_key text NOT NULL,
  started_at timestamptz NOT NULL,
  cancelled_at timestamptz,
  PRIMARY KEY (user_id, period_key),
  CHECK (cancelled_at IS NULL OR cancelled_at >= started_at)
);

ALTER TABLE public.daily_mission_visit_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_mission_visit_sessions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.start_daily_channel_visit(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_period text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_started_at timestamptz;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authenticated user is required.');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is unavailable for missions.');
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND OR NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_channel_visit_enabled
     OR v_settings.daily_channel_visit_reward <= 0
     OR NULLIF(btrim(v_settings.daily_channel_visit_url), '') IS NULL
     OR v_settings.daily_channel_visit_url !~* '^https://t[.]me/FaucetX_officials(/[0-9]{1,20})?/?$' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Channel visit mission is not configured.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.daily_mission_claims
    WHERE user_id = p_user_id
      AND task_key = 'channel_visit'
      AND period_key = v_period
  ) THEN
    RETURN jsonb_build_object('success', false, 'claimed', true, 'error', 'This visit mission has already been claimed today.');
  END IF;

  INSERT INTO public.daily_mission_visit_sessions (user_id, period_key, started_at)
  VALUES (p_user_id, v_period, now())
  ON CONFLICT (user_id, period_key) DO UPDATE
    SET started_at = EXCLUDED.started_at, cancelled_at = NULL
    WHERE public.daily_mission_visit_sessions.cancelled_at IS NOT NULL;

  SELECT started_at INTO v_started_at
  FROM public.daily_mission_visit_sessions
  WHERE user_id = p_user_id AND period_key = v_period;

  RETURN jsonb_build_object(
    'success', true,
    'startedAt', v_started_at,
    'durationSeconds', v_settings.daily_channel_visit_duration_seconds,
    'visitUrl', v_settings.daily_channel_visit_url
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_daily_channel_visit(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_period text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_started_at timestamptz;
  v_cancelled_at timestamptz;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authenticated user is required.');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is unavailable for missions.');
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Daily mission configuration is unavailable.');
  END IF;

  SELECT started_at, cancelled_at
  INTO v_started_at, v_cancelled_at
  FROM public.daily_mission_visit_sessions
  WHERE user_id = p_user_id AND period_key = v_period
  FOR UPDATE;
  IF NOT FOUND OR v_cancelled_at IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'cancelled', false);
  END IF;

  IF now() >= v_started_at + make_interval(secs => v_settings.daily_channel_visit_duration_seconds) THEN
    RETURN jsonb_build_object('success', true, 'cancelled', false, 'claimable', true);
  END IF;

  UPDATE public.daily_mission_visit_sessions
  SET cancelled_at = now()
  WHERE user_id = p_user_id AND period_key = v_period;

  RETURN jsonb_build_object('success', true, 'cancelled', true);
END;
$$;

REVOKE ALL ON FUNCTION public.start_daily_channel_visit(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_daily_channel_visit(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_daily_channel_visit(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_daily_channel_visit(uuid) TO service_role;

DO $migration$
DECLARE
  v_definition text;
  v_fixed_definition text;
  v_declaration text :=
    '  v_claim_id uuid;';
  v_claim_anchor text :=
    E'  RETURN jsonb_build_object(\n    ''success'', true,\n    ''dailyResetTimezone'', ''UTC'',\n    ''claims'', v_claims,';
  v_visit_claim text := $visit$
  IF NOT v_settings.daily_channel_visit_enabled
     OR v_settings.daily_channel_visit_reward <= 0
     OR NULLIF(btrim(v_settings.daily_channel_visit_url), '') IS NULL
     OR v_settings.daily_channel_visit_url !~* '^https://t[.]me/FaucetX_officials(/[0-9]{1,20})?/?$'
     OR v_settings.daily_channel_visit_duration_seconds NOT BETWEEN 5 AND 300 THEN
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_visit', 'reason', 'Channel visit mission is not configured.'));
  ELSIF EXISTS (
    SELECT 1 FROM public.daily_mission_claims
    WHERE user_id = p_user_id AND task_key = 'channel_visit' AND period_key = v_today
  ) THEN
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_visit', 'reason', 'This visit mission has already been claimed today.'));
  ELSE
    SELECT * INTO v_visit_session
    FROM public.daily_mission_visit_sessions
    WHERE user_id = p_user_id AND period_key = v_today
    FOR UPDATE;

    IF NOT FOUND OR v_visit_session.cancelled_at IS NOT NULL THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_visit', 'reason', 'Start the channel visit before claiming this mission.'));
    ELSIF now() < v_visit_session.started_at + make_interval(secs => v_settings.daily_channel_visit_duration_seconds) THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_visit', 'reason', 'The required channel visit time has not elapsed.'));
    ELSE
      v_reward := v_settings.daily_channel_visit_reward;
      INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount)
      VALUES (p_user_id, 'channel_visit', v_today, v_reward)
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
        INSERT INTO public.transactions (
          user_id, type, amount, balance_after, balance_type,
          description, reference_id, metadata, ledger_status
        ) VALUES (
          p_user_id, 'task', v_reward, v_wallet_after, 'earned',
          'Daily mission: FaucetX channel visit', v_claim_id,
          jsonb_build_object('daily_mission', 'channel_visit', 'period', v_today),
          'confirmed'
        );
        v_profile.wallet_balance := v_wallet_after;
        v_profile.earned_balance := v_earned_after;
        v_claims := v_claims || jsonb_build_array(jsonb_build_object('id', 'channel_visit', 'reward', v_reward));
        v_total := v_total + v_reward;
      ELSE
        v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_visit', 'reason', 'This visit mission has already been claimed today.'));
      END IF;
    END IF;
  END IF;

$visit$;
BEGIN
  SELECT pg_get_functiondef(
    'public.claim_daily_missions(uuid, boolean)'::regprocedure
  ) INTO v_definition;

  IF (length(v_definition) - length(replace(v_definition, v_declaration, '')))
      / length(v_declaration) <> 1 THEN
    RAISE EXCEPTION 'Daily mission claim declarations changed; migration aborted';
  END IF;
  IF (length(v_definition) - length(replace(v_definition, v_claim_anchor, '')))
      / length(v_claim_anchor) <> 1 THEN
    RAISE EXCEPTION 'Daily mission claim return anchor changed; migration aborted';
  END IF;

  v_fixed_definition := replace(
    v_definition,
    v_declaration,
    E'  v_claim_id uuid;\n  v_visit_session public.daily_mission_visit_sessions%ROWTYPE;'
  );
  v_fixed_definition := replace(
    v_fixed_definition,
    v_claim_anchor,
    v_visit_claim || v_claim_anchor
  );

  EXECUTE v_fixed_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.claim_daily_missions(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_daily_missions(uuid, boolean)
  TO service_role;

NOTIFY pgrst, 'reload schema';

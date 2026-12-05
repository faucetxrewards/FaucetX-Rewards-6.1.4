ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS daily_reaction_chat_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS daily_reaction_post_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS daily_reaction_required_emoji text NOT NULL DEFAULT '👍',
  ADD COLUMN IF NOT EXISTS daily_reaction_webhook_ready boolean NOT NULL DEFAULT false;

ALTER TABLE public.daily_mission_verifications
  DROP CONSTRAINT IF EXISTS daily_mission_verifications_task_key_check,
  ADD CONSTRAINT daily_mission_verifications_task_key_check
    CHECK (task_key IN ('channel_follow', 'channel_reaction'));

CREATE TABLE public.daily_reaction_webhook_updates (
  update_id bigint PRIMARY KEY CHECK (update_id >= 0),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0),
  chat_id bigint NOT NULL,
  message_id bigint NOT NULL CHECK (message_id > 0),
  event_at timestamptz NOT NULL,
  old_reactions jsonb NOT NULL CHECK (jsonb_typeof(old_reactions) = 'array'),
  new_reactions jsonb NOT NULL CHECK (jsonb_typeof(new_reactions) = 'array'),
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX daily_reaction_webhook_updates_user_post_idx
  ON public.daily_reaction_webhook_updates (user_id, chat_id, message_id, update_id DESC);

ALTER TABLE public.daily_reaction_webhook_updates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_reaction_webhook_updates FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.process_daily_reaction_update(
  p_update_id bigint,
  p_chat_id bigint,
  p_message_id bigint,
  p_telegram_user_id bigint,
  p_old_reactions jsonb,
  p_new_reactions jsonb,
  p_event_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.platform_settings%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_profile_count integer;
  v_period text;
  v_verified boolean;
  v_inserted_update_id bigint;
  v_required_emoji text;
BEGIN
  IF p_update_id IS NULL OR p_update_id < 0
     OR p_chat_id IS NULL
     OR p_message_id IS NULL OR p_message_id <= 0
     OR p_telegram_user_id IS NULL OR p_telegram_user_id <= 0
     OR p_event_at IS NULL
     OR jsonb_typeof(p_old_reactions) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_new_reactions) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('success', false, 'reason', 'Malformed Telegram reaction update');
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND
     OR NOT v_settings.daily_missions_enabled
     OR NOT v_settings.daily_reaction_enabled
     OR NOT v_settings.daily_reaction_webhook_ready
     OR v_settings.daily_reaction_reward <= 0
     OR v_settings.daily_reaction_chat_id !~ '^-100[0-9]{6,}$'
     OR v_settings.daily_reaction_chat_id <> p_chat_id::text
     OR v_settings.daily_reaction_post_id !~ '^[0-9]{1,20}$'
     OR v_settings.daily_reaction_post_id <> p_message_id::text
     OR NULLIF(btrim(v_settings.daily_reaction_post_url), '') IS NULL
     OR NULLIF(btrim(v_settings.daily_reaction_required_emoji), '') IS NULL THEN
    RETURN jsonb_build_object('success', true, 'ignored', true, 'reason', 'Reaction mission is disabled or this is not the configured post');
  END IF;

  SELECT count(*)::integer INTO v_profile_count
  FROM public.profiles
  WHERE telegram_id = p_telegram_user_id;
  IF v_profile_count <> 1 THEN
    RETURN jsonb_build_object('success', true, 'ignored', true, 'reason', 'Telegram user is not linked to exactly one FaucetX account');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE telegram_id = p_telegram_user_id
  FOR UPDATE;

  v_required_emoji := btrim(v_settings.daily_reaction_required_emoji);
  v_period := 'post:' || p_chat_id::text || ':' || p_message_id::text;
  SELECT NOT (
      COALESCE(v_profile.is_banned, false)
      OR COALESCE(v_profile.risk_level IN ('restricted', 'manual_review'), false)
    )
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_new_reactions) AS reaction
      WHERE reaction->>'type' = 'emoji'
        AND reaction->>'emoji' = v_required_emoji
  ) INTO v_verified;

  INSERT INTO public.daily_reaction_webhook_updates (
    update_id, user_id, telegram_user_id, chat_id, message_id,
    event_at, old_reactions, new_reactions
  ) VALUES (
    p_update_id, v_profile.id, p_telegram_user_id, p_chat_id, p_message_id,
    p_event_at, p_old_reactions, p_new_reactions
  )
  ON CONFLICT (update_id) DO NOTHING
  RETURNING update_id INTO v_inserted_update_id;

  IF v_inserted_update_id IS NULL THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true);
  END IF;

  INSERT INTO public.daily_mission_verifications (
    user_id, task_key, period_key, verified, verified_at, evidence
  ) VALUES (
    v_profile.id,
    'channel_reaction',
    v_period,
    v_verified,
    p_event_at,
    jsonb_build_object(
      'mission_key', 'channel_reaction',
      'chat_id', p_chat_id::text,
      'message_id', p_message_id::text,
      'telegram_user_id', p_telegram_user_id::text,
      'reaction', v_required_emoji,
      'new_reactions', p_new_reactions,
      'update_id', p_update_id::text,
      'event_at', p_event_at
    )
  )
  ON CONFLICT (user_id, task_key, period_key) DO UPDATE
  SET verified = EXCLUDED.verified,
      verified_at = EXCLUDED.verified_at,
      evidence = EXCLUDED.evidence
  WHERE COALESCE(
    (public.daily_mission_verifications.evidence->>'update_id')::bigint,
    -1
  ) < p_update_id;

  RETURN jsonb_build_object('success', true, 'verified', v_verified);
END;
$$;

REVOKE ALL ON FUNCTION public.process_daily_reaction_update(bigint, bigint, bigint, bigint, jsonb, jsonb, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_daily_reaction_update(bigint, bigint, bigint, bigint, jsonb, jsonb, timestamptz)
  TO service_role;

DO $migration$
DECLARE
  v_function_definition text;
  v_reaction_declarations text;
  v_reaction_initialization text;
  v_reaction_json text;
  v_fixed_definition text;
BEGIN
  SELECT pg_get_functiondef('public.daily_mission_status(uuid)'::regprocedure)
  INTO v_function_definition;

  v_reaction_declarations := $old$
  v_reaction_status text := 'unavailable';
  v_reaction_reason text := 'Telegram reaction updates are not configured for this bot; this reward is disabled.';$old$;
  IF (length(v_function_definition) - length(replace(v_function_definition, v_reaction_declarations, '')))
      / length(v_reaction_declarations) <> 1 THEN
    RAISE EXCEPTION 'Daily mission status function reaction declarations changed; migration aborted';
  END IF;

  v_reaction_initialization := $old$  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_mining_boost_enabled
     OR v_settings.daily_mining_boost_reward <= 0 THEN$old$;
  IF (length(v_function_definition) - length(replace(v_function_definition, v_reaction_initialization, '')))
      / length(v_reaction_initialization) <> 1 THEN
    RAISE EXCEPTION 'Daily mission status function insertion point changed; migration aborted';
  END IF;

  v_reaction_json := $old$        'reason', v_reaction_reason, 'period', v_today,
        'targetPostId', v_settings.daily_reaction_post_id$old$;
  IF (length(v_function_definition) - length(replace(v_function_definition, v_reaction_json, '')))
      / length(v_reaction_json) <> 1 THEN
    RAISE EXCEPTION 'Daily mission status reaction output changed; migration aborted';
  END IF;

  v_fixed_definition := replace(
    v_function_definition,
    v_reaction_declarations,
    $new$  v_reaction_status text;
  v_reaction_reason text;
  v_reaction_period text;
  v_reaction_verified boolean := false;
  v_reaction_claimed boolean := false;
  v_reaction_evidence jsonb;
  v_reaction_json_chat_id text;$new$
  );
  v_fixed_definition := replace(
    v_fixed_definition,
    v_reaction_initialization,
    $new$
  v_reaction_json_chat_id := NULLIF(btrim(v_settings.daily_reaction_chat_id), '');
  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_reaction_enabled
     OR NOT v_settings.daily_reaction_webhook_ready
     OR v_settings.daily_reaction_reward <= 0
     OR v_reaction_json_chat_id IS NULL
     OR v_reaction_json_chat_id !~ '^-100[0-9]{6,}$'
     OR v_settings.daily_reaction_post_id !~ '^[0-9]{1,20}$'
     OR NULLIF(btrim(v_settings.daily_reaction_post_url), '') IS NULL
     OR NULLIF(btrim(v_settings.daily_reaction_required_emoji), '') IS NULL THEN
    v_reaction_status := 'unavailable';
    v_reaction_reason := 'Reaction mission is disabled or its channel, post, URL, or required reaction is not configured.';
  ELSE
    v_reaction_period := 'post:' || v_reaction_json_chat_id || ':' || v_settings.daily_reaction_post_id;
    SELECT EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE user_id = p_user_id AND task_key = 'channel_reaction' AND period_key = v_reaction_period
    ) INTO v_reaction_claimed;
    SELECT COALESCE(
      verified
      AND evidence->>'mission_key' = 'channel_reaction'
      AND evidence->>'chat_id' = v_reaction_json_chat_id
      AND evidence->>'message_id' = v_settings.daily_reaction_post_id
      AND evidence->>'telegram_user_id' = v_profile.telegram_id::text
      AND evidence->>'reaction' = btrim(v_settings.daily_reaction_required_emoji),
      false
    ), evidence
    INTO v_reaction_verified, v_reaction_evidence
    FROM public.daily_mission_verifications
    WHERE user_id = p_user_id
      AND task_key = 'channel_reaction'
      AND period_key = v_reaction_period;
    v_reaction_verified := COALESCE(v_reaction_verified, false);

    IF v_reaction_claimed THEN
      v_reaction_status := 'claimed';
      v_reaction_reason := 'This post reaction mission has already been claimed.';
    ELSIF v_reaction_verified THEN
      v_reaction_status := 'claimable';
      v_reaction_reason := 'Telegram confirmed the required reaction on this post.';
    ELSE
      v_reaction_status := 'verification_pending';
      v_reaction_reason := 'Add the required reaction to the configured channel post, then verify again.';
    END IF;
  END IF;

  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_mining_boost_enabled
     OR v_settings.daily_mining_boost_reward <= 0 THEN$new$
  );
  v_fixed_definition := replace(
    v_fixed_definition,
    v_reaction_json,
    $new$        'reason', v_reaction_reason,
    'targetChatId', v_settings.daily_reaction_chat_id,
    'targetPostId', v_settings.daily_reaction_post_id,
        'targetPostUrl', v_settings.daily_reaction_post_url,
        'requiredReaction', v_settings.daily_reaction_required_emoji,
        'period', COALESCE(v_reaction_period, 'unconfigured')$new$
  );
  EXECUTE v_fixed_definition;
END;
$migration$;

DO $migration$
DECLARE
  v_function_definition text;
  v_reaction_branch text;
  v_reaction_settlement text;
  v_claim_declarations text;
  v_fixed_definition text;
  v_uuid_cast_count integer;
BEGIN
  SELECT pg_get_functiondef('public.claim_daily_missions(uuid)'::regprocedure)
  INTO v_function_definition;

  v_claim_declarations := $old$  v_follow_verified boolean;
  v_boost_id uuid;$old$;
  IF (length(v_function_definition) - length(replace(v_function_definition, v_claim_declarations, '')))
      / length(v_claim_declarations) <> 1 THEN
    RAISE EXCEPTION 'Daily mission claim function declarations changed; migration aborted';
  END IF;

  v_reaction_branch := $old$  IF NOT v_settings.daily_reaction_enabled OR NULLIF(btrim(v_settings.daily_reaction_post_id), '') IS NULL THEN
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reason', 'Reaction verification is not configured.'));
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reason', 'Telegram reaction updates are not configured for this bot.'));
  END IF;$old$;
  IF (length(v_function_definition) - length(replace(v_function_definition, v_reaction_branch, '')))
      / length(v_reaction_branch) <> 1 THEN
    RAISE EXCEPTION 'Daily mission claim reaction branch changed; migration aborted';
  END IF;

  v_fixed_definition := replace(
    v_function_definition,
    v_claim_declarations,
    $new$  v_follow_verified boolean;
  v_reaction_period text;
  v_reaction_verified boolean := false;
  v_reaction_evidence jsonb;
  v_reaction_chat_id text;
  v_boost_id uuid;$new$
  );
  v_fixed_definition := replace(
    v_fixed_definition,
    v_reaction_branch,
    $new$  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_reaction_enabled
     OR NOT v_settings.daily_reaction_webhook_ready
     OR NOT p_reaction_webhook_ready
     OR v_settings.daily_reaction_reward <= 0
     OR NULLIF(btrim(v_settings.daily_reaction_chat_id), '') IS NULL
     OR v_settings.daily_reaction_chat_id !~ '^-100[0-9]{6,}$'
     OR v_settings.daily_reaction_post_id !~ '^[0-9]{1,20}$'
     OR NULLIF(btrim(v_settings.daily_reaction_post_url), '') IS NULL
     OR NULLIF(btrim(v_settings.daily_reaction_required_emoji), '') IS NULL THEN
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reason', 'Reaction mission is disabled or its channel, post, URL, or required reaction is not configured.'));
  ELSE
    v_reaction_period := 'post:' || v_settings.daily_reaction_chat_id || ':' || v_settings.daily_reaction_post_id;
    IF EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE user_id = p_user_id AND task_key = 'channel_reaction' AND period_key = v_reaction_period
    ) THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reason', 'This post reaction mission has already been claimed.'));
    ELSE
      SELECT COALESCE(
        verified
        AND evidence->>'mission_key' = 'channel_reaction'
        AND evidence->>'chat_id' = v_settings.daily_reaction_chat_id
        AND evidence->>'message_id' = v_settings.daily_reaction_post_id
        AND evidence->>'telegram_user_id' = v_profile.telegram_id::text
        AND evidence->>'reaction' = btrim(v_settings.daily_reaction_required_emoji),
        false
      ), evidence
      INTO v_reaction_verified, v_reaction_evidence
      FROM public.daily_mission_verifications
      WHERE user_id = p_user_id
        AND task_key = 'channel_reaction'
        AND period_key = v_reaction_period
      FOR UPDATE;
      v_reaction_verified := COALESCE(v_reaction_verified, false);

      IF NOT v_reaction_verified THEN
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reason', 'No active, verified Telegram reaction exists for the configured post.'));
      ELSE
        v_reward := v_settings.daily_reaction_reward;
        INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount)
        VALUES (p_user_id, 'channel_reaction', v_reaction_period, v_reward)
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
            'Daily mission: Telegram channel post reaction', v_claim_id,
            jsonb_build_object(
              'daily_mission', 'channel_reaction',
              'period', v_reaction_period,
              'chat_id', v_settings.daily_reaction_chat_id,
              'message_id', v_settings.daily_reaction_post_id,
              'reaction', v_settings.daily_reaction_required_emoji
            ),
            'confirmed'
          );
          v_profile.wallet_balance := v_wallet_after;
          v_profile.earned_balance := v_earned_after;
          v_claims := v_claims || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reward', v_reward));
          v_total := v_total + v_reward;
        ELSE
          v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reason', 'This post reaction mission has already been claimed.'));
        END IF;
      END IF;
    END IF;
  END IF;$new$
  );

  v_uuid_cast_count := (
    length(v_fixed_definition)
    - length(replace(v_fixed_definition, 'v_claim_id::text', ''))
  ) / length('v_claim_id::text');
  IF v_uuid_cast_count NOT IN (0, 3) THEN
    RAISE EXCEPTION 'Expected zero or three existing mission claim UUID text casts, found %', v_uuid_cast_count;
  END IF;
  v_fixed_definition := replace(v_fixed_definition, 'v_claim_id::text', 'v_claim_id');
  IF (length(v_fixed_definition) - length(replace(
      v_fixed_definition,
      'CREATE OR REPLACE FUNCTION public.claim_daily_missions(p_user_id uuid)',
      ''
    ))) / length('CREATE OR REPLACE FUNCTION public.claim_daily_missions(p_user_id uuid)') <> 1 THEN
    RAISE EXCEPTION 'Daily mission claim function signature changed; migration aborted';
  END IF;
  v_fixed_definition := replace(
    v_fixed_definition,
    'CREATE OR REPLACE FUNCTION public.claim_daily_missions(p_user_id uuid)',
    'CREATE OR REPLACE FUNCTION public.claim_daily_missions(p_user_id uuid, p_reaction_webhook_ready boolean)'
  );
  EXECUTE v_fixed_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.claim_daily_missions(uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_daily_missions(uuid, boolean)
  TO service_role;

NOTIFY pgrst, 'reload schema';

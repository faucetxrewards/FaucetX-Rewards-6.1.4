DO $migration$
DECLARE
  v_pending record;
  v_profile public.profiles%ROWTYPE;
  v_claim_id uuid;
  v_reward numeric(20, 4);
  v_wallet_after numeric(20, 4);
  v_earned_after numeric(20, 4);
BEGIN
  FOR v_pending IN
    SELECT user_id, period_date, count(*)::integer AS completion_count,
      COALESCE(sum(reward_amount), 0)::numeric(20, 4) AS reward
    FROM public.adsgram_task_completions
    WHERE reward_claim_id IS NULL
    GROUP BY user_id, period_date
    ORDER BY user_id, period_date
  LOOP
    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = v_pending.user_id
    FOR UPDATE;

    IF NOT FOUND
       OR v_profile.is_banned
       OR v_profile.wallet_status IS DISTINCT FROM 'active'
       OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
      CONTINUE;
    END IF;

    v_reward := v_pending.reward;
    IF v_reward <= 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.daily_mission_claims (
      user_id,
      task_key,
      period_key,
      reward_amount
    )
    VALUES (
      v_pending.user_id,
      'adsgram_task',
      to_char(v_pending.period_date, 'YYYY-MM-DD') || ':adsgram:instant:backfill',
      v_reward
    )
    ON CONFLICT (user_id, task_key, period_key) DO NOTHING
    RETURNING id INTO v_claim_id;

    IF v_claim_id IS NULL THEN
      CONTINUE;
    END IF;

    v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
    v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;

    UPDATE public.profiles
    SET wallet_balance = v_wallet_after,
        earned_balance = v_earned_after,
        total_earned = COALESCE(total_earned, 0) + v_reward,
        updated_at = now()
    WHERE id = v_pending.user_id;

    INSERT INTO public.transactions (
      user_id,
      type,
      amount,
      balance_after,
      balance_type,
      description,
      reference_id,
      metadata,
      ledger_status
    )
    VALUES (
      v_pending.user_id,
      'task',
      v_reward,
      v_wallet_after,
      'earned',
      'Daily mission: Adsgram sponsored task rewards',
      v_claim_id,
      jsonb_build_object(
        'daily_mission', 'adsgram_task',
        'period', v_pending.period_date,
        'completion_count', v_pending.completion_count,
        'source', 'adsgram_instant_settlement_backfill'
      ),
      'confirmed'
    );

    UPDATE public.adsgram_task_completions
    SET reward_claim_id = v_claim_id
    WHERE user_id = v_pending.user_id
      AND period_date = v_pending.period_date
      AND reward_claim_id IS NULL;
  END LOOP;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.credit_adsgram_s2s_reward(
  p_telegram_id bigint
)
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
  v_completion_number integer;
  v_period_key text;
  v_reward numeric(20, 4);
  v_claim_id uuid;
  v_wallet_after numeric(20, 4);
  v_earned_after numeric(20, 4);
BEGIN
  IF p_telegram_id IS NULL OR p_telegram_id <= 0 THEN
    RETURN jsonb_build_object('success', false, 'code', 'invalid_user');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE telegram_id = p_telegram_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'user_not_found');
  END IF;

  IF v_profile.is_banned
     OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'code', 'account_unavailable');
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;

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

  SELECT count(*)::integer
  INTO v_completion_count
  FROM public.adsgram_task_completions
  WHERE user_id = v_profile.id
    AND period_date = v_today;

  IF v_completion_count >= v_settings.daily_adsgram_task_daily_limit THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'daily_limit',
      'completionCount', v_completion_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
      'periodDate', v_today
    );
  END IF;

  v_completion_number := v_completion_count + 1;
  v_period_key := to_char(v_today, 'YYYY-MM-DD') || ':adsgram:s2s:' ||
    v_completion_number::text;
  v_reward := v_settings.daily_adsgram_task_reward;

  INSERT INTO public.daily_mission_claims (
    user_id,
    task_key,
    period_key,
    reward_amount
  )
  VALUES (
    v_profile.id,
    'adsgram_task',
    v_period_key,
    v_reward
  )
  ON CONFLICT (user_id, task_key, period_key) DO NOTHING
  RETURNING id INTO v_claim_id;

  IF v_claim_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'already_processed',
      'completionCount', v_completion_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
      'periodDate', v_today
    );
  END IF;

  v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
  v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;

  UPDATE public.profiles
  SET wallet_balance = v_wallet_after,
      earned_balance = v_earned_after,
      total_earned = COALESCE(total_earned, 0) + v_reward,
      updated_at = now()
  WHERE id = v_profile.id;

  INSERT INTO public.transactions (
    user_id,
    type,
    amount,
    balance_after,
    balance_type,
    description,
    reference_id,
    metadata,
    ledger_status
  )
  VALUES (
    v_profile.id,
    'task',
    v_reward,
    v_wallet_after,
    'earned',
    'Daily mission: Adsgram sponsored task',
    v_claim_id,
    jsonb_build_object(
      'daily_mission', 'adsgram_task',
      'period', v_today,
      'completion_number', v_completion_number,
      'daily_limit', v_settings.daily_adsgram_task_daily_limit,
      'source', 'adsgram_s2s_instant_callback'
    ),
    'confirmed'
  );

  INSERT INTO public.adsgram_task_completions (
    user_id,
    period_date,
    reward_amount,
    reward_claim_id,
    source_claim_id
  )
  VALUES (
    v_profile.id,
    v_today,
    v_reward,
    v_claim_id,
    v_claim_id
  );

  RETURN jsonb_build_object(
    'success', true,
    'credited', true,
    'code', 'credited',
    'reward', v_reward,
    'walletBalance', v_wallet_after,
    'completionCount', v_completion_number,
    'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
    'periodDate', v_today
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_adsgram_task_rewards(
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'success', false,
    'code', 'already_claimed',
    'message', 'Adsgram session rewards are credited automatically.'
  );
$$;

REVOKE ALL ON FUNCTION public.credit_adsgram_s2s_reward(bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_adsgram_s2s_reward(bigint)
  TO service_role;

REVOKE ALL ON FUNCTION public.claim_adsgram_task_rewards(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_adsgram_task_rewards(uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';

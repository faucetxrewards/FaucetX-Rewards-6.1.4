CREATE TABLE public.adsgram_task_completions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  period_date date NOT NULL,
  reward_amount numeric(20, 4) NOT NULL CHECK (reward_amount >= 0),
  reward_claim_id uuid REFERENCES public.daily_mission_claims(id),
  source_claim_id uuid UNIQUE REFERENCES public.daily_mission_claims(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX adsgram_task_completions_user_period_idx
  ON public.adsgram_task_completions (user_id, period_date);

ALTER TABLE public.adsgram_task_completions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.adsgram_task_completions FROM PUBLIC, anon, authenticated;

INSERT INTO public.adsgram_task_completions (
  user_id,
  period_date,
  reward_amount,
  reward_claim_id,
  source_claim_id
)
SELECT
  c.user_id,
  split_part(c.period_key, ':', 1)::date,
  c.reward_amount,
  c.id,
  c.id
FROM public.daily_mission_claims c
WHERE c.task_key = 'adsgram_task'
  AND c.period_key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}:adsgram:'
  AND EXISTS (
    SELECT 1
    FROM public.transactions t
    WHERE t.user_id = c.user_id
      AND t.reference_id::text = c.id::text
      AND t.ledger_status = 'confirmed'
  )
ON CONFLICT (source_claim_id) DO NOTHING;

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

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'task_unavailable');
  END IF;

  IF NOT v_settings.daily_missions_enabled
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

  INSERT INTO public.adsgram_task_completions (
    user_id,
    period_date,
    reward_amount
  )
  VALUES (
    v_profile.id,
    v_today,
    v_settings.daily_adsgram_task_reward
  );

  RETURN jsonb_build_object(
    'success', true,
    'code', 'completion_recorded',
    'completionCount', v_completion_count + 1,
    'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
    'remainingCompletions',
      greatest(v_settings.daily_adsgram_task_daily_limit - v_completion_count - 1, 0),
    'periodDate', v_today
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_adsgram_task_rewards(
  p_user_id uuid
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
  v_period_key text;
  v_completion_count integer := 0;
  v_pending_count integer := 0;
  v_reward numeric(20, 4) := 0;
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

  IF NOT FOUND OR v_profile.is_banned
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

  SELECT
    count(*)::integer,
    count(*) FILTER (WHERE reward_claim_id IS NULL)::integer,
    COALESCE(sum(reward_amount) FILTER (WHERE reward_claim_id IS NULL), 0)
  INTO v_completion_count, v_pending_count, v_reward
  FROM public.adsgram_task_completions
  WHERE user_id = p_user_id
    AND period_date = v_today;

  IF v_completion_count < v_settings.daily_adsgram_task_daily_limit THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'not_ready',
      'completionCount', v_completion_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
      'remainingCompletions',
        greatest(v_settings.daily_adsgram_task_daily_limit - v_completion_count, 0)
    );
  END IF;

  IF v_pending_count = 0 OR v_reward <= 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'already_claimed',
      'completionCount', v_completion_count,
      'dailyLimit', v_settings.daily_adsgram_task_daily_limit
    );
  END IF;

  v_period_key := to_char(v_today, 'YYYY-MM-DD') || ':adsgram:bundle';

  INSERT INTO public.daily_mission_claims (
    user_id,
    task_key,
    period_key,
    reward_amount
  )
  VALUES (
    p_user_id,
    'adsgram_task',
    v_period_key,
    v_reward
  )
  ON CONFLICT (user_id, task_key, period_key) DO NOTHING
  RETURNING id INTO v_claim_id;

  IF v_claim_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'already_claimed',
      'completionCount', v_completion_count,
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

  UPDATE public.adsgram_task_completions
  SET reward_claim_id = v_claim_id
  WHERE user_id = p_user_id
    AND period_date = v_today
    AND reward_claim_id IS NULL;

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
    p_user_id,
    'task',
    v_reward,
    v_wallet_after,
    'earned',
    'Daily mission: Adsgram sponsored task rewards',
    v_claim_id,
    jsonb_build_object(
      'daily_mission', 'adsgram_task',
      'period', v_today,
      'completion_count', v_completion_count,
      'daily_limit', v_settings.daily_adsgram_task_daily_limit,
      'source', 'adsgram_s2s_bundle_claim'
    ),
    'confirmed'
  );

  RETURN jsonb_build_object(
    'success', true,
    'code', 'claimed',
    'reward', v_reward,
    'walletBalance', v_wallet_after,
    'completionCount', v_completion_count,
    'dailyLimit', v_settings.daily_adsgram_task_daily_limit,
    'periodDate', v_today
  );
END;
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

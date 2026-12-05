CREATE TABLE public.development_test_task_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  task_key text NOT NULL CHECK (task_key = 'adsgram_task'),
  period_date date NOT NULL,
  reward_amount numeric(20, 4) NOT NULL CHECK (reward_amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, task_key, period_date)
);

ALTER TABLE public.development_test_task_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.development_test_task_claims
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_test_task_reward(
  p_user_id uuid,
  p_task_key text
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
  v_reward numeric(20, 4);
  v_claim_id uuid;
  v_wallet_after numeric(20, 4);
  v_earned_after numeric(20, 4);
BEGIN
  IF p_user_id IS NULL OR p_task_key IS DISTINCT FROM 'adsgram_task' THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'invalid_task',
      'error', 'Unsupported development test task.'
    );
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned
     OR v_profile.wallet_status IS DISTINCT FROM 'active'
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'account_unavailable',
      'error', 'This account cannot receive a test reward.'
    );
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND OR v_settings.daily_adsgram_task_reward <= 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'reward_unavailable',
      'error', 'The configured Adsgram Task reward is unavailable.'
    );
  END IF;
  v_reward := v_settings.daily_adsgram_task_reward;

  INSERT INTO public.development_test_task_claims
    (user_id, task_key, period_date, reward_amount)
  VALUES
    (p_user_id, p_task_key, v_today, v_reward)
  ON CONFLICT (user_id, task_key, period_date) DO NOTHING
  RETURNING id INTO v_claim_id;

  IF v_claim_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'already_claimed',
      'error', 'This test reward was already claimed today.'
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
    (user_id, type, amount, balance_after, balance_type, description,
     reference_id, metadata, ledger_status)
  VALUES
    (p_user_id, 'task', v_reward, v_wallet_after, 'earned',
     'Development test task reward', v_claim_id,
     jsonb_build_object(
       'development_test_task', p_task_key,
       'period', v_today,
       'test_only', true
     ),
     'confirmed');

  RETURN jsonb_build_object(
    'success', true,
    'alreadyClaimed', false,
    'taskId', p_task_key,
    'reward', v_reward,
    'walletBalance', v_wallet_after,
    'periodDate', v_today
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_test_task_reward(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_test_task_reward(uuid, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';

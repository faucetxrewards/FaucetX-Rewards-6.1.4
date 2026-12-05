-- CPX Research API integration additions. Existing survey rewards are preserved.

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS cpx_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS cpx_reward_share numeric(6,5) NOT NULL DEFAULT 0.60000,
  ADD COLUMN IF NOT EXISTS cpx_min_reward numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cpx_max_reward numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cpx_daily_reward_limit numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cpx_cache_seconds integer NOT NULL DEFAULT 120;

ALTER TABLE public.survey_rewards
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS ext_user_id text,
  ADD COLUMN IF NOT EXISTS publisher_payout_usd numeric(20,8),
  ADD COLUMN IF NOT EXISTS reward_share numeric(6,5),
  ADD COLUMN IF NOT EXISTS fcx_value_at_time numeric(20,8),
  ADD COLUMN IF NOT EXISTS conversion_config_version text,
  ADD COLUMN IF NOT EXISTS provider_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.survey_rewards sr
SET user_id = p.id,
    ext_user_id = COALESCE(sr.ext_user_id, p.id::text),
    updated_at = COALESCE(sr.completed_at, sr.created_at, now())
FROM public.profiles p
WHERE sr.user_id IS NULL AND p.telegram_id = sr.telegram_id;

CREATE INDEX IF NOT EXISTS survey_rewards_user_idx ON public.survey_rewards(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS survey_rewards_ext_user_idx ON public.survey_rewards(ext_user_id);

CREATE TABLE IF NOT EXISTS public.cpx_survey_cache (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  ext_user_id text NOT NULL,
  surveys jsonb NOT NULL DEFAULT '[]'::jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.cpx_survey_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.cpx_survey_cache FROM anon, authenticated;

DROP VIEW IF EXISTS public.public_settings_view;
CREATE VIEW public.public_settings_view AS
SELECT exchange_rate_fcx_usd, mining_duration_hours, base_mining_reward, ad_boost_multiplier,
  daily_bonus_base, daily_bonus_max, referral_reward_referrer, referral_reward_referred,
  min_withdrawal_fcx, min_swap_fcx, max_daily_swap_fcx, swap_fee_percent,
  withdrawal_fee_percent, max_mining_level, adsgram_enabled, monetag_enabled,
  adsgram_block_id, monetag_zone_id, monetag_sdk_url, max_ads_per_session,
  nowpayments_enabled, min_deposit_usd, platform_fee_percent, maintenance_mode,
  advertising_enabled, signup_bonus, referral_enabled, referral_reward_type,
  referral_reward_amount, referral_qualification_requirement, referral_max_reward,
  referral_multi_level_enabled, referral_level_2_reward, rewarded_popup_enabled,
  rewarded_popup_global_cooldown_seconds, rewarded_popup_individual_cooldown_seconds,
  rewarded_popup_default_reward, rewarded_popup_max_ads, weekly_leaderboard_enabled,
  weekly_leaderboard_reward_pool, weekly_leaderboard_first_reward,
  weekly_leaderboard_second_reward, weekly_leaderboard_third_reward,
  weekly_leaderboard_4_10_reward, weekly_leaderboard_participation_reward,
  cpx_enabled, cpx_reward_share, cpx_min_reward, cpx_max_reward,
  cpx_daily_reward_limit, cpx_cache_seconds
FROM public.platform_settings WHERE id = 1;
ALTER VIEW public.public_settings_view OWNER TO postgres;
GRANT SELECT ON public.public_settings_view TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_cpx_reward(
  p_transaction_id text, p_ext_user_id text, p_survey_id text,
  p_publisher_payout_usd numeric, p_reward_share numeric, p_fcx_value numeric,
  p_status text, p_provider_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_reward public.survey_rewards%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_amount numeric(20,4);
  v_new_earned numeric(20,4);
  v_new_wallet numeric(20,4);
  v_limit numeric(20,4);
  v_min numeric(20,4);
  v_max numeric(20,4);
  v_today numeric(20,4);
BEGIN
  IF p_transaction_id IS NULL OR length(trim(p_transaction_id)) = 0 OR length(p_transaction_id) > 256 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid transaction id');
  END IF;
  IF p_status NOT IN ('complete', 'reversal') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unsupported CPX status');
  END IF;
  SELECT * INTO v_reward FROM public.survey_rewards
  WHERE provider = 'cpx_research' AND transaction_id = p_transaction_id FOR UPDATE;

  IF p_status = 'reversal' THEN
    IF NOT FOUND OR v_reward.status = 'reversed' THEN
      RETURN jsonb_build_object('success', true, 'duplicate', true);
    END IF;
    SELECT * INTO v_profile FROM public.profiles WHERE id = v_reward.user_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'User not found'); END IF;
    v_amount := -COALESCE(v_reward.fcx_reward, 0);
    v_new_earned := COALESCE(v_profile.earned_balance, 0) + v_amount;
    v_new_wallet := COALESCE(v_profile.wallet_balance, 0) + v_amount;
    UPDATE public.profiles SET earned_balance = v_new_earned, wallet_balance = v_new_wallet, updated_at = now() WHERE id = v_profile.id;
    UPDATE public.survey_rewards SET status = 'reversed', reversed_at = now(), updated_at = now(), provider_metadata = COALESCE(provider_metadata, '{}'::jsonb) || COALESCE(p_provider_metadata, '{}'::jsonb) WHERE id = v_reward.id;
    INSERT INTO public.transactions(user_id, type, amount, balance_after, description, reference_id, metadata, ledger_status, balance_type, reversed_transaction_id)
    SELECT v_profile.id, 'adjustment', v_amount, v_new_wallet, 'CPX survey reward reversed', p_transaction_id, jsonb_build_object('provider', 'cpx_research', 'balance_type', 'earned', 'reversal_of', v_reward.id), 'confirmed', 'earned', t.id
    FROM public.transactions t WHERE t.reference_id = p_transaction_id AND t.amount > 0 AND t.type = 'task' ORDER BY t.created_at LIMIT 1;
    RETURN jsonb_build_object('success', true, 'reversed', true, 'amount', v_amount);
  END IF;

  IF FOUND THEN RETURN jsonb_build_object('success', true, 'duplicate', true); END IF;
  IF p_publisher_payout_usd IS NULL OR p_publisher_payout_usd <= 0 OR p_reward_share IS NULL OR p_reward_share < 0 OR p_fcx_value IS NULL OR p_fcx_value <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid reward conversion');
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_ext_user_id::uuid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'User not found'); END IF;
  v_amount := floor((p_publisher_payout_usd * p_reward_share) / p_fcx_value * 10000) / 10000;
  IF v_amount <= 0 THEN RETURN jsonb_build_object('success', false, 'error', 'Reward below minimum'); END IF;
  SELECT cpx_daily_reward_limit, cpx_min_reward, cpx_max_reward INTO v_limit, v_min, v_max FROM public.platform_settings WHERE id = 1;
  IF COALESCE(v_min, 0) > 0 AND v_amount < v_min THEN RETURN jsonb_build_object('success', false, 'error', 'Reward below minimum'); END IF;
  IF COALESCE(v_max, 0) > 0 AND v_amount > v_max THEN RETURN jsonb_build_object('success', false, 'error', 'Reward above maximum'); END IF;
  SELECT COALESCE(sum(fcx_reward), 0) INTO v_today FROM public.survey_rewards WHERE user_id = v_profile.id AND status = 'completed' AND created_at >= date_trunc('day', now());
  IF COALESCE(v_limit, 0) > 0 AND v_today + v_amount > v_limit THEN RETURN jsonb_build_object('success', false, 'error', 'Daily survey reward limit reached'); END IF;
  v_new_earned := COALESCE(v_profile.earned_balance, 0) + v_amount;
  v_new_wallet := COALESCE(v_profile.wallet_balance, 0) + v_amount;
  INSERT INTO public.survey_rewards(telegram_id, user_id, ext_user_id, provider, transaction_id, survey_id, usd_reward, publisher_payout_usd, reward_share, fcx_value_at_time, fcx_reward, status, completed_at, provider_metadata)
  VALUES (v_profile.telegram_id, v_profile.id, p_ext_user_id, 'cpx_research', p_transaction_id, NULLIF(p_survey_id, ''), p_publisher_payout_usd, p_publisher_payout_usd, p_reward_share, p_fcx_value, v_amount, 'completed', now(), COALESCE(p_provider_metadata, '{}'::jsonb));
  UPDATE public.profiles SET earned_balance = v_new_earned, wallet_balance = v_new_wallet, total_earned = COALESCE(total_earned, 0) + v_amount, updated_at = now() WHERE id = v_profile.id;
  INSERT INTO public.transactions(user_id, type, amount, balance_after, description, reference_id, metadata, ledger_status, balance_type)
  VALUES (v_profile.id, 'task', v_amount, v_new_wallet, 'Survey completed via CPX Research', p_transaction_id, jsonb_build_object('provider', 'cpx_research', 'survey_id', p_survey_id, 'publisher_payout_usd', p_publisher_payout_usd, 'reward_share', p_reward_share, 'fcx_value_at_time', p_fcx_value, 'balance_type', 'earned'), 'confirmed', 'earned');
  RETURN jsonb_build_object('success', true, 'rewarded', true, 'fcx_reward', v_amount);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success', true, 'duplicate', true);
WHEN invalid_text_representation THEN
  RETURN jsonb_build_object('success', false, 'error', 'Invalid user id');
END;
$$;
REVOKE ALL ON FUNCTION public.settle_cpx_reward(text,text,text,numeric,numeric,numeric,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_cpx_reward(text,text,text,numeric,numeric,numeric,text,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
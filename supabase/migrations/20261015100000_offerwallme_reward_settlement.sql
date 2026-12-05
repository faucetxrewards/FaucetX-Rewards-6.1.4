ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS offerwallme_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS offerwallme_reward_share numeric(6,5) NOT NULL DEFAULT 0.60000,
  ADD COLUMN IF NOT EXISTS offerwallme_reward_value numeric(20,8) NOT NULL DEFAULT 1.00000000;

ALTER TABLE public.platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_offerwallme_reward_share_check,
  DROP CONSTRAINT IF EXISTS platform_settings_offerwallme_reward_value_check;

ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_offerwallme_reward_share_check
    CHECK (offerwallme_reward_share >= 0 AND offerwallme_reward_share <= 1),
  ADD CONSTRAINT platform_settings_offerwallme_reward_value_check
    CHECK (offerwallme_reward_value > 0);

CREATE TABLE IF NOT EXISTS public.offerwallme_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  provider_reward numeric(20,8) NOT NULL DEFAULT 0 CHECK (provider_reward >= 0),
  provider_reward_value numeric(20,8) NOT NULL CHECK (provider_reward_value > 0),
  user_reward_share numeric(6,5) NOT NULL DEFAULT 0,
  fcx_usd_value numeric(20,8) NOT NULL DEFAULT 0,
  fcx_reward numeric(20,4) NOT NULL DEFAULT 0 CHECK (fcx_reward >= 0),
  status text NOT NULL CHECK (status IN ('completed', 'reversed', 'reversal_pending')),
  offer_name text,
  offer_type text,
  provider_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  reward_transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  reversal_transaction_id uuid REFERENCES public.transactions(id) ON DELETE SET NULL,
  completed_at timestamptz,
  reversed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS offerwallme_rewards_user_created_idx
  ON public.offerwallme_rewards (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS offerwallme_rewards_pending_reversal_idx
  ON public.offerwallme_rewards (created_at DESC)
  WHERE status = 'reversal_pending';

ALTER TABLE public.offerwallme_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.offerwallme_rewards FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE VIEW public.public_settings_view AS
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
  cpx_daily_reward_limit, cpx_cache_seconds,
  telegram_official_channel_url, telegram_payment_channel_url,
  mining_boost_enabled, mining_boost_reward, mining_boost_adsgram_fallback_enabled,
  offerwallme_enabled, offerwallme_reward_share, offerwallme_reward_value
FROM public.platform_settings
WHERE id = 1;

ALTER VIEW public.public_settings_view OWNER TO postgres;
GRANT SELECT ON public.public_settings_view TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_offerwallme_reward(
  p_sub_id text,
  p_transaction_id text,
  p_provider_reward numeric,
  p_reward_value numeric,
  p_status text,
  p_offer_name text DEFAULT NULL,
  p_offer_type text DEFAULT NULL,
  p_provider_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reward public.offerwallme_rewards%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_transaction_id uuid;
  v_reversal_id uuid;
  v_exists boolean;
  v_reward_usd numeric;
  v_calculated_fcx numeric;
  v_fcx_reward numeric(20,4);
  v_wallet_after numeric(20,4);
  v_earned_after numeric(20,4);
BEGIN
  IF p_transaction_id IS NULL
     OR length(p_transaction_id) = 0
     OR length(p_transaction_id) > 256
     OR p_transaction_id <> btrim(p_transaction_id)
     OR p_sub_id IS NULL
     OR p_sub_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p_provider_reward IS NULL
     OR p_provider_reward::text IN ('NaN', 'Infinity', '-Infinity')
     OR p_provider_reward = 0
     OR p_reward_value IS NULL
     OR p_reward_value::text IN ('NaN', 'Infinity', '-Infinity')
     OR p_reward_value <= 0
     OR p_status IS NULL
     OR p_status NOT IN ('credit', 'reversal') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid postback');
  END IF;
  IF p_status = 'credit' AND p_provider_reward < 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid reward');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_transaction_id, 0));

  SELECT * INTO v_reward
  FROM public.offerwallme_rewards
  WHERE transaction_id = p_transaction_id
  FOR UPDATE;
  v_exists := FOUND;

  IF p_status = 'credit' AND v_exists THEN
    RETURN jsonb_build_object(
      'success', true,
      'duplicate', true,
      'reversed', v_reward.status <> 'completed'
    );
  END IF;

  IF p_status = 'reversal' THEN
    IF v_exists THEN
      IF v_reward.user_id <> p_sub_id::uuid THEN
        RETURN jsonb_build_object('success', false, 'error', 'User mismatch');
      END IF;
      IF v_reward.status <> 'completed' THEN
        RETURN jsonb_build_object(
          'success', true,
          'duplicate', true,
          'reversal_pending', v_reward.status = 'reversal_pending'
        );
      END IF;

      SELECT * INTO v_profile
      FROM public.profiles
      WHERE id = v_reward.user_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'User not found');
      END IF;
      IF v_reward.reward_transaction_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Missing original reward transaction');
      END IF;

      IF COALESCE(v_profile.earned_balance, 0) < v_reward.fcx_reward
         OR COALESCE(v_profile.wallet_balance, 0) < v_reward.fcx_reward THEN
        INSERT INTO public.transactions (
          user_id, type, amount, balance_after, description, reference_id,
          metadata, ledger_status, balance_type
        ) VALUES (
          v_profile.id, 'adjustment', 0, COALESCE(v_profile.wallet_balance, 0),
          'Offerwall.me chargeback pending balance review', p_transaction_id,
          jsonb_build_object(
            'provider', 'offerwallme',
            'balance_type', 'earned',
            'reversal_pending', true,
            'reversal_of', v_reward.reward_transaction_id
          ) || COALESCE(p_provider_metadata, '{}'::jsonb),
          'pending', 'earned'
        ) RETURNING id INTO v_reversal_id;

        UPDATE public.offerwallme_rewards
        SET status = 'reversal_pending',
            reversed_at = now(),
            reversal_transaction_id = v_reversal_id,
            provider_metadata = COALESCE(provider_metadata, '{}'::jsonb)
              || COALESCE(p_provider_metadata, '{}'::jsonb),
            updated_at = now()
        WHERE id = v_reward.id;

        RETURN jsonb_build_object('success', true, 'reversal_pending', true);
      END IF;

      v_wallet_after := COALESCE(v_profile.wallet_balance, 0) - v_reward.fcx_reward;
      v_earned_after := COALESCE(v_profile.earned_balance, 0) - v_reward.fcx_reward;

      UPDATE public.profiles
      SET wallet_balance = v_wallet_after,
          earned_balance = v_earned_after,
          total_earned = GREATEST(0, COALESCE(total_earned, 0) - v_reward.fcx_reward),
          updated_at = now()
      WHERE id = v_profile.id;

      INSERT INTO public.transactions (
        user_id, type, amount, balance_after, description, reference_id,
        metadata, ledger_status, balance_type, reversed_transaction_id
      ) VALUES (
        v_profile.id, 'adjustment', -v_reward.fcx_reward, v_wallet_after,
        'Offerwall.me reward reversed', p_transaction_id,
        jsonb_build_object(
          'provider', 'offerwallme',
          'balance_type', 'earned',
          'reversal_of', v_reward.reward_transaction_id
        ) || COALESCE(p_provider_metadata, '{}'::jsonb),
        'confirmed', 'earned', v_reward.reward_transaction_id
      ) RETURNING id INTO v_reversal_id;

      UPDATE public.offerwallme_rewards
      SET status = 'reversed',
          reversed_at = now(),
          reversal_transaction_id = v_reversal_id,
          provider_metadata = COALESCE(provider_metadata, '{}'::jsonb)
            || COALESCE(p_provider_metadata, '{}'::jsonb),
          updated_at = now()
      WHERE id = v_reward.id;

      RETURN jsonb_build_object('success', true, 'reversed', true);
    END IF;

    SELECT * INTO v_profile
    FROM public.profiles
    WHERE id = p_sub_id::uuid
    FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'User not found');
    END IF;

    INSERT INTO public.offerwallme_rewards (
      transaction_id, user_id, provider_reward, provider_reward_value,
      status, provider_metadata, reversed_at
    ) VALUES (
      p_transaction_id, v_profile.id, abs(p_provider_reward), p_reward_value,
      'reversed',
      jsonb_build_object('reversal_before_credit', true)
        || COALESCE(p_provider_metadata, '{}'::jsonb),
      now()
    );
    RETURN jsonb_build_object('success', true, 'reversed', true, 'unmatched', true);
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1
  FOR SHARE;
  IF NOT FOUND OR NOT v_settings.offerwallme_enabled THEN
    RETURN jsonb_build_object('success', false, 'error', 'Offerwall.me disabled');
  END IF;
  IF p_reward_value <> v_settings.offerwallme_reward_value THEN
    RETURN jsonb_build_object('success', false, 'error', 'Provider reward value mismatch');
  END IF;
  IF COALESCE(v_settings.offerwallme_reward_share, 0) < 0
     OR COALESCE(v_settings.offerwallme_reward_share, 0) > 1
     OR COALESCE(v_settings.exchange_rate_fcx_usd, 0) <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid reward conversion settings');
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_sub_id::uuid
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found');
  END IF;
  IF v_profile.is_banned OR v_profile.wallet_status <> 'active' THEN
    RETURN jsonb_build_object('success', false, 'error', 'User cannot receive rewards');
  END IF;

  v_reward_usd := p_provider_reward / v_settings.offerwallme_reward_value;
  v_calculated_fcx := round(
    (v_reward_usd * v_settings.offerwallme_reward_share)
    / v_settings.exchange_rate_fcx_usd::numeric,
    4
  );
  IF v_calculated_fcx <= 0 OR v_calculated_fcx > 9999999999999999.9999 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid converted reward');
  END IF;
  v_fcx_reward := v_calculated_fcx;

  v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_fcx_reward;
  v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_fcx_reward;

  INSERT INTO public.offerwallme_rewards (
    transaction_id, user_id, provider_reward, provider_reward_value,
    user_reward_share, fcx_usd_value, fcx_reward, status, offer_name,
    offer_type, provider_metadata, completed_at
  ) VALUES (
    p_transaction_id, v_profile.id, p_provider_reward, p_reward_value,
    v_settings.offerwallme_reward_share, v_settings.exchange_rate_fcx_usd,
    v_fcx_reward, 'completed', p_offer_name, p_offer_type,
    COALESCE(p_provider_metadata, '{}'::jsonb), now()
  ) RETURNING * INTO v_reward;

  UPDATE public.profiles
  SET wallet_balance = v_wallet_after,
      earned_balance = v_earned_after,
      total_earned = COALESCE(total_earned, 0) + v_fcx_reward,
      updated_at = now()
  WHERE id = v_profile.id;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, description, reference_id,
    metadata, ledger_status, balance_type
  ) VALUES (
    v_profile.id, 'task', v_fcx_reward, v_wallet_after,
    'Offerwall.me reward completed', p_transaction_id,
    jsonb_build_object(
      'provider', 'offerwallme',
      'offer_name', p_offer_name,
      'offer_type', p_offer_type,
      'provider_reward', p_provider_reward,
      'provider_reward_value', p_reward_value,
      'reward_share', v_settings.offerwallme_reward_share,
      'fcx_usd_value', v_settings.exchange_rate_fcx_usd,
      'balance_type', 'earned'
    ) || COALESCE(p_provider_metadata, '{}'::jsonb),
    'confirmed', 'earned'
  ) RETURNING id INTO v_transaction_id;

  UPDATE public.offerwallme_rewards
  SET reward_transaction_id = v_transaction_id
  WHERE id = v_reward.id;

  RETURN jsonb_build_object('success', true, 'rewarded', true, 'fcx_reward', v_fcx_reward);
END;
$$;

REVOKE ALL ON FUNCTION public.settle_offerwallme_reward(text,text,numeric,numeric,text,text,text,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_offerwallme_reward(text,text,numeric,numeric,text,text,text,jsonb)
  TO service_role;

NOTIFY pgrst, 'reload schema';

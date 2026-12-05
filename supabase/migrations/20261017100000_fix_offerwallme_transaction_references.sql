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
          'Offerwall.me chargeback pending balance review', v_reward.reward_transaction_id,
          jsonb_build_object(
            'provider', 'offerwallme',
            'balance_type', 'earned',
            'reversal_pending', true,
            'reversal_of', v_reward.reward_transaction_id
          ) || COALESCE(p_provider_metadata, '{}'::jsonb)
            || jsonb_build_object('provider_transaction_id', p_transaction_id),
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
        'Offerwall.me reward reversed', v_reward.reward_transaction_id,
        jsonb_build_object(
          'provider', 'offerwallme',
          'balance_type', 'earned',
          'reversal_of', v_reward.reward_transaction_id
        ) || COALESCE(p_provider_metadata, '{}'::jsonb)
          || jsonb_build_object('provider_transaction_id', p_transaction_id),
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
        || COALESCE(p_provider_metadata, '{}'::jsonb)
        || jsonb_build_object('provider_transaction_id', p_transaction_id),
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
    'Offerwall.me reward completed', NULL,
    jsonb_build_object(
      'provider', 'offerwallme',
      'offer_name', p_offer_name,
      'offer_type', p_offer_type,
      'provider_reward', p_provider_reward,
      'provider_reward_value', p_reward_value,
      'reward_share', v_settings.offerwallme_reward_share,
      'fcx_usd_value', v_settings.exchange_rate_fcx_usd,
      'balance_type', 'earned'
    ) || COALESCE(p_provider_metadata, '{}'::jsonb)
      || jsonb_build_object('provider_transaction_id', p_transaction_id),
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

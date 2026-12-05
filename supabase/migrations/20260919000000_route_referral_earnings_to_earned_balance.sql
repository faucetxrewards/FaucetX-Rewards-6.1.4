-- Route referral rewards into the earned balance instead of the general wallet balance.
-- This keeps referral payouts aligned with withdrawable earnings and the Earned Balance UI.

CREATE OR REPLACE FUNCTION public.settle_referral_for_user(
  p_referred_id uuid,
  p_source_id uuid,
  p_source_type text,
  p_source_amount numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_referral public.referrals%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_reward numeric(20,4);
  v_new_earned numeric(20,4);
  v_transaction_id uuid;
BEGIN
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  SELECT * INTO v_referral
  FROM public.referrals
  WHERE referred_id = p_referred_id AND status = 'pending'
  FOR UPDATE;
  IF NOT FOUND OR v_settings.referral_qualification_requirement = 'manual' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referral is not eligible');
  END IF;

  IF v_settings.referral_qualification_requirement = 'full_mining_ads'
     AND p_source_type <> 'mining_session' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Qualification action is incomplete');
  END IF;

  IF v_settings.referral_reward_type = 'percentage' THEN
    v_reward := GREATEST(COALESCE(p_source_amount, 0), 0) * GREATEST(v_settings.referral_reward_amount, 0) / 100;
  ELSE
    v_reward := GREATEST(v_referral.referrer_reward, 0);
  END IF;
  IF COALESCE(v_settings.referral_max_reward, 0) > 0 THEN
    v_reward := LEAST(v_reward, v_settings.referral_max_reward);
  END IF;
  v_reward := GREATEST(v_reward, 0);

  SELECT earned_balance INTO v_new_earned
  FROM public.profiles WHERE id = v_referral.referrer_id FOR UPDATE;
  IF v_new_earned IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referrer earned balance not found');
  END IF;
  v_new_earned := v_new_earned + v_reward;

  UPDATE public.profiles
  SET earned_balance = v_new_earned,
      total_earned = total_earned + v_reward,
      referral_count = referral_count + 1,
      updated_at = now()
  WHERE id = v_referral.referrer_id;

  UPDATE public.referrals
  SET status = 'active', rewarded_at = now(), qualification_source_id = p_source_id,
      qualification_source_type = p_source_type,
      qualification_metadata = jsonb_build_object('source_amount', p_source_amount)
  WHERE id = v_referral.id;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, description, reference_id, metadata
  ) VALUES (
    v_referral.referrer_id, 'referral', v_reward, v_new_earned,
    'Referral reward', v_referral.id,
    jsonb_build_object('referred_id', p_referred_id, 'qualification_source_id', p_source_id, 'qualification_source_type', p_source_type)
  )
  ON CONFLICT (user_id, type, reference_id) WHERE type = 'referral' AND reference_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_transaction_id;

  IF COALESCE(v_settings.referral_multi_level_enabled, false) THEN
    DECLARE
      v_parent public.referrals%ROWTYPE;
      v_level_two_earned numeric(20,4);
    BEGIN
      SELECT parent.* INTO v_parent
      FROM public.referrals parent
      WHERE parent.referred_id = v_referral.referrer_id AND parent.status = 'active'
      FOR UPDATE;
      IF FOUND AND v_settings.referral_level_2_reward > 0 THEN
        SELECT earned_balance INTO v_level_two_earned
        FROM public.profiles WHERE id = v_parent.referrer_id FOR UPDATE;
        UPDATE public.profiles
        SET earned_balance = v_level_two_earned + v_settings.referral_level_2_reward,
            total_earned = total_earned + v_settings.referral_level_2_reward,
            updated_at = now()
        WHERE id = v_parent.referrer_id;
        INSERT INTO public.transactions (user_id, type, amount, balance_after, description, reference_id, metadata)
        VALUES (v_parent.referrer_id, 'referral', v_settings.referral_level_2_reward,
          v_level_two_earned + v_settings.referral_level_2_reward, 'Level 2 referral reward', v_referral.id,
          jsonb_build_object('level', 2, 'referred_id', p_referred_id, 'source_referral_id', v_referral.id))
        ON CONFLICT (user_id, type, reference_id) WHERE type = 'referral' AND reference_id IS NOT NULL DO NOTHING;
      END IF;
    END;
  END IF;

  RETURN jsonb_build_object('success', true, 'referral_id', v_referral.id, 'reward', v_reward, 'transaction_id', v_transaction_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_referral_after_full_mining_ads()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_max_ads integer;
  v_referral public.referrals%ROWTYPE;
  v_new_earned numeric(20, 4);
BEGIN
  SELECT max_ads_per_session
  INTO v_max_ads
  FROM public.platform_settings
  WHERE id = 1;

  IF v_max_ads IS NULL
     OR v_max_ads <= 0
     OR new.ads_watched < v_max_ads
     OR old.ads_watched >= v_max_ads THEN
    RETURN new;
  END IF;

  SELECT *
  INTO v_referral
  FROM public.referrals
  WHERE referred_id = new.user_id
    AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN new;
  END IF;

  UPDATE public.profiles
  SET earned_balance = earned_balance + v_referral.referrer_reward,
      total_earned = total_earned + v_referral.referrer_reward,
      referral_count = referral_count + 1
  WHERE id = v_referral.referrer_id
  RETURNING earned_balance INTO v_new_earned;

  UPDATE public.referrals
  SET status = 'completed',
      rewarded_at = now()
  WHERE id = v_referral.id;

  INSERT INTO public.transactions (
    user_id,
    type,
    amount,
    balance_after,
    description,
    reference_id,
    metadata
  ) VALUES (
    v_referral.referrer_id,
    'referral',
    v_referral.referrer_reward,
    v_new_earned,
    'Referral reward: full mining ad boost completed',
    v_referral.id,
    jsonb_build_object(
      'referred_id', new.user_id,
      'mining_session_id', new.id,
      'required_ads', v_max_ads,
      'ads_watched', new.ads_watched
    )
  );

  RETURN new;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.settle_referral_for_user(uuid, uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_referral_for_user(uuid, uuid, text, numeric) TO service_role;

NOTIFY pgrst, 'reload schema';

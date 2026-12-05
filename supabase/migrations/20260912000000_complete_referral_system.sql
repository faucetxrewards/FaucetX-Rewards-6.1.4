-- Complete, configurable referral attribution, qualification, and reporting.

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS referral_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS referral_reward_type text NOT NULL DEFAULT 'fixed',
  ADD COLUMN IF NOT EXISTS referral_reward_amount numeric(20,4) NOT NULL DEFAULT 0.5,
  ADD COLUMN IF NOT EXISTS referral_qualification_requirement text NOT NULL DEFAULT 'full_mining_ads',
  ADD COLUMN IF NOT EXISTS referral_max_reward numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS referral_multi_level_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS referral_level_2_reward numeric(20,4) NOT NULL DEFAULT 0;

ALTER TABLE public.platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_referral_reward_type_check,
  DROP CONSTRAINT IF EXISTS platform_settings_referral_qualification_check;

ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_referral_reward_type_check
    CHECK (referral_reward_type IN ('fixed', 'percentage')),
  ADD CONSTRAINT platform_settings_referral_qualification_check
    CHECK (referral_qualification_requirement IN ('first_earning', 'full_mining_ads', 'manual'));

UPDATE public.platform_settings
SET referral_reward_amount = referral_reward_referrer,
    referral_max_reward = COALESCE(referral_max_reward, 0)
WHERE id = 1;

ALTER TABLE public.referrals
  ADD COLUMN IF NOT EXISTS disqualified_at timestamptz,
  ADD COLUMN IF NOT EXISTS qualification_source_id uuid,
  ADD COLUMN IF NOT EXISTS qualification_source_type text,
  ADD COLUMN IF NOT EXISTS qualification_metadata jsonb;

ALTER TABLE public.referrals
  DROP CONSTRAINT IF EXISTS referrals_status_check;

UPDATE public.referrals SET status = 'active' WHERE status = 'completed';

ALTER TABLE public.referrals
  ADD CONSTRAINT referrals_status_check
    CHECK (status IN ('pending', 'active', 'disqualified'));

DROP INDEX IF EXISTS public.idx_referral_reward_transaction;
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_reward_transaction
  ON public.transactions (user_id, type, reference_id)
  WHERE type = 'referral' AND reference_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.process_referral(
  p_referred_id uuid,
  p_referral_identifier text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_referrer public.profiles%ROWTYPE;
  v_referred public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_referral_id uuid;
  v_identifier text := NULLIF(btrim(p_referral_identifier), '');
BEGIN
  IF v_identifier IS NULL OR length(v_identifier) > 128 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid referral link');
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT COALESCE(v_settings.referral_enabled, true) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referral program is inactive');
  END IF;

  SELECT * INTO v_referred FROM public.profiles WHERE id = p_referred_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referred user not found');
  END IF;
  IF v_referred.referred_by IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.referrals WHERE referred_id = p_referred_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already referred');
  END IF;

  -- The signed Telegram start parameter may contain the canonical numeric ID.
  -- Legacy immutable referral codes remain valid during the rollout.
  SELECT * INTO v_referrer
  FROM public.profiles
  WHERE telegram_id::text = v_identifier
     OR referral_code = v_identifier
     OR id::text = v_identifier
  LIMIT 1
  FOR SHARE;

  IF NOT FOUND OR v_referrer.is_banned THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid referral link');
  END IF;
  IF v_referrer.id = p_referred_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot refer yourself');
  END IF;

  UPDATE public.profiles SET referred_by = v_referrer.id WHERE id = p_referred_id;
  INSERT INTO public.referrals (
    referrer_id, referred_id, reward_amount, referrer_reward, referred_reward, status
  ) VALUES (
    v_referrer.id,
    p_referred_id,
    CASE WHEN v_settings.referral_reward_type = 'percentage'
      THEN GREATEST(v_settings.referral_reward_amount, 0)
      ELSE CASE WHEN v_settings.referral_max_reward > 0
        THEN LEAST(GREATEST(v_settings.referral_reward_amount, 0), v_settings.referral_max_reward)
        ELSE GREATEST(v_settings.referral_reward_amount, 0) END
    END,
    CASE WHEN v_settings.referral_reward_type = 'fixed'
      THEN CASE WHEN v_settings.referral_max_reward > 0
        THEN LEAST(GREATEST(v_settings.referral_reward_amount, 0), v_settings.referral_max_reward)
        ELSE GREATEST(v_settings.referral_reward_amount, 0) END
      ELSE 0
    END,
    0,
    'pending'
  )
  ON CONFLICT (referred_id) DO NOTHING
  RETURNING id INTO v_referral_id;

  IF v_referral_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already referred');
  END IF;
  RETURN jsonb_build_object('success', true, 'referral_id', v_referral_id, 'referrer_id', v_referrer.id, 'status', 'pending');
END;
$function$;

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
  v_new_balance numeric(20,4);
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

  SELECT wallet_balance INTO v_new_balance
  FROM public.profiles WHERE id = v_referral.referrer_id FOR UPDATE;
  IF v_new_balance IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referrer wallet not found');
  END IF;
  v_new_balance := v_new_balance + v_reward;
  UPDATE public.profiles
  SET wallet_balance = v_new_balance,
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
    v_referral.referrer_id, 'referral', v_reward, v_new_balance,
    'Referral reward', v_referral.id,
    jsonb_build_object('referred_id', p_referred_id, 'qualification_source_id', p_source_id, 'qualification_source_type', p_source_type)
  )
  ON CONFLICT (user_id, type, reference_id) WHERE type = 'referral' AND reference_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_transaction_id;

  IF COALESCE(v_settings.referral_multi_level_enabled, false) THEN
    DECLARE
      v_parent public.referrals%ROWTYPE;
      v_level_two_balance numeric(20,4);
    BEGIN
      SELECT parent.* INTO v_parent
      FROM public.referrals parent
      WHERE parent.referred_id = v_referral.referrer_id AND parent.status = 'active'
      FOR UPDATE;
      IF FOUND AND v_settings.referral_level_2_reward > 0 THEN
        SELECT wallet_balance INTO v_level_two_balance FROM public.profiles WHERE id = v_parent.referrer_id FOR UPDATE;
        UPDATE public.profiles SET wallet_balance = v_level_two_balance + v_settings.referral_level_2_reward,
          total_earned = total_earned + v_settings.referral_level_2_reward, updated_at = now()
        WHERE id = v_parent.referrer_id;
        INSERT INTO public.transactions (user_id, type, amount, balance_after, description, reference_id, metadata)
        VALUES (v_parent.referrer_id, 'referral', v_settings.referral_level_2_reward,
          v_level_two_balance + v_settings.referral_level_2_reward, 'Level 2 referral reward', v_referral.id,
          jsonb_build_object('level', 2, 'referred_id', p_referred_id, 'source_referral_id', v_referral.id))
        ON CONFLICT (user_id, type, reference_id) WHERE type = 'referral' AND reference_id IS NOT NULL DO NOTHING;
      END IF;
    END;
  END IF;

  RETURN jsonb_build_object('success', true, 'referral_id', v_referral.id, 'reward', v_reward, 'transaction_id', v_transaction_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_referral_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  RETURN jsonb_build_object(
    'total_referrals', (SELECT count(*) FROM public.referrals WHERE referrer_id = v_user_id),
    'active_referrals', (SELECT count(*) FROM public.referrals WHERE referrer_id = v_user_id AND status = 'active'),
    'pending_referrals', (SELECT count(*) FROM public.referrals WHERE referrer_id = v_user_id AND status = 'pending'),
    'disqualified_referrals', (SELECT count(*) FROM public.referrals WHERE referrer_id = v_user_id AND status = 'disqualified'),
    'fcx_earned', COALESCE((SELECT sum(amount) FROM public.transactions WHERE user_id = v_user_id AND type = 'referral'), 0),
    'referral_code', v_profile.referral_code,
    'referral_link', 'https://t.me/FaucetXbot/Rewards?startapp=ref_' || v_profile.telegram_id,
    'qualification_requirement', v_settings.referral_qualification_requirement,
    'reward_amount', v_settings.referral_reward_amount,
    'ledger', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'amount', t.amount, 'description', t.description, 'created_at', t.created_at,
      'source', COALESCE(p.first_name, p.username, 'Referral')
    ) ORDER BY t.created_at DESC) FROM public.transactions t
      LEFT JOIN public.profiles p ON p.id = (t.metadata->>'referred_id')::uuid
      WHERE t.user_id = v_user_id AND t.type = 'referral'), '[]'::jsonb),
    'referrals', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'referred_id', r.referred_id, 'first_name', p.first_name,
      'last_name', p.last_name, 'username', p.username, 'joined_at', r.created_at,
      'status', r.status, 'reward', CASE WHEN r.status = 'active' THEN r.referrer_reward ELSE 0 END
    ) ORDER BY r.created_at DESC) FROM public.referrals r JOIN public.profiles p ON p.id = r.referred_id
      WHERE r.referrer_id = v_user_id), '[]'::jsonb)
  );
END;
$function$;

DROP TRIGGER IF EXISTS transactions_settle_referral ON public.transactions;
DROP TRIGGER IF EXISTS mining_sessions_settle_referral ON public.mining_sessions;

CREATE OR REPLACE FUNCTION public.settle_referral_after_transaction()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE v_requirement text;
BEGIN
  SELECT referral_qualification_requirement INTO v_requirement FROM public.platform_settings WHERE id = 1;
  IF NEW.amount > 0 AND NEW.type IN ('mining', 'ad', 'task') AND v_requirement = 'first_earning' THEN
    PERFORM public.settle_referral_for_user(NEW.user_id, NEW.id, 'transaction', NEW.amount);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER transactions_settle_referral
AFTER INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.settle_referral_after_transaction();

CREATE OR REPLACE FUNCTION public.settle_referral_after_full_mining_ads()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE v_max_ads integer; v_requirement text;
BEGIN
  SELECT max_ads_per_session, referral_qualification_requirement INTO v_max_ads, v_requirement
  FROM public.platform_settings WHERE id = 1;
  IF v_requirement = 'full_mining_ads' AND v_max_ads > 0
     AND NEW.ads_watched >= v_max_ads AND OLD.ads_watched < v_max_ads THEN
    PERFORM public.settle_referral_for_user(NEW.user_id, NEW.id, 'mining_session', NEW.total_reward);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER mining_sessions_settle_referral
AFTER UPDATE OF ads_watched ON public.mining_sessions
FOR EACH ROW WHEN (NEW.ads_watched > OLD.ads_watched)
EXECUTE FUNCTION public.settle_referral_after_full_mining_ads();

REVOKE EXECUTE ON FUNCTION public.process_referral(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_referral(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_referral_dashboard() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.settle_referral_for_user(uuid, uuid, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_referral_for_user(uuid, uuid, text, numeric) TO service_role;

CREATE OR REPLACE VIEW public.public_settings_view AS
SELECT exchange_rate_fcx_usd, mining_duration_hours, base_mining_reward, ad_boost_multiplier,
  daily_bonus_base, daily_bonus_max, referral_reward_referrer, referral_reward_referred,
  min_withdrawal_fcx, withdrawal_fee_percent, max_mining_level, adsgram_enabled, monetag_enabled,
  adsgram_block_id, monetag_zone_id, monetag_sdk_url, max_ads_per_session, nowpayments_enabled,
  min_deposit_usd, platform_fee_percent, maintenance_mode, advertising_enabled, signup_bonus,
  referral_enabled, referral_reward_type, referral_reward_amount, referral_qualification_requirement,
  referral_max_reward, referral_multi_level_enabled, referral_level_2_reward
FROM public.platform_settings WHERE id = 1;

ALTER VIEW public.public_settings_view OWNER TO postgres;
GRANT SELECT ON public.public_settings_view TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
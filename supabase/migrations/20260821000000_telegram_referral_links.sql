-- Telegram Mini App referrals use the immutable Telegram user ID in the
-- signed start parameter: ref_<TELEGRAM_ID>.
--
-- Keep support for existing UUID/code links during the rollout, but generate
-- and prioritize Telegram-ID links going forward.
-- Drop the legacy same-signature function first because PostgreSQL does not
-- allow CREATE OR REPLACE FUNCTION to rename input parameters.
DROP FUNCTION IF EXISTS public.process_referral(uuid, text);

CREATE OR REPLACE FUNCTION process_referral(p_referred_id uuid, p_referral_identifier text)
RETURNS jsonb AS $$
DECLARE
  v_referrer profiles%ROWTYPE;
  v_referred profiles%ROWTYPE;
  v_ref_reward numeric(20,4);
  v_referral_id uuid;
  v_identifier text := NULLIF(trim(p_referral_identifier), '');
BEGIN
  IF v_identifier IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid referral link');
  END IF;

  -- Serialize attribution attempts for a user. Once attributed, the profile
  -- trigger and this guard make that identity permanent.
  SELECT * INTO v_referred FROM profiles WHERE id = p_referred_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referred user not found');
  END IF;

  IF v_referred.referred_by IS NOT NULL OR EXISTS (
    SELECT 1 FROM referrals WHERE referred_id = p_referred_id
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already referred');
  END IF;

  -- Telegram IDs are the canonical referral identifier. Legacy identifiers
  -- remain valid for people who shared a link before this migration.
  SELECT * INTO v_referrer
  FROM profiles
  WHERE telegram_id::text = v_identifier
     OR id::text = v_identifier
     OR referral_code = v_identifier
  LIMIT 1
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid referral link');
  END IF;

  IF v_referrer.id = p_referred_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot refer yourself');
  END IF;

  IF v_referrer.is_banned THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referrer is unavailable');
  END IF;

  SELECT GREATEST(COALESCE(referral_reward_referrer, 0), 0)
  INTO v_ref_reward
  FROM platform_settings
  WHERE id = 1;

  IF v_ref_reward IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referral reward is not configured');
  END IF;

  UPDATE profiles SET referred_by = v_referrer.id WHERE id = p_referred_id;

  INSERT INTO referrals (
    referrer_id, referred_id, reward_amount, referrer_reward, referred_reward, status
  ) VALUES (
    v_referrer.id, p_referred_id, v_ref_reward, v_ref_reward, 0, 'pending'
  )
  ON CONFLICT (referred_id) DO NOTHING
  RETURNING id INTO v_referral_id;

  IF v_referral_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already referred');
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'referral_id', v_referral_id,
    'referrer_id', v_referrer.id,
    'status', 'pending'
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION process_referral(uuid, text) FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION process_referral(uuid, text) TO service_role;
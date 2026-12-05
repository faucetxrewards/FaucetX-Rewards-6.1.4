ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS daily_missions_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_follow_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_follow_chat_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS daily_follow_signup_window_days integer NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS daily_follow_reward numeric(20, 4) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS daily_reaction_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_reaction_post_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS daily_reaction_reward numeric(20, 4) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS daily_mining_boost_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_mining_boost_reward numeric(20, 4) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS daily_adsgram_task_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS daily_adsgram_task_reward numeric(20, 4) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS daily_referral_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS daily_referral_reward numeric(20, 4) NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS daily_referral_repeat boolean NOT NULL DEFAULT false;

ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_daily_follow_window_check
    CHECK (daily_follow_signup_window_days BETWEEN 1 AND 30),
  ADD CONSTRAINT platform_settings_daily_follow_reward_check
    CHECK (daily_follow_reward >= 0),
  ADD CONSTRAINT platform_settings_daily_reaction_reward_check
    CHECK (daily_reaction_reward >= 0),
  ADD CONSTRAINT platform_settings_daily_mining_boost_reward_check
    CHECK (daily_mining_boost_reward >= 0),
  ADD CONSTRAINT platform_settings_daily_adsgram_task_reward_check
    CHECK (daily_adsgram_task_reward >= 0),
  ADD CONSTRAINT platform_settings_daily_referral_reward_check
    CHECK (daily_referral_reward >= 0);

CREATE TABLE public.daily_mission_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  task_key text NOT NULL
    CHECK (task_key IN ('channel_follow', 'channel_reaction', 'mining_boost', 'adsgram_task', 'referral_milestone')),
  period_key text NOT NULL,
  reward_amount numeric(20, 4) NOT NULL CHECK (reward_amount > 0),
  source_reference_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, task_key, period_key)
);

CREATE UNIQUE INDEX daily_mission_claims_mining_boost_source_uidx
  ON public.daily_mission_claims (source_reference_id)
  WHERE task_key = 'mining_boost' AND source_reference_id IS NOT NULL;

CREATE INDEX daily_mission_claims_user_created_idx
  ON public.daily_mission_claims (user_id, created_at DESC);

ALTER TABLE public.daily_mission_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_mission_claims FROM PUBLIC, anon, authenticated;

CREATE TABLE public.daily_mission_verifications (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  task_key text NOT NULL CHECK (task_key = 'channel_follow'),
  period_key text NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  verified_at timestamptz NOT NULL DEFAULT now(),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (user_id, task_key, period_key)
);

ALTER TABLE public.daily_mission_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_mission_verifications FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.daily_mission_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_today text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_follow_period text := 'lifetime';
  v_referral_period text;
  v_follow_status text;
  v_follow_reason text;
  v_reaction_status text := 'unavailable';
  v_reaction_reason text := 'Telegram reaction updates are not configured for this bot; this reward is disabled.';
  v_boost_status text;
  v_boost_reason text;
  v_referral_status text;
  v_boost_id uuid;
  v_boost_claimed boolean;
  v_follow_claimed boolean;
  v_follow_verified boolean;
  v_referral_count integer;
  v_referral_claimed boolean;
  v_adsgram_status text;
  v_adsgram_reason text;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;
  IF v_profile.is_banned OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is unavailable for daily missions');
  END IF;
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Daily missions are not configured');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.daily_mission_claims
    WHERE user_id = p_user_id AND task_key = 'channel_follow' AND period_key = v_follow_period
  ) INTO v_follow_claimed;
  SELECT COALESCE(verified AND verified_at >= now() - interval '10 minutes'
    AND evidence->>'chat_id' = v_settings.daily_follow_chat_id, false)
  INTO v_follow_verified
  FROM public.daily_mission_verifications
  WHERE user_id = p_user_id AND task_key = 'channel_follow' AND period_key = v_follow_period;
  v_follow_verified := COALESCE(v_follow_verified, false);

  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_follow_enabled
     OR v_settings.daily_follow_reward <= 0
     OR NULLIF(btrim(v_settings.daily_follow_chat_id), '') IS NULL THEN
    v_follow_status := 'unavailable';
    v_follow_reason := 'Channel follow mission is not enabled or the target channel is not configured.';
  ELSIF v_profile.is_banned OR v_profile.created_at < now() - make_interval(days => v_settings.daily_follow_signup_window_days) THEN
    v_follow_status := 'unavailable';
    v_follow_reason := 'This mission is only available to eligible new accounts.';
  ELSIF v_follow_claimed THEN
    v_follow_status := 'claimed';
    v_follow_reason := 'This lifetime mission has already been claimed.';
  ELSIF v_follow_verified THEN
    v_follow_status := 'claimable';
    v_follow_reason := NULL;
  ELSE
    v_follow_status := 'verification_pending';
    v_follow_reason := 'Verify that you are currently a member of the configured channel.';
  END IF;

  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_mining_boost_enabled
     OR v_settings.daily_mining_boost_reward <= 0 THEN
    v_boost_status := 'unavailable';
    v_boost_reason := 'Mining Boost mission is not enabled.';
  ELSE
    SELECT b.id INTO v_boost_id
    FROM public.mining_boost_sessions b
    WHERE b.user_id = p_user_id
      AND b.completion_status = 'completed'
      AND b.completed_at IS NOT NULL
      AND (b.completed_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
      AND EXISTS (
        SELECT 1 FROM public.transactions t
        WHERE t.user_id = p_user_id AND t.type = 'mining' AND t.reference_id = b.id::text
      )
    ORDER BY b.completed_at DESC
    LIMIT 1;

    IF v_boost_id IS NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.mining_boost_sessions b
        WHERE b.user_id = p_user_id
          AND b.completion_status = 'pending'
      ) THEN
        v_boost_status := 'in_progress';
        v_boost_reason := 'Finish the active Mining Boost session to unlock this mission.';
      ELSE
        v_boost_status := 'not_started';
        v_boost_reason := 'Complete a successful Mining Boost today.';
      END IF;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM public.daily_mission_claims
        WHERE user_id = p_user_id AND task_key = 'mining_boost' AND period_key = v_today
      ) INTO v_boost_claimed;
      IF v_boost_claimed OR EXISTS (
        SELECT 1 FROM public.daily_mission_claims
        WHERE task_key = 'mining_boost' AND source_reference_id = v_boost_id
      ) THEN
        v_boost_status := 'claimed';
        v_boost_reason := 'Today’s Mining Boost mission has already been claimed.';
      ELSE
        v_boost_status := 'claimable';
        v_boost_reason := 'A successful, settled Mining Boost is ready to claim.';
      END IF;
    END IF;
  END IF;

  SELECT count(*)::integer INTO v_referral_count
  FROM public.referrals r
  JOIN public.profiles invitee ON invitee.id = r.referred_id
  WHERE r.referrer_id = p_user_id
    AND r.referred_id <> p_user_id
    AND r.status = 'active'
    AND invitee.is_banned = false
    AND invitee.risk_level NOT IN ('restricted', 'manual_review');
  v_referral_period := CASE WHEN v_settings.daily_referral_repeat THEN v_today ELSE 'lifetime' END;
  SELECT EXISTS (
    SELECT 1 FROM public.daily_mission_claims
    WHERE user_id = p_user_id AND task_key = 'referral_milestone'
      AND (NOT v_settings.daily_referral_repeat OR period_key IN (v_today, 'lifetime'))
  ) INTO v_referral_claimed;

  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_referral_enabled
     OR NOT v_settings.referral_enabled
     OR v_settings.daily_referral_reward <= 0 THEN
    v_referral_period := CASE WHEN v_settings.daily_referral_repeat THEN v_today ELSE 'lifetime' END;
    v_referral_claimed := false;
  END IF;

  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_referral_enabled
     OR NOT v_settings.referral_enabled
     OR v_settings.daily_referral_reward <= 0 THEN
    v_referral_status := 'unavailable';
  ELSIF v_referral_claimed THEN
    v_referral_status := 'claimed';
  ELSIF v_referral_count >= 2 THEN
    v_referral_status := 'claimable';
  ELSE
    v_referral_status := 'in_progress';
  END IF;

  IF NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_adsgram_task_enabled
     OR v_settings.daily_adsgram_task_reward <= 0 THEN
    v_adsgram_status := 'unavailable';
    v_adsgram_reason := 'Sponsored Task mission is disabled.';
  ELSIF NULLIF(btrim(v_settings.adsgram_task_block_id), '') IS NULL THEN
    v_adsgram_status := 'unavailable';
    v_adsgram_reason := 'Adsgram Task Block ID is not configured.';
  ELSE
    v_adsgram_status := 'not_started';
    v_adsgram_reason := 'The native Task Block is displayed. Browser completion events are not trusted, so FCX settlement remains unavailable.';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'dailyResetTimezone', 'UTC',
    'missions', jsonb_build_array(
      jsonb_build_object(
        'id', 'channel_follow', 'title', 'Follow FaucetX Official Telegram Channel',
        'reward', v_settings.daily_follow_reward, 'status', v_follow_status,
        'reason', v_follow_reason, 'period', 'lifetime'
      ),
      jsonb_build_object(
        'id', 'channel_reaction', 'title', 'React to Our Latest Channel Post',
        'reward', v_settings.daily_reaction_reward, 'status', v_reaction_status,
        'reason', v_reaction_reason, 'period', v_today,
        'targetPostId', v_settings.daily_reaction_post_id
      ),
      jsonb_build_object(
        'id', 'mining_boost', 'title', 'Complete Mining Boost',
        'reward', v_settings.daily_mining_boost_reward, 'status', v_boost_status,
        'reason', v_boost_reason, 'period', v_today
      ),
      jsonb_build_object(
        'id', 'adsgram_task', 'title', 'Visit Sponsored Task',
        'reward', v_settings.daily_adsgram_task_reward, 'status', v_adsgram_status,
        'reason', v_adsgram_reason, 'period', v_today,
        'adsgramTaskBlockId', v_settings.adsgram_task_block_id
      ),
      jsonb_build_object(
        'id', 'referral_milestone', 'title', 'Invite 2 eligible users',
        'reward', v_settings.daily_referral_reward, 'status', v_referral_status,
        'reason', CASE
          WHEN v_referral_status = 'in_progress' THEN 'Two qualified, active referrals are required.'
          WHEN v_referral_status = 'unavailable' THEN 'The referral milestone is not enabled.'
          ELSE NULL
        END,
        'progress', LEAST(v_referral_count, 2), 'target', 2,
        'period', v_referral_period
      )
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_daily_mission_verification(
  p_user_id uuid,
  p_verified boolean,
  p_evidence jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.platform_settings%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;
  IF v_profile.is_banned OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is unavailable for daily missions');
  END IF;
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR NOT v_settings.daily_missions_enabled OR NOT v_settings.daily_follow_enabled
     OR v_settings.daily_follow_reward <= 0
     OR NULLIF(btrim(v_settings.daily_follow_chat_id), '') IS NULL
     OR (p_verified AND p_evidence->>'chat_id' IS DISTINCT FROM v_settings.daily_follow_chat_id)
     OR v_profile.is_banned
     OR v_profile.risk_level IN ('restricted', 'manual_review')
     OR v_profile.created_at < now() - make_interval(days => v_settings.daily_follow_signup_window_days) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Channel follow mission is unavailable');
  END IF;

  INSERT INTO public.daily_mission_verifications (user_id, task_key, period_key, verified, verified_at, evidence)
  VALUES (
    p_user_id, 'channel_follow', 'lifetime', p_verified, now(),
    CASE WHEN p_verified THEN COALESCE(p_evidence, '{}'::jsonb) ELSE '{}'::jsonb END
  )
  ON CONFLICT (user_id, task_key, period_key) DO UPDATE
  SET verified = EXCLUDED.verified,
      verified_at = EXCLUDED.verified_at,
      evidence = EXCLUDED.evidence;

  RETURN jsonb_build_object('success', true, 'verified', p_verified);
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_daily_missions(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_today text := to_char(timezone('UTC', now())::date, 'YYYY-MM-DD');
  v_follow_verified boolean;
  v_boost_id uuid;
  v_referral_count integer;
  v_referral_period text;
  v_reward numeric(20, 4);
  v_claim_id uuid;
  v_wallet_after numeric(20, 4);
  v_earned_after numeric(20, 4);
  v_claims jsonb := '[]'::jsonb;
  v_unavailable jsonb := '[]'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_total numeric(20, 4) := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authenticated user is required');
  END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_profile.is_banned OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is unavailable for rewards');
  END IF;
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR NOT v_settings.daily_missions_enabled THEN
    RETURN jsonb_build_object(
      'success', false,
      'claims', v_claims,
      'unavailable', jsonb_build_array(jsonb_build_object('id', 'daily_missions', 'reason', 'Daily missions are disabled.')),
      'verificationErrors', v_errors
    );
  END IF;

  SELECT COALESCE(verified AND verified_at >= now() - interval '10 minutes'
    AND evidence->>'chat_id' = v_settings.daily_follow_chat_id, false)
  INTO v_follow_verified
  FROM public.daily_mission_verifications
  WHERE user_id = p_user_id AND task_key = 'channel_follow' AND period_key = 'lifetime';
  v_follow_verified := COALESCE(v_follow_verified, false);

  IF v_settings.daily_follow_enabled AND v_settings.daily_follow_reward > 0 THEN
    IF v_profile.created_at < now() - make_interval(days => v_settings.daily_follow_signup_window_days) THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_follow', 'reason', 'New-user eligibility window has expired.'));
    ELSIF EXISTS (SELECT 1 FROM public.daily_mission_claims WHERE user_id = p_user_id AND task_key = 'channel_follow' AND period_key = 'lifetime') THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_follow', 'reason', 'Lifetime mission already claimed.'));
    ELSIF NOT v_follow_verified THEN
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('id', 'channel_follow', 'reason', 'Current channel membership could not be verified.'));
    ELSE
      v_reward := v_settings.daily_follow_reward;
      INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount)
      VALUES (p_user_id, 'channel_follow', 'lifetime', v_reward)
      ON CONFLICT (user_id, task_key, period_key) DO NOTHING
      RETURNING id INTO v_claim_id;
      IF v_claim_id IS NOT NULL THEN
        v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
        v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;
        UPDATE public.profiles SET wallet_balance = v_wallet_after, earned_balance = v_earned_after,
          total_earned = COALESCE(total_earned, 0) + v_reward, updated_at = now()
        WHERE id = p_user_id;
        INSERT INTO public.transactions (user_id, type, amount, balance_after, balance_type, description, reference_id, metadata, ledger_status)
        VALUES (p_user_id, 'task', v_reward, v_wallet_after, 'earned', 'Daily mission: Telegram channel follow',
          v_claim_id::text, jsonb_build_object('daily_mission', 'channel_follow', 'period', 'lifetime'), 'confirmed');
        v_profile.wallet_balance := v_wallet_after;
        v_profile.earned_balance := v_earned_after;
        v_claims := v_claims || jsonb_build_array(jsonb_build_object('id', 'channel_follow', 'reward', v_reward));
        v_total := v_total + v_reward;
      ELSE
        v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_follow', 'reason', 'Lifetime mission already claimed.'));
      END IF;
    END IF;
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_follow', 'reason', 'Mission is disabled.'));
  END IF;

  IF NOT v_settings.daily_reaction_enabled OR NULLIF(btrim(v_settings.daily_reaction_post_id), '') IS NULL THEN
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reason', 'Reaction verification is not configured.'));
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'channel_reaction', 'reason', 'Telegram reaction updates are not configured for this bot.'));
  END IF;

  IF v_settings.daily_mining_boost_enabled AND v_settings.daily_mining_boost_reward > 0 THEN
    SELECT b.id INTO v_boost_id
    FROM public.mining_boost_sessions b
    WHERE b.user_id = p_user_id AND b.completion_status = 'completed'
      AND b.completed_at IS NOT NULL
      AND (b.completed_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date
      AND EXISTS (
        SELECT 1 FROM public.transactions t
        WHERE t.user_id = p_user_id AND t.type = 'mining' AND t.reference_id = b.id::text
      )
    ORDER BY b.completed_at DESC
    LIMIT 1;
    IF v_boost_id IS NULL THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'No successfully settled Mining Boost was completed today.'));
    ELSIF EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE user_id = p_user_id AND task_key = 'mining_boost' AND period_key = v_today
    ) OR EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE task_key = 'mining_boost' AND source_reference_id = v_boost_id
    ) THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'Today’s Mining Boost mission has already been claimed.'));
    ELSE
      v_reward := v_settings.daily_mining_boost_reward;
      INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount, source_reference_id)
      VALUES (p_user_id, 'mining_boost', v_today, v_reward, v_boost_id)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_claim_id;
      IF v_claim_id IS NOT NULL THEN
        v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
        v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;
        UPDATE public.profiles SET wallet_balance = v_wallet_after, earned_balance = v_earned_after,
          total_earned = COALESCE(total_earned, 0) + v_reward, updated_at = now()
        WHERE id = p_user_id;
        INSERT INTO public.transactions (user_id, type, amount, balance_after, balance_type, description, reference_id, metadata, ledger_status)
        VALUES (p_user_id, 'task', v_reward, v_wallet_after, 'earned', 'Daily mission: Mining Boost',
          v_claim_id::text, jsonb_build_object('daily_mission', 'mining_boost', 'period', v_today, 'boost_session_id', v_boost_id), 'confirmed');
        v_profile.wallet_balance := v_wallet_after;
        v_profile.earned_balance := v_earned_after;
        v_claims := v_claims || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reward', v_reward));
        v_total := v_total + v_reward;
      ELSE
        v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'This Mining Boost session has already been rewarded by the daily mission.'));
      END IF;
    END IF;
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'mining_boost', 'reason', 'Mission is disabled.'));
  END IF;

  IF NOT v_settings.daily_adsgram_task_enabled THEN
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'adsgram_task', 'reason', 'Mission is disabled.'));
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'adsgram_task', 'reason', 'No documented server-verifiable, idempotent Adsgram Task completion callback is configured.'));
  END IF;

  IF v_settings.daily_referral_enabled AND v_settings.referral_enabled AND v_settings.daily_referral_reward > 0 THEN
    SELECT count(*)::integer INTO v_referral_count
    FROM public.referrals r
    JOIN public.profiles invitee ON invitee.id = r.referred_id
    WHERE r.referrer_id = p_user_id AND r.referred_id <> p_user_id
      AND r.status = 'active' AND invitee.is_banned = false
      AND invitee.risk_level NOT IN ('restricted', 'manual_review');
    v_referral_period := CASE WHEN v_settings.daily_referral_repeat THEN v_today ELSE 'lifetime' END;
    IF EXISTS (
      SELECT 1 FROM public.daily_mission_claims
      WHERE user_id = p_user_id AND task_key = 'referral_milestone'
        AND (NOT v_settings.daily_referral_repeat OR period_key IN (v_today, 'lifetime'))
    ) THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'referral_milestone', 'reason', 'This referral milestone has already been claimed for the configured period.'));
    ELSIF v_referral_count < 2 THEN
      v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object(
        'id', 'referral_milestone', 'reason', 'Two qualified, active referrals are required.',
        'progress', LEAST(v_referral_count, 2), 'target', 2
      ));
    ELSE
      v_reward := v_settings.daily_referral_reward;
      INSERT INTO public.daily_mission_claims (user_id, task_key, period_key, reward_amount)
      VALUES (p_user_id, 'referral_milestone', v_referral_period, v_reward)
      ON CONFLICT (user_id, task_key, period_key) DO NOTHING
      RETURNING id INTO v_claim_id;
      IF v_claim_id IS NOT NULL THEN
        v_wallet_after := COALESCE(v_profile.wallet_balance, 0) + v_reward;
        v_earned_after := COALESCE(v_profile.earned_balance, 0) + v_reward;
        UPDATE public.profiles SET wallet_balance = v_wallet_after, earned_balance = v_earned_after,
          total_earned = COALESCE(total_earned, 0) + v_reward, updated_at = now()
        WHERE id = p_user_id;
        INSERT INTO public.transactions (user_id, type, amount, balance_after, balance_type, description, reference_id, metadata, ledger_status)
        VALUES (p_user_id, 'task', v_reward, v_wallet_after, 'earned', 'Daily mission: Referral milestone',
          v_claim_id::text, jsonb_build_object('daily_mission', 'referral_milestone', 'period', v_referral_period, 'eligible_referrals', v_referral_count), 'confirmed');
        v_profile.wallet_balance := v_wallet_after;
        v_profile.earned_balance := v_earned_after;
        v_claims := v_claims || jsonb_build_array(jsonb_build_object('id', 'referral_milestone', 'reward', v_reward));
        v_total := v_total + v_reward;
      ELSE
        v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'referral_milestone', 'reason', 'This referral milestone has already been claimed for the configured period.'));
      END IF;
    END IF;
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(jsonb_build_object('id', 'referral_milestone', 'reason', 'Mission is disabled.'));
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'dailyResetTimezone', 'UTC',
    'claims', v_claims,
    'unavailable', v_unavailable,
    'verificationErrors', v_errors,
    'totalReward', v_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.daily_mission_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_daily_mission_verification(uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_daily_missions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.daily_mission_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_daily_mission_verification(uuid, boolean, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_daily_missions(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

-- Progressive withdrawal tiers with referral-gated upgrades and anti-abuse protection.
-- This migration is additive and safe for existing data: it does not reset balances,
-- referral history, or transaction history.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS withdrawal_level integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_successful_withdrawal_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_withdrawal_available_at timestamptz,
  ADD COLUMN IF NOT EXISTS upgrade_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS withdrawal_level_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS successful_withdrawals_total integer NOT NULL DEFAULT 0;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_withdrawal_level_check
  CHECK (withdrawal_level BETWEEN 0 AND 5);

CREATE TABLE IF NOT EXISTS public.withdrawal_level_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  level integer NOT NULL UNIQUE CHECK (level BETWEEN 0 AND 5),
  minimum_withdrawal numeric(20,4) NOT NULL CHECK (minimum_withdrawal > 0),
  withdrawals_before_upgrade integer NOT NULL CHECK (withdrawals_before_upgrade >= 1),
  required_active_referrals integer NOT NULL DEFAULT 0 CHECK (required_active_referrals >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_withdrawal_levels (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  current_level integer NOT NULL DEFAULT 0 CHECK (current_level BETWEEN 0 AND 5),
  successful_withdrawals_at_level integer NOT NULL DEFAULT 0,
  upgrade_required boolean NOT NULL DEFAULT false,
  level_unlocked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_relationships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  referred_user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'startapp' CHECK (source IN ('startapp', 'manual', 'admin', 'legacy')),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  qualified_at timestamptz,
  qualification_event_id uuid,
  reward_event_id uuid
);

CREATE TABLE IF NOT EXISTS public.withdrawal_level_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  from_level integer NOT NULL CHECK (from_level BETWEEN 0 AND 5),
  to_level integer NOT NULL CHECK (to_level BETWEEN 0 AND 5),
  reason text NOT NULL,
  admin_id uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.withdrawal_level_settings (level, minimum_withdrawal, withdrawals_before_upgrade, required_active_referrals, active)
VALUES
  (0, 0.05, 5, 5, true),
  (1, 0.10, 5, 10, true),
  (2, 0.25, 5, 15, true),
  (3, 0.50, 5, 20, true),
  (4, 1.00, 5, 25, true),
  (5, 2.00, 999999, 0, true)
ON CONFLICT (level) DO NOTHING;

CREATE OR REPLACE FUNCTION public.ensure_user_withdrawal_state(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_row public.user_withdrawal_levels%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found');
  END IF;

  IF v_profile.withdrawal_level IS NULL THEN
    UPDATE public.profiles SET withdrawal_level = 0, withdrawal_level_updated_at = now() WHERE id = p_user_id;
  END IF;

  INSERT INTO public.user_withdrawal_levels (user_id, current_level, successful_withdrawals_at_level, upgrade_required, level_unlocked_at, updated_at)
  VALUES (p_user_id, COALESCE(v_profile.withdrawal_level, 0), 0, false, now(), now())
  ON CONFLICT (user_id) DO NOTHING
  RETURNING * INTO v_row;

  IF v_row.user_id IS NULL THEN
    SELECT * INTO v_row FROM public.user_withdrawal_levels WHERE user_id = p_user_id;
  END IF;

  UPDATE public.user_withdrawal_levels
  SET current_level = COALESCE(v_profile.withdrawal_level, 0),
      updated_at = now()
  WHERE user_id = p_user_id AND current_level IS DISTINCT FROM COALESCE(v_profile.withdrawal_level, 0);

  RETURN jsonb_build_object(
    'success', true,
    'current_level', COALESCE(v_profile.withdrawal_level, 0),
    'user_level_row', jsonb_build_object(
      'user_id', p_user_id,
      'current_level', COALESCE(v_profile.withdrawal_level, 0),
      'successful_withdrawals_at_level', COALESCE(v_row.successful_withdrawals_at_level, 0),
      'upgrade_required', COALESCE(v_row.upgrade_required, false)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_withdrawal_summary(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_level public.user_withdrawal_levels%ROWTYPE;
  v_settings public.withdrawal_level_settings%ROWTYPE;
  v_next_settings public.withdrawal_level_settings%ROWTYPE;
  v_active_referrals integer;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found');
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);

  SELECT * INTO v_level FROM public.user_withdrawal_levels WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    INSERT INTO public.user_withdrawal_levels(user_id, current_level, successful_withdrawals_at_level, upgrade_required, level_unlocked_at, updated_at)
    VALUES (p_user_id, COALESCE(v_profile.withdrawal_level,0), 0, false, now(), now())
    RETURNING * INTO v_level;
  END IF;

  SELECT * INTO v_settings
  FROM public.withdrawal_level_settings
  WHERE level = COALESCE(v_level.current_level, 0)
  ORDER BY level ASC
  LIMIT 1;

  SELECT * INTO v_next_settings
  FROM public.withdrawal_level_settings
  WHERE level = COALESCE(v_level.current_level, 0) + 1
  ORDER BY level ASC
  LIMIT 1;

  v_active_referrals := (
    SELECT count(*)
    FROM public.referral_relationships
    WHERE referrer_user_id = p_user_id AND status = 'ACTIVE'
  );

  RETURN jsonb_build_object(
    'success', true,
    'user_id', p_user_id,
    'current_level', COALESCE(v_level.current_level, 0),
    'minimum_withdrawal', COALESCE(v_settings.minimum_withdrawal, 0.05),
    'successful_withdrawals_at_level', COALESCE(v_level.successful_withdrawals_at_level, 0),
    'withdrawals_before_upgrade', COALESCE(v_settings.withdrawals_before_upgrade, 5),
    'required_active_referrals', COALESCE(v_next_settings.required_active_referrals, 0),
    'active_referrals', v_active_referrals,
    'next_level', CASE WHEN COALESCE(v_level.current_level, 0) < 5 THEN COALESCE(v_level.current_level, 0) + 1 ELSE NULL END,
    'upgrade_required', COALESCE(v_level.upgrade_required, false),
    'cooldown_until', v_profile.next_withdrawal_available_at,
    'last_successful_withdrawal_at', v_profile.last_successful_withdrawal_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_withdrawal_level_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_summary jsonb;
BEGIN
  SELECT public.get_user_withdrawal_summary(p_user_id) INTO v_summary;
  RETURN v_summary;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_withdrawal_gate(
  p_user_id uuid,
  p_amount numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_level_row public.user_withdrawal_levels%ROWTYPE;
  v_level_setting public.withdrawal_level_settings%ROWTYPE;
  v_next_level_setting public.withdrawal_level_settings%ROWTYPE;
  v_active_referrals integer;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found');
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);
  SELECT * INTO v_level_row FROM public.user_withdrawal_levels WHERE user_id = p_user_id;
  SELECT * INTO v_level_setting FROM public.withdrawal_level_settings WHERE level = COALESCE(v_level_row.current_level, 0) ORDER BY level ASC LIMIT 1;
  SELECT * INTO v_next_level_setting FROM public.withdrawal_level_settings WHERE level = COALESCE(v_level_row.current_level, 0) + 1 ORDER BY level ASC LIMIT 1;

  v_active_referrals := (
    SELECT count(*)
    FROM public.referral_relationships
    WHERE referrer_user_id = p_user_id AND status = 'ACTIVE'
  );

  IF COALESCE(v_profile.is_banned, false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is banned');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Withdrawal amount must be greater than zero');
  END IF;

  IF COALESCE(v_level_setting.minimum_withdrawal, 0.05) > p_amount THEN
    RETURN jsonb_build_object('success', false, 'error', 'Minimum withdrawal is $' || trim(to_char(v_level_setting.minimum_withdrawal, 'FM9999990.00')));
  END IF;

  IF COALESCE(v_profile.earned_balance, 0) < p_amount THEN
    RETURN jsonb_build_object('success', false, 'error', 'Insufficient earned balance');
  END IF;

  IF v_profile.next_withdrawal_available_at IS NOT NULL AND v_now < v_profile.next_withdrawal_available_at THEN
    RETURN jsonb_build_object('success', false, 'error', 'Withdrawal cooldown active', 'available_at', v_profile.next_withdrawal_available_at);
  END IF;

  IF COALESCE(v_level_row.upgrade_required, false) AND COALESCE(v_level_row.current_level, 0) < 5 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Withdrawal limit reached. Complete active referrals to unlock the next level', 'required_active_referrals', COALESCE(v_next_level_setting.required_active_referrals, 0));
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'current_level', COALESCE(v_level_row.current_level, 0),
    'minimum_withdrawal', COALESCE(v_level_setting.minimum_withdrawal, 0.05),
    'active_referrals', v_active_referrals,
    'required_active_referrals', COALESCE(v_next_level_setting.required_active_referrals, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_level_upgrade_if_ready(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_level_row public.user_withdrawal_levels%ROWTYPE;
  v_settings public.withdrawal_level_settings%ROWTYPE;
  v_next_settings public.withdrawal_level_settings%ROWTYPE;
  v_active_referrals integer;
  v_next_level integer;
BEGIN
  SELECT * INTO v_level_row FROM public.user_withdrawal_levels WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.ensure_user_withdrawal_state(p_user_id);
    SELECT * INTO v_level_row FROM public.user_withdrawal_levels WHERE user_id = p_user_id;
  END IF;

  IF COALESCE(v_level_row.current_level, 0) >= 5 THEN
    UPDATE public.user_withdrawal_levels SET upgrade_required = false, updated_at = now() WHERE user_id = p_user_id;
    UPDATE public.profiles SET withdrawal_level = 5, withdrawal_level_updated_at = now() WHERE id = p_user_id;
    RETURN jsonb_build_object('success', true, 'upgraded', false, 'current_level', 5, 'reason', 'max_level');
  END IF;

  SELECT * INTO v_settings FROM public.withdrawal_level_settings WHERE level = COALESCE(v_level_row.current_level, 0) ORDER BY level ASC LIMIT 1;
  SELECT * INTO v_next_settings FROM public.withdrawal_level_settings WHERE level = COALESCE(v_level_row.current_level, 0) + 1 ORDER BY level ASC LIMIT 1;
  v_active_referrals := (
    SELECT count(*)
    FROM public.referral_relationships
    WHERE referrer_user_id = p_user_id AND status = 'ACTIVE'
  );

  v_next_level := COALESCE(v_level_row.current_level, 0) + 1;

  IF COALESCE(v_level_row.successful_withdrawals_at_level, 0) >= COALESCE(v_settings.withdrawals_before_upgrade, 5)
     AND COALESCE(v_active_referrals, 0) >= COALESCE(v_next_settings.required_active_referrals, 0) THEN
    UPDATE public.profiles SET withdrawal_level = v_next_level, withdrawal_level_updated_at = now() WHERE id = p_user_id;
    UPDATE public.user_withdrawal_levels
    SET current_level = v_next_level,
        successful_withdrawals_at_level = 0,
        upgrade_required = false,
        level_unlocked_at = now(),
        updated_at = now()
    WHERE user_id = p_user_id;
    INSERT INTO public.withdrawal_level_events(user_id, from_level, to_level, reason)
    VALUES (p_user_id, COALESCE(v_level_row.current_level,0), v_next_level, 'referral_upgrade');

    RETURN jsonb_build_object('success', true, 'upgraded', true, 'current_level', v_next_level);
  END IF;

  RETURN jsonb_build_object('success', true, 'upgraded', false, 'current_level', COALESCE(v_level_row.current_level, 0));
END;
$$;

CREATE OR REPLACE FUNCTION public.record_successful_withdrawal(
  p_user_id uuid,
  p_amount numeric,
  p_status text DEFAULT 'approved'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_level_row public.user_withdrawal_levels%ROWTYPE;
  v_settings public.withdrawal_level_settings%ROWTYPE;
  v_next_settings public.withdrawal_level_settings%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_new_count integer;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'User not found');
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);
  SELECT * INTO v_level_row FROM public.user_withdrawal_levels WHERE user_id = p_user_id FOR UPDATE;
  SELECT * INTO v_settings FROM public.withdrawal_level_settings WHERE level = COALESCE(v_level_row.current_level, 0) ORDER BY level ASC LIMIT 1;
  SELECT * INTO v_next_settings FROM public.withdrawal_level_settings WHERE level = COALESCE(v_level_row.current_level, 0) + 1 ORDER BY level ASC LIMIT 1;

  IF p_status NOT IN ('approved', 'paid', 'completed', 'success') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Withdrawal status does not qualify as successful');
  END IF;

  v_new_count := COALESCE(v_level_row.successful_withdrawals_at_level, 0) + 1;
  UPDATE public.user_withdrawal_levels
  SET successful_withdrawals_at_level = v_new_count,
      upgrade_required = CASE WHEN COALESCE(v_level_row.current_level,0) < 5 AND v_new_count >= COALESCE(v_settings.withdrawals_before_upgrade, 5) THEN true ELSE upgrade_required END,
      updated_at = now()
  WHERE user_id = p_user_id;

  UPDATE public.profiles
  SET last_successful_withdrawal_at = now(),
      next_withdrawal_available_at = now() + interval '24 hours',
      successful_withdrawals_total = COALESCE(successful_withdrawals_total,0) + 1,
      withdrawal_level_updated_at = now()
  WHERE id = p_user_id;

  IF COALESCE(v_level_row.current_level,0) < 5 AND v_new_count >= COALESCE(v_settings.withdrawals_before_upgrade, 5) THEN
    PERFORM public.complete_level_upgrade_if_ready(p_user_id);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'current_level', COALESCE(v_level_row.current_level, 0),
    'successful_withdrawals_at_level', v_new_count,
    'withdrawals_before_upgrade', COALESCE(v_settings.withdrawals_before_upgrade, 5),
    'next_level_required_referrals', COALESCE(v_next_settings.required_active_referrals, 0),
    'next_withdrawal_available_at', now() + interval '24 hours'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.request_withdrawal(
  p_amount_fcx numeric,
  p_currency text,
  p_wallet_address text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_gate jsonb;
  v_level public.user_withdrawal_levels%ROWTYPE;
  v_level_setting public.withdrawal_level_settings%ROWTYPE;
  v_fee_pct numeric(10,4);
  v_rate numeric(10,6);
  v_amount_usd numeric(20,4);
  v_fee_fcx numeric(20,4);
  v_net_fcx numeric(20,4);
  v_withdrawal_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;

  PERFORM public.ensure_user_withdrawal_state(v_user_id);
  SELECT * INTO v_level FROM public.user_withdrawal_levels WHERE user_id = v_user_id;
  SELECT * INTO v_level_setting FROM public.withdrawal_level_settings WHERE level = COALESCE(v_level.current_level, 0) ORDER BY level ASC LIMIT 1;

  v_gate := public.validate_withdrawal_gate(v_user_id, p_amount_fcx);
  IF COALESCE((v_gate->>'success')::boolean, false) = false THEN
    RETURN v_gate;
  END IF;

  IF v_profile.is_banned THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is banned');
  END IF;

  SELECT exchange_rate_fcx_usd, withdrawal_fee_percent INTO v_rate, v_fee_pct FROM public.platform_settings WHERE id = 1;

  v_fee_fcx := p_amount_fcx * v_fee_pct / 100.0;
  v_net_fcx := p_amount_fcx - v_fee_fcx;
  v_amount_usd := v_net_fcx * v_rate;

  INSERT INTO public.withdrawal_requests (
    user_id,
    amount_fcx,
    amount_usd,
    currency,
    wallet_address,
    status,
    risk_review_required
  ) VALUES (
    v_user_id,
    p_amount_fcx,
    v_amount_usd,
    COALESCE(upper(nullif(btrim(p_currency), '')), 'USDT'),
    rtrim(nullif(btrim(p_wallet_address), ''), ' '),
    'pending',
    false
  ) RETURNING id INTO v_withdrawal_id;

  UPDATE public.profiles
  SET wallet_balance = wallet_balance - p_amount_fcx,
      updated_at = now()
  WHERE id = v_user_id;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, description, reference_id, metadata
  ) VALUES (
    v_user_id,
    'withdrawal',
    -p_amount_fcx,
    (SELECT wallet_balance FROM public.profiles WHERE id = v_user_id),
    'Withdrawal request',
    v_withdrawal_id,
    jsonb_build_object('fee_fcx', v_fee_fcx, 'net_fcx', v_net_fcx, 'amount_usd', v_amount_usd, 'currency', p_currency)
  );

  RETURN jsonb_build_object(
    'success', true,
    'withdrawal_id', v_withdrawal_id,
    'amount_usd', v_amount_usd,
    'fee_fcx', v_fee_fcx,
    'level', COALESCE(v_level.current_level, 0),
    'minimum_withdrawal', COALESCE(v_level_setting.minimum_withdrawal, 0.05)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_withdrawal_level_settings(p_settings jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_level integer;
  v_min numeric(20,4);
  v_upgrade_count integer;
  v_ref_count integer;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin','super_admin','finance') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;

  FOR v_level IN 0..5 LOOP
    v_min := COALESCE((p_settings->>('level_' || v_level || '_minimum_withdrawal'))::numeric, NULL);
    v_upgrade_count := COALESCE((p_settings->>('level_' || v_level || '_withdrawals_before_upgrade'))::integer, NULL);
    v_ref_count := COALESCE((p_settings->>('level_' || v_level || '_required_active_referrals'))::integer, NULL);

    IF v_level = 0 THEN
      UPDATE public.withdrawal_level_settings
      SET minimum_withdrawal = COALESCE(v_min, minimum_withdrawal),
          withdrawals_before_upgrade = CASE WHEN v_upgrade_count IS NOT NULL THEN GREATEST(1, v_upgrade_count) ELSE withdrawals_before_upgrade END,
          required_active_referrals = CASE WHEN v_ref_count IS NOT NULL THEN GREATEST(0, v_ref_count) ELSE required_active_referrals END,
          active = true,
          updated_at = now()
      WHERE level = v_level;
    ELSIF v_level = 5 THEN
      UPDATE public.withdrawal_level_settings
      SET minimum_withdrawal = COALESCE(v_min, minimum_withdrawal),
          withdrawals_before_upgrade = 999999,
          required_active_referrals = 0,
          active = true,
          updated_at = now()
      WHERE level = v_level;
    ELSE
      UPDATE public.withdrawal_level_settings
      SET minimum_withdrawal = COALESCE(v_min, minimum_withdrawal),
          withdrawals_before_upgrade = CASE WHEN v_upgrade_count IS NOT NULL THEN GREATEST(1, v_upgrade_count) ELSE withdrawals_before_upgrade END,
          required_active_referrals = CASE WHEN v_ref_count IS NOT NULL THEN GREATEST(0, v_ref_count) ELSE required_active_referrals END,
          active = true,
          updated_at = now()
      WHERE level = v_level;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.request_withdrawal(numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_withdrawal(numeric, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_update_withdrawal_level_settings(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_withdrawal_level_settings(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

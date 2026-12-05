-- Additive admin user dashboard support. Does not rewrite users, balances, withdrawals, or history.

CREATE INDEX IF NOT EXISTS idx_profiles_created_at_desc
  ON public.profiles(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_telegram_id
  ON public.profiles(telegram_id);
CREATE INDEX IF NOT EXISTS idx_profiles_username_lower
  ON public.profiles((lower(username)));
CREATE INDEX IF NOT EXISTS idx_profiles_faucetx_handle_lower
  ON public.profiles((lower(faucetx_handle)));
CREATE INDEX IF NOT EXISTS idx_profiles_risk_level
  ON public.profiles(risk_level);

CREATE OR REPLACE FUNCTION public.get_admin_user_statistics(
  p_admin_id uuid,
  p_weekly_since timestamptz,
  p_daily_since timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_result jsonb;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = p_admin_id;
  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'moderator', 'finance') THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT jsonb_build_object(
    'total_users', count(*),
    'active_now', count(*) FILTER (WHERE last_active_at >= now() - interval '5 minutes'),
    'daily_active', count(*) FILTER (WHERE last_active_at >= p_daily_since),
    'weekly_active', count(*) FILTER (WHERE last_active_at >= p_weekly_since),
    'monthly_active', count(*) FILTER (WHERE last_active_at >= now() - interval '30 days'),
    'new_users_today', count(*) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC')),
    'suspended', count(*) FILTER (WHERE is_banned = true),
    'suspicious', count(*) FILTER (WHERE risk_level IN ('restricted', 'manual_review')),
    'verified', count(*) FILTER (WHERE is_verified = true),
    'earned_balance_total', coalesce(sum(earned_balance), 0),
    'promotional_balance_total', coalesce(sum(promotional_balance), 0)
  ) INTO v_result
  FROM public.profiles;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_user_statistics(uuid, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_admin_user_statistics(uuid, timestamptz, timestamptz) TO authenticated, service_role;

-- Keep the original three-argument RPC intact for existing callers. This overload
-- provides the balance-type-aware path used by the admin dashboard.
CREATE OR REPLACE FUNCTION public.admin_adjust_user_balance(
  p_user_id uuid,
  p_amount numeric,
  p_reason text,
  p_balance_type text DEFAULT 'promotional'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_profile public.profiles%ROWTYPE;
  v_before numeric;
  v_after numeric;
  v_wallet_after numeric;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'finance') THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_balance_type NOT IN ('earned', 'promotional') THEN
    RAISE EXCEPTION 'Balance type must be earned or promotional';
  END IF;
  IF p_amount IS NULL OR p_amount = 0 OR char_length(trim(coalesce(p_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'A non-zero amount and reason are required';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;

  v_before := CASE WHEN p_balance_type = 'earned' THEN coalesce(v_profile.earned_balance, 0) ELSE coalesce(v_profile.promotional_balance, 0) END;
  v_after := v_before + p_amount;
  IF v_after < 0 THEN RAISE EXCEPTION 'Adjustment exceeds current balance'; END IF;
  v_wallet_after := coalesce(v_profile.wallet_balance, 0) + p_amount;
  IF v_wallet_after < 0 THEN RAISE EXCEPTION 'Adjustment exceeds total balance'; END IF;

  IF p_balance_type = 'earned' THEN
    UPDATE public.profiles SET earned_balance = v_after, wallet_balance = v_wallet_after, updated_at = now() WHERE id = p_user_id;
  ELSE
    UPDATE public.profiles SET promotional_balance = v_after, wallet_balance = v_wallet_after, updated_at = now() WHERE id = p_user_id;
  END IF;

  INSERT INTO public.transactions(user_id, type, amount, balance_after, description, metadata)
  VALUES (p_user_id, 'adjustment', p_amount, v_wallet_after, trim(p_reason),
    jsonb_build_object('admin_id', auth.uid(), 'reason', trim(p_reason), 'balance_type', p_balance_type,
      'balance_before', v_before, 'balance_after', v_after));

  INSERT INTO public.audit_logs(actor_id, action, target_type, target_id, details)
  VALUES (auth.uid(), 'adjust_user_balance', 'profiles', p_user_id,
    jsonb_build_object('amount', p_amount, 'reason', trim(p_reason), 'balance_type', p_balance_type,
      'balance_before', v_before, 'balance_after', v_after, 'wallet_balance_after', v_wallet_after));

  RETURN jsonb_build_object('success', true, 'balance_type', p_balance_type,
    'balance_before', v_before, 'balance_after', v_after, 'wallet_balance_after', v_wallet_after);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_adjust_user_balance(uuid, numeric, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_adjust_user_balance(uuid, numeric, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_user_status(
  p_user_id uuid,
  p_suspended boolean,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_previous boolean;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'moderator') THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF char_length(trim(coalesce(p_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'A suspension reason is required';
  END IF;

  SELECT is_banned INTO v_previous FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;

  UPDATE public.profiles SET is_banned = p_suspended, updated_at = now() WHERE id = p_user_id;
  INSERT INTO public.audit_logs(actor_id, action, target_type, target_id, details)
  VALUES (auth.uid(), CASE WHEN p_suspended THEN 'suspend_user' ELSE 'unsuspend_user' END,
    'profiles', p_user_id, jsonb_build_object('reason', trim(p_reason), 'previous_status', v_previous,
      'new_status', p_suspended));

  RETURN jsonb_build_object('success', true, 'is_banned', p_suspended);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_user_status(uuid, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_user_status(uuid, boolean, text) TO authenticated;

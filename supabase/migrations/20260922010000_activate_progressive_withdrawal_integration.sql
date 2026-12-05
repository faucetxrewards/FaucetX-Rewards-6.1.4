-- Connect progressive withdrawal levels to the existing referral and approval flows.

INSERT INTO public.referral_relationships (referrer_user_id, referred_user_id, source, status, created_at, qualified_at)
SELECT
  r.referrer_id,
  r.referred_id,
  'legacy',
  CASE WHEN r.status = 'active' THEN 'ACTIVE' ELSE 'PENDING' END,
  r.created_at,
  CASE WHEN r.status = 'active' THEN COALESCE(r.rewarded_at, r.created_at) ELSE NULL END
FROM public.referrals r
WHERE r.referrer_id IS NOT NULL
  AND r.referred_id IS NOT NULL
ON CONFLICT (referred_user_id) DO UPDATE
SET referrer_user_id = EXCLUDED.referrer_user_id,
    status = EXCLUDED.status,
    qualified_at = COALESCE(EXCLUDED.qualified_at, public.referral_relationships.qualified_at);

CREATE OR REPLACE FUNCTION public.sync_withdrawal_referral_relationship()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.referral_relationships (
    referrer_user_id,
    referred_user_id,
    source,
    status,
    created_at,
    qualified_at
  ) VALUES (
    NEW.referrer_id,
    NEW.referred_id,
    'legacy',
    CASE WHEN NEW.status = 'active' THEN 'ACTIVE' ELSE 'PENDING' END,
    COALESCE(NEW.created_at, now()),
    CASE WHEN NEW.status = 'active' THEN COALESCE(NEW.rewarded_at, now()) ELSE NULL END
  )
  ON CONFLICT (referred_user_id) DO UPDATE
  SET referrer_user_id = EXCLUDED.referrer_user_id,
      status = EXCLUDED.status,
      qualified_at = COALESCE(EXCLUDED.qualified_at, public.referral_relationships.qualified_at);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_withdrawal_referral_relationship_trigger ON public.referrals;
CREATE TRIGGER sync_withdrawal_referral_relationship_trigger
AFTER INSERT OR UPDATE OF referrer_id, referred_id, status, rewarded_at ON public.referrals
FOR EACH ROW EXECUTE FUNCTION public.sync_withdrawal_referral_relationship();

CREATE OR REPLACE FUNCTION public.record_successful_fcx_withdrawal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('approved', 'paid', 'completed')
     AND OLD.status IS DISTINCT FROM NEW.status
     AND NEW.processed_by IS NOT NULL THEN
    PERFORM public.record_successful_withdrawal(NEW.user_id, NEW.amount_fcx, NEW.status);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS record_successful_fcx_withdrawal_trigger ON public.withdrawal_requests;
CREATE TRIGGER record_successful_fcx_withdrawal_trigger
AFTER UPDATE OF status ON public.withdrawal_requests
FOR EACH ROW EXECUTE FUNCTION public.record_successful_fcx_withdrawal();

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

  SELECT exchange_rate_fcx_usd, withdrawal_fee_percent INTO v_rate, v_fee_pct
  FROM public.platform_settings WHERE id = 1;

  v_fee_fcx := p_amount_fcx * COALESCE(v_fee_pct, 0) / 100.0;
  v_net_fcx := p_amount_fcx - v_fee_fcx;
  v_amount_usd := v_net_fcx * COALESCE(v_rate, 0);

  INSERT INTO public.withdrawal_requests (
    user_id, amount_fcx, amount_usd, currency, wallet_address, status, risk_review_required
  ) VALUES (
    v_user_id,
    p_amount_fcx,
    v_amount_usd,
    COALESCE(upper(nullif(btrim(p_currency), '')), 'USDT'),
    nullif(btrim(p_wallet_address), ''),
    'pending',
    false
  ) RETURNING id INTO v_withdrawal_id;

  UPDATE public.profiles
  SET earned_balance = earned_balance - p_amount_fcx,
      updated_at = now()
  WHERE id = v_user_id;

  INSERT INTO public.transactions (
    user_id, type, amount, balance_after, description, reference_id, metadata
  ) VALUES (
    v_user_id,
    'withdrawal',
    -p_amount_fcx,
    (SELECT earned_balance FROM public.profiles WHERE id = v_user_id),
    'Withdrawal request',
    v_withdrawal_id,
    jsonb_build_object('fee_fcx', v_fee_fcx, 'net_fcx', v_net_fcx, 'amount_usd', v_amount_usd, 'currency', p_currency, 'balance_type', 'earned')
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

REVOKE ALL ON FUNCTION public.request_withdrawal(numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_withdrawal(numeric, text, text) TO authenticated;
NOTIFY pgrst, 'reload schema';

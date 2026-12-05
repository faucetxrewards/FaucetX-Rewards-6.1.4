UPDATE public.platform_settings
SET mining_boost_enabled = false,
    referral_qualification_requirement = CASE
      WHEN referral_qualification_requirement = 'full_mining_ads' THEN 'first_earning'
      ELSE referral_qualification_requirement
    END
WHERE id = 1;

ALTER TABLE public.platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_referral_qualification_check;
ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_referral_qualification_check
  CHECK (referral_qualification_requirement IN ('first_earning', 'manual'));

DROP TRIGGER IF EXISTS mining_sessions_settle_referral ON public.mining_sessions;
DROP FUNCTION IF EXISTS public.settle_referral_after_full_mining_ads();

DROP FUNCTION IF EXISTS public.start_mining_boost_session(uuid);
DROP FUNCTION IF EXISTS public.settle_mining_boost_if_ready(uuid);
DROP FUNCTION IF EXISTS public.record_mining_boost_adsgram_result(uuid, text, text);
DROP FUNCTION IF EXISTS public.begin_mining_boost_adsgram(uuid);
DROP FUNCTION IF EXISTS public.begin_mining_boost_monetag(uuid);
DROP FUNCTION IF EXISTS public.record_mining_boost_monetag_callback(uuid, text, text);
DROP FUNCTION IF EXISTS public.settle_mining_boost_postback(uuid, text, text);
DROP FUNCTION IF EXISTS public.get_mining_boost_status(uuid);
DROP FUNCTION IF EXISTS public.verify_ad_view(uuid, text, text);
DROP FUNCTION IF EXISTS public.verify_ad_view(uuid, text);

REVOKE INSERT, UPDATE ON TABLE public.ad_views FROM PUBLIC, anon, authenticated;
REVOKE INSERT (user_id, mining_session_id, provider_order)
  ON TABLE public.ad_views FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_withdrawal(
  p_user_id uuid,
  p_currency text,
  p_network text,
  p_amount numeric,
  p_address text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_eligibility jsonb;
  v_balance numeric;
  v_currency text := upper(trim(p_currency));
  v_next_withdrawal_at timestamptz;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RETURN json_build_object('success', false, 'error', 'Unauthorized withdrawal request');
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal amount must be greater than zero');
  END IF;
  IF v_currency NOT IN ('USDT', 'USDC', 'TON') THEN
    RETURN json_build_object('success', false, 'error', 'Only USDT, USDC, and TON can be withdrawn. FCX must be swapped first');
  END IF;
  IF nullif(btrim(p_network), '') IS NULL OR nullif(btrim(p_address), '') IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Network and wallet address are required');
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error', 'Profile not found');
  END IF;

  v_eligibility := public.get_withdrawal_eligibility(p_user_id, v_currency, p_amount);
  IF COALESCE((v_eligibility->>'allowed')::boolean, false) = false THEN
    RETURN json_build_object(
      'success', false,
      'error', COALESCE(v_eligibility->>'reason', 'Withdrawal is not available'),
      'eligibility', v_eligibility
    );
  END IF;

  SELECT balance INTO v_balance
  FROM public.crypto_wallets
  WHERE user_id = p_user_id AND currency = v_currency
  FOR UPDATE;
  IF v_balance IS NULL OR v_balance < p_amount THEN
    RETURN json_build_object('success', false, 'error', 'Insufficient ' || v_currency || ' balance');
  END IF;

  UPDATE public.crypto_wallets
  SET balance = balance - p_amount,
      updated_at = now()
  WHERE user_id = p_user_id AND currency = v_currency;

  INSERT INTO public.crypto_withdrawal_requests (
    user_id, currency, network, amount, wallet_address, status
  ) VALUES (
    p_user_id, v_currency, btrim(p_network), p_amount, btrim(p_address), 'pending'
  );

  v_next_withdrawal_at := now() + interval '24 hours';
  UPDATE public.profiles
  SET next_withdrawal_available_at = v_next_withdrawal_at,
      updated_at = now()
  WHERE id = p_user_id;

  RETURN json_build_object(
    'success', true,
    'nextWithdrawalAt', v_next_withdrawal_at,
    'eligibility', jsonb_set(v_eligibility, '{nextWithdrawalAt}', to_jsonb(v_next_withdrawal_at))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_withdrawal(uuid, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_withdrawal(uuid, text, text, numeric, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

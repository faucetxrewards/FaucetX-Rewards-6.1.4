-- Apply progressive withdrawal controls to the crypto wallet path.
-- FCX remains an earned source balance and is never a wallet withdrawal coin.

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
  v_balance numeric;
  v_level public.user_withdrawal_levels%ROWTYPE;
  v_next_settings public.withdrawal_level_settings%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RETURN json_build_object('success', false, 'error', 'Unauthorized withdrawal request');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN json_build_object('success', false, 'error', 'Withdrawal amount must be greater than zero');
  END IF;

  IF upper(trim(p_currency)) NOT IN ('USDT', 'USDC', 'TON') THEN
    RETURN json_build_object('success', false, 'error', 'Only USDT, USDC, and TON can be withdrawn. FCX must be earned and swapped first');
  END IF;

  IF nullif(btrim(p_network), '') IS NULL OR nullif(btrim(p_address), '') IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'Network and wallet address are required');
  END IF;

  PERFORM public.ensure_user_withdrawal_state(p_user_id);
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  SELECT * INTO v_level FROM public.user_withdrawal_levels WHERE user_id = p_user_id FOR UPDATE;
  SELECT * INTO v_next_settings
  FROM public.withdrawal_level_settings
  WHERE level = COALESCE(v_level.current_level, 0) + 1
  LIMIT 1;

  IF COALESCE(v_profile.is_banned, false) THEN
    RETURN json_build_object('success', false, 'error', 'Account is banned');
  END IF;

  IF v_profile.next_withdrawal_available_at IS NOT NULL
     AND now() < v_profile.next_withdrawal_available_at THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Withdrawal cooldown active',
      'available_at', v_profile.next_withdrawal_available_at
    );
  END IF;

  IF COALESCE(v_level.upgrade_required, false)
     AND COALESCE(v_level.current_level, 0) < 5 THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Withdrawal level upgrade required before another withdrawal',
      'required_active_referrals', COALESCE(v_next_settings.required_active_referrals, 0)
    );
  END IF;

  SELECT balance INTO v_balance
  FROM public.crypto_wallets
  WHERE user_id = p_user_id AND currency = upper(trim(p_currency))
  FOR UPDATE;

  IF v_balance IS NULL THEN
    RETURN json_build_object('success', false, 'error', 'No ' || upper(trim(p_currency)) || ' wallet found');
  END IF;

  IF v_balance < p_amount THEN
    RETURN json_build_object('success', false, 'error', 'Insufficient ' || upper(trim(p_currency)) || ' balance');
  END IF;

  UPDATE public.crypto_wallets
  SET balance = balance - p_amount,
      updated_at = now()
  WHERE user_id = p_user_id AND currency = upper(trim(p_currency));

  INSERT INTO public.crypto_withdrawal_requests
    (user_id, currency, network, amount, wallet_address, status)
  VALUES
    (p_user_id, upper(trim(p_currency)), btrim(p_network), p_amount, btrim(p_address), 'pending');

  RETURN json_build_object(
    'success', true,
    'level', COALESCE(v_level.current_level, 0),
    'cooldown_until', v_profile.next_withdrawal_available_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_crypto_withdrawal(
  p_request_id uuid,
  p_status text,
  p_admin_id uuid,
  p_tx_hash text DEFAULT NULL,
  p_admin_note text DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_request public.crypto_withdrawal_requests%ROWTYPE;
  v_new_balance numeric;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id) THEN
    RETURN json_build_object('success', false, 'error_code', 'unauthorized', 'error', 'Admin access required');
  END IF;

  IF p_status NOT IN ('completed', 'rejected') THEN
    RETURN json_build_object('success', false, 'error_code', 'invalid_status', 'error', 'Status must be completed or rejected');
  END IF;

  SELECT * INTO v_request
  FROM public.crypto_withdrawal_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error_code', 'not_found', 'error', 'Crypto withdrawal not found');
  END IF;

  IF v_request.status <> 'pending' THEN
    RETURN json_build_object('success', false, 'error_code', 'already_processed', 'error', 'Withdrawal was already processed', 'status', v_request.status);
  END IF;

  IF p_status = 'rejected' THEN
    UPDATE public.crypto_wallets
    SET balance = balance + v_request.amount, updated_at = now()
    WHERE user_id = v_request.user_id AND currency = v_request.currency
    RETURNING balance INTO v_new_balance;

    IF NOT FOUND THEN
      RETURN json_build_object('success', false, 'error_code', 'wallet_not_found', 'error', 'Crypto wallet could not be restored');
    END IF;
  END IF;

  UPDATE public.crypto_withdrawal_requests
  SET status = p_status,
      tx_hash = CASE WHEN p_status = 'completed' THEN nullif(btrim(p_tx_hash), '') ELSE NULL END,
      admin_note = nullif(btrim(p_admin_note), ''),
      processed_by = p_admin_id,
      processed_at = now()
  WHERE id = p_request_id;

  IF p_status = 'completed' THEN
    PERFORM public.record_successful_withdrawal(v_request.user_id, v_request.amount, 'completed');
  END IF;

  INSERT INTO public.wallet_audit_logs (user_id, action, details)
  VALUES (
    v_request.user_id,
    CASE WHEN p_status = 'rejected' THEN 'crypto_withdrawal_rejected' ELSE 'crypto_withdrawal_completed' END,
    jsonb_build_object(
      'withdrawal_id', v_request.id,
      'currency', v_request.currency,
      'amount', v_request.amount,
      'network', v_request.network,
      'admin_id', p_admin_id,
      'refunded_balance', CASE WHEN p_status = 'rejected' THEN v_new_balance ELSE NULL END
    )
  );

  RETURN json_build_object('success', true, 'status', p_status, 'withdrawal_id', p_request_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.submit_withdrawal(uuid, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_withdrawal(uuid, text, text, numeric, text) TO authenticated;
REVOKE ALL ON FUNCTION public.process_crypto_withdrawal(uuid, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_crypto_withdrawal(uuid, text, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

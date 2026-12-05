-- Restore the atomic admin processor if the original crypto withdrawal
-- migration was recorded without installing its function definition.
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
  IF NOT EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = p_admin_id
  ) THEN
    RETURN json_build_object(
      'success', false,
      'error_code', 'unauthorized',
      'error', 'Admin access required'
    );
  END IF;

  IF p_status NOT IN ('completed', 'rejected') THEN
    RETURN json_build_object(
      'success', false,
      'error_code', 'invalid_status',
      'error', 'Status must be completed or rejected'
    );
  END IF;

  SELECT *
  INTO v_request
  FROM public.crypto_withdrawal_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object(
      'success', false,
      'error_code', 'not_found',
      'error', 'Crypto withdrawal not found'
    );
  END IF;

  IF v_request.status <> 'pending' THEN
    RETURN json_build_object(
      'success', false,
      'error_code', 'already_processed',
      'error', 'Withdrawal was already processed',
      'status', v_request.status
    );
  END IF;

  IF p_status = 'rejected' THEN
    UPDATE public.crypto_wallets
    SET balance = balance + v_request.amount,
        updated_at = now()
    WHERE user_id = v_request.user_id
      AND currency = v_request.currency
    RETURNING balance INTO v_new_balance;

    IF NOT FOUND THEN
      RETURN json_build_object(
        'success', false,
        'error_code', 'wallet_not_found',
        'error', 'Crypto wallet could not be restored'
      );
    END IF;
  END IF;

  UPDATE public.crypto_withdrawal_requests
  SET status = p_status,
      tx_hash = CASE
        WHEN p_status = 'completed' THEN nullif(btrim(p_tx_hash), '')
        ELSE NULL
      END,
      admin_note = nullif(btrim(p_admin_note), ''),
      processed_by = p_admin_id,
      processed_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.wallet_audit_logs (user_id, action, details)
  VALUES (
    v_request.user_id,
    CASE
      WHEN p_status = 'rejected' THEN 'crypto_withdrawal_rejected'
      ELSE 'crypto_withdrawal_completed'
    END,
    jsonb_build_object(
      'withdrawal_id', v_request.id,
      'currency', v_request.currency,
      'amount', v_request.amount,
      'network', v_request.network,
      'admin_id', p_admin_id,
      'refunded_balance', CASE
        WHEN p_status = 'rejected' THEN v_new_balance
        ELSE NULL
      END
    )
  );

  RETURN json_build_object(
    'success', true,
    'status', p_status,
    'withdrawal_id', p_request_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.process_crypto_withdrawal(uuid, text, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_crypto_withdrawal(uuid, text, uuid, text, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';
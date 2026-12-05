-- Claim and credit an advertiser deposit as one idempotent transaction.
--
-- The row lock serializes provider retries for the same deposit. A retry that
-- arrives after the first transaction commits sees the confirmed status and
-- returns success without changing the wallet again. Any exception rolls back
-- both the deposit status change and the wallet credit.
CREATE OR REPLACE FUNCTION public.credit_advertiser_deposit(
  p_deposit_id uuid,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_deposit public.advertiser_deposits%ROWTYPE;
  v_new_balance numeric(20,4);
BEGIN
  SELECT *
  INTO v_deposit
  FROM public.advertiser_deposits
  WHERE id = p_deposit_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error_code', 'deposit_not_found',
      'error', 'Deposit not found'
    );
  END IF;

  IF v_deposit.status = 'confirmed' THEN
    RETURN jsonb_build_object(
      'success', true,
      'already_processed', true,
      'deposit_id', v_deposit.id,
      'status', v_deposit.status
    );
  END IF;

  IF v_deposit.status <> 'pending' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error_code', 'deposit_not_pending',
      'error', 'Deposit is no longer pending',
      'deposit_id', v_deposit.id,
      'status', v_deposit.status
    );
  END IF;

  UPDATE public.advertisers
  SET wallet_balance = ROUND(
        COALESCE(wallet_balance, 0) + v_deposit.amount_usd,
        4
      ),
      updated_at = now()
  WHERE id = v_deposit.advertiser_id
  RETURNING wallet_balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Advertiser % not found for deposit %',
      v_deposit.advertiser_id,
      v_deposit.id;
  END IF;

  UPDATE public.advertiser_deposits
  SET status = 'confirmed',
      confirmed_at = now(),
      metadata = COALESCE(p_metadata, '{}'::jsonb)
  WHERE id = v_deposit.id;

  RETURN jsonb_build_object(
    'success', true,
    'already_processed', false,
    'deposit_id', v_deposit.id,
    'status', 'confirmed',
    'wallet_balance', v_new_balance
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.credit_advertiser_deposit(uuid, jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_advertiser_deposit(uuid, jsonb)
TO service_role;

NOTIFY pgrst, 'reload schema';
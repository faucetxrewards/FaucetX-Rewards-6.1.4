DO $migration$
DECLARE
  v_status_definition text;
  v_claim_definition text;
  v_status_old text := $old$
  WHERE r.referrer_id = p_user_id
    AND r.referred_id <> p_user_id
    AND r.status = 'active'$old$;
  v_status_new text := $new$
  WHERE r.referrer_id = p_user_id
    AND r.referred_id <> p_user_id
    AND (r.created_at AT TIME ZONE 'UTC')::date = v_today::date
    AND r.status = 'active'$new$;
  v_claim_old text := $old$
    WHERE r.referrer_id = p_user_id AND r.referred_id <> p_user_id
      AND r.status = 'active'$old$;
  v_claim_new text := $new$
    WHERE r.referrer_id = p_user_id AND r.referred_id <> p_user_id
      AND (r.created_at AT TIME ZONE 'UTC')::date = v_today::date
      AND r.status = 'active'$new$;
  v_fixed_status text;
  v_fixed_claim text;
BEGIN
  SELECT pg_get_functiondef('public.daily_mission_status(uuid)'::regprocedure)
  INTO v_status_definition;
  IF (length(v_status_definition) - length(replace(v_status_definition, v_status_old, '')))
      / length(v_status_old) <> 1 THEN
    RAISE EXCEPTION 'Daily mission status referral-count query changed; migration aborted';
  END IF;
  v_fixed_status := replace(v_status_definition, v_status_old, v_status_new);

  SELECT pg_get_functiondef('public.claim_daily_missions(uuid, boolean)'::regprocedure)
  INTO v_claim_definition;
  IF (length(v_claim_definition) - length(replace(v_claim_definition, v_claim_old, '')))
      / length(v_claim_old) <> 1 THEN
    RAISE EXCEPTION 'Daily mission claim referral-count query changed; migration aborted';
  END IF;
  v_fixed_claim := replace(v_claim_definition, v_claim_old, v_claim_new);

  v_fixed_status := replace(
    v_fixed_status,
    'Two qualified, active referrals are required.',
    'Two qualified, active referrals invited today are required.'
  );
  v_fixed_claim := replace(
    v_fixed_claim,
    'Two qualified, active referrals are required.',
    'Two qualified, active referrals invited today are required.'
  );

  EXECUTE v_fixed_status;
  EXECUTE v_fixed_claim;
END;
$migration$;

NOTIFY pgrst, 'reload schema';

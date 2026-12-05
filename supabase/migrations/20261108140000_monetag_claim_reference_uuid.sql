DO $migration$
DECLARE
  v_definition text;
  v_old text := $old$'Daily mission: Monetag Rewarded Popup', v_claim_id::text,$old$;
  v_new text := $new$'Daily mission: Monetag Rewarded Popup', v_claim_id,$new$;
BEGIN
  SELECT pg_get_functiondef(
    'public.claim_monetag_daily_task_rewards(uuid)'::regprocedure
  )
  INTO v_definition;

  IF (
    length(v_definition) - length(replace(v_definition, v_old, ''))
  ) / length(v_old) <> 1 THEN
    RAISE EXCEPTION
      'Monetag claim transaction reference changed; migration aborted';
  END IF;

  EXECUTE replace(v_definition, v_old, v_new);
END;
$migration$;

NOTIFY pgrst, 'reload schema';

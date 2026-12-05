DO $migration$
DECLARE
  v_definition text;
  v_old_expression constant text :=
    '''Daily mission: Adsgram sponsored task'', v_claim_id::text,';
  v_new_expression constant text :=
    '''Daily mission: Adsgram sponsored task'', v_claim_id,';
  v_old_occurrences integer;
  v_new_occurrences integer;
BEGIN
  SELECT pg_get_functiondef(
    'public.claim_daily_missions(uuid,boolean)'::regprocedure
  ) INTO v_definition;

  v_old_occurrences := (
    length(v_definition) - length(replace(v_definition, v_old_expression, ''))
  ) / length(v_old_expression);
  v_new_occurrences := (
    length(v_definition) - length(replace(v_definition, v_new_expression, ''))
  ) / length(v_new_expression);

  IF v_old_occurrences = 1 AND v_new_occurrences = 0 THEN
    EXECUTE replace(v_definition, v_old_expression, v_new_expression);
  ELSIF v_old_occurrences = 0 AND v_new_occurrences = 1 THEN
    RAISE NOTICE 'Adsgram mission transaction reference already uses UUID; no change required.';
  ELSE
    RAISE EXCEPTION
      'Expected one Adsgram transaction reference text cast or UUID value (found % casts and % UUID values). Migration aborted.',
      v_old_occurrences,
      v_new_occurrences;
  END IF;
END;
$migration$;

NOTIFY pgrst, 'reload schema';

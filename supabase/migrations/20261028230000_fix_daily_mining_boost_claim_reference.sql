DO $migration$
DECLARE
  v_function_definition text;
  v_fixed_definition text;
  v_old_expression constant text :=
    'v_claim_id::text, jsonb_build_object(''daily_mission'', ''mining_boost''';
  v_new_expression constant text :=
    'v_claim_id, jsonb_build_object(''daily_mission'', ''mining_boost''';
  v_old_occurrences integer;
  v_new_occurrences integer;
BEGIN
  SELECT pg_get_functiondef(
    'public.claim_daily_missions(uuid, boolean)'::regprocedure
  ) INTO v_function_definition;

  v_old_occurrences := (
    length(v_function_definition)
    - length(replace(v_function_definition, v_old_expression, ''))
  ) / length(v_old_expression);
  v_new_occurrences := (
    length(v_function_definition)
    - length(replace(v_function_definition, v_new_expression, ''))
  ) / length(v_new_expression);

  IF v_old_occurrences = 1 AND v_new_occurrences = 0 THEN
    v_fixed_definition := replace(
      v_function_definition,
      v_old_expression,
      v_new_expression
    );
    EXECUTE v_fixed_definition;
  ELSIF v_old_occurrences = 0 AND v_new_occurrences = 1 THEN
    RAISE NOTICE 'Mining Boost claim transaction reference already uses UUID.';
  ELSE
    RAISE EXCEPTION
      'Expected one Mining Boost claim reference cast or its UUID replacement (found % casts and % UUID expressions). Migration aborted.',
      v_old_occurrences,
      v_new_occurrences;
  END IF;
END;
$migration$;

NOTIFY pgrst, 'reload schema';

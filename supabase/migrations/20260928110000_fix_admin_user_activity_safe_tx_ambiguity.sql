DO $$
DECLARE
  v_function_definition text;
  v_ambiguous_expression constant text := ' safe_tx || jsonb_build_object(';
BEGIN
  SELECT pg_get_functiondef(
    'public.get_admin_user_activity(uuid, uuid, integer, integer, text, text, text, timestamptz, timestamptz, text, text)'::regprocedure
  )
  INTO v_function_definition;

  IF position(v_ambiguous_expression IN v_function_definition) = 0 THEN
    IF position(' t.safe_tx || jsonb_build_object(' IN v_function_definition) > 0 THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'Expected safe_tx expression was not found in get_admin_user_activity';
  END IF;

  v_function_definition := replace(
    v_function_definition,
    v_ambiguous_expression,
    ' t.safe_tx || jsonb_build_object('
  );
  EXECUTE v_function_definition;
END;
$$;
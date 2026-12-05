DO $migration$
DECLARE
  v_definition text;
  v_fixed_definition text;
  v_adsgram_declarations constant text :=
    E'  v_adsgram_session public.adsgram_task_sessions%ROWTYPE;\n'
    || E'  v_adsgram_slot integer;\n'
    || E'  v_adsgram_claimed boolean := false;\n';
  v_start integer;
  v_referral_start integer;
  v_declaration_occurrences integer;
  v_branch_occurrences integer;
  v_replacement constant text :=
    $branch$  IF NOT v_settings.daily_adsgram_task_enabled
     OR v_settings.daily_adsgram_task_reward <= 0
     OR NULLIF(btrim(v_settings.adsgram_task_block_id), '') IS NULL THEN
    v_unavailable := v_unavailable || jsonb_build_array(
      jsonb_build_object('id', 'adsgram_task', 'reason', 'Mission is disabled or not configured.')
    );
  ELSE
    v_unavailable := v_unavailable || jsonb_build_array(
      jsonb_build_object(
        'id', 'adsgram_task',
        'reason', 'Adsgram completion is not yet verifiable by the server; rewards remain pending.'
      )
    );
  END IF;

$branch$;
BEGIN
  SELECT pg_get_functiondef(
    'public.claim_daily_missions(uuid,boolean)'::regprocedure
  ) INTO v_definition;

  v_declaration_occurrences := (
    length(v_definition) - length(replace(v_definition, v_adsgram_declarations, ''))
  ) / length(v_adsgram_declarations);
  IF v_declaration_occurrences <> 1 THEN
    RAISE EXCEPTION
      'Expected one timed Adsgram declaration block (found %); migration aborted',
      v_declaration_occurrences;
  END IF;

  v_start := strpos(v_definition, '  IF NOT v_settings.daily_adsgram_task_enabled');
  v_referral_start := strpos(v_definition, '  IF v_settings.daily_referral_enabled');
  v_branch_occurrences := (
    length(v_definition) - length(replace(
      v_definition,
      '  IF NOT v_settings.daily_adsgram_task_enabled',
      ''
    ))
  ) / length('  IF NOT v_settings.daily_adsgram_task_enabled');
  IF v_branch_occurrences <> 1
     OR v_start = 0
     OR v_referral_start <= v_start THEN
    RAISE EXCEPTION
      'Daily mission Adsgram claim branch changed; migration aborted';
  END IF;

  v_fixed_definition := replace(
    v_definition,
    v_adsgram_declarations,
    ''
  );
  v_start := strpos(v_fixed_definition, '  IF NOT v_settings.daily_adsgram_task_enabled');
  v_referral_start := strpos(v_fixed_definition, '  IF v_settings.daily_referral_enabled');
  v_fixed_definition :=
    substring(v_fixed_definition FROM 1 FOR v_start - 1)
    || v_replacement
    || substring(v_fixed_definition FROM v_referral_start);

  EXECUTE v_fixed_definition;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.adsgram_task_status(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_available boolean;
BEGIN
  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profile not found');
  END IF;
  IF v_profile.is_banned
     OR v_profile.risk_level IN ('restricted', 'manual_review') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Account is unavailable for rewards');
  END IF;

  SELECT * INTO v_settings
  FROM public.platform_settings
  WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task configuration is unavailable');
  END IF;

  v_available :=
    v_settings.daily_missions_enabled
    AND v_settings.daily_adsgram_task_enabled
    AND v_settings.daily_adsgram_task_reward > 0
    AND NULLIF(btrim(v_settings.adsgram_task_block_id), '') IS NOT NULL;

  RETURN jsonb_build_object(
    'success', true,
    'status', CASE WHEN v_available THEN 'verification_pending' ELSE 'unavailable' END,
    'reason', CASE
      WHEN v_available
        THEN 'Adsgram completion is not yet verifiable by the server; rewards remain pending.'
      ELSE 'Sponsored Task mission is not enabled or configured.'
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.start_adsgram_task_session(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.cancel_adsgram_task_session(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.adsgram_task_status(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adsgram_task_status(uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';

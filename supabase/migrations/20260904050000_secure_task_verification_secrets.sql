-- Keep advertiser-configured verification credentials out of the public task
-- row. The private table is not exposed through PostgREST; only the narrowly
-- scoped SECURITY DEFINER functions below can read or update its hashes.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS private;
SET search_path = public, private, extensions;

CREATE TABLE IF NOT EXISTS private.task_verification_secrets (
  task_id uuid PRIMARY KEY REFERENCES public.sponsored_tasks(id) ON DELETE CASCADE,
  secret_code_hash text,
  postback_secret_hash text,
  completion_challenge_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON SCHEMA private FROM anon, authenticated;
REVOKE ALL ON TABLE private.task_verification_secrets FROM PUBLIC, anon, authenticated;

-- bcrypt hashes are salted and crypt() performs the password comparison
-- without ever needing to return a stored credential.
CREATE OR REPLACE FUNCTION private.hash_task_secret(p_candidate text)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $function$
  SELECT CASE
    WHEN NULLIF(btrim(p_candidate), '') IS NULL THEN NULL
    ELSE crypt(encode(digest(btrim(p_candidate), 'sha256'), 'hex'), gen_salt('bf', 12))
  END
$function$;

CREATE OR REPLACE FUNCTION private.task_secret_matches(
  p_task_id uuid,
  p_secret_kind text,
  p_candidate text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $function$
DECLARE
  v_hash text;
BEGIN
  IF p_task_id IS NULL OR p_candidate IS NULL OR btrim(p_candidate) = '' THEN
    RETURN false;
  END IF;

  SELECT CASE p_secret_kind
    WHEN 'secret_code' THEN secret_code_hash
    WHEN 'postback_secret' THEN postback_secret_hash
    WHEN 'completion_challenge' THEN completion_challenge_hash
    ELSE NULL
  END
  INTO v_hash
  FROM private.task_verification_secrets
  WHERE task_id = p_task_id;

  RETURN v_hash IS NOT NULL
    AND crypt(encode(digest(btrim(p_candidate), 'sha256'), 'hex'), v_hash) = v_hash;
END;
$function$;

-- Migrate credentials before removing them from participant-readable rows.
INSERT INTO private.task_verification_secrets (
  task_id,
  secret_code_hash,
  postback_secret_hash,
  completion_challenge_hash
)
SELECT
  id,
  CASE
    WHEN NULLIF(btrim(COALESCE(NULLIF(btrim(task_config #>> '{verification,secret_code}'), ''), secret_code)), '') IS NULL THEN NULL
    ELSE private.hash_task_secret(COALESCE(NULLIF(btrim(task_config #>> '{verification,secret_code}'), ''), secret_code))
  END,
  CASE
    WHEN NULLIF(btrim(task_config #>> '{verification,postback_secret}'), '') IS NULL THEN NULL
    ELSE private.hash_task_secret(task_config #>> '{verification,postback_secret}')
  END,
  CASE
    WHEN NULLIF(btrim(task_config #>> '{verification,completion_challenge}'), '') IS NULL THEN NULL
    ELSE private.hash_task_secret(task_config #>> '{verification,completion_challenge}')
  END
FROM public.sponsored_tasks
WHERE NULLIF(btrim(COALESCE(NULLIF(btrim(task_config #>> '{verification,secret_code}'), ''), secret_code)), '') IS NOT NULL
   OR NULLIF(btrim(task_config #>> '{verification,postback_secret}'), '') IS NOT NULL
   OR NULLIF(btrim(task_config #>> '{verification,completion_challenge}'), '') IS NOT NULL
ON CONFLICT (task_id) DO UPDATE
SET secret_code_hash = COALESCE(EXCLUDED.secret_code_hash, private.task_verification_secrets.secret_code_hash),
    postback_secret_hash = COALESCE(EXCLUDED.postback_secret_hash, private.task_verification_secrets.postback_secret_hash),
    completion_challenge_hash = COALESCE(EXCLUDED.completion_challenge_hash, private.task_verification_secrets.completion_challenge_hash),
    updated_at = now();

UPDATE public.sponsored_tasks
SET task_config = COALESCE(task_config, '{}'::jsonb)
  #- '{verification,secret_code}'
  #- '{verification,postback_secret}'
  #- '{verification,completion_challenge}',
    secret_code = NULL
WHERE secret_code IS NOT NULL
   OR task_config #>> '{verification,secret_code}' IS NOT NULL
   OR task_config #>> '{verification,postback_secret}' IS NOT NULL
   OR task_config #>> '{verification,completion_challenge}' IS NOT NULL;

-- Defense in depth for legacy clients that still write directly to
-- sponsored_tasks. Any raw credential is hashed and removed before the row is
-- visible to a participant.
CREATE OR REPLACE FUNCTION private.capture_task_verification_secrets()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $function$
DECLARE
  v_method text := COALESCE(NEW.task_config->'verification'->>'method', NEW.verification_method::text, 'automatic');
  v_secret_code text := NULLIF(btrim(COALESCE(NULLIF(btrim(NEW.task_config #>> '{verification,secret_code}'), ''), NEW.secret_code)), '');
  v_postback_secret text := NULLIF(btrim(NEW.task_config #>> '{verification,postback_secret}'), '');
  v_completion_challenge text := NULLIF(btrim(NEW.task_config #>> '{verification,completion_challenge}'), '');
  v_secret_code_hash text;
  v_postback_secret_hash text;
  v_completion_challenge_hash text;
BEGIN
  SELECT secret_code_hash, postback_secret_hash, completion_challenge_hash
  INTO v_secret_code_hash, v_postback_secret_hash, v_completion_challenge_hash
  FROM private.task_verification_secrets
  WHERE task_id = NEW.id
  FOR UPDATE;

  IF v_method = 'secret_code' AND v_secret_code IS NOT NULL THEN
    v_secret_code_hash := private.hash_task_secret(v_secret_code);
  ELSIF v_method <> 'secret_code' THEN
    v_secret_code_hash := NULL;
  END IF;

  IF v_method = 'postback' AND v_postback_secret IS NOT NULL THEN
    v_postback_secret_hash := private.hash_task_secret(v_postback_secret);
  ELSIF v_method <> 'postback' THEN
    v_postback_secret_hash := NULL;
  END IF;

  IF v_method = 'completion_threshold' AND v_completion_challenge IS NOT NULL THEN
    v_completion_challenge_hash := private.hash_task_secret(v_completion_challenge);
  ELSIF v_method <> 'completion_threshold' THEN
    v_completion_challenge_hash := NULL;
  END IF;

  INSERT INTO private.task_verification_secrets (
    task_id, secret_code_hash, postback_secret_hash, completion_challenge_hash
  )
  VALUES (NEW.id, v_secret_code_hash, v_postback_secret_hash, v_completion_challenge_hash)
  ON CONFLICT (task_id) DO UPDATE
  SET secret_code_hash = EXCLUDED.secret_code_hash,
      postback_secret_hash = EXCLUDED.postback_secret_hash,
      completion_challenge_hash = EXCLUDED.completion_challenge_hash,
      updated_at = now();

  NEW.secret_code := NULL;
  NEW.task_config := COALESCE(NEW.task_config, '{}'::jsonb)
    #- '{verification,secret_code}'
    #- '{verification,postback_secret}'
    #- '{verification,completion_challenge}';
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS capture_task_verification_secrets ON public.sponsored_tasks;
CREATE TRIGGER capture_task_verification_secrets
  BEFORE INSERT OR UPDATE ON public.sponsored_tasks
  FOR EACH ROW
  EXECUTE FUNCTION private.capture_task_verification_secrets();

CREATE OR REPLACE FUNCTION public.set_task_verification_secrets(
  p_task_id uuid,
  p_verification_method text,
  p_secret_code text DEFAULT NULL,
  p_postback_secret text DEFAULT NULL,
  p_completion_challenge text DEFAULT NULL
) RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions
AS $function$
DECLARE
  v_task public.sponsored_tasks%ROWTYPE;
  v_is_admin boolean;
  v_secret_code_hash text;
  v_postback_secret_hash text;
  v_completion_challenge_hash text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN json_build_object('success', false, 'error_code', 'unauthorized', 'error', 'Authentication required');
  END IF;

  SELECT * INTO v_task
  FROM public.sponsored_tasks
  WHERE id = p_task_id;
  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error_code', 'not_found', 'error', 'Task not found');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()
  ) OR EXISTS (
    SELECT 1
    FROM public.advertisers
    WHERE id = v_task.advertiser_id AND user_id = auth.uid()
  )
  INTO v_is_admin;

  IF NOT v_is_admin THEN
    RETURN json_build_object('success', false, 'error_code', 'forbidden', 'error', 'You cannot edit this task');
  END IF;

  SELECT secret_code_hash, postback_secret_hash, completion_challenge_hash
  INTO v_secret_code_hash, v_postback_secret_hash, v_completion_challenge_hash
  FROM private.task_verification_secrets
  WHERE task_id = p_task_id
  FOR UPDATE;

  -- A null/blank value means "leave the current credential unchanged" so an
  -- advertiser can edit a task without first reading its existing secret.
  IF p_verification_method = 'secret_code' THEN
    IF NULLIF(btrim(p_secret_code), '') IS NOT NULL THEN
      v_secret_code_hash := private.hash_task_secret(p_secret_code);
    END IF;
  ELSE
    v_secret_code_hash := NULL;
  END IF;

  IF p_verification_method = 'postback' THEN
    IF NULLIF(btrim(p_postback_secret), '') IS NOT NULL THEN
      v_postback_secret_hash := private.hash_task_secret(p_postback_secret);
    END IF;
  ELSE
    v_postback_secret_hash := NULL;
  END IF;

  IF p_verification_method = 'completion_threshold' THEN
    IF NULLIF(btrim(p_completion_challenge), '') IS NOT NULL THEN
      v_completion_challenge_hash := private.hash_task_secret(p_completion_challenge);
    END IF;
  ELSE
    v_completion_challenge_hash := NULL;
  END IF;

  INSERT INTO private.task_verification_secrets (
    task_id, secret_code_hash, postback_secret_hash, completion_challenge_hash
  )
  VALUES (p_task_id, v_secret_code_hash, v_postback_secret_hash, v_completion_challenge_hash)
  ON CONFLICT (task_id) DO UPDATE
  SET secret_code_hash = EXCLUDED.secret_code_hash,
      postback_secret_hash = EXCLUDED.postback_secret_hash,
      completion_challenge_hash = EXCLUDED.completion_challenge_hash,
      updated_at = now();

  RETURN json_build_object(
    'success', true,
    'secret_code_configured', v_secret_code_hash IS NOT NULL,
    'postback_secret_configured', v_postback_secret_hash IS NOT NULL,
    'completion_challenge_configured', v_completion_challenge_hash IS NOT NULL
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_task_verification_secret_status(p_task_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $function$
DECLARE
  v_allowed boolean;
  v_secret_code_configured boolean := false;
  v_postback_secret_configured boolean := false;
  v_completion_challenge_configured boolean := false;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM public.sponsored_tasks t
    WHERE t.id = p_task_id
      AND (
        EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid())
        OR t.advertiser_id IN (SELECT id FROM public.advertisers WHERE user_id = auth.uid())
      )
  ) INTO v_allowed;

  IF NOT v_allowed THEN
    RETURN json_build_object('success', false, 'error_code', 'forbidden', 'error', 'You cannot view this task');
  END IF;

  SELECT secret_code_hash IS NOT NULL,
         postback_secret_hash IS NOT NULL,
         completion_challenge_hash IS NOT NULL
  INTO v_secret_code_configured, v_postback_secret_configured, v_completion_challenge_configured
  FROM private.task_verification_secrets
  WHERE task_id = p_task_id;

  RETURN json_build_object(
    'success', true,
    'secret_code_configured', COALESCE(v_secret_code_configured, false),
    'postback_secret_configured', COALESCE(v_postback_secret_configured, false),
    'completion_challenge_configured', COALESCE(v_completion_challenge_configured, false)
  );
END;
$function$;

-- Replace the legacy completion gate so it checks the private hash rather
-- than the now-scrubbed public columns.
CREATE OR REPLACE FUNCTION public.verify_task_completion(
  p_task_id uuid,
  p_verification_data jsonb DEFAULT '{}'::jsonb
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $function$
DECLARE
  v_task public.sponsored_tasks%ROWTYPE;
  v_user_id uuid := auth.uid();
  v_config jsonb;
  v_verification jsonb;
  v_method text;
  v_threshold integer;
  v_started_at timestamptz;
  v_country_code text;
  v_device_type text;
  v_is_builder_task boolean;
  v_audience text;
  v_user_limit integer;
  v_daily_limit integer;
  v_daily_count integer;
  v_task_count integer;
  v_profile_created_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN json_build_object('verified', false, 'error_code', 'unauthorized', 'error', 'Authentication required');
  END IF;

  SELECT * INTO v_task FROM public.sponsored_tasks WHERE id = p_task_id FOR SHARE;
  IF NOT FOUND THEN
    RETURN json_build_object('verified', false, 'error_code', 'not_found', 'error', 'Task not found');
  END IF;

  v_config := COALESCE(v_task.task_config, '{}'::jsonb);
  v_is_builder_task := COALESCE((v_config->>'version')::integer, 0) >= 1;
  IF NOT v_is_builder_task THEN
    RETURN json_build_object('verified', true, 'legacy', true);
  END IF;

  IF v_task.status <> 'active'
     OR (v_task.starts_at IS NOT NULL AND v_task.starts_at > now())
     OR (v_task.expires_at IS NOT NULL AND v_task.expires_at < now()) THEN
    RETURN json_build_object('verified', false, 'error_code', 'unavailable', 'error', 'This task is not currently available');
  END IF;

  IF v_task.max_participants > 0 AND v_task.completed_count >= v_task.max_participants THEN
    RETURN json_build_object('verified', false, 'error_code', 'full', 'error', 'This task has reached its completion limit');
  END IF;
  IF v_task.budget > 0 AND v_task.spent + v_task.reward_amount > v_task.budget THEN
    RETURN json_build_object('verified', false, 'error_code', 'budget_exhausted', 'error', 'This task budget is exhausted');
  END IF;
  IF EXISTS (SELECT 1 FROM public.task_completions WHERE task_id = p_task_id AND user_id = v_user_id) THEN
    RETURN json_build_object('verified', false, 'error_code', 'already_completed', 'error', 'You already completed this task');
  END IF;

  v_country_code := upper(nullif(btrim(p_verification_data->>'country_code'), ''));
  IF jsonb_typeof(v_config->'targeting'->'countries') = 'array'
     AND jsonb_array_length(v_config->'targeting'->'countries') > 0
     AND (v_country_code IS NULL OR NOT (v_config->'targeting'->'countries' ? v_country_code)) THEN
    RETURN json_build_object('verified', false, 'error_code', 'country_targeting', 'error', 'This task is not available in your country');
  END IF;

  v_device_type := lower(nullif(btrim(p_verification_data->>'device_type'), ''));
  IF jsonb_typeof(v_config->'targeting'->'devices') = 'array'
     AND jsonb_array_length(v_config->'targeting'->'devices') > 0
     AND (v_device_type IS NULL OR NOT (v_config->'targeting'->'devices' ? v_device_type)) THEN
    RETURN json_build_object('verified', false, 'error_code', 'device_targeting', 'error', 'This task is not available on your device');
  END IF;

  v_audience := COALESCE(v_config->'targeting'->>'audience', 'all');
  SELECT created_at INTO v_profile_created_at FROM public.profiles WHERE id = v_user_id;
  IF v_audience = 'new_users' AND (v_profile_created_at IS NULL OR v_profile_created_at < now() - interval '30 days') THEN
    RETURN json_build_object('verified', false, 'error_code', 'audience_targeting', 'error', 'This task is for new users only');
  ELSIF v_audience = 'existing_users' AND v_profile_created_at >= now() - interval '30 days' THEN
    RETURN json_build_object('verified', false, 'error_code', 'audience_targeting', 'error', 'This task is for existing users only');
  END IF;

  v_user_limit := NULLIF(v_config->'targeting'->>'user_limit', '')::integer;
  IF v_user_limit IS NOT NULL AND v_user_limit > 0 THEN
    SELECT count(*) INTO v_task_count FROM public.task_completions WHERE task_id = p_task_id;
    IF v_task_count >= v_user_limit THEN
      RETURN json_build_object('verified', false, 'error_code', 'user_limit', 'error', 'This task audience limit has been reached');
    END IF;
  END IF;

  v_daily_limit := NULLIF(v_config->'reward'->>'daily_user_limit', '')::integer;
  IF v_daily_limit IS NOT NULL AND v_daily_limit > 0 THEN
    SELECT count(*) INTO v_daily_count FROM public.task_completions
    WHERE user_id = v_user_id AND created_at >= date_trunc('day', now());
    IF v_daily_count >= v_daily_limit THEN
      RETURN json_build_object('verified', false, 'error_code', 'daily_user_limit', 'error', 'You have reached the daily limit for this campaign');
    END IF;
  END IF;

  v_verification := COALESCE(v_config->'verification', '{}'::jsonb);
  v_method := COALESCE(v_verification->>'method', v_task.verification_method::text, 'automatic');
  IF v_method = 'secret_code' THEN
    IF NOT private.task_secret_matches(p_task_id, 'secret_code', p_verification_data->>'secret_code') THEN
      RETURN json_build_object('verified', false, 'error_code', 'invalid_secret_code', 'error', 'The secret code is incorrect');
    END IF;
  ELSIF v_method IN ('screenshot_proof', 'manual') THEN
    IF nullif(btrim(p_verification_data->>'proof_url'), '') IS NULL
       AND nullif(btrim(p_verification_data->>'screenshot_url'), '') IS NULL THEN
      RETURN json_build_object('verified', false, 'error_code', 'proof_required', 'error', 'Proof is required and will be reviewed');
    END IF;
    RETURN json_build_object('verified', false, 'pending_review', true, 'error_code', 'pending_review', 'error', 'Proof submitted for review');
  ELSIF v_method = 'postback' THEN
    IF p_verification_data->>'postback_token' IS NULL THEN
      RETURN json_build_object('verified', false, 'error_code', 'postback_pending', 'error', 'This task is waiting for provider confirmation');
    END IF;
  ELSIF v_method IN ('completion_threshold', 'automatic') THEN
    v_threshold := GREATEST(0, LEAST(86400, COALESCE((v_verification->>'completion_threshold_seconds')::integer, 0)));
    IF v_threshold > 0 THEN
      BEGIN
        v_started_at := (p_verification_data->>'started_at')::timestamptz;
      EXCEPTION WHEN others THEN
        v_started_at := NULL;
      END;
      IF v_started_at IS NULL OR v_started_at > now() OR extract(epoch FROM (now() - v_started_at)) < v_threshold THEN
        RETURN json_build_object('verified', false, 'error_code', 'threshold_not_met', 'error', 'Watch the task for the required amount of time');
      END IF;
    END IF;
  END IF;

  RETURN json_build_object('verified', true, 'method', v_method);
END;
$function$;

-- Replace the session verifier's secret-code branch while preserving the
-- existing proof, threshold, automatic, and postback behavior.
CREATE OR REPLACE FUNCTION public.verify_task_session(
  p_session_id uuid,
  p_verification_data jsonb DEFAULT '{}'::jsonb
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $function$
DECLARE
  s public.task_sessions%ROWTYPE;
  t public.sponsored_tasks%ROWTYPE;
  p public.profiles%ROWTYPE;
  m text;
  threshold integer := 0;
  ok boolean := false;
  code text;
  msg text;
  pending boolean := false;
  proof boolean := false;
  v_clean jsonb;
  v_proof text;
  v_eligibility text;
BEGIN
  SELECT * INTO s FROM public.task_sessions WHERE id = p_session_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Session not found', 'not_found'); END IF;
  IF s.status = 'rewarded' THEN RETURN private.task_result(true, s.status, 0, NULL, NULL, NULL, false, false, s); END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = s.task_id FOR SHARE;
  SELECT * INTO p FROM public.profiles WHERE id = s.user_id FOR SHARE;
  v_clean := COALESCE(p_verification_data, '{}'::jsonb) - ARRAY['secret_code', 'postback_token', 'postback_secret', 'secret', 'signature'];
  v_eligibility := private.task_eligibility(s, t, p);
  IF v_eligibility IS NOT NULL THEN
    UPDATE public.task_sessions
    SET status = 'verification_failed', attempt_count = attempt_count + 1,
        last_error = 'Task is no longer eligible', last_error_code = v_eligibility, updated_at = now()
    WHERE id = s.id RETURNING * INTO s;
    INSERT INTO public.task_verification_attempts(session_id, user_id, method, submitted_data, success, status, error_code, error)
    VALUES (s.id, s.user_id, 'eligibility', v_clean, false, s.status, v_eligibility, s.last_error);
    RETURN private.task_result(false, s.status, 0, NULL, s.last_error, v_eligibility, false, false, s);
  END IF;

  m := COALESCE(t.task_config->'verification'->>'method', t.verification_method::text, 'automatic');
  UPDATE public.task_sessions
  SET status = 'verification', verification_started_at = now(), verification_data = v_clean,
      proof_url = COALESCE(nullif(btrim(v_clean->>'proof_url'), ''), proof_url),
      attempt_count = attempt_count + 1, updated_at = now()
  WHERE id = s.id RETURNING * INTO s;

  IF m = 'secret_code' THEN
    ok := private.task_secret_matches(s.task_id, 'secret_code', p_verification_data->>'secret_code');
    IF NOT ok THEN code := 'invalid_secret_code'; msg := 'The secret code is incorrect'; END IF;
  ELSIF m = 'completion_threshold' THEN
    BEGIN threshold := GREATEST(0, (t.task_config->'verification'->>'completion_threshold_seconds')::integer); EXCEPTION WHEN others THEN threshold := 0; END;
    ok := s.action_opened_at IS NOT NULL AND now() - s.action_opened_at >= make_interval(secs => threshold);
    IF NOT ok THEN code := 'threshold_not_met'; msg := 'Required completion time has not elapsed'; END IF;
  ELSIF m = 'postback' THEN
    ok := EXISTS (SELECT 1 FROM public.task_provider_confirmations WHERE session_id = s.id);
    IF NOT ok THEN code := 'postback_pending'; msg := 'Waiting for provider confirmation'; END IF;
  ELSIF m IN ('screenshot_proof', 'manual', 'proof_upload') THEN
    v_proof := COALESCE(nullif(btrim(v_clean->>'proof_url'), ''), nullif(btrim(v_clean->>'screenshot_url'), ''));
    pending := v_proof IS NOT NULL AND (storage.foldername(v_proof))[1] = s.user_id::text
      AND EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'task-proofs' AND name = v_proof);
    proof := NOT pending;
    IF pending THEN
      UPDATE public.task_sessions SET status = 'pending_review', proof_url = v_proof, updated_at = now()
      WHERE id = s.id RETURNING * INTO s;
    ELSE
      code := 'proof_required'; msg := 'A proof object in your task-proofs folder is required';
    END IF;
  ELSIF m = 'automatic' AND nullif(btrim(v_clean->>'proof_url'), '') IS NOT NULL THEN
    v_proof := nullif(btrim(v_clean->>'proof_url'), '');
    pending := (storage.foldername(v_proof))[1] = s.user_id::text
      AND EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'task-proofs' AND name = v_proof);
    proof := NOT pending;
    IF pending THEN
      UPDATE public.task_sessions SET status = 'pending_review', proof_url = v_proof, updated_at = now()
      WHERE id = s.id RETURNING * INTO s;
      msg := 'Proof submitted for review'; code := 'pending_review';
    ELSE
      code := 'proof_required'; msg := 'A proof object in your task-proofs folder is required';
    END IF;
  ELSIF m = 'automatic' AND COALESCE(t.task_config->>'platform', '') = 'telegram' THEN
    code := 'external_verification_required'; msg := 'Telegram tasks require external verification'; proof := true;
  ELSIF m = 'automatic' THEN
    code := 'can_submit_proof'; msg := 'Automatic verification is unavailable'; proof := true;
  ELSE
    code := 'unsupported_verification'; msg := 'Unsupported verification method';
  END IF;

  INSERT INTO public.task_verification_attempts(session_id, user_id, method, submitted_data, success, status, error_code, error)
  VALUES (s.id, s.user_id, m, v_clean, ok,
    CASE WHEN ok THEN 'verified' WHEN pending THEN 'pending_review' ELSE 'verification_failed' END, code, msg);
  IF ok THEN
    UPDATE public.task_sessions SET status = 'verified', verified_at = now(), last_error = NULL, last_error_code = NULL, updated_at = now()
    WHERE id = s.id;
    RETURN private.finalize_task_session(s.id);
  END IF;
  IF NOT pending THEN
    UPDATE public.task_sessions SET status = 'verification_failed', last_error = msg, last_error_code = code, updated_at = now()
    WHERE id = s.id RETURNING * INTO s;
  END IF;
  RETURN private.task_result(false, s.status, 0, NULL, msg, code, pending, proof, s);
END;
$function$;

-- The old RPC remains callable by older clients, so its legacy secret-code
-- branch must use the private hash as well.
CREATE OR REPLACE FUNCTION public.complete_task(
  p_task_id uuid,
  p_verification_data jsonb DEFAULT '{}'::jsonb
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $function$
DECLARE
  u uuid := auth.uid();
  t public.sponsored_tasks%ROWTYPE;
  s public.task_sessions%ROWTYPE;
  n integer;
BEGIN
  IF u IS NULL THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Authentication required', 'unauthorized'); END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR SHARE;
  IF NOT FOUND THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Task not found', 'not_found'); END IF;
  IF COALESCE((t.task_config->>'version')::integer, 0) >= 1 THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Start and verify a task session before completing this task', 'session_required');
  END IF;
  IF t.verification_method::text = 'secret_code'
     AND NOT private.task_secret_matches(p_task_id, 'secret_code', p_verification_data->>'secret_code') THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'The secret code is incorrect', 'invalid_secret_code');
  END IF;
  IF t.verification_method::text IN ('manual', 'proof_upload', 'screenshot_proof') THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Start a task session and submit proof for review', 'session_required', false, true);
  END IF;
  SELECT COALESCE(max(repeat_number), 0) + 1 INTO n
  FROM public.task_completions WHERE user_id = u AND task_id = p_task_id;
  IF n > 1 THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'You already completed this task', 'already_completed'); END IF;
  INSERT INTO public.task_sessions(task_id, user_id, status, action_opened_at, verification_data, expires_at, repeat_number)
  VALUES (p_task_id, u, 'verified', now(),
    COALESCE(p_verification_data, '{}'::jsonb) - ARRAY['secret_code', 'postback_token', 'postback_secret', 'secret', 'signature'],
    t.expires_at, n)
  RETURNING * INTO s;
  RETURN private.finalize_task_session(s.id);
END;
$function$;

-- The Edge Function uses this service-role-only check for provider callbacks;
-- it never queries or returns the stored hash.
CREATE OR REPLACE FUNCTION public.verify_task_postback_secret(
  p_session_id uuid,
  p_secret text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $function$
DECLARE
  v_task_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RETURN false;
  END IF;
  SELECT task_id INTO v_task_id FROM public.task_sessions WHERE id = p_session_id;
  IF v_task_id IS NULL THEN RETURN false; END IF;
  RETURN private.task_secret_matches(v_task_id, 'postback_secret', p_secret);
END;
$function$;

REVOKE ALL ON FUNCTION private.task_secret_matches(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.hash_task_secret(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.capture_task_verification_secrets() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_task_verification_secrets(uuid, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_task_verification_secret_status(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.verify_task_postback_secret(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_task_verification_secrets(uuid, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_task_verification_secret_status(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_task_postback_secret(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_task_completion(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_task_session(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_task(uuid, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
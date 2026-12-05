CREATE OR REPLACE FUNCTION private.set_task_session_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
BEGIN
  NEW.expires_at := NEW.started_at + interval '24 hours';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_task_session_deadline ON public.task_sessions;
CREATE TRIGGER set_task_session_deadline
  BEFORE INSERT ON public.task_sessions
  FOR EACH ROW
  EXECUTE FUNCTION private.set_task_session_deadline();

CREATE OR REPLACE FUNCTION private.enforce_task_session_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
BEGIN
  IF NEW.status = 'pending_review'
     AND OLD.status IS DISTINCT FROM 'pending_review'
     AND OLD.expires_at IS NOT NULL
     AND OLD.expires_at <= now() THEN
    RAISE EXCEPTION 'Task session expired'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_task_session_deadline ON public.task_sessions;
CREATE TRIGGER enforce_task_session_deadline
  BEFORE UPDATE ON public.task_sessions
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_task_session_deadline();

UPDATE public.task_sessions
SET expires_at = started_at + interval '24 hours'
WHERE status IN ('in_progress', 'verification', 'verification_failed');

CREATE OR REPLACE FUNCTION public.start_task_session_for_user(
  p_user_id uuid,
  p_task_id uuid,
  p_country_code text DEFAULT NULL,
  p_device_type text DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  u uuid := p_user_id;
  t public.sponsored_tasks%ROWTYPE;
  s public.task_sessions%ROWTYPE;
  p public.profiles%ROWTYPE;
  n integer;
  mx integer := 1;
  v_eligibility text;
BEGIN
  IF u IS NULL THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Authentication required', 'unauthorized');
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Task is unavailable', 'unavailable');
  END IF;
  SELECT * INTO p FROM public.profiles WHERE id = u FOR SHARE;
  IF NOT FOUND OR p.is_banned THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Profile is not eligible', 'profile_ineligible');
  END IF;
  IF COALESCE(t.task_config->'reward'->>'allow_repeats', 'false') = 'true' THEN
    BEGIN
      mx := GREATEST(1, (t.task_config->'reward'->>'max_repeats')::integer);
    EXCEPTION WHEN others THEN
      mx := 1;
    END;
  END IF;
  SELECT COALESCE(max(repeat_number), 0) + 1 INTO n
  FROM public.task_completions
  WHERE user_id = u AND task_id = p_task_id;
  IF n > mx THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Repeat limit reached', 'repeat_limit');
  END IF;
  SELECT * INTO s
  FROM public.task_sessions
  WHERE task_id = p_task_id AND user_id = u AND repeat_number = n
  FOR UPDATE;
  IF FOUND THEN
    RETURN private.task_result(true, s.status, 0, NULL, NULL, NULL, s.status = 'pending_review', false, s);
  END IF;

  s.task_id := p_task_id;
  s.user_id := u;
  s.country_code := upper(nullif(btrim(p_country_code), ''));
  s.device_type := lower(nullif(btrim(p_device_type), ''));
  v_eligibility := private.task_eligibility(s, t, p);
  IF v_eligibility IS NOT NULL THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Task is not available for this profile', v_eligibility);
  END IF;

  INSERT INTO public.task_sessions (task_id, user_id, country_code, device_type, expires_at, repeat_number)
  VALUES (p_task_id, u, s.country_code, s.device_type, now() + interval '24 hours', n)
  RETURNING * INTO s;
  RETURN private.task_result(true, s.status, 0, NULL, NULL, NULL, false, false, s);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_task_server_time()
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT now()
$$;

REVOKE ALL ON FUNCTION public.start_task_session(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_task_session_for_user(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_task_session_for_user(uuid, uuid, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.get_task_server_time() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_task_server_time() TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_task_proof(
  p_session_id uuid,
  p_proof_text text DEFAULT NULL,
  p_proof_path text DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_session public.task_sessions%ROWTYPE;
  v_task public.sponsored_tasks%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_method text;
  v_proof_mode text;
  v_text text := nullif(btrim(p_proof_text), '');
  v_path text := nullif(btrim(p_proof_path), '');
  v_text_required boolean;
  v_image_required boolean;
  v_eligibility text;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Authentication required', 'unauthorized');
  END IF;
  IF length(COALESCE(v_text, '')) > 4000 THEN
    RETURN private.task_result(false, 'in_progress', 0, NULL, 'Text proof must be 4,000 characters or fewer', 'proof_too_long');
  END IF;

  SELECT * INTO v_session
  FROM public.task_sessions
  WHERE id = p_session_id AND user_id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Session not found', 'not_found');
  END IF;
  IF v_session.status NOT IN ('in_progress', 'verification_failed') THEN
    RETURN private.task_result(false, v_session.status, 0, NULL, 'This session cannot accept another proof submission', 'invalid_session', false, false, v_session);
  END IF;
  IF v_session.expires_at IS NOT NULL AND v_session.expires_at <= now() THEN
    UPDATE public.task_sessions
    SET status = 'expired', last_error = 'Task session expired', last_error_code = 'expired', updated_at = now()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
    RETURN private.task_result(false, v_session.status, 0, NULL, v_session.last_error, v_session.last_error_code, false, false, v_session);
  END IF;

  SELECT * INTO v_task FROM public.sponsored_tasks WHERE id = v_session.task_id FOR SHARE;
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id FOR SHARE;
  IF NOT FOUND THEN
    RETURN private.task_result(false, v_session.status, 0, NULL, 'Profile is not eligible', 'profile_ineligible', false, false, v_session);
  END IF;
  v_eligibility := private.task_eligibility(v_session, v_task, v_profile);
  IF v_eligibility IS NOT NULL THEN
    RETURN private.task_result(false, v_session.status, 0, NULL, 'Task is no longer available for this profile', v_eligibility, false, false, v_session);
  END IF;

  v_method := COALESCE(v_task.task_config->'verification'->>'method', v_task.verification_method::text, 'automatic');
  v_proof_mode := v_task.task_config->'verification'->>'proof_mode';
  IF v_method IN ('manual', 'screenshot_proof', 'proof_upload') THEN
    v_proof_mode := COALESCE(v_proof_mode, 'image');
  ELSIF v_method = 'automatic'
        AND v_session.verification_data->>'can_submit_proof' = 'true'
        AND v_task.category = 'telegram_join' THEN
    v_proof_mode := 'image';
  ELSE
    RETURN private.task_result(false, v_session.status, 0, NULL, 'This task does not accept manual proof', 'proof_not_supported', false, false, v_session);
  END IF;

  IF v_proof_mode NOT IN ('text', 'image', 'both') THEN
    RETURN private.task_result(false, v_session.status, 0, NULL, 'Task proof requirements are not configured', 'invalid_proof_configuration', false, false, v_session);
  END IF;
  v_text_required := v_proof_mode IN ('text', 'both');
  v_image_required := v_proof_mode IN ('image', 'both');

  IF v_text_required AND v_text IS NULL THEN
    RETURN private.task_result(false, v_session.status, 0, NULL, 'Text proof is required', 'text_proof_required', false, true, v_session);
  END IF;
  IF v_image_required AND v_path IS NULL THEN
    RETURN private.task_result(false, v_session.status, 0, NULL, 'Screenshot proof is required', 'image_proof_required', false, true, v_session);
  END IF;
  IF NOT v_image_required AND v_path IS NOT NULL THEN
    RETURN private.task_result(false, v_session.status, 0, NULL, 'This task does not accept screenshot proof', 'image_proof_not_supported', false, false, v_session);
  END IF;
  IF v_path IS NOT NULL AND (
    (storage.foldername(v_path))[1] IS DISTINCT FROM v_user_id::text
    OR NOT EXISTS (
      SELECT 1 FROM storage.objects
      WHERE bucket_id = 'task-proofs' AND name = v_path
        AND (metadata->>'mimetype') IN ('image/jpeg', 'image/png', 'image/webp')
        AND (metadata->>'size') ~ '^[0-9]+$'
        AND (metadata->>'size')::bigint <= 5242880
    )
  ) THEN
    RETURN private.task_result(false, v_session.status, 0, NULL, 'Screenshot proof must be a private JPEG, PNG, or WebP image of 5 MB or less', 'invalid_image_proof', false, true, v_session);
  END IF;

  UPDATE public.task_sessions
  SET status = 'pending_review',
      verification_started_at = COALESCE(verification_started_at, now()),
      verification_data = COALESCE(verification_data, '{}'::jsonb)
        || jsonb_build_object('proof_mode', v_proof_mode, 'proof_text', v_text),
      proof_url = v_path,
      attempt_count = attempt_count + 1,
      last_error = NULL,
      last_error_code = NULL,
      updated_at = now()
  WHERE id = v_session.id
  RETURNING * INTO v_session;

  INSERT INTO public.task_verification_attempts (
    session_id, user_id, method, submitted_data, success, status
  ) VALUES (
    v_session.id, v_user_id, v_method,
    jsonb_build_object('proof_mode', v_proof_mode, 'proof_text', v_text, 'proof_url', v_path),
    false, 'pending_review'
  );

  RETURN private.task_result(true, v_session.status, 0, NULL, NULL, NULL, true, false, v_session);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_task_proof(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_task_proof(uuid, text, text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.offerwallme_task_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  provider_task_id text NOT NULL CHECK (length(provider_task_id) BETWEEN 1 AND 128),
  title text NOT NULL,
  provider text,
  image_url text,
  instructions text,
  provider_reward text,
  estimated_fcx numeric(20,4),
  estimated_usd numeric(20,8),
  devices text[] NOT NULL DEFAULT '{}',
  countries text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'started'
    CHECK (status IN ('started', 'submitting', 'submitted', 'expired')),
  proof_text text,
  provider_status text,
  provider_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider_task_id)
);

CREATE OR REPLACE FUNCTION private.set_offerwallme_task_session_deadline()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
BEGIN
  NEW.expires_at := NEW.started_at + interval '24 hours';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_offerwallme_task_session_deadline ON public.offerwallme_task_sessions;
CREATE TRIGGER set_offerwallme_task_session_deadline
  BEFORE INSERT ON public.offerwallme_task_sessions
  FOR EACH ROW
  EXECUTE FUNCTION private.set_offerwallme_task_session_deadline();

CREATE INDEX IF NOT EXISTS offerwallme_task_sessions_user_created_idx
  ON public.offerwallme_task_sessions (user_id, created_at DESC);

ALTER TABLE public.offerwallme_task_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.offerwallme_task_sessions FROM PUBLIC, anon;
GRANT SELECT ON public.offerwallme_task_sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.offerwallme_task_sessions TO service_role;

DROP POLICY IF EXISTS offerwallme_task_sessions_select_own ON public.offerwallme_task_sessions;
CREATE POLICY offerwallme_task_sessions_select_own
  ON public.offerwallme_task_sessions FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.begin_offerwallme_task_submission(
  p_session_id uuid,
  p_user_id uuid,
  p_proof_text text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.offerwallme_task_sessions%ROWTYPE;
BEGIN
  IF p_proof_text IS NULL OR length(btrim(p_proof_text)) = 0 OR length(btrim(p_proof_text)) > 4000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Enter valid task proof');
  END IF;
  SELECT * INTO v_session
  FROM public.offerwallme_task_sessions
  WHERE id = p_session_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task session not found');
  END IF;
  IF v_session.status = 'submitted' THEN
    RETURN jsonb_build_object('success', true, 'duplicate', true);
  END IF;
  IF v_session.expires_at <= now() THEN
    UPDATE public.offerwallme_task_sessions
    SET status = 'expired', updated_at = now()
    WHERE id = v_session.id;
    RETURN jsonb_build_object('success', false, 'error', 'Task session expired');
  END IF;
  IF v_session.status <> 'started' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task proof is already being processed');
  END IF;

  UPDATE public.offerwallme_task_sessions
  SET status = 'submitting', proof_text = btrim(p_proof_text), updated_at = now()
  WHERE id = v_session.id;
  RETURN jsonb_build_object('success', true, 'duplicate', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_offerwallme_task_submission(
  p_session_id uuid,
  p_user_id uuid,
  p_accepted boolean,
  p_provider_status text DEFAULT NULL,
  p_provider_message text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.offerwallme_task_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_session
  FROM public.offerwallme_task_sessions
  WHERE id = p_session_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_session.status <> 'submitting' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Task submission is not in progress');
  END IF;

  UPDATE public.offerwallme_task_sessions
  SET status = CASE
        WHEN p_accepted THEN 'submitted'
        WHEN expires_at <= now() THEN 'expired'
        ELSE 'started'
      END,
      proof_text = CASE WHEN p_accepted THEN proof_text ELSE NULL END,
      provider_status = CASE WHEN p_accepted THEN left(p_provider_status, 64) ELSE NULL END,
      provider_message = CASE WHEN p_accepted THEN left(p_provider_message, 500) ELSE NULL END,
      submitted_at = CASE WHEN p_accepted THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = v_session.id
  RETURNING * INTO v_session;
  RETURN jsonb_build_object('success', true, 'status', v_session.status);
END;
$$;

REVOKE ALL ON FUNCTION public.begin_offerwallme_task_submission(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_offerwallme_task_submission(uuid, uuid, boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_offerwallme_task_submission(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_offerwallme_task_submission(uuid, uuid, boolean, text, text) TO service_role;

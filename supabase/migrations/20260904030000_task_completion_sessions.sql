-- Server-authoritative task completion sessions.  Rewards remain in the
-- existing task_completions ledger; sessions only control how a row gets there.

ALTER TABLE public.task_completions
  ADD COLUMN IF NOT EXISTS repeat_number integer NOT NULL DEFAULT 1;

DO $$
DECLARE
  v_constraint text;
BEGIN
  -- The original ledger key was (user_id, task_id).  Remove only unique
  -- constraints with precisely those two columns, leaving primary keys alone.
  FOR v_constraint IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.task_completions'::regclass
      AND c.contype = 'u'
      AND (SELECT array_agg(a.attname ORDER BY x.n)
           FROM unnest(c.conkey) WITH ORDINALITY AS x(attnum, n)
           JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = x.attnum)
          = ARRAY['user_id', 'task_id']::name[]
  LOOP
    EXECUTE format('ALTER TABLE public.task_completions DROP CONSTRAINT %I', v_constraint);
  END LOOP;
END $$;

ALTER TABLE public.task_completions
  DROP CONSTRAINT IF EXISTS task_completions_user_task_repeat_key;
ALTER TABLE public.task_completions
  ADD CONSTRAINT task_completions_user_task_repeat_key
  UNIQUE (user_id, task_id, repeat_number);

CREATE TABLE IF NOT EXISTS public.task_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.sponsored_tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'in_progress'
    CHECK (status IN ('in_progress','verification','verification_failed','pending_review','verified','rewarded','rejected','expired')),
  country_code text,
  device_type text,
  started_at timestamptz NOT NULL DEFAULT now(),
  action_opened_at timestamptz,
  expires_at timestamptz,
  verification_started_at timestamptz,
  verified_at timestamptz,
  rewarded_at timestamptz,
  proof_url text,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error text,
  last_error_code text,
  verification_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  completion_id uuid REFERENCES public.task_completions(id),
  repeat_number integer NOT NULL DEFAULT 1 CHECK (repeat_number > 0),
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, task_id, repeat_number)
);
ALTER TABLE public.task_sessions ADD COLUMN IF NOT EXISTS review_note text;

CREATE TABLE IF NOT EXISTS public.task_verification_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.task_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  method text NOT NULL,
  submitted_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  success boolean NOT NULL DEFAULT false,
  status text NOT NULL,
  error_code text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.task_provider_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.task_sessions(id) ON DELETE CASCADE,
  external_event_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (external_event_id)
);

CREATE INDEX IF NOT EXISTS idx_task_sessions_user_created ON public.task_sessions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_sessions_task_status ON public.task_sessions(task_id, status);
CREATE INDEX IF NOT EXISTS idx_task_verification_attempts_session ON public.task_verification_attempts(session_id, created_at DESC);

ALTER TABLE public.task_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_verification_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_provider_confirmations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_completions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS task_sessions_select_own_or_admin ON public.task_sessions;
CREATE POLICY task_sessions_select_own_or_admin ON public.task_sessions FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS task_attempts_select_own_or_admin ON public.task_verification_attempts;
CREATE POLICY task_attempts_select_own_or_admin ON public.task_verification_attempts FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS task_provider_confirmations_select_admin ON public.task_provider_confirmations;
CREATE POLICY task_provider_confirmations_select_admin ON public.task_provider_confirmations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS task_completions_select_own_or_admin ON public.task_completions;
CREATE POLICY task_completions_select_own_or_admin ON public.task_completions FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));

-- Remove common legacy direct-write policies and deny ledger writes at the
-- privilege layer. SECURITY DEFINER reward functions are intentionally the
-- sole writer.
DROP POLICY IF EXISTS "Users can insert own task completions" ON public.task_completions;
DROP POLICY IF EXISTS "users_insert_task_completions" ON public.task_completions;
DROP POLICY IF EXISTS "task_completions_insert_own" ON public.task_completions;
DROP POLICY IF EXISTS insert_own_completions ON public.task_completions;
REVOKE INSERT, UPDATE, DELETE ON public.task_completions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.task_sessions, public.task_verification_attempts, public.task_provider_confirmations FROM anon, authenticated;
GRANT SELECT ON public.task_sessions, public.task_verification_attempts, public.task_completions TO authenticated;

INSERT INTO storage.buckets (id, name, public)
VALUES ('task-proofs', 'task-proofs', false)
ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS task_proofs_upload_own ON storage.objects;
CREATE POLICY task_proofs_upload_own ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'task-proofs' AND (storage.foldername(name))[1] = auth.uid()::text);
DROP POLICY IF EXISTS task_proofs_read_own ON storage.objects;
CREATE POLICY task_proofs_read_own ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'task-proofs' AND (storage.foldername(name))[1] = auth.uid()::text);
DROP POLICY IF EXISTS task_proofs_read_admin ON storage.objects;
CREATE POLICY task_proofs_read_admin ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'task-proofs' AND EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));

DROP TRIGGER IF EXISTS enforce_builder_task_verification ON public.task_completions;
DROP FUNCTION IF EXISTS public.enforce_builder_task_verification();

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.task_result(
  p_success boolean, p_status text, p_reward numeric DEFAULT 0, p_balance numeric DEFAULT NULL,
  p_error text DEFAULT NULL, p_code text DEFAULT NULL, p_pending boolean DEFAULT false,
  p_can_proof boolean DEFAULT false, p_session public.task_sessions DEFAULT NULL
) RETURNS json
LANGUAGE sql STABLE SET search_path = public, private AS $$
  SELECT json_build_object('success', p_success, 'status', p_status, 'reward', COALESCE(p_reward, 0),
    'new_balance', p_balance, 'error', p_error, 'error_code', p_code,
    'pending_review', p_pending, 'can_submit_proof', p_can_proof,
    'session', CASE WHEN p_session IS NULL THEN NULL ELSE row_to_json(p_session) END)
$$;

CREATE OR REPLACE FUNCTION private.task_eligibility(
  p_session public.task_sessions, p_task public.sponsored_tasks, p_profile public.profiles
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, private AS $$
DECLARE v_limit integer; v_daily integer; v_count integer; v_audience text;
BEGIN
  IF p_profile.id IS NULL OR p_profile.is_banned THEN RETURN 'profile_ineligible'; END IF;
  IF p_task.status <> 'active' OR (p_task.starts_at IS NOT NULL AND p_task.starts_at > now()) OR (p_task.expires_at IS NOT NULL AND p_task.expires_at < now()) THEN RETURN 'unavailable'; END IF;
  IF p_task.max_participants > 0 AND p_task.completed_count >= p_task.max_participants THEN RETURN 'full'; END IF;
  IF p_task.budget > 0 AND p_task.spent + p_task.reward_amount > p_task.budget THEN RETURN 'budget_exhausted'; END IF;
  IF jsonb_typeof(p_task.task_config->'targeting'->'countries')='array' AND jsonb_array_length(p_task.task_config->'targeting'->'countries')>0
     AND (p_session.country_code IS NULL OR NOT (p_task.task_config->'targeting'->'countries' ? p_session.country_code)) THEN RETURN 'country_targeting'; END IF;
  IF jsonb_typeof(p_task.task_config->'targeting'->'devices')='array' AND jsonb_array_length(p_task.task_config->'targeting'->'devices')>0
     AND (p_session.device_type IS NULL OR NOT (p_task.task_config->'targeting'->'devices' ? p_session.device_type)) THEN RETURN 'device_targeting'; END IF;
  v_audience:=COALESCE(p_task.task_config->'targeting'->>'audience','all');
  IF v_audience='new_users' AND p_profile.created_at < now()-interval '30 days' THEN RETURN 'audience_targeting'; END IF;
  IF v_audience='existing_users' AND p_profile.created_at >= now()-interval '30 days' THEN RETURN 'audience_targeting'; END IF;
  BEGIN v_limit:=NULLIF(p_task.task_config->'targeting'->>'user_limit','')::integer; EXCEPTION WHEN others THEN v_limit:=NULL; END;
  IF v_limit IS NOT NULL AND v_limit>0 THEN SELECT count(*) INTO v_count FROM public.task_completions WHERE task_id=p_task.id; IF v_count>=v_limit THEN RETURN 'user_limit'; END IF; END IF;
  BEGIN v_daily:=NULLIF(p_task.task_config->'reward'->>'daily_user_limit','')::integer; EXCEPTION WHEN others THEN v_daily:=NULL; END;
  IF v_daily IS NOT NULL AND v_daily>0 THEN SELECT count(*) INTO v_count FROM public.task_completions WHERE user_id=p_session.user_id AND created_at>=date_trunc('day',now()); IF v_count>=v_daily THEN RETURN 'daily_user_limit'; END IF; END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION private.finalize_task_session(p_session_id uuid)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE
  s public.task_sessions%ROWTYPE; t public.sponsored_tasks%ROWTYPE; p public.profiles%ROWTYPE;
  v_reward numeric; v_max_repeats integer := 1; v_existing integer; v_completion uuid; v_balance numeric; v_eligibility text;
BEGIN
  SELECT * INTO s FROM public.task_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Session not found', 'not_found'); END IF;
  IF s.status = 'rewarded' THEN
    SELECT wallet_balance INTO v_balance FROM public.profiles WHERE id = s.user_id;
    RETURN private.task_result(true, s.status, 0, v_balance, NULL, NULL, false, false, s);
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = s.task_id FOR UPDATE;
  SELECT * INTO p FROM public.profiles WHERE id = s.user_id FOR UPDATE;
  IF s.status <> 'verified' THEN RETURN private.task_result(false, s.status, 0, p.wallet_balance, 'Session is not verified', 'not_verified', false, false, s); END IF;
  IF (t.expires_at IS NOT NULL AND t.expires_at < now()) OR (s.expires_at IS NOT NULL AND s.expires_at < now()) THEN
    UPDATE public.task_sessions SET status = 'expired', last_error = 'Task session expired', last_error_code = 'expired', updated_at = now() WHERE id = s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, s.last_error_code, false, false, s);
  END IF;
  v_eligibility:=private.task_eligibility(s,t,p);
  IF v_eligibility IS NOT NULL THEN
    UPDATE public.task_sessions SET status='verification_failed',last_error='Task is no longer eligible for reward',last_error_code=v_eligibility,updated_at=now() WHERE id=s.id RETURNING * INTO s;
    RETURN private.task_result(false,s.status,0,p.wallet_balance,s.last_error,v_eligibility,false,false,s);
  END IF;
  IF t.max_participants > 0 AND t.completed_count >= t.max_participants THEN RETURN private.task_result(false, s.status, 0, p.wallet_balance, 'Task has reached its completion limit', 'full', false, false, s); END IF;
  v_reward := t.reward_amount;
  IF t.budget > 0 AND t.spent + v_reward > t.budget THEN RETURN private.task_result(false, s.status, 0, p.wallet_balance, 'Task budget is exhausted', 'budget_exhausted', false, false, s); END IF;
  IF COALESCE(t.task_config->'reward'->>'allow_repeats', 'false') = 'true' THEN
    BEGIN v_max_repeats := GREATEST(1, (t.task_config->'reward'->>'max_repeats')::integer); EXCEPTION WHEN others THEN v_max_repeats := 1; END;
  END IF;
  IF s.repeat_number > v_max_repeats THEN
    UPDATE public.task_sessions SET status='verification_failed',last_error='Repeat limit reached',last_error_code='repeat_limit',updated_at=now() WHERE id=s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, s.last_error_code, false, false, s);
  END IF;
  SELECT count(*) INTO v_existing FROM public.task_completions WHERE user_id = s.user_id AND task_id = s.task_id;
  IF v_existing >= v_max_repeats THEN
    UPDATE public.task_sessions SET status='verification_failed',last_error='Repeat limit reached',last_error_code='repeat_limit',updated_at=now() WHERE id=s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, s.last_error_code, false, false, s);
  END IF;
  INSERT INTO public.task_completions (user_id, task_id, reward_amount, verified, verification_data, repeat_number)
  VALUES (s.user_id, s.task_id, v_reward, true, s.verification_data, s.repeat_number)
  ON CONFLICT (user_id, task_id, repeat_number) DO NOTHING RETURNING id INTO v_completion;
  IF v_completion IS NULL THEN
    UPDATE public.task_sessions SET status='verification_failed',last_error='This repeat was already rewarded',last_error_code='already_completed',updated_at=now() WHERE id=s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, s.last_error_code, false, false, s);
  END IF;
  UPDATE public.sponsored_tasks SET spent = spent + v_reward, completed_count = completed_count + 1 WHERE id = t.id;
  UPDATE public.profiles SET wallet_balance = wallet_balance + v_reward, total_earned = total_earned + v_reward, total_tasks_done = total_tasks_done + 1, updated_at = now() WHERE id = p.id RETURNING wallet_balance INTO v_balance;
  INSERT INTO public.transactions (user_id, type, amount, balance_after, description, reference_id, metadata)
  VALUES (s.user_id, 'task', v_reward, v_balance, 'Task reward: ' || t.title, v_completion, jsonb_build_object('task_id', t.id, 'session_id', s.id, 'repeat_number', s.repeat_number));
  UPDATE public.task_sessions SET status = 'rewarded', completion_id = v_completion, rewarded_at = now(), updated_at = now() WHERE id = s.id RETURNING * INTO s;
  RETURN private.task_result(true, s.status, v_reward, v_balance, NULL, NULL, false, false, s);
END $$;

CREATE OR REPLACE FUNCTION public.start_task_session(p_task_id uuid, p_country_code text DEFAULT NULL, p_device_type text DEFAULT NULL)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE u uuid := auth.uid(); t public.sponsored_tasks%ROWTYPE; s public.task_sessions%ROWTYPE; p public.profiles%ROWTYPE; n integer; mx integer := 1; v_eligibility text;
BEGIN
  IF u IS NULL THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Authentication required', 'unauthorized'); END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Task is unavailable', 'unavailable'); END IF;
  SELECT * INTO p FROM public.profiles WHERE id=u FOR SHARE;
  IF NOT FOUND OR p.is_banned THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Profile is not eligible', 'profile_ineligible'); END IF;
  IF COALESCE(t.task_config->'reward'->>'allow_repeats', 'false') = 'true' THEN BEGIN mx := GREATEST(1, (t.task_config->'reward'->>'max_repeats')::integer); EXCEPTION WHEN others THEN mx := 1; END; END IF;
  SELECT COALESCE(max(repeat_number), 0) + 1 INTO n FROM public.task_completions WHERE user_id = u AND task_id = p_task_id;
  IF n > mx THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Repeat limit reached', 'repeat_limit'); END IF;
  SELECT * INTO s FROM public.task_sessions WHERE task_id=p_task_id AND user_id=u AND repeat_number=n FOR UPDATE;
  IF FOUND THEN RETURN private.task_result(true,s.status,0,NULL,NULL,NULL,s.status='pending_review',false,s); END IF;
  s.task_id:=p_task_id; s.user_id:=u; s.country_code:=upper(nullif(btrim(p_country_code),'')); s.device_type:=lower(nullif(btrim(p_device_type),''));
  v_eligibility:=private.task_eligibility(s,t,p);
  IF v_eligibility IS NOT NULL THEN RETURN private.task_result(false,'rejected',0,NULL,'Task is not available for this profile',v_eligibility); END IF;
  INSERT INTO public.task_sessions(task_id,user_id,country_code,device_type,expires_at,repeat_number) VALUES (p_task_id,u,s.country_code,s.device_type,t.expires_at,n) RETURNING * INTO s;
  RETURN private.task_result(true, s.status, 0, NULL, NULL, NULL, false, false, s);
END $$;

CREATE OR REPLACE FUNCTION public.mark_task_action_opened(p_session_id uuid)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE s public.task_sessions%ROWTYPE;
BEGIN
  UPDATE public.task_sessions SET action_opened_at = COALESCE(action_opened_at, now()), updated_at = now() WHERE id = p_session_id AND user_id = auth.uid() AND status = 'in_progress' RETURNING * INTO s;
  IF NOT FOUND THEN RETURN private.task_result(false, 'rejected', 0, NULL, 'Session cannot be opened', 'invalid_session'); END IF;
  RETURN private.task_result(true, s.status, 0, NULL, NULL, NULL, false, false, s);
END $$;

CREATE OR REPLACE FUNCTION public.verify_task_session(p_session_id uuid, p_verification_data jsonb DEFAULT '{}'::jsonb)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE s public.task_sessions%ROWTYPE; t public.sponsored_tasks%ROWTYPE; p public.profiles%ROWTYPE; m text; threshold integer := 0; ok boolean := false; code text; msg text; pending boolean := false; proof boolean := false; v_clean jsonb; v_proof text; v_eligibility text;
BEGIN
  SELECT * INTO s FROM public.task_sessions WHERE id=p_session_id AND user_id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RETURN private.task_result(false,'rejected',0,NULL,'Session not found','not_found'); END IF;
  IF s.status='rewarded' THEN RETURN private.task_result(true,s.status,0,NULL,NULL,NULL,false,false,s); END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id=s.task_id FOR SHARE;
  SELECT * INTO p FROM public.profiles WHERE id=s.user_id FOR SHARE;
  v_clean:=COALESCE(p_verification_data,'{}'::jsonb) - ARRAY['secret_code','postback_token','postback_secret','secret','signature'];
  v_eligibility:=private.task_eligibility(s,t,p);
  IF v_eligibility IS NOT NULL THEN
    UPDATE public.task_sessions SET status='verification_failed',attempt_count=attempt_count+1,last_error='Task is no longer eligible',last_error_code=v_eligibility,updated_at=now() WHERE id=s.id RETURNING * INTO s;
    INSERT INTO public.task_verification_attempts(session_id,user_id,method,submitted_data,success,status,error_code,error) VALUES(s.id,s.user_id,'eligibility',v_clean,false,s.status,v_eligibility,s.last_error);
    RETURN private.task_result(false,s.status,0,NULL,s.last_error,v_eligibility,false,false,s);
  END IF;
  m := COALESCE(t.task_config->'verification'->>'method', t.verification_method::text, 'automatic');
  UPDATE public.task_sessions SET status='verification', verification_started_at=now(), verification_data=v_clean, proof_url=COALESCE(nullif(btrim(v_clean->>'proof_url'),''),proof_url), attempt_count=attempt_count+1, updated_at=now() WHERE id=s.id RETURNING * INTO s;
  IF m='secret_code' THEN ok := nullif(btrim(p_verification_data->>'secret_code'),'') IS NOT NULL AND btrim(p_verification_data->>'secret_code')=COALESCE(t.task_config->'verification'->>'secret_code',t.secret_code); IF NOT ok THEN code:='invalid_secret_code'; msg:='The secret code is incorrect'; END IF;
  ELSIF m='completion_threshold' THEN BEGIN threshold:=GREATEST(0,(t.task_config->'verification'->>'completion_threshold_seconds')::integer); EXCEPTION WHEN others THEN threshold:=0; END; ok:=s.action_opened_at IS NOT NULL AND now()-s.action_opened_at >= make_interval(secs=>threshold); IF NOT ok THEN code:='threshold_not_met'; msg:='Required completion time has not elapsed'; END IF;
  ELSIF m='postback' THEN ok:=EXISTS(SELECT 1 FROM public.task_provider_confirmations WHERE session_id=s.id); IF NOT ok THEN code:='postback_pending'; msg:='Waiting for provider confirmation'; END IF;
  ELSIF m IN ('screenshot_proof','manual','proof_upload') THEN v_proof:=COALESCE(nullif(btrim(v_clean->>'proof_url'),''),nullif(btrim(v_clean->>'screenshot_url'),'')); pending:=v_proof IS NOT NULL AND (storage.foldername(v_proof))[1]=s.user_id::text AND EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='task-proofs' AND name=v_proof); proof:=NOT pending; IF pending THEN UPDATE public.task_sessions SET status='pending_review', proof_url=v_proof, updated_at=now() WHERE id=s.id RETURNING * INTO s; ELSE code:='proof_required'; msg:='A proof object in your task-proofs folder is required'; END IF;
  ELSIF m='automatic' AND nullif(btrim(v_clean->>'proof_url'),'') IS NOT NULL THEN
    v_proof:=nullif(btrim(v_clean->>'proof_url'),'');
    pending:=(storage.foldername(v_proof))[1]=s.user_id::text
      AND EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='task-proofs' AND name=v_proof);
    proof:=NOT pending;
    IF pending THEN
      UPDATE public.task_sessions
      SET status='pending_review', proof_url=v_proof, updated_at=now()
      WHERE id=s.id RETURNING * INTO s;
      msg:='Proof submitted for review';
      code:='pending_review';
    ELSE
      code:='proof_required';
      msg:='A proof object in your task-proofs folder is required';
    END IF;
  ELSIF m='automatic' AND COALESCE(t.task_config->>'platform','')='telegram' THEN code:='external_verification_required'; msg:='Telegram tasks require external verification'; proof:=true;
  ELSIF m='automatic' THEN code:='can_submit_proof'; msg:='Automatic verification is unavailable'; proof:=true;
  ELSE code:='unsupported_verification'; msg:='Unsupported verification method'; END IF;
  INSERT INTO public.task_verification_attempts(session_id,user_id,method,submitted_data,success,status,error_code,error) VALUES(s.id,s.user_id,m,v_clean,ok,CASE WHEN ok THEN 'verified' WHEN pending THEN 'pending_review' ELSE 'verification_failed' END,code,msg);
  IF ok THEN UPDATE public.task_sessions SET status='verified',verified_at=now(),last_error=NULL,last_error_code=NULL,updated_at=now() WHERE id=s.id; RETURN private.finalize_task_session(s.id); END IF;
  IF NOT pending THEN UPDATE public.task_sessions SET status='verification_failed',last_error=msg,last_error_code=code,updated_at=now() WHERE id=s.id RETURNING * INTO s; END IF;
  RETURN private.task_result(false,s.status,0,NULL,msg,code,pending,proof,s);
END $$;

CREATE OR REPLACE FUNCTION public.verify_external_task_session(
  p_session_id uuid, p_user_id uuid, p_verified boolean, p_method text DEFAULT 'external',
  p_evidence jsonb DEFAULT '{}'::jsonb, p_error text DEFAULT NULL
) RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE s public.task_sessions%ROWTYPE; v_clean jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RETURN private.task_result(false,'rejected',0,NULL,'Service authentication required','forbidden'); END IF;
  SELECT * INTO s FROM public.task_sessions WHERE id=p_session_id AND user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN private.task_result(false,'rejected',0,NULL,'Session not found','not_found'); END IF;
  IF s.status='rewarded' THEN RETURN private.task_result(true,s.status,0,NULL,NULL,NULL,false,false,s); END IF;
  v_clean:=COALESCE(p_evidence,'{}'::jsonb) - ARRAY['secret_code','postback_token','postback_secret','secret','signature'];
  UPDATE public.task_sessions SET attempt_count=attempt_count+1, verification_data=verification_data || v_clean, status=CASE WHEN p_verified THEN 'verified' ELSE 'verification_failed' END, verified_at=CASE WHEN p_verified THEN now() ELSE NULL END, last_error=CASE WHEN p_verified THEN NULL ELSE COALESCE(p_error,'External verification failed') END, last_error_code=CASE WHEN p_verified THEN NULL ELSE 'external_verification_failed' END, updated_at=now() WHERE id=s.id RETURNING * INTO s;
  INSERT INTO public.task_verification_attempts(session_id,user_id,method,submitted_data,success,status,error_code,error) VALUES(s.id,s.user_id,COALESCE(nullif(btrim(p_method),''),'external'),v_clean,p_verified,s.status,CASE WHEN p_verified THEN NULL ELSE 'external_verification_failed' END,CASE WHEN p_verified THEN NULL ELSE COALESCE(p_error,'External verification failed') END);
  IF p_verified THEN RETURN private.finalize_task_session(s.id); END IF;
  RETURN private.task_result(false,s.status,0,NULL,s.last_error,s.last_error_code,false,false,s);
END $$;

CREATE OR REPLACE FUNCTION public.confirm_task_postback(
  p_session_id uuid, p_external_event_id text, p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE s public.task_sessions%ROWTYPE; t public.sponsored_tasks%ROWTYPE; m text; v_clean jsonb; v_confirmation_session uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RETURN private.task_result(false,'rejected',0,NULL,'Service authentication required','forbidden'); END IF;
  SELECT * INTO s FROM public.task_sessions WHERE id=p_session_id FOR UPDATE;
  IF NOT FOUND THEN RETURN private.task_result(false,'rejected',0,NULL,'Session not found','not_found'); END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id=s.task_id FOR SHARE;
  IF s.status='rewarded' THEN RETURN private.task_result(true,s.status,0,NULL,NULL,NULL,false,false,s); END IF;
  m:=COALESCE(t.task_config->'verification'->>'method',t.verification_method::text,'automatic');
  IF nullif(btrim(p_external_event_id),'') IS NULL THEN RETURN private.task_result(false,s.status,0,NULL,'External event ID is required','event_id_required',false,false,s); END IF;
  v_clean:=COALESCE(p_payload,'{}'::jsonb) - ARRAY['secret_code','postback_token','postback_secret','secret','signature'];
  SELECT session_id INTO v_confirmation_session FROM public.task_provider_confirmations WHERE external_event_id=p_external_event_id FOR UPDATE;
  IF v_confirmation_session IS NOT NULL AND v_confirmation_session <> s.id THEN RETURN private.task_result(false,s.status,0,NULL,'External event ID belongs to another session','duplicate_event_id',false,false,s); END IF;
  INSERT INTO public.task_provider_confirmations(session_id,external_event_id,payload) VALUES(s.id,p_external_event_id,v_clean) ON CONFLICT(external_event_id) DO UPDATE SET payload=EXCLUDED.payload,confirmed_at=now();
  UPDATE public.task_sessions SET attempt_count=attempt_count+1,verification_data=verification_data || v_clean,status=CASE WHEN m='postback' THEN 'verified' ELSE status END,verified_at=CASE WHEN m='postback' THEN now() ELSE verified_at END,updated_at=now() WHERE id=s.id RETURNING * INTO s;
  INSERT INTO public.task_verification_attempts(session_id,user_id,method,submitted_data,success,status,error_code,error) VALUES(s.id,s.user_id,'postback',v_clean,m='postback',CASE WHEN m='postback' THEN 'verified' ELSE s.status END,CASE WHEN m='postback' THEN NULL ELSE 'unexpected_postback' END,CASE WHEN m='postback' THEN NULL ELSE 'Task does not use postback verification' END);
  IF m='postback' THEN RETURN private.finalize_task_session(s.id); END IF;
  RETURN private.task_result(false,s.status,0,NULL,'Task does not use postback verification','unexpected_postback',false,false,s);
END $$;

CREATE OR REPLACE FUNCTION public.review_task_session(p_session_id uuid, p_approved boolean, p_note text DEFAULT NULL)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE s public.task_sessions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.admin_users WHERE user_id=auth.uid()) THEN RETURN private.task_result(false,'rejected',0,NULL,'Administrator access required','forbidden'); END IF;
  SELECT * INTO s FROM public.task_sessions WHERE id=p_session_id FOR UPDATE;
  IF NOT FOUND THEN RETURN private.task_result(false,'rejected',0,NULL,'Session not found','not_found'); END IF;
  IF s.status <> 'pending_review' THEN RETURN private.task_result(false,s.status,0,NULL,'Session is not pending review','invalid_status',false,false,s); END IF;
  UPDATE public.task_sessions SET status=CASE WHEN p_approved THEN 'verified' ELSE 'rejected' END,verified_at=CASE WHEN p_approved THEN now() ELSE NULL END,review_note=p_note,last_error=CASE WHEN p_approved THEN NULL ELSE COALESCE(p_note,'Proof was rejected') END,last_error_code=CASE WHEN p_approved THEN NULL ELSE 'proof_rejected' END,updated_at=now() WHERE id=s.id RETURNING * INTO s;
  INSERT INTO public.task_verification_attempts(session_id,user_id,method,submitted_data,success,status,error_code,error) VALUES(s.id,s.user_id,'manual_review',jsonb_build_object('note',p_note),p_approved,s.status,CASE WHEN p_approved THEN NULL ELSE 'proof_rejected' END,CASE WHEN p_approved THEN NULL ELSE s.last_error END);
  IF p_approved THEN RETURN private.finalize_task_session(s.id); END IF;
  RETURN private.task_result(false,s.status,0,NULL,s.last_error,s.last_error_code,false,false,s);
END $$;

-- Older clients may still call this endpoint. Builder rows must use a session,
-- while a non-builder task receives a server-created, immediately verified
-- legacy session so its existing safe completion path remains available.
DROP FUNCTION IF EXISTS public.complete_task(uuid,jsonb);
CREATE OR REPLACE FUNCTION public.complete_task(p_task_id uuid, p_verification_data jsonb DEFAULT '{}'::jsonb)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private AS $$
DECLARE u uuid:=auth.uid(); t public.sponsored_tasks%ROWTYPE; s public.task_sessions%ROWTYPE; n integer;
BEGIN
  IF u IS NULL THEN RETURN private.task_result(false,'rejected',0,NULL,'Authentication required','unauthorized'); END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id=p_task_id FOR SHARE;
  IF NOT FOUND THEN RETURN private.task_result(false,'rejected',0,NULL,'Task not found','not_found'); END IF;
  IF COALESCE((t.task_config->>'version')::integer,0) >= 1 THEN RETURN private.task_result(false,'rejected',0,NULL,'Start and verify a task session before completing this task','session_required'); END IF;
  IF t.verification_method::text = 'secret_code'
     AND nullif(btrim(p_verification_data->>'secret_code'),'') IS DISTINCT FROM nullif(btrim(t.secret_code),'') THEN
    RETURN private.task_result(false,'rejected',0,NULL,'The secret code is incorrect','invalid_secret_code');
  END IF;
  IF t.verification_method::text IN ('manual','proof_upload','screenshot_proof') THEN
    RETURN private.task_result(false,'rejected',0,NULL,'Start a task session and submit proof for review','session_required',false,true);
  END IF;
  SELECT COALESCE(max(repeat_number),0)+1 INTO n FROM public.task_completions WHERE user_id=u AND task_id=p_task_id;
  IF n > 1 THEN RETURN private.task_result(false,'rejected',0,NULL,'You already completed this task','already_completed'); END IF;
  INSERT INTO public.task_sessions(task_id,user_id,status,action_opened_at,verification_data,expires_at,repeat_number)
  VALUES(p_task_id,u,'verified',now(),COALESCE(p_verification_data,'{}'::jsonb) - ARRAY['secret_code','postback_token','postback_secret','secret','signature'],t.expires_at,n) RETURNING * INTO s;
  RETURN private.finalize_task_session(s.id);
END $$;

REVOKE ALL ON FUNCTION private.task_result(boolean,text,numeric,numeric,text,text,boolean,boolean,public.task_sessions) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.task_eligibility(public.task_sessions,public.sponsored_tasks,public.profiles) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.finalize_task_session(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.start_task_session(uuid,text,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_task_action_opened(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.verify_task_session(uuid,jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.verify_external_task_session(uuid,uuid,boolean,text,jsonb,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_task_postback(uuid,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_task_session(uuid,boolean,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.complete_task(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_task_session(uuid,text,text), public.mark_task_action_opened(uuid), public.verify_task_session(uuid,jsonb), public.complete_task(uuid,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_task_session(uuid,boolean,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_external_task_session(uuid,uuid,boolean,text,jsonb,text), public.confirm_task_postback(uuid,text,jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';

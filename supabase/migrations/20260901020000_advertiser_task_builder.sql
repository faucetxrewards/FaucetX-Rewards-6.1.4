-- Advertiser campaign builder configuration.
--
-- The existing sponsored_tasks columns remain the compatibility layer used by
-- older clients and by complete_task. New editor capabilities are stored in a
-- versioned JSON document so category/platform options can grow without
-- repeatedly changing the task table.

ALTER TABLE public.sponsored_tasks
  ADD COLUMN IF NOT EXISTS task_config jsonb NOT NULL DEFAULT '{}'::jsonb;

-- The builder uses this state while an advertiser's task waits for review.
ALTER TABLE public.sponsored_tasks
  DROP CONSTRAINT IF EXISTS sponsored_tasks_status_check;

ALTER TABLE public.sponsored_tasks
  ADD CONSTRAINT sponsored_tasks_status_check
  CHECK (status = ANY (ARRAY[
    'draft'::text,
    'pending_approval'::text,
    'active'::text,
    'paused'::text,
    'completed'::text,
    'rejected'::text
  ]));

CREATE INDEX IF NOT EXISTS idx_sponsored_tasks_task_config_gin
  ON public.sponsored_tasks USING gin (task_config);

COMMENT ON COLUMN public.sponsored_tasks.task_config IS
  'Versioned advertiser campaign configuration including platform, audience, reward and verification rules.';

-- Advertisers can manage their own tasks; admins can create, review and edit
-- tasks even when the task is not attached to an advertiser account.
DROP POLICY IF EXISTS "admin_select_tasks" ON public.sponsored_tasks;
CREATE POLICY "admin_select_tasks"
  ON public.sponsored_tasks FOR SELECT
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "admin_insert_tasks" ON public.sponsored_tasks;
CREATE POLICY "admin_insert_tasks"
  ON public.sponsored_tasks FOR INSERT
  TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "admin_update_tasks" ON public.sponsored_tasks;
CREATE POLICY "admin_update_tasks"
  ON public.sponsored_tasks FOR UPDATE
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "advertiser_select_own_tasks" ON public.sponsored_tasks;
CREATE POLICY "advertiser_select_own_tasks"
  ON public.sponsored_tasks FOR SELECT
  TO authenticated
  USING (advertiser_id IN (
    SELECT id FROM public.advertisers WHERE user_id = auth.uid()
  ));

-- This is a gate, not the reward operation. complete_task remains the only
-- function that credits FCX. For new builder tasks the client must pass this
-- gate before it can call complete_task.
CREATE OR REPLACE FUNCTION public.verify_task_completion(
  p_task_id uuid,
  p_verification_data jsonb DEFAULT '{}'::jsonb
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

  SELECT *
  INTO v_task
  FROM public.sponsored_tasks
  WHERE id = p_task_id
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN json_build_object('verified', false, 'error_code', 'not_found', 'error', 'Task not found');
  END IF;

  v_config := COALESCE(v_task.task_config, '{}'::jsonb);
  v_is_builder_task := COALESCE((v_config->>'version')::integer, 0) >= 1;

  -- Old tasks are still validated and rewarded by the existing complete_task
  -- RPC. This gate only adds rules where the new builder supplied them.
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

  IF EXISTS (
    SELECT 1
    FROM public.task_completions
    WHERE task_id = p_task_id AND user_id = v_user_id
  ) THEN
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
  SELECT created_at
  INTO v_profile_created_at
  FROM public.profiles
  WHERE id = v_user_id;

  -- "New user" means an account created within the 30 days before completion.
  -- This is evaluated by the database, not by a client-supplied claim.
  IF v_audience = 'new_users' AND (v_profile_created_at IS NULL OR v_profile_created_at < now() - interval '30 days') THEN
    RETURN json_build_object('verified', false, 'error_code', 'audience_targeting', 'error', 'This task is for new users only');
  ELSIF v_audience = 'existing_users' AND v_profile_created_at >= now() - interval '30 days' THEN
    RETURN json_build_object('verified', false, 'error_code', 'audience_targeting', 'error', 'This task is for existing users only');
  END IF;

  v_user_limit := NULLIF(v_config->'targeting'->>'user_limit', '')::integer;
  IF v_user_limit IS NOT NULL AND v_user_limit > 0 THEN
    SELECT count(*) INTO v_task_count
    FROM public.task_completions
    WHERE task_id = p_task_id;
    IF v_task_count >= v_user_limit THEN
      RETURN json_build_object('verified', false, 'error_code', 'user_limit', 'error', 'This task audience limit has been reached');
    END IF;
  END IF;

  v_daily_limit := NULLIF(v_config->'reward'->>'daily_user_limit', '')::integer;
  IF v_daily_limit IS NOT NULL AND v_daily_limit > 0 THEN
    SELECT count(*) INTO v_daily_count
    FROM public.task_completions
    WHERE user_id = v_user_id
      AND created_at >= date_trunc('day', now());
    IF v_daily_count >= v_daily_limit THEN
      RETURN json_build_object('verified', false, 'error_code', 'daily_user_limit', 'error', 'You have reached the daily limit for this campaign');
    END IF;
  END IF;

  v_verification := COALESCE(v_config->'verification', '{}'::jsonb);
  v_method := COALESCE(v_verification->>'method', v_task.verification_method::text, 'automatic');

  IF v_method = 'secret_code' THEN
    IF nullif(btrim(p_verification_data->>'secret_code'), '') IS NULL
       OR btrim(p_verification_data->>'secret_code') <> COALESCE(v_verification->>'secret_code', v_task.secret_code) THEN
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

REVOKE ALL ON FUNCTION public.verify_task_completion(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_task_completion(uuid, jsonb) TO authenticated;

-- Defense in depth: complete_task is an existing RPC and may be called by
-- older clients. Enforce builder verification again at the row/reward boundary
-- so a caller cannot bypass the verifier by invoking complete_task directly.
CREATE OR REPLACE FUNCTION public.enforce_builder_task_verification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_config jsonb;
  v_verification jsonb;
  v_method text;
  v_threshold integer;
  v_started_at timestamptz;
  v_data jsonb := COALESCE(NEW.verification_data, '{}'::jsonb);
BEGIN
  SELECT COALESCE(task_config, '{}'::jsonb)
  INTO v_config
  FROM public.sponsored_tasks
  WHERE id = NEW.task_id;

  IF COALESCE((v_config->>'version')::integer, 0) < 1 THEN
    RETURN NEW;
  END IF;

  v_verification := COALESCE(v_config->'verification', '{}'::jsonb);
  v_method := COALESCE(v_verification->>'method', 'automatic');

  IF v_method IN ('screenshot_proof', 'manual') THEN
    RAISE EXCEPTION 'Screenshot proof tasks must be approved before reward crediting';
  END IF;

  IF v_method = 'secret_code'
     AND nullif(btrim(v_data->>'secret_code'), '') IS DISTINCT FROM nullif(btrim(v_verification->>'secret_code'), '') THEN
    RAISE EXCEPTION 'Invalid task secret code';
  END IF;

  IF v_method IN ('completion_threshold', 'automatic') THEN
    v_threshold := GREATEST(0, LEAST(86400, COALESCE((v_verification->>'completion_threshold_seconds')::integer, 0)));
    IF v_threshold > 0 THEN
      BEGIN
        v_started_at := (v_data->>'started_at')::timestamptz;
      EXCEPTION WHEN others THEN
        v_started_at := NULL;
      END;
      IF v_started_at IS NULL
         OR v_started_at > now()
         OR extract(epoch FROM (now() - v_started_at)) < v_threshold THEN
        RAISE EXCEPTION 'Task completion threshold has not been met';
      END IF;
    END IF;
  END IF;

  IF v_method = 'postback' AND nullif(btrim(v_data->>'postback_token'), '') IS NULL THEN
    RAISE EXCEPTION 'Provider postback confirmation is required';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS enforce_builder_task_verification ON public.task_completions;
CREATE TRIGGER enforce_builder_task_verification
  BEFORE INSERT ON public.task_completions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_builder_task_verification();

NOTIFY pgrst, 'reload schema';
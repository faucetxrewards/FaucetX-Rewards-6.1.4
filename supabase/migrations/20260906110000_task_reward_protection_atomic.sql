-- Protection against duplicate task rewards and verification replay attacks
-- This migration adds comprehensive verification state tracking and protection

-- Add columns to track verification state and prevent duplicates
ALTER TABLE public.task_sessions
  ADD COLUMN IF NOT EXISTS verification_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS rewarded_at timestamptz,
  ADD COLUMN IF NOT EXISTS reward_amount numeric(15, 2),
  ADD COLUMN IF NOT EXISTS reward_locked_at timestamptz;

-- Create index for tracking recent verification attempts to prevent replay
CREATE INDEX IF NOT EXISTS idx_task_verification_attempts_session_time
  ON public.task_verification_attempts(session_id, created_at DESC);

-- Create index to find duplicate attempts within time window
CREATE INDEX IF NOT EXISTS idx_task_verification_attempts_user_method_time
  ON public.task_verification_attempts(user_id, method, created_at DESC);

-- RPC Function: Protect against duplicate rewards - check if already completed
CREATE OR REPLACE FUNCTION public.check_task_already_completed(
  p_user_id uuid,
  p_task_id uuid,
  p_repeat_number integer DEFAULT 1
)
RETURNS TABLE (completed boolean, completion_id uuid, completed_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    tc.id IS NOT NULL as completed,
    tc.id as completion_id,
    tc.created_at as completed_at
  FROM public.task_completions tc
  WHERE tc.user_id = p_user_id
    AND tc.task_id = p_task_id
    AND tc.repeat_number = p_repeat_number
  LIMIT 1;
END;
$function$;

-- RPC Function: Lock reward for a session to prevent concurrent processing
CREATE OR REPLACE FUNCTION public.lock_task_reward(
  p_session_id uuid,
  p_reward_amount numeric
)
RETURNS TABLE (locked boolean, error_message text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_session public.task_sessions%ROWTYPE;
BEGIN
  -- Get session with FOR UPDATE to lock the row
  SELECT * INTO v_session FROM public.task_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    RETURN QUERY SELECT false::boolean, 'Session not found'::text;
    RETURN;
  END IF;

  IF v_session.rewarded_at IS NOT NULL THEN
    RETURN QUERY SELECT false::boolean, 'Task already rewarded'::text;
    RETURN;
  END IF;

  IF v_session.reward_locked_at IS NOT NULL THEN
    RETURN QUERY SELECT false::boolean, 'Reward already locked'::text;
    RETURN;
  END IF;

  -- Lock the reward
  UPDATE public.task_sessions
  SET reward_locked_at = now(), reward_amount = p_reward_amount, updated_at = now()
  WHERE id = p_session_id;

  RETURN QUERY SELECT true::boolean, null::text;
END;
$function$;

-- RPC Function: Record verification attempt with deduplication check
CREATE OR REPLACE FUNCTION public.record_verification_attempt(
  p_session_id uuid,
  p_user_id uuid,
  p_method text,
  p_submitted_data jsonb,
  p_success boolean,
  p_status text,
  p_error_code text,
  p_error text
)
RETURNS TABLE (attempt_id uuid, is_duplicate boolean, last_attempt_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_last_attempt timestamptz;
  v_attempt_id uuid;
BEGIN
  -- Check if there was a verification attempt in the last 5 seconds
  SELECT created_at INTO v_last_attempt
  FROM public.task_verification_attempts
  WHERE session_id = p_session_id
    AND created_at > now() - INTERVAL '5 seconds'
  ORDER BY created_at DESC
  LIMIT 1;

  -- Insert the new attempt
  INSERT INTO public.task_verification_attempts (
    session_id, user_id, method, submitted_data, success, status, error_code, error
  ) VALUES (
    p_session_id, p_user_id, p_method, p_submitted_data, p_success, p_status, p_error_code, p_error
  ) RETURNING id INTO v_attempt_id;

  RETURN QUERY
  SELECT
    v_attempt_id,
    v_last_attempt IS NOT NULL as is_duplicate,
    v_last_attempt as last_attempt_at;
END;
$function$;

-- RPC Function: Atomic reward transaction - prevent double-crediting
CREATE OR REPLACE FUNCTION public.grant_task_reward_atomic(
  p_session_id uuid,
  p_user_id uuid,
  p_task_id uuid,
  p_reward_amount numeric,
  p_repeat_number integer DEFAULT 1
)
RETURNS TABLE (
  success boolean,
  completion_id uuid,
  error_message text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_session public.task_sessions%ROWTYPE;
  v_task public.sponsored_tasks%ROWTYPE;
  v_existing_completion uuid;
  v_completion_id uuid;
BEGIN
  -- Start transaction with highest isolation level
  SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;

  -- Lock session first
  SELECT * INTO v_session FROM public.task_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    RETURN QUERY SELECT false, null::uuid, 'Session not found'::text;
    RETURN;
  END IF;

  -- Check if already rewarded
  IF v_session.rewarded_at IS NOT NULL THEN
    RETURN QUERY SELECT false, v_session.completion_id, 'Session already rewarded'::text;
    RETURN;
  END IF;

  -- Lock task to check spent/completed count
  SELECT * INTO v_task FROM public.sponsored_tasks
  WHERE id = p_task_id
  FOR UPDATE;

  -- Check if completion already exists (duplicate protection)
  SELECT id INTO v_existing_completion FROM public.task_completions
  WHERE user_id = p_user_id
    AND task_id = p_task_id
    AND repeat_number = p_repeat_number
  LIMIT 1;

  IF v_existing_completion IS NOT NULL THEN
    RETURN QUERY SELECT false, v_existing_completion, 'Task already completed for this repeat'::text;
    RETURN;
  END IF;

  -- Create completion entry - this is the source of truth
  INSERT INTO public.task_completions (
    user_id, task_id, reward_amount, verified, repeat_number
  ) VALUES (
    p_user_id, p_task_id, p_reward_amount, true, p_repeat_number
  ) RETURNING id INTO v_completion_id;

  -- Update session to mark as rewarded
  UPDATE public.task_sessions
  SET
    status = 'rewarded',
    completion_id = v_completion_id,
    rewarded_at = now(),
    updated_at = now()
  WHERE id = p_session_id;

  -- Update task spent amount and completion count
  UPDATE public.sponsored_tasks
  SET
    spent = spent + p_reward_amount,
    completed_count = completed_count + 1,
    updated_at = now()
  WHERE id = p_task_id;

  RETURN QUERY SELECT true, v_completion_id, null::text;

EXCEPTION WHEN unique_violation THEN
  -- Catch duplicate on task_completions unique constraint
  RETURN QUERY SELECT false, null::uuid, 'Task completion already recorded'::text;
WHEN serialization_failure THEN
  -- Catch concurrent modification under SERIALIZABLE isolation
  RETURN QUERY SELECT false, null::uuid, 'Concurrent modification detected. Please try again'::text;
END;
$function$;

-- Comment documenting the verification state machine
COMMENT ON TABLE public.task_sessions IS
  'Task completion sessions with state tracking: '
  'not_started → in_progress → verification → verified → rewarded '
  'or verification_failed → pending_review → verified → rewarded. '
  'Reward locking prevents concurrent verification processing.';

COMMENT ON TABLE public.task_verification_attempts IS
  'Audit trail of all verification attempts. Used for detecting replay attacks '
  'and duplicate verification requests within time windows.';

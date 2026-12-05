-- Participant dispute tracking for rejected task sessions.
-- Task sessions remain the canonical submission record and reward decisions
-- continue to run through the existing server-side verification functions.

CREATE TABLE IF NOT EXISTS public.task_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL UNIQUE REFERENCES public.task_sessions(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES public.sponsored_tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reward_amount numeric NOT NULL CHECK (reward_amount >= 0),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 10 AND 1000),
  evidence text CHECK (evidence IS NULL OR char_length(evidence) <= 2000),
  status text NOT NULL DEFAULT 'under_investigation'
    CHECK (status IN (
      'under_investigation',
      'waiting_for_advertiser',
      'escalated',
      'resolved_approved',
      'resolved_rejected',
      'closed'
    )),
  advertiser_response text,
  admin_response text,
  resolution text,
  evidence_reviewed_at timestamptz,
  advertiser_responded_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_task_disputes_user_created
  ON public.task_disputes(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_disputes_status_updated
  ON public.task_disputes(status, updated_at DESC);

ALTER TABLE public.task_disputes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS task_disputes_select_own_or_staff ON public.task_disputes;
CREATE POLICY task_disputes_select_own_or_staff
  ON public.task_disputes
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.sponsored_tasks task
      JOIN public.advertisers advertiser ON advertiser.id = task.advertiser_id
      WHERE task.id = task_disputes.task_id
        AND advertiser.user_id = auth.uid()
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.task_disputes FROM anon, authenticated;
GRANT SELECT ON public.task_disputes TO authenticated;

CREATE OR REPLACE FUNCTION public.file_task_dispute(
  p_session_id uuid,
  p_reason text,
  p_evidence text DEFAULT NULL
) RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_session public.task_sessions%ROWTYPE;
  v_task public.sponsored_tasks%ROWTYPE;
  v_dispute public.task_disputes%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_evidence text := NULLIF(btrim(COALESCE(p_evidence, '')), '');
BEGIN
  IF v_user_id IS NULL THEN
    RETURN json_build_object('success', false, 'error_code', 'unauthorized', 'error', 'Authentication required');
  END IF;

  IF char_length(v_reason) < 10 OR char_length(v_reason) > 1000 THEN
    RETURN json_build_object('success', false, 'error_code', 'invalid_reason', 'error', 'Explain the dispute in 10 to 1000 characters');
  END IF;

  IF v_evidence IS NOT NULL AND char_length(v_evidence) > 2000 THEN
    RETURN json_build_object('success', false, 'error_code', 'invalid_evidence', 'error', 'Additional evidence must be 2000 characters or less');
  END IF;

  SELECT *
  INTO v_session
  FROM public.task_sessions
  WHERE id = p_session_id
    AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error_code', 'not_found', 'error', 'Submission not found');
  END IF;

  IF v_session.status <> 'rejected' THEN
    RETURN json_build_object('success', false, 'error_code', 'not_eligible', 'error', 'Only rejected submissions can be disputed');
  END IF;

  IF COALESCE(v_session.updated_at, v_session.created_at) < now() - interval '7 days' THEN
    RETURN json_build_object('success', false, 'error_code', 'window_closed', 'error', 'The dispute window for this submission has closed');
  END IF;

  SELECT * INTO v_task
  FROM public.sponsored_tasks
  WHERE id = v_session.task_id;

  IF NOT FOUND THEN
    RETURN json_build_object('success', false, 'error_code', 'task_not_found', 'error', 'Task is no longer available');
  END IF;

  SELECT * INTO v_dispute
  FROM public.task_disputes
  WHERE session_id = v_session.id;

  IF FOUND THEN
    RETURN json_build_object('success', true, 'existing', true, 'dispute', row_to_json(v_dispute));
  END IF;

  INSERT INTO public.task_disputes (
    session_id,
    task_id,
    user_id,
    reward_amount,
    reason,
    evidence
  )
  VALUES (
    v_session.id,
    v_session.task_id,
    v_user_id,
    v_task.reward_amount,
    v_reason,
    v_evidence
  )
  RETURNING * INTO v_dispute;

  RETURN json_build_object('success', true, 'existing', false, 'dispute', row_to_json(v_dispute));
END;
$function$;

REVOKE ALL ON FUNCTION public.file_task_dispute(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.file_task_dispute(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
CREATE TABLE IF NOT EXISTS public.telegram_task_browse_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  telegram_user_id bigint NOT NULL,
  category text NOT NULL CHECK (category IN ('join_chat', 'message_bot')),
  skipped_task_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  unavailable_task_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  current_task_id uuid REFERENCES public.sponsored_tasks(id) ON DELETE SET NULL,
  current_task_session_id uuid REFERENCES public.task_sessions(id) ON DELETE SET NULL,
  awaiting_task_session_id uuid REFERENCES public.task_sessions(id) ON DELETE SET NULL,
  awaiting_input_mode text CHECK (awaiting_input_mode IS NULL OR awaiting_input_mode = 'code'),
  message_id bigint,
  version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
  had_eligible_tasks boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telegram_task_browse_sessions_user_expiry_idx
  ON public.telegram_task_browse_sessions(user_id, expires_at DESC);

ALTER TABLE public.telegram_task_browse_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_task_browse_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_task_browse_sessions TO service_role;

CREATE TABLE IF NOT EXISTS public.telegram_task_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.sponsored_tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  telegram_user_id bigint NOT NULL,
  category text NOT NULL CHECK (category IN ('join_chat', 'message_bot')),
  reason text NOT NULL CHECK (reason IN (
    'broken_link',
    'misleading_task',
    'inappropriate_content',
    'other'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, task_id)
);

CREATE INDEX IF NOT EXISTS telegram_task_reports_created_idx
  ON public.telegram_task_reports(created_at DESC);

ALTER TABLE public.telegram_task_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS telegram_task_reports_admin_read ON public.telegram_task_reports;
CREATE POLICY telegram_task_reports_admin_read
  ON public.telegram_task_reports
  FOR SELECT
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.admin_users
    WHERE public.admin_users.user_id = auth.uid()
  ));
REVOKE INSERT, UPDATE, DELETE ON public.telegram_task_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.telegram_task_reports TO authenticated;
GRANT SELECT, INSERT ON public.telegram_task_reports TO service_role;

NOTIFY pgrst, 'reload schema';

CREATE TABLE public.adsgram_task_completion_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  task_key text NOT NULL CHECK (task_key = 'adsgram_task'),
  period_date date NOT NULL,
  source text NOT NULL CHECK (source = 'adsgram_browser_event'),
  reported_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, task_key, period_date)
);

ALTER TABLE public.adsgram_task_completion_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.adsgram_task_completion_reports
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT ON public.adsgram_task_completion_reports
  TO service_role;

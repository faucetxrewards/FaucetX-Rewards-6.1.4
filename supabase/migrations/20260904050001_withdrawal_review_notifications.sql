-- Tracks notification state independently from payout state so retries
-- cannot publish duplicate withdrawal reviews.
CREATE TABLE IF NOT EXISTS public.withdrawal_review_notifications (
  record_type text NOT NULL CHECK (record_type IN ('fcx', 'crypto')),
  withdrawal_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (record_type, withdrawal_id)
);

ALTER TABLE public.withdrawal_review_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.withdrawal_review_notifications FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.withdrawal_review_notifications TO service_role;

NOTIFY pgrst, 'reload schema';
-- Telegram Automatic Membership Verification
-- Adds support for automatic Telegram membership verification with bot access verification

-- Table to track Telegram bot access to chats/channels
CREATE TABLE IF NOT EXISTS public.telegram_chat_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL UNIQUE REFERENCES public.sponsored_tasks(id) ON DELETE CASCADE,
  chat_id text NOT NULL,
  chat_type text NOT NULL CHECK (chat_type IN ('private', 'group', 'supergroup', 'channel')),
  bot_has_access boolean NOT NULL DEFAULT false,
  access_verified_at timestamptz,
  access_error text,
  last_check_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_telegram_chat_access_task ON public.telegram_chat_access(task_id);
CREATE INDEX IF NOT EXISTS idx_telegram_chat_access_chat_id ON public.telegram_chat_access(chat_id);

ALTER TABLE public.telegram_chat_access ENABLE ROW LEVEL SECURITY;

-- Policy: Advertisers can see their own chat access
DROP POLICY IF EXISTS "telegram_chat_access_select_own_task" ON public.telegram_chat_access;
CREATE POLICY "telegram_chat_access_select_own_task" ON public.telegram_chat_access FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sponsored_tasks t
      WHERE t.id = task_id
        AND (t.advertiser_id = auth.uid() OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()))
    )
  );

-- Policy: Admins can see all chat access
DROP POLICY IF EXISTS "telegram_chat_access_select_admin" ON public.telegram_chat_access;
CREATE POLICY "telegram_chat_access_select_admin" ON public.telegram_chat_access FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));

-- Extended task_verification_attempts with Telegram-specific fields
-- (This table already exists, but we document expected Telegram fields here)
-- For Telegram verification: method='telegram_membership', submitted_data includes:
-- {
--   "telegram_user_id": <number>,
--   "telegram_chat_id": <string>,
--   "membership_status": "creator|administrator|member|restricted|left|kicked|unknown"
-- }

-- Add comments to document Telegram verification flow
COMMENT ON TABLE public.telegram_chat_access IS
  'Tracks Telegram bot access to chats/channels configured for automatic membership verification. '
  'Must verify bot has access before allowing automatic verification.';

COMMENT ON COLUMN public.telegram_chat_access.chat_id IS
  'Telegram chat ID (numeric with optional minus prefix) or channel username (@username). '
  'Used to configure getChatMember API calls.';

COMMENT ON COLUMN public.telegram_chat_access.bot_has_access IS
  'Whether the FaucetX verification bot can access this chat/channel. '
  'If false, automatic verification is not available for the task.';

COMMENT ON COLUMN public.telegram_chat_access.access_verified_at IS
  'Timestamp when bot access was last successfully verified via getChatMember API call.';

-- Create a view for verification status summary
CREATE OR REPLACE VIEW public.task_verification_status AS
SELECT
  s.id AS session_id,
  s.task_id,
  s.user_id,
  s.status,
  COUNT(CASE WHEN a.success = true THEN 1 END) AS successful_attempts,
  COUNT(CASE WHEN a.success = false THEN 1 END) AS failed_attempts,
  MAX(CASE WHEN a.success = true THEN a.created_at END) AS last_successful_at,
  MAX(CASE WHEN a.success = false THEN a.created_at END) AS last_failed_at,
  COALESCE(MAX(a.error_code) FILTER (WHERE a.success = false AND a.created_at > NOW() - INTERVAL '1 hour'), NULL) AS recent_error_code
FROM public.task_sessions s
LEFT JOIN public.task_verification_attempts a ON s.id = a.session_id
GROUP BY s.id, s.task_id, s.user_id, s.status;

COMMENT ON VIEW public.task_verification_status IS
  'Summary view of task verification attempts. Shows successful/failed attempt counts and most recent errors.';

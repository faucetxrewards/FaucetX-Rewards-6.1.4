-- ─── Survey Rewards ────────────────────────────────────────────────────────
-- Stores completed survey rewards from CPX Research (and future providers).

CREATE TABLE IF NOT EXISTS public.survey_rewards (
  id             uuid        DEFAULT gen_random_uuid() PRIMARY KEY,
  telegram_id    bigint      NOT NULL,
  provider       text        NOT NULL DEFAULT 'cpx_research',
  transaction_id text        NOT NULL,
  survey_id      text,
  usd_reward     numeric(10, 4) NOT NULL DEFAULT 0,
  fcx_reward     numeric(20, 4) NOT NULL DEFAULT 0,
  status         text        NOT NULL DEFAULT 'completed'
                             CHECK (status IN ('completed', 'reversed', 'pending')),
  completed_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),

  -- Prevent duplicate reward processing per provider
  UNIQUE (provider, transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_survey_rewards_telegram_id
  ON public.survey_rewards (telegram_id);

CREATE INDEX IF NOT EXISTS idx_survey_rewards_created_at
  ON public.survey_rewards (created_at DESC);

-- ─── Row-level security ─────────────────────────────────────────────────────
ALTER TABLE public.survey_rewards ENABLE ROW LEVEL SECURITY;

-- Users can read their own rewards
CREATE POLICY "Users can view own survey rewards"
  ON public.survey_rewards FOR SELECT
  USING (
    telegram_id = (
      SELECT telegram_id FROM public.profiles WHERE id = auth.uid()
    )
  );

-- Only service role can insert / update (postback edge function uses service key)
-- No INSERT / UPDATE policy → only service_role bypasses RLS

-- Weekly Leaderboard League
-- Scores are derived from the existing transactions ledger; financial balances are untouched.

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS weekly_leaderboard_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS weekly_leaderboard_reward_pool numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS weekly_leaderboard_first_reward numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS weekly_leaderboard_second_reward numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS weekly_leaderboard_third_reward numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS weekly_leaderboard_4_10_reward numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS weekly_leaderboard_participation_reward numeric(20,4) NOT NULL DEFAULT 0;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS ledger_status text NOT NULL DEFAULT 'confirmed',
  ADD COLUMN IF NOT EXISTS balance_type text NOT NULL DEFAULT 'earned',
  ADD COLUMN IF NOT EXISTS reversed_transaction_id uuid REFERENCES public.transactions(id);

ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_ledger_status_check,
  DROP CONSTRAINT IF EXISTS transactions_balance_type_check,
  DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_ledger_status_check CHECK (ledger_status IN ('pending', 'confirmed', 'reversed', 'rejected')),
  ADD CONSTRAINT transactions_balance_type_check CHECK (balance_type IN ('earned', 'promotional')),
  ADD CONSTRAINT transactions_type_check CHECK (type IN (
    'mining','ad','rewarded_popup','task','bonus','referral','withdrawal',
    'adjustment','deposit','penalty','leaderboard_reward'
  ));

-- Legacy reward types were written to the earning ledger and are earned by definition.
-- Bonus, transfer, deposit, withdrawal, penalty, and adjustment rows remain excluded.
UPDATE public.transactions
SET balance_type = CASE WHEN type = 'bonus' THEN 'promotional' ELSE 'earned' END
WHERE balance_type = 'earned';

CREATE INDEX IF NOT EXISTS transactions_weekly_leaderboard_idx
  ON public.transactions (created_at, user_id, type, ledger_status, balance_type)
  WHERE amount > 0;

CREATE TABLE IF NOT EXISTS public.weekly_leaderboard_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start date NOT NULL UNIQUE,
  week_end date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekly_leaderboard_period_dates CHECK (week_end = week_start + 6)
);

CREATE TABLE IF NOT EXISTS public.weekly_leaderboard_results (
  period_id uuid NOT NULL REFERENCES public.weekly_leaderboard_periods(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  rank integer NOT NULL CHECK (rank > 0),
  weekly_earned numeric(20,4) NOT NULL CHECK (weekly_earned >= 0),
  display_name text,
  username text,
  photo_url text,
  reward_amount numeric(20,4) NOT NULL DEFAULT 0 CHECK (reward_amount >= 0),
  reward_transaction_id uuid,
  rewarded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (period_id, user_id),
  UNIQUE (period_id, rank)
);

CREATE INDEX IF NOT EXISTS weekly_leaderboard_results_rank_idx
  ON public.weekly_leaderboard_results (period_id, rank);

ALTER TABLE public.weekly_leaderboard_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_leaderboard_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS weekly_leaderboard_periods_read ON public.weekly_leaderboard_periods;
CREATE POLICY weekly_leaderboard_periods_read ON public.weekly_leaderboard_periods
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS weekly_leaderboard_results_read ON public.weekly_leaderboard_results;
CREATE POLICY weekly_leaderboard_results_read ON public.weekly_leaderboard_results
  FOR SELECT TO anon, authenticated USING (true);

CREATE OR REPLACE FUNCTION public.weekly_leaderboard_week_start(p_at timestamptz DEFAULT now())
RETURNS date LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT (p_at AT TIME ZONE 'UTC')::date
    - (EXTRACT(ISODOW FROM (p_at AT TIME ZONE 'UTC'))::integer - 1)
$$;

CREATE OR REPLACE FUNCTION public.ensure_weekly_leaderboard_period(p_week_start date DEFAULT NULL)
RETURNS public.weekly_leaderboard_periods
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_start date := COALESCE(p_week_start, public.weekly_leaderboard_week_start(now()));
  v_period public.weekly_leaderboard_periods%ROWTYPE;
BEGIN
  INSERT INTO public.weekly_leaderboard_periods (week_start, week_end)
  VALUES (v_start, v_start + 6)
  ON CONFLICT (week_start) DO NOTHING;
  SELECT * INTO v_period FROM public.weekly_leaderboard_periods WHERE week_start = v_start;
  RETURN v_period;
END;
$$;

CREATE OR REPLACE FUNCTION public.weekly_leaderboard_scores(p_week_start date)
RETURNS TABLE (user_id uuid, weekly_earned numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH eligible AS (
    SELECT DISTINCT ON (t.user_id, t.type, COALESCE(t.reference_id::text, t.id::text))
      t.user_id, t.amount
    FROM public.transactions t
    WHERE t.created_at >= p_week_start::timestamptz
      AND t.created_at < (p_week_start + 7)::timestamptz
      AND t.amount > 0
      AND t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'referral')
      AND t.ledger_status = 'confirmed'
      AND t.balance_type = 'earned'
      AND COALESCE(t.metadata->>'balance_type', 'earned') = 'earned'
      AND COALESCE(t.metadata->>'reversed', 'false') <> 'true'
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions reversal
        WHERE reversal.reversed_transaction_id = t.id
           OR reversal.metadata->>'reversal_of' = t.id::text
      )
    ORDER BY t.user_id, t.type, COALESCE(t.reference_id::text, t.id::text), t.created_at, t.id
  )
  SELECT e.user_id, sum(e.amount)::numeric(20,4)
  FROM eligible e
  GROUP BY e.user_id;
$$;

CREATE OR REPLACE FUNCTION public.get_weekly_leaderboard()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_start date := public.weekly_leaderboard_week_start(now());
  v_period public.weekly_leaderboard_periods%ROWTYPE;
  v_user uuid := auth.uid();
  v_current numeric := 0;
  v_rank bigint;
  v_next numeric;
  v_rows jsonb;
BEGIN
  v_period := public.ensure_weekly_leaderboard_period(v_start);
  SELECT weekly_earned INTO v_current FROM public.weekly_leaderboard_scores(v_start) WHERE user_id = v_user;
  SELECT count(*) + 1 INTO v_rank
  FROM public.weekly_leaderboard_scores(v_start) s
  WHERE s.weekly_earned > COALESCE(v_current, 0);
  SELECT min(s.weekly_earned) INTO v_next
  FROM public.weekly_leaderboard_scores(v_start) s
  WHERE s.weekly_earned > COALESCE(v_current, 0);
  SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.rank), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT row_number() OVER (ORDER BY s.weekly_earned DESC, s.user_id) AS rank,
      s.user_id, p.username, COALESCE(NULLIF(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username, 'User') AS display_name,
      p.photo_url, s.weekly_earned
    FROM public.weekly_leaderboard_scores(v_start) s
    JOIN public.profiles p ON p.id = s.user_id
    WHERE NOT p.is_banned
    ORDER BY s.weekly_earned DESC, s.user_id
    LIMIT 10
  ) r;
  RETURN jsonb_build_object(
    'period_id', v_period.id, 'week_start', v_period.week_start, 'week_end', v_period.week_end,
    'top_users', v_rows, 'current_user_rank', v_rank,
    'current_user_weekly_earned', COALESCE(v_current, 0),
    'distance_to_next_rank', GREATEST(COALESCE(v_next, v_current, 0) - COALESCE(v_current, 0), 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_weekly_leaderboard_rewards(p_period_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_settings public.platform_settings%ROWTYPE;
  v_period public.weekly_leaderboard_periods%ROWTYPE;
  v_result public.weekly_leaderboard_results%ROWTYPE;
  v_reward numeric(20,4);
  v_paid numeric(20,4) := 0;
  v_balance numeric(20,4);
  v_transaction_id uuid;
BEGIN
  SELECT * INTO v_period FROM public.weekly_leaderboard_periods WHERE id = p_period_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Period not found'); END IF;
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  FOR v_result IN SELECT * FROM public.weekly_leaderboard_results WHERE period_id = p_period_id AND reward_transaction_id IS NULL ORDER BY rank FOR UPDATE LOOP
    v_reward := CASE
      WHEN v_result.rank = 1 THEN v_settings.weekly_leaderboard_first_reward
      WHEN v_result.rank = 2 THEN v_settings.weekly_leaderboard_second_reward
      WHEN v_result.rank = 3 THEN v_settings.weekly_leaderboard_third_reward
      WHEN v_result.rank BETWEEN 4 AND 10 THEN v_settings.weekly_leaderboard_4_10_reward
      ELSE 0
    END + COALESCE(v_settings.weekly_leaderboard_participation_reward, 0);
    v_reward := GREATEST(0, LEAST(v_reward, COALESCE(v_settings.weekly_leaderboard_reward_pool, 0) - v_paid));
    IF v_reward <= 0 THEN CONTINUE; END IF;
    SELECT promotional_balance INTO v_balance FROM public.profiles WHERE id = v_result.user_id FOR UPDATE;
    UPDATE public.profiles SET promotional_balance = COALESCE(v_balance, 0) + v_reward, updated_at = now() WHERE id = v_result.user_id;
    INSERT INTO public.transactions (user_id, type, amount, balance_after, description, reference_id, metadata, ledger_status, balance_type)
    VALUES (v_result.user_id, 'leaderboard_reward', v_reward, COALESCE(v_balance, 0) + v_reward,
      'Weekly leaderboard reward', v_period.id,
      jsonb_build_object('period_id', p_period_id, 'rank', v_result.rank, 'balance_type', 'promotional'), 'confirmed', 'promotional')
    RETURNING id INTO v_transaction_id;
    UPDATE public.weekly_leaderboard_results
    SET reward_amount = v_reward, reward_transaction_id = v_transaction_id, rewarded_at = now()
    WHERE period_id = p_period_id AND user_id = v_result.user_id;
    v_paid := v_paid + v_reward;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'period_id', p_period_id, 'paid', v_paid);
END;
$$;

CREATE OR REPLACE FUNCTION public.rollover_weekly_leaderboard()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_start date := public.weekly_leaderboard_week_start(now());
  v_previous public.weekly_leaderboard_periods%ROWTYPE;
  v_current public.weekly_leaderboard_periods%ROWTYPE;
BEGIN
  v_previous := public.ensure_weekly_leaderboard_period(v_start - 7);
  INSERT INTO public.weekly_leaderboard_results (period_id, user_id, rank, weekly_earned, display_name, username, photo_url)
  SELECT v_previous.id, s.user_id, row_number() OVER (ORDER BY s.weekly_earned DESC, s.user_id), s.weekly_earned,
    COALESCE(NULLIF(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username, 'User'), p.username, p.photo_url
  FROM public.weekly_leaderboard_scores(v_start - 7) s
  JOIN public.profiles p ON p.id = s.user_id
  WHERE NOT p.is_banned
  ON CONFLICT (period_id, user_id) DO NOTHING;
  UPDATE public.weekly_leaderboard_periods SET status = 'closed', closed_at = COALESCE(closed_at, now()) WHERE id = v_previous.id;
  PERFORM public.settle_weekly_leaderboard_rewards(v_previous.id);
  v_current := public.ensure_weekly_leaderboard_period(v_start);
  RETURN jsonb_build_object('closed_period_id', v_previous.id, 'current_period_id', v_current.id);
END;
$$;

REVOKE ALL ON FUNCTION public.weekly_leaderboard_week_start(timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ensure_weekly_leaderboard_period(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.weekly_leaderboard_scores(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.settle_weekly_leaderboard_rewards(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rollover_weekly_leaderboard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_weekly_leaderboard() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rollover_weekly_leaderboard() TO service_role;

SELECT public.ensure_weekly_leaderboard_period();

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.schedule('weekly-leaderboard-rollover', '5 0 * * 1', $cron$SELECT public.rollover_weekly_leaderboard();$cron$);
EXCEPTION WHEN duplicate_object THEN
  NULL;
END;
$$;

DROP VIEW IF EXISTS public.public_settings_view;
CREATE VIEW public.public_settings_view AS
SELECT exchange_rate_fcx_usd, mining_duration_hours, base_mining_reward, ad_boost_multiplier,
  daily_bonus_base, daily_bonus_max, referral_reward_referrer, referral_reward_referred,
  min_withdrawal_fcx, withdrawal_fee_percent, max_mining_level, adsgram_enabled, monetag_enabled,
  adsgram_block_id, monetag_zone_id, monetag_sdk_url, max_ads_per_session, nowpayments_enabled,
  min_deposit_usd, platform_fee_percent, maintenance_mode, advertising_enabled, signup_bonus,
  referral_enabled, referral_reward_type, referral_reward_amount, referral_qualification_requirement,
  referral_max_reward, referral_multi_level_enabled, referral_level_2_reward,
  rewarded_popup_enabled, rewarded_popup_global_cooldown_seconds, rewarded_popup_individual_cooldown_seconds,
  rewarded_popup_default_reward, rewarded_popup_max_ads, weekly_leaderboard_enabled
FROM public.platform_settings WHERE id = 1;
ALTER VIEW public.public_settings_view OWNER TO postgres;
GRANT SELECT ON public.public_settings_view TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

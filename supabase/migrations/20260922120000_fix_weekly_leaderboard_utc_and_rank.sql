-- Keep the live weekly leaderboard calculation server-authoritative and
-- explicit about UTC boundaries. This migration only replaces functions.

CREATE OR REPLACE FUNCTION public.weekly_leaderboard_scores(p_week_start date)
RETURNS TABLE (user_id uuid, weekly_earned numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH eligible AS (
    SELECT DISTINCT ON (t.user_id, t.type, COALESCE(t.reference_id::text, t.id::text))
      t.user_id, t.amount
    FROM public.transactions t
    JOIN public.profiles p ON p.id = t.user_id AND NOT p.is_banned
    WHERE t.created_at >= (p_week_start::timestamp AT TIME ZONE 'UTC')
      AND t.created_at < ((p_week_start + 7)::timestamp AT TIME ZONE 'UTC')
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
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_start date := public.weekly_leaderboard_week_start(now());
  v_period public.weekly_leaderboard_periods%ROWTYPE;
  v_user uuid := auth.uid();
  v_current numeric;
  v_rank bigint;
  v_next numeric;
  v_rows jsonb;
BEGIN
  v_period := public.ensure_weekly_leaderboard_period(v_start);
  SELECT weekly_earned INTO v_current
  FROM public.weekly_leaderboard_scores(v_start)
  WHERE user_id = v_user;

  IF v_current IS NOT NULL THEN
    SELECT count(*) + 1 INTO v_rank
    FROM public.weekly_leaderboard_scores(v_start) s
    WHERE s.weekly_earned > v_current;
    SELECT min(s.weekly_earned) INTO v_next
    FROM public.weekly_leaderboard_scores(v_start) s
    WHERE s.weekly_earned > v_current;
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.rank), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT row_number() OVER (ORDER BY s.weekly_earned DESC, s.user_id) AS rank,
      s.user_id, p.username,
      COALESCE(NULLIF(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username, 'User') AS display_name,
      p.photo_url, s.weekly_earned
    FROM public.weekly_leaderboard_scores(v_start) s
    JOIN public.profiles p ON p.id = s.user_id
    ORDER BY s.weekly_earned DESC, s.user_id
    LIMIT 10
  ) r;

  RETURN jsonb_build_object(
    'period_id', v_period.id,
    'week_start', v_period.week_start,
    'week_end', v_period.week_end,
    'top_users', v_rows,
    'current_user_rank', v_rank,
    'current_user_weekly_earned', COALESCE(v_current, 0),
    'distance_to_next_rank', GREATEST(COALESCE(v_next, v_current, 0) - COALESCE(v_current, 0), 0)
  );
EXCEPTION WHEN OTHERS THEN
  RAISE LOG 'weekly leaderboard query failed: SQLSTATE %, error %', SQLSTATE, SQLERRM;
  RAISE;
END;
$$;

NOTIFY pgrst, 'reload schema';
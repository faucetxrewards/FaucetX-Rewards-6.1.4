CREATE INDEX IF NOT EXISTS idx_transactions_reversed_transaction_id
  ON public.transactions (reversed_transaction_id)
  WHERE reversed_transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_metadata_reversal_of
  ON public.transactions ((metadata->>'reversal_of'))
  WHERE metadata->>'reversal_of' IS NOT NULL;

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
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.transactions reversal
        WHERE reversal.metadata->>'reversal_of' = t.id::text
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

  WITH scores AS MATERIALIZED (
    SELECT * FROM public.weekly_leaderboard_scores(v_start)
  ),
  current_score AS MATERIALIZED (
    SELECT weekly_earned FROM scores WHERE user_id = v_user
  ),
  ranked AS MATERIALIZED (
    SELECT row_number() OVER (ORDER BY s.weekly_earned DESC, s.user_id) AS rank,
      s.user_id, p.username,
      COALESCE(NULLIF(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.username, 'User') AS display_name,
      p.photo_url, s.weekly_earned
    FROM scores s
    JOIN public.profiles p ON p.id = s.user_id
  )
  SELECT
    (SELECT weekly_earned FROM current_score),
    (SELECT CASE
      WHEN cs.weekly_earned IS NULL THEN NULL::bigint
      ELSE (SELECT count(*) + 1 FROM scores s WHERE s.weekly_earned > cs.weekly_earned)
    END FROM current_score cs),
    (SELECT min(s.weekly_earned) FROM scores s WHERE s.weekly_earned > (SELECT weekly_earned FROM current_score)),
    (SELECT COALESCE(jsonb_agg(row_to_json(top_users) ORDER BY top_users.rank), '[]'::jsonb)
      FROM (SELECT * FROM ranked ORDER BY rank LIMIT 10) top_users)
  INTO v_current, v_rank, v_next, v_rows;

  RETURN jsonb_build_object(
    'period_id', v_period.id,
    'week_start', v_period.week_start,
    'week_end', v_period.week_end,
    'top_users', COALESCE(v_rows, '[]'::jsonb),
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
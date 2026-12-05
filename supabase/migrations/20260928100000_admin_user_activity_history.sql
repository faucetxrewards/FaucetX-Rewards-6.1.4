CREATE INDEX IF NOT EXISTS idx_transactions_user_created_id_desc
  ON public.transactions (user_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION public.get_admin_user_activity(
  p_admin_id uuid,
  p_user_id uuid,
  p_page integer DEFAULT 1,
  p_limit integer DEFAULT 50,
  p_activity_type text DEFAULT 'all',
  p_balance_type text DEFAULT 'all',
  p_status text DEFAULT 'all',
  p_since timestamptz DEFAULT NULL,
  p_until timestamptz DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_amount_sort text DEFAULT 'newest'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_page integer := greatest(coalesce(p_page, 1), 1);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 50);
  v_activity text := lower(coalesce(p_activity_type, 'all'));
  v_balance text := lower(coalesce(p_balance_type, 'all'));
  v_status text := lower(coalesce(p_status, 'all'));
  v_amount_sort text := lower(coalesce(p_amount_sort, 'newest'));
  v_search text := left(trim(coalesce(p_search, '')), 100);
  v_total bigint;
  v_rows jsonb;
  v_summary jsonb;
BEGIN
  SELECT role INTO v_role
  FROM public.admin_users
  WHERE user_id = p_admin_id;

  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'moderator', 'finance') THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_balance NOT IN ('all', 'earned', 'promotional') THEN
    RAISE EXCEPTION 'Invalid balance filter' USING ERRCODE = '22023';
  END IF;
  IF v_activity NOT IN ('all', 'earnings', 'mining', 'ads', 'tasks', 'surveys', 'offerwalls', 'shortlinks', 'daily_rewards', 'streaks', 'referrals', 'faucetx_pay', 'leaderboard', 'withdrawals') THEN
    RAISE EXCEPTION 'Invalid activity filter' USING ERRCODE = '22023';
  END IF;
  IF v_status NOT IN ('all', 'completed', 'pending', 'failed', 'rejected', 'reversed', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid status filter' USING ERRCODE = '22023';
  END IF;
  IF v_amount_sort NOT IN ('newest', 'highest', 'lowest') THEN
    RAISE EXCEPTION 'Invalid amount sort' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.transactions t
  WHERE t.user_id = p_user_id
    AND (v_balance = 'all' OR t.balance_type = v_balance)
    AND (p_since IS NULL OR t.created_at >= p_since)
    AND (p_until IS NULL OR t.created_at < p_until)
    AND (
      v_activity = 'all'
      OR (v_activity = 'earnings' AND (t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'bonus', 'referral', 'leaderboard_reward') OR t.reversed_transaction_id IS NOT NULL OR t.metadata->>'reversal_of' IS NOT NULL))
      OR (v_activity = 'mining' AND t.type = 'mining')
      OR (v_activity = 'ads' AND t.type IN ('ad', 'rewarded_popup'))
      OR (v_activity = 'tasks' AND t.type = 'task' AND lower(coalesce(t.metadata->>'provider', '')) NOT LIKE '%cpx%')
      OR (v_activity = 'surveys' AND t.type = 'task' AND lower(coalesce(t.metadata->>'provider', '')) LIKE '%cpx%')
      OR (v_activity = 'offerwalls' AND lower(coalesce(t.metadata->>'provider', '')) LIKE '%offer%')
      OR (v_activity = 'shortlinks' AND lower(coalesce(t.metadata->>'provider', '')) LIKE '%short%')
      OR (v_activity IN ('daily_rewards', 'streaks') AND t.type = 'bonus')
      OR (v_activity = 'referrals' AND t.type = 'referral')
      OR (v_activity = 'leaderboard' AND t.type = 'leaderboard_reward')
      OR (v_activity = 'withdrawals' AND t.type = 'withdrawal')
    )
    AND (
      v_status = 'all'
      OR (v_status = 'completed' AND t.ledger_status = 'confirmed')
      OR (v_status = 'pending' AND t.ledger_status = 'pending')
      OR (v_status IN ('failed', 'rejected') AND t.ledger_status = 'rejected')
      OR (v_status = 'reversed' AND (t.ledger_status = 'reversed' OR EXISTS (
        SELECT 1 FROM public.transactions r
        WHERE r.reversed_transaction_id = t.id OR r.metadata->>'reversal_of' = t.id::text
      )))
      OR (v_status = 'cancelled' AND lower(coalesce(t.metadata->>'status', '')) = 'cancelled')
    )
    AND (
      v_search = ''
      OR position(lower(v_search) IN lower(coalesce(t.description, ''))) > 0
      OR position(lower(v_search) IN t.id::text) > 0
      OR position(lower(v_search) IN coalesce(t.reference_id::text, '')) > 0
      OR position(lower(v_search) IN lower(coalesce(t.metadata::text, ''))) > 0
    );

  SELECT coalesce(jsonb_agg(page_row ORDER BY
    CASE WHEN v_amount_sort = 'highest' THEN amount END DESC,
    CASE WHEN v_amount_sort = 'lowest' THEN amount END ASC,
    created_at DESC, id DESC
  ), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      safe_tx || jsonb_build_object(
        'reversals', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id', r.id,
            'amount', r.amount,
            'description', r.description,
            'ledger_status', r.ledger_status,
            'created_at', r.created_at,
            'reference_id', r.reference_id
          ) ORDER BY r.created_at ASC)
          FROM public.transactions r
          WHERE r.reversed_transaction_id = t.id OR r.metadata->>'reversal_of' = t.id::text
        ), '[]'::jsonb),
        'related_original', CASE WHEN t.reversed_transaction_id IS NOT NULL OR t.metadata->>'reversal_of' IS NOT NULL THEN (
          SELECT jsonb_build_object('id', original.id, 'amount', original.amount, 'description', original.description, 'ledger_status', original.ledger_status, 'created_at', original.created_at, 'reference_id', original.reference_id)
          FROM public.transactions original
          WHERE original.id = coalesce(t.reversed_transaction_id, nullif(t.metadata->>'reversal_of', '')::uuid)
          LIMIT 1
        ) ELSE NULL END
      ) AS page_row,
      t.created_at,
      t.id,
      t.amount
    FROM (
      SELECT
        tx.*,
        (to_jsonb(tx) - 'metadata') || jsonb_build_object(
          'metadata', coalesce(tx.metadata, '{}'::jsonb) - ARRAY[
            'token', 'secret', 'api_key', 'authorization', 'password',
            'adsgram_token', 'monetag_token', 'proof_url', 'init_data',
            'access_token', 'refresh_token', 'webhook_secret'
          ]::text[]
        ) AS safe_tx
      FROM public.transactions tx
      WHERE tx.user_id = p_user_id
        AND (v_balance = 'all' OR tx.balance_type = v_balance)
        AND (p_since IS NULL OR tx.created_at >= p_since)
        AND (p_until IS NULL OR tx.created_at < p_until)
        AND (
          v_activity = 'all'
          OR (v_activity = 'earnings' AND (tx.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'bonus', 'referral', 'leaderboard_reward') OR tx.reversed_transaction_id IS NOT NULL OR tx.metadata->>'reversal_of' IS NOT NULL))
          OR (v_activity = 'mining' AND tx.type = 'mining')
          OR (v_activity = 'ads' AND tx.type IN ('ad', 'rewarded_popup'))
          OR (v_activity = 'tasks' AND tx.type = 'task' AND lower(coalesce(tx.metadata->>'provider', '')) NOT LIKE '%cpx%')
          OR (v_activity = 'surveys' AND tx.type = 'task' AND lower(coalesce(tx.metadata->>'provider', '')) LIKE '%cpx%')
          OR (v_activity = 'offerwalls' AND lower(coalesce(tx.metadata->>'provider', '')) LIKE '%offer%')
          OR (v_activity = 'shortlinks' AND lower(coalesce(tx.metadata->>'provider', '')) LIKE '%short%')
          OR (v_activity IN ('daily_rewards', 'streaks') AND tx.type = 'bonus')
          OR (v_activity = 'referrals' AND tx.type = 'referral')
          OR (v_activity = 'leaderboard' AND tx.type = 'leaderboard_reward')
          OR (v_activity = 'withdrawals' AND tx.type = 'withdrawal')
        )
        AND (
          v_status = 'all'
          OR (v_status = 'completed' AND tx.ledger_status = 'confirmed')
          OR (v_status = 'pending' AND tx.ledger_status = 'pending')
          OR (v_status IN ('failed', 'rejected') AND tx.ledger_status = 'rejected')
          OR (v_status = 'reversed' AND (tx.ledger_status = 'reversed' OR EXISTS (
            SELECT 1 FROM public.transactions r
            WHERE r.reversed_transaction_id = tx.id OR r.metadata->>'reversal_of' = tx.id::text
          )))
          OR (v_status = 'cancelled' AND lower(coalesce(tx.metadata->>'status', '')) = 'cancelled')
        )
        AND (
          v_search = ''
          OR position(lower(v_search) IN lower(coalesce(tx.description, ''))) > 0
          OR position(lower(v_search) IN tx.id::text) > 0
          OR position(lower(v_search) IN coalesce(tx.reference_id::text, '')) > 0
          OR position(lower(v_search) IN lower(coalesce(tx.metadata::text, ''))) > 0
        )
      ORDER BY
        CASE WHEN v_amount_sort = 'highest' THEN tx.amount END DESC,
        CASE WHEN v_amount_sort = 'lowest' THEN tx.amount END ASC,
        tx.created_at DESC,
        tx.id DESC
      LIMIT v_limit OFFSET (v_page - 1) * v_limit
    ) t
    CROSS JOIN LATERAL (SELECT t.safe_tx) sanitized
  ) rows_page;

  SELECT jsonb_build_object(
    'earned_balance', coalesce(p.earned_balance, 0),
    'promotional_balance', coalesce(p.promotional_balance, 0),
    'total_balance', coalesce(p.wallet_balance, 0),
    'lifetime_earned', coalesce((
      SELECT sum(t.amount)
      FROM public.transactions t
      WHERE t.user_id = p_user_id
        AND t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'referral', 'bonus', 'leaderboard_reward')
        AND t.amount > 0
        AND t.balance_type = 'earned'
        AND t.ledger_status = 'confirmed'
        AND coalesce(t.metadata->>'balance_type', 'earned') = 'earned'
        AND NOT EXISTS (
          SELECT 1 FROM public.transactions r
          WHERE r.reversed_transaction_id = t.id OR r.metadata->>'reversal_of' = t.id::text
        )
    ), 0),
    'this_week', coalesce((
      SELECT sum(t.amount) FROM public.transactions t
      WHERE t.user_id = p_user_id AND t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'referral', 'bonus', 'leaderboard_reward')
        AND t.amount > 0 AND t.balance_type = 'earned' AND t.ledger_status = 'confirmed'
        AND t.created_at >= (date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM public.transactions r WHERE r.reversed_transaction_id = t.id OR r.metadata->>'reversal_of' = t.id::text)
    ), 0),
    'this_month', coalesce((
      SELECT sum(t.amount) FROM public.transactions t
      WHERE t.user_id = p_user_id AND t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'referral', 'bonus', 'leaderboard_reward')
        AND t.amount > 0 AND t.balance_type = 'earned' AND t.ledger_status = 'confirmed'
        AND t.created_at >= (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM public.transactions r WHERE r.reversed_transaction_id = t.id OR r.metadata->>'reversal_of' = t.id::text)
    ), 0),
    'today', coalesce((
      SELECT sum(t.amount) FROM public.transactions t
      WHERE t.user_id = p_user_id AND t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'referral', 'bonus', 'leaderboard_reward')
        AND t.amount > 0 AND t.balance_type = 'earned' AND t.ledger_status = 'confirmed'
        AND t.created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM public.transactions r WHERE r.reversed_transaction_id = t.id OR r.metadata->>'reversal_of' = t.id::text)
    ), 0),
    'last_earning_at', (SELECT max(t.created_at) FROM public.transactions t WHERE t.user_id = p_user_id AND t.amount > 0 AND t.balance_type = 'earned' AND t.ledger_status = 'confirmed' AND t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'referral', 'bonus', 'leaderboard_reward')),
    'lifetime_withdrawn_fcx', coalesce((SELECT sum(w.amount_fcx) FROM public.withdrawal_requests w WHERE w.user_id = p_user_id AND w.status IN ('paid', 'approved')), 0),
    'lifetime_received', coalesce((SELECT sum(x.amount) FROM public.fcx_transactions x WHERE x.user_id = p_user_id AND x.type = 'transfer_in' AND x.status = 'completed' AND x.amount > 0), 0),
    'lifetime_sent', coalesce((SELECT -sum(x.amount) FROM public.fcx_transactions x WHERE x.user_id = p_user_id AND x.type = 'transfer_out' AND x.status = 'completed' AND x.amount < 0), 0),
    'last_withdrawal_at', greatest(
      (SELECT max(w.created_at) FROM public.withdrawal_requests w WHERE w.user_id = p_user_id),
      (SELECT max(w.created_at) FROM public.crypto_withdrawal_requests w WHERE w.user_id = p_user_id)
    ),
    'referrals', jsonb_build_object(
      'active', (SELECT count(*) FROM public.referral_relationships r WHERE r.referrer_user_id = p_user_id AND r.status = 'ACTIVE'),
      'pending', (SELECT count(*) FROM public.referral_relationships r WHERE r.referrer_user_id = p_user_id AND r.status = 'PENDING'),
      'revoked', (SELECT count(*) FROM public.referral_relationships r WHERE r.referrer_user_id = p_user_id AND r.status = 'REVOKED')
    ),
    'activity_counts', jsonb_build_object(
      'transactions', (SELECT count(*) FROM public.transactions t WHERE t.user_id = p_user_id),
      'mining_sessions', (SELECT count(*) FROM public.mining_sessions m WHERE m.user_id = p_user_id),
      'ads', (SELECT count(*) FROM public.ad_views a WHERE a.user_id = p_user_id),
      'tasks', (SELECT count(*) FROM public.task_completions c WHERE c.user_id = p_user_id),
      'surveys', (SELECT count(*) FROM public.transactions t WHERE t.user_id = p_user_id AND t.type = 'task' AND lower(coalesce(t.metadata->>'provider', '')) LIKE '%cpx%'),
      'daily_rewards', (SELECT count(*) FROM public.daily_bonuses b WHERE b.user_id = p_user_id),
      'referrals', (SELECT count(*) FROM public.referral_relationships r WHERE r.referrer_user_id = p_user_id),
      'withdrawals', (SELECT count(*) FROM public.withdrawal_requests w WHERE w.user_id = p_user_id) + (SELECT count(*) FROM public.crypto_withdrawal_requests w WHERE w.user_id = p_user_id),
      'account_activity', (SELECT count(*) FROM public.account_risk_contexts c WHERE c.user_id = p_user_id),
      'leaderboard', (SELECT count(*) FROM public.transactions t WHERE t.user_id = p_user_id AND t.type = 'leaderboard_reward'),
      'streaks', (SELECT count(*) FROM public.daily_bonuses b WHERE b.user_id = p_user_id),
      'faucetx_pay', (SELECT count(*) FROM public.fcx_transactions x WHERE x.user_id = p_user_id AND x.type IN ('transfer_in', 'transfer_out'))
    ),
    'source_breakdown', coalesce((
      SELECT jsonb_object_agg(source, jsonb_build_object('events', event_count, 'earned', amount))
      FROM (
        SELECT CASE
          WHEN t.type = 'mining' THEN 'mining'
          WHEN t.type IN ('ad', 'rewarded_popup') THEN 'ads'
          WHEN t.type = 'task' AND lower(coalesce(t.metadata->>'provider', '')) LIKE '%cpx%' THEN 'surveys'
          WHEN t.type = 'task' AND lower(coalesce(t.metadata->>'provider', '')) LIKE '%offer%' THEN 'offerwalls'
          WHEN t.type = 'task' AND lower(coalesce(t.metadata->>'provider', '')) LIKE '%short%' THEN 'shortlinks'
          WHEN t.type = 'task' THEN 'tasks'
          WHEN t.type = 'bonus' THEN 'daily_rewards'
          WHEN t.type = 'referral' THEN 'referrals'
          WHEN t.type = 'leaderboard_reward' THEN 'leaderboard'
          ELSE 'other'
        END AS source,
        count(*) AS event_count,
        sum(t.amount) AS amount
        FROM public.transactions t
        WHERE t.user_id = p_user_id
          AND t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'referral', 'bonus', 'leaderboard_reward')
          AND t.amount > 0 AND t.ledger_status = 'confirmed'
          AND coalesce(t.metadata->>'reversed', 'false') <> 'true'
          AND NOT EXISTS (SELECT 1 FROM public.transactions r WHERE r.reversed_transaction_id = t.id OR r.metadata->>'reversal_of' = t.id::text)
        GROUP BY source
      ) breakdown
    ), '{}'::jsonb),
    'last_active_at', p.last_active_at,
    'last_activity_at', greatest(
      (SELECT max(t.created_at) FROM public.transactions t WHERE t.user_id = p_user_id),
      (SELECT max(x.created_at) FROM public.fcx_transactions x WHERE x.user_id = p_user_id),
      (SELECT max(c.created_at) FROM public.account_risk_contexts c WHERE c.user_id = p_user_id)
    ),
    'last_login_at', (SELECT max(c.created_at) FROM public.account_risk_contexts c WHERE c.user_id = p_user_id AND c.event_type = 'auth'),
    'created_at', p.created_at
  ) INTO v_summary
  FROM public.profiles p
  WHERE p.id = p_user_id;

  RETURN jsonb_build_object(
    'page', v_page,
    'limit', v_limit,
    'total', v_total,
    'pages', ceil(v_total::numeric / v_limit)::integer,
    'rows', v_rows,
    'summary', v_summary
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_user_activity(uuid, uuid, integer, integer, text, text, text, timestamptz, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_user_activity(uuid, uuid, integer, integer, text, text, text, timestamptz, timestamptz, text, text) TO service_role;
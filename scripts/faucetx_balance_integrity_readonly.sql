-- READ-ONLY balance reconciliation. Run in the production SQL editor with
-- a read-only role. This query does not modify financial data.
WITH transaction_rollup AS (
  SELECT
    t.user_id,
    count(t.id)::bigint AS transaction_count,
    count(t.id) FILTER (
      WHERE t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'bonus', 'referral', 'leaderboard_reward')
         OR t.reversed_transaction_id IS NOT NULL
         OR t.metadata->>'reversal_of' IS NOT NULL
    )::bigint AS earning_record_count,
    count(t.id) FILTER (
      WHERE t.type IN ('mining', 'ad', 'rewarded_popup', 'task', 'bonus', 'referral', 'leaderboard_reward')
         OR t.reversed_transaction_id IS NOT NULL
         OR t.metadata->>'reversal_of' IS NOT NULL
    )::bigint AS earning_history_visible_count,
    coalesce(sum(t.amount) FILTER (
      WHERE t.ledger_status = 'confirmed'
        AND CASE
          WHEN t.type IN ('bonus', 'referral')
            AND coalesce(t.metadata->>'source', '') <> 'signup' THEN 'promotional'
          ELSE coalesce(nullif(t.metadata->>'balance_type', ''), t.balance_type)
        END = 'earned'
    ), 0) AS ledger_earned_total,
    coalesce(sum(t.amount) FILTER (
      WHERE t.ledger_status = 'confirmed'
        AND CASE
          WHEN t.type IN ('bonus', 'referral')
            AND coalesce(t.metadata->>'source', '') <> 'signup' THEN 'promotional'
          ELSE coalesce(nullif(t.metadata->>'balance_type', ''), t.balance_type)
        END = 'promotional'
    ), 0) AS ledger_promotional_total,
    coalesce(sum(t.amount) FILTER (WHERE t.ledger_status = 'confirmed'), 0) AS transaction_ledger_net,
    coalesce(sum(-t.amount) FILTER (
      WHERE t.ledger_status = 'confirmed' AND t.type = 'withdrawal' AND t.amount < 0
    ), 0) AS withdrawn_total,
    coalesce(sum(t.amount) FILTER (
      WHERE t.ledger_status = 'confirmed'
        AND (t.type IN ('adjustment', 'penalty')
          OR t.reversed_transaction_id IS NOT NULL
          OR t.metadata->>'reversal_of' IS NOT NULL)
    ), 0) AS reversal_adjustment_net
  FROM public.transactions AS t
  GROUP BY t.user_id
),
pay_rollup AS (
  SELECT
    x.user_id,
    count(*)::bigint AS pay_transaction_count,
    coalesce(sum(x.amount) FILTER (WHERE x.status = 'completed'), 0) AS pay_ledger_net
  FROM public.fcx_transactions AS x
  GROUP BY x.user_id
),
withdrawal_rollup AS (
  SELECT
    w.user_id,
    count(*)::bigint AS withdrawal_request_count,
    coalesce(sum(w.amount_fcx) FILTER (WHERE w.status IN ('paid', 'approved')), 0) AS approved_withdrawal_requests_total
  FROM public.withdrawal_requests AS w
  GROUP BY w.user_id
),
reconciliation AS (
  SELECT
    p.id AS user_id,
    p.telegram_id,
    coalesce(p.earned_balance, 0) AS earned_balance,
    coalesce(p.promotional_balance, 0) AS promotional_balance,
    coalesce(p.wallet_balance, 0) AS total_balance,
    coalesce(t.ledger_earned_total, 0) AS ledger_earned_total,
    coalesce(t.ledger_promotional_total, 0) AS ledger_promotional_total,
    coalesce(t.withdrawn_total, 0) AS withdrawn_total,
    coalesce(t.reversal_adjustment_net, 0) AS reversal_adjustment_net,
    coalesce(t.earning_record_count, 0) AS earning_record_count,
    coalesce(t.earning_history_visible_count, 0) AS earning_history_visible_count,
    coalesce(t.transaction_count, 0) + coalesce(x.pay_transaction_count, 0) AS transaction_count,
    coalesce(w.withdrawal_request_count, 0) AS withdrawal_request_count,
    coalesce(w.approved_withdrawal_requests_total, 0) AS approved_withdrawal_requests_total,
    coalesce(x.pay_ledger_net, 0) AS pay_ledger_net,
    coalesce(t.transaction_ledger_net, 0) + coalesce(x.pay_ledger_net, 0) AS ledger_supported_total
  FROM public.profiles AS p
  LEFT JOIN transaction_rollup AS t ON t.user_id = p.id
  LEFT JOIN pay_rollup AS x ON x.user_id = p.id
  LEFT JOIN withdrawal_rollup AS w ON w.user_id = p.id
)
SELECT
  r.user_id,
  r.telegram_id,
  r.earned_balance,
  r.promotional_balance,
  r.total_balance,
  r.ledger_earned_total,
  r.ledger_promotional_total,
  r.withdrawn_total,
  r.reversal_adjustment_net,
  r.earning_record_count,
  r.earning_history_visible_count,
  r.transaction_count,
  r.withdrawal_request_count,
  r.approved_withdrawal_requests_total,
  r.pay_ledger_net,
  r.ledger_supported_total,
  r.total_balance - r.ledger_supported_total AS difference
FROM reconciliation AS r
WHERE r.total_balance - r.ledger_supported_total > greatest(100::numeric, r.total_balance * 0.05)
   OR (
     r.total_balance >= 100000
     AND r.earning_record_count = 0
     AND r.ledger_supported_total < r.total_balance - 100
   )
ORDER BY difference DESC, r.total_balance DESC;
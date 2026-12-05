CREATE TABLE private.telegram_campaign_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.telegram_channel_campaigns(task_id) ON DELETE RESTRICT,
  advertiser_id uuid NOT NULL REFERENCES public.advertisers(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN (
    'budget_exhausted', 'daily_limit', 'campaign_deleted'
  )),
  event_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'processing', 'delivered', 'dead_letter'
  )),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  delivered_at timestamptz,
  last_error text,
  error_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX telegram_campaign_notification_outbox_ready_idx
  ON private.telegram_campaign_notification_outbox(status, next_attempt_at, created_at)
  WHERE status IN ('pending', 'processing');
ALTER TABLE private.telegram_campaign_notification_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.telegram_campaign_notification_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON private.telegram_campaign_notification_outbox TO service_role;

CREATE OR REPLACE FUNCTION private.enqueue_telegram_campaign_notification(
  p_task_id uuid,
  p_event_type text,
  p_event_key text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_advertiser_id uuid;
BEGIN
  IF p_event_type NOT IN ('budget_exhausted', 'daily_limit', 'campaign_deleted')
     OR p_event_key IS NULL OR length(p_event_key) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Campaign notification event is invalid';
  END IF;
  SELECT advertiser_id INTO v_advertiser_id
  FROM public.telegram_channel_campaigns
  WHERE task_id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campaign notification owner is unavailable'; END IF;
  INSERT INTO private.telegram_campaign_notification_outbox(
    task_id, advertiser_id, event_type, event_key, payload
  ) VALUES (
    p_task_id, v_advertiser_id, p_event_type, p_event_key,
    COALESCE(p_payload, '{}'::jsonb)
  )
  ON CONFLICT (event_key) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION private.enqueue_telegram_campaign_state_notification()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_event_type text;
  v_refund_usd numeric(20,8);
  v_event_key text;
BEGIN
  IF NEW.pause_reason IS DISTINCT FROM OLD.pause_reason
     AND NEW.pause_reason IN ('budget_exhausted', 'daily_limit') THEN
    v_event_type := NEW.pause_reason;
    v_event_key := format(
      'campaign:%s:%s:%s', NEW.task_id, v_event_type, txid_current()
    );
    PERFORM private.enqueue_telegram_campaign_notification(
      NEW.task_id, v_event_type, v_event_key,
      jsonb_build_object(
        'remaining_budget_usd',
        GREATEST(0, NEW.reserved_budget_usd - NEW.spent_usd - NEW.released_usd),
        'daily_budget_usd', NEW.daily_budget_usd
      )
    );
  END IF;

  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    SELECT COALESCE(sum(amount_usd), 0) INTO v_refund_usd
    FROM public.telegram_channel_campaign_ledger
    WHERE task_id = NEW.task_id AND entry_type = 'refund';
    v_event_key := format('campaign:%s:campaign_deleted', NEW.task_id);
    PERFORM private.enqueue_telegram_campaign_notification(
      NEW.task_id, 'campaign_deleted', v_event_key,
      jsonb_build_object('refunded_usd', v_refund_usd)
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER telegram_campaign_notification_outbox_enqueue
  AFTER UPDATE OF pause_reason, deleted_at ON public.telegram_channel_campaigns
  FOR EACH ROW
  WHEN (
    OLD.pause_reason IS DISTINCT FROM NEW.pause_reason
    OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  )
  EXECUTE FUNCTION private.enqueue_telegram_campaign_state_notification();

CREATE OR REPLACE FUNCTION public.claim_telegram_campaign_notifications(
  p_limit integer DEFAULT 5
)
RETURNS TABLE (
  notification_id uuid,
  task_id uuid,
  event_type text,
  campaign_title text,
  telegram_id bigint,
  payload jsonb,
  attempts integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_limit NOT BETWEEN 1 AND 25 THEN
    RAISE EXCEPTION 'Service authentication required or notification limit invalid';
  END IF;

  UPDATE private.telegram_campaign_notification_outbox AS o
  SET status = 'dead_letter', locked_until = NULL,
      last_error = COALESCE(last_error, 'Delivery lease expired after maximum attempts'),
      updated_at = now()
  WHERE o.status = 'processing' AND o.locked_until <= now()
    AND o.attempts >= 10;

  RETURN QUERY
  WITH candidates AS (
    SELECT o.id
    FROM private.telegram_campaign_notification_outbox AS o
    WHERE (
        (o.status = 'pending' AND o.next_attempt_at <= now())
        OR (o.status = 'processing' AND o.locked_until <= now()
            AND o.attempts < 10)
      )
    ORDER BY o.created_at, o.id
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  ), claimed AS (
    UPDATE private.telegram_campaign_notification_outbox AS o
    SET status = 'processing', attempts = o.attempts + 1,
        locked_until = now() + interval '2 minutes', updated_at = now()
    FROM candidates
    WHERE o.id = candidates.id
    RETURNING o.id, o.task_id, o.advertiser_id, o.event_type, o.payload, o.attempts
  )
  SELECT claimed.id, claimed.task_id, claimed.event_type, t.title,
         p.telegram_id, claimed.payload, claimed.attempts
  FROM claimed
  JOIN public.telegram_channel_campaigns AS c
    ON c.task_id = claimed.task_id AND c.advertiser_id = claimed.advertiser_id
  JOIN public.advertisers AS a ON a.id = claimed.advertiser_id
  JOIN public.sponsored_tasks AS t ON t.id = claimed.task_id
  LEFT JOIN public.profiles AS p ON p.id = a.user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_telegram_campaign_notification(
  p_notification_id uuid,
  p_delivered boolean,
  p_error text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_notification private.telegram_campaign_notification_outbox%ROWTYPE;
  v_error text := left(COALESCE(NULLIF(p_error, ''), 'Telegram notification delivery failed'), 1000);
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR p_notification_id IS NULL THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO v_notification
  FROM private.telegram_campaign_notification_outbox
  WHERE id = p_notification_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campaign notification not found'; END IF;
  IF v_notification.status = 'delivered' THEN
    RETURN jsonb_build_object('success', true, 'status', 'delivered', 'duplicate', true);
  END IF;
  IF v_notification.status <> 'processing' THEN
    RAISE EXCEPTION 'Campaign notification is not claimed';
  END IF;

  IF p_delivered THEN
    UPDATE private.telegram_campaign_notification_outbox
    SET status = 'delivered', delivered_at = now(), locked_until = NULL,
        last_error = NULL, updated_at = now()
    WHERE id = p_notification_id;
    RETURN jsonb_build_object('success', true, 'status', 'delivered');
  END IF;

  UPDATE private.telegram_campaign_notification_outbox
  SET status = CASE WHEN attempts >= 10 THEN 'dead_letter' ELSE 'pending' END,
      next_attempt_at = CASE WHEN attempts >= 10 THEN next_attempt_at
        ELSE now() + make_interval(
          secs => LEAST(21600, 60 * power(2, LEAST(attempts - 1, 8)))::double precision
        )
      END,
      locked_until = NULL, last_error = v_error,
      error_history = error_history || jsonb_build_array(jsonb_build_object(
        'attempt', attempts, 'at', now(), 'error', v_error
      )),
      updated_at = now()
  WHERE id = p_notification_id;
  SELECT * INTO v_notification
  FROM private.telegram_campaign_notification_outbox
  WHERE id = p_notification_id;
  RETURN jsonb_build_object(
    'success', true, 'status', v_notification.status,
    'next_attempt_at', v_notification.next_attempt_at,
    'attempts', v_notification.attempts
  );
END;
$$;

REVOKE ALL ON FUNCTION private.enqueue_telegram_campaign_notification(uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.enqueue_telegram_campaign_state_notification()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_telegram_campaign_notifications(integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_telegram_campaign_notification(uuid, boolean, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_telegram_campaign_notifications(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_telegram_campaign_notification(uuid, boolean, text) TO service_role;

NOTIFY pgrst, 'reload schema';

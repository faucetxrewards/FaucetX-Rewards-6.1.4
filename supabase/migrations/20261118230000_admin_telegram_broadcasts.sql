ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS telegram_bot_started_at timestamptz;

CREATE TABLE IF NOT EXISTS public.telegram_bot_start_events (
  telegram_id bigint PRIMARY KEY CHECK (telegram_id > 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  last_started_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.telegram_bot_start_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_bot_start_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.telegram_bot_start_events TO service_role;

CREATE TABLE IF NOT EXISTS public.admin_telegram_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  idempotency_key uuid NOT NULL,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  editor_content jsonb NOT NULL,
  telegram_html text NOT NULL CHECK (length(telegram_html) BETWEEN 1 AND 262144),
  inline_keyboard jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(inline_keyboard) = 'array'),
  audience text NOT NULL DEFAULT 'ALL_ELIGIBLE'
    CHECK (audience = 'ALL_ELIGIBLE'),
  recipient_count integer NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
  status text NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('DRAFT', 'QUEUED', 'SENDING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (created_by, idempotency_key)
);

CREATE TABLE IF NOT EXISTS public.admin_telegram_broadcast_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id uuid NOT NULL REFERENCES public.admin_telegram_broadcasts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  telegram_chat_id bigint NOT NULL CHECK (telegram_chat_id > 0),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'BLOCKED', 'CANCELLED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error_code text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (broadcast_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.admin_telegram_broadcast_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broadcast_id uuid REFERENCES public.admin_telegram_broadcasts(id) ON DELETE SET NULL,
  admin_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN (
    'CREATED', 'DRAFT_SAVED', 'DRAFT_UPDATED', 'QUEUED',
    'TEST_SENT', 'TEST_FAILED', 'PAUSED', 'RESUMED', 'CANCELLED'
  )),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_telegram_broadcast_send_gate (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  next_send_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.admin_telegram_broadcast_send_gate(id)
VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE INDEX IF NOT EXISTS admin_telegram_broadcasts_created_idx
  ON public.admin_telegram_broadcasts(created_at DESC);
CREATE INDEX IF NOT EXISTS admin_telegram_broadcast_deliveries_queue_idx
  ON public.admin_telegram_broadcast_deliveries(broadcast_id, status, next_attempt_at);
CREATE INDEX IF NOT EXISTS admin_telegram_broadcast_audit_idx
  ON public.admin_telegram_broadcast_audit(broadcast_id, created_at DESC);

ALTER TABLE public.admin_telegram_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_telegram_broadcast_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_telegram_broadcast_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_telegram_broadcast_send_gate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_telegram_broadcasts,
  public.admin_telegram_broadcast_deliveries,
  public.admin_telegram_broadcast_audit,
  public.admin_telegram_broadcast_send_gate FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_telegram_broadcasts,
  public.admin_telegram_broadcast_deliveries,
  public.admin_telegram_broadcast_audit,
  public.admin_telegram_broadcast_send_gate TO service_role;

CREATE OR REPLACE FUNCTION public.create_admin_telegram_broadcast(
  p_admin_user_id uuid,
  p_idempotency_key uuid,
  p_label text,
  p_editor_content jsonb,
  p_telegram_html text,
  p_inline_keyboard jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_broadcast public.admin_telegram_broadcasts%ROWTYPE;
  v_count integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.admin_users
       WHERE user_id = p_admin_user_id
     ) THEN
    RAISE EXCEPTION 'Administrator and service authentication required';
  END IF;
  IF p_idempotency_key IS NULL
     OR length(btrim(COALESCE(p_label, ''))) NOT BETWEEN 1 AND 120
     OR jsonb_typeof(p_editor_content) <> 'object'
     OR length(COALESCE(p_telegram_html, '')) NOT BETWEEN 1 AND 262144
     OR jsonb_typeof(p_inline_keyboard) <> 'array' THEN
    RAISE EXCEPTION 'Broadcast content is invalid';
  END IF;

  INSERT INTO public.admin_telegram_broadcasts(
    created_by, idempotency_key, label, editor_content, telegram_html, inline_keyboard
  ) VALUES (
    p_admin_user_id, p_idempotency_key, btrim(p_label),
    p_editor_content, p_telegram_html, p_inline_keyboard
  )
  ON CONFLICT (created_by, idempotency_key) DO NOTHING
  RETURNING * INTO v_broadcast;
  IF NOT FOUND THEN
    SELECT * INTO v_broadcast FROM public.admin_telegram_broadcasts
    WHERE created_by = p_admin_user_id AND idempotency_key = p_idempotency_key;
    RETURN jsonb_build_object(
      'success', true, 'broadcast_id', v_broadcast.id,
      'recipient_count', v_broadcast.recipient_count, 'status', v_broadcast.status,
      'duplicate_request', true
    );
  END IF;

  INSERT INTO public.admin_telegram_broadcast_deliveries(
    broadcast_id, user_id, telegram_chat_id
  )
  SELECT v_broadcast.id, p.id, p.telegram_id
  FROM public.profiles p
  WHERE p.telegram_id > 0
    AND p.telegram_bot_started_at IS NOT NULL
    AND p.is_banned = false
    AND p.wallet_status = 'active';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'No eligible Telegram recipients';
  END IF;

  UPDATE public.admin_telegram_broadcasts
  SET recipient_count = v_count
  WHERE id = v_broadcast.id;
  INSERT INTO public.admin_telegram_broadcast_audit(
    broadcast_id, admin_user_id, action, metadata
  ) VALUES (
    v_broadcast.id, p_admin_user_id, 'CREATED',
    jsonb_build_object('recipient_count', v_count, 'audience', 'ALL_ELIGIBLE')
  );
  RETURN jsonb_build_object(
    'success', true, 'broadcast_id', v_broadcast.id,
    'recipient_count', v_count, 'status', v_broadcast.status,
    'duplicate_request', false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.save_admin_telegram_broadcast_draft(
  p_admin_user_id uuid,
  p_draft_id uuid,
  p_idempotency_key uuid,
  p_label text,
  p_editor_content jsonb,
  p_telegram_html text,
  p_inline_keyboard jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_broadcast public.admin_telegram_broadcasts%ROWTYPE;
  v_action text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Administrator and service authentication required';
  END IF;
  IF length(btrim(COALESCE(p_label, ''))) NOT BETWEEN 1 AND 120
     OR jsonb_typeof(p_editor_content) <> 'object'
     OR length(COALESCE(p_telegram_html, '')) NOT BETWEEN 1 AND 262144
     OR jsonb_typeof(p_inline_keyboard) <> 'array' THEN
    RAISE EXCEPTION 'Draft content is invalid';
  END IF;

  IF p_draft_id IS NULL THEN
    IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'Draft request identifier is required'; END IF;
    INSERT INTO public.admin_telegram_broadcasts(
      created_by, idempotency_key, label, editor_content, telegram_html,
      inline_keyboard, status
    ) VALUES (
      p_admin_user_id, p_idempotency_key, btrim(p_label),
      p_editor_content, p_telegram_html, p_inline_keyboard, 'DRAFT'
    )
    ON CONFLICT (created_by, idempotency_key) DO NOTHING
    RETURNING * INTO v_broadcast;
    IF NOT FOUND THEN
      SELECT * INTO v_broadcast FROM public.admin_telegram_broadcasts
      WHERE created_by = p_admin_user_id AND idempotency_key = p_idempotency_key;
      RETURN jsonb_build_object('success', true, 'draft_id', v_broadcast.id, 'duplicate_request', true);
    END IF;
    v_action := 'DRAFT_SAVED';
  ELSE
    SELECT * INTO v_broadcast FROM public.admin_telegram_broadcasts
    WHERE id = p_draft_id AND created_by = p_admin_user_id AND status = 'DRAFT'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found or not owned by this administrator'; END IF;
    UPDATE public.admin_telegram_broadcasts
    SET label = btrim(p_label), editor_content = p_editor_content,
        telegram_html = p_telegram_html, inline_keyboard = p_inline_keyboard,
        updated_at = now()
    WHERE id = p_draft_id
    RETURNING * INTO v_broadcast;
    v_action := 'DRAFT_UPDATED';
  END IF;

  INSERT INTO public.admin_telegram_broadcast_audit(
    broadcast_id, admin_user_id, action
  ) VALUES (v_broadcast.id, p_admin_user_id, v_action);
  RETURN jsonb_build_object('success', true, 'draft_id', v_broadcast.id, 'duplicate_request', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.queue_admin_telegram_broadcast_draft(
  p_admin_user_id uuid,
  p_draft_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_broadcast public.admin_telegram_broadcasts%ROWTYPE;
  v_count integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Administrator and service authentication required';
  END IF;
  SELECT * INTO v_broadcast FROM public.admin_telegram_broadcasts
  WHERE id = p_draft_id AND created_by = p_admin_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found or not owned by this administrator'; END IF;
  IF v_broadcast.status <> 'DRAFT' THEN
    IF v_broadcast.status IN ('QUEUED', 'SENDING', 'PAUSED', 'COMPLETED', 'FAILED') THEN
      RETURN jsonb_build_object(
        'success', true, 'broadcast_id', v_broadcast.id,
        'recipient_count', v_broadcast.recipient_count, 'status', v_broadcast.status,
        'duplicate_request', true
      );
    END IF;
    RAISE EXCEPTION 'Draft cannot be queued from its current status';
  END IF;

  INSERT INTO public.admin_telegram_broadcast_deliveries(
    broadcast_id, user_id, telegram_chat_id
  )
  SELECT v_broadcast.id, p.id, p.telegram_id
  FROM public.profiles p
  WHERE p.telegram_id > 0
    AND p.telegram_bot_started_at IS NOT NULL
    AND p.is_banned = false
    AND p.wallet_status = 'active';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN RAISE EXCEPTION 'No eligible Telegram recipients'; END IF;

  UPDATE public.admin_telegram_broadcasts
  SET recipient_count = v_count, status = 'QUEUED', updated_at = now()
  WHERE id = v_broadcast.id;
  INSERT INTO public.admin_telegram_broadcast_audit(
    broadcast_id, admin_user_id, action, metadata
  ) VALUES (
    v_broadcast.id, p_admin_user_id, 'QUEUED',
    jsonb_build_object('recipient_count', v_count, 'audience', 'ALL_ELIGIBLE')
  );
  RETURN jsonb_build_object(
    'success', true, 'broadcast_id', v_broadcast.id,
    'recipient_count', v_count, 'status', 'QUEUED', 'duplicate_request', false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_admin_telegram_broadcast_delivery(
  p_broadcast_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_broadcast public.admin_telegram_broadcasts%ROWTYPE;
  v_gate public.admin_telegram_broadcast_send_gate%ROWTYPE;
  v_delivery public.admin_telegram_broadcast_deliveries%ROWTYPE;
  v_next_attempt timestamptz;
  v_wait_ms integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO v_broadcast FROM public.admin_telegram_broadcasts
  WHERE id = p_broadcast_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Broadcast not found'; END IF;
  IF v_broadcast.status IN ('PAUSED', 'CANCELLED', 'COMPLETED', 'FAILED') THEN
    RETURN jsonb_build_object('state', v_broadcast.status);
  END IF;

  UPDATE public.admin_telegram_broadcast_deliveries
  SET status = 'FAILED', last_error_code = 'DELIVERY_OUTCOME_UNKNOWN', updated_at = now()
  WHERE broadcast_id = p_broadcast_id
    AND status = 'SENDING'
    AND updated_at < now() - interval '5 minutes';

  SELECT * INTO v_gate FROM public.admin_telegram_broadcast_send_gate
  WHERE id = true FOR UPDATE;
  IF v_gate.next_send_at > now() THEN
    RETURN jsonb_build_object(
      'state', 'WAIT',
      'wait_ms', GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_gate.next_send_at - now())) * 1000)::integer)
    );
  END IF;

  SELECT * INTO v_delivery
  FROM public.admin_telegram_broadcast_deliveries
  WHERE broadcast_id = p_broadcast_id
    AND status = 'PENDING'
    AND next_attempt_at <= now()
  ORDER BY next_attempt_at, created_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    SELECT min(next_attempt_at) INTO v_next_attempt
    FROM public.admin_telegram_broadcast_deliveries
    WHERE broadcast_id = p_broadcast_id AND status = 'PENDING';
    IF v_next_attempt IS NOT NULL THEN
      RETURN jsonb_build_object(
        'state', 'WAIT',
        'wait_ms', GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_next_attempt - now())) * 1000)::integer)
      );
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.admin_telegram_broadcast_deliveries
      WHERE broadcast_id = p_broadcast_id AND status = 'SENDING'
    ) THEN
      RETURN jsonb_build_object('state', 'WAIT', 'wait_ms', 250);
    END IF;
    UPDATE public.admin_telegram_broadcasts
    SET status = CASE
          WHEN EXISTS (
            SELECT 1 FROM public.admin_telegram_broadcast_deliveries
            WHERE broadcast_id = p_broadcast_id AND status = 'SENT'
          ) THEN 'COMPLETED'
          ELSE 'FAILED'
        END,
        completed_at = now(), updated_at = now()
    WHERE id = p_broadcast_id
    RETURNING * INTO v_broadcast;
    RETURN jsonb_build_object('state', v_broadcast.status);
  END IF;

  UPDATE public.admin_telegram_broadcast_deliveries
  SET status = 'SENDING', attempts = attempts + 1, updated_at = now()
  WHERE id = v_delivery.id
  RETURNING * INTO v_delivery;
  UPDATE public.admin_telegram_broadcast_send_gate
  SET next_send_at = now() + interval '70 milliseconds'
  WHERE id = true;
  UPDATE public.admin_telegram_broadcasts
  SET status = 'SENDING', started_at = COALESCE(started_at, now()), updated_at = now()
  WHERE id = p_broadcast_id;

  RETURN jsonb_build_object(
    'state', 'DELIVERY',
    'delivery_id', v_delivery.id,
    'telegram_chat_id', v_delivery.telegram_chat_id,
    'attempts', v_delivery.attempts,
    'telegram_html', v_broadcast.telegram_html,
    'inline_keyboard', v_broadcast.inline_keyboard
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_admin_telegram_broadcast_delivery(
  p_delivery_id uuid,
  p_outcome text,
  p_error_code text DEFAULT NULL,
  p_retry_after_seconds integer DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_delivery public.admin_telegram_broadcast_deliveries%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF p_outcome NOT IN ('sent', 'retry', 'failed', 'blocked')
     OR p_retry_after_seconds IS NOT NULL AND p_retry_after_seconds < 1 THEN
    RAISE EXCEPTION 'Invalid delivery outcome';
  END IF;
  SELECT * INTO v_delivery FROM public.admin_telegram_broadcast_deliveries
  WHERE id = p_delivery_id FOR UPDATE;
  IF NOT FOUND OR v_delivery.status <> 'SENDING' THEN RETURN false; END IF;
  UPDATE public.admin_telegram_broadcast_deliveries
  SET status = CASE p_outcome
        WHEN 'sent' THEN 'SENT'
        WHEN 'retry' THEN 'PENDING'
        WHEN 'blocked' THEN 'BLOCKED'
        ELSE 'FAILED'
      END,
      next_attempt_at = CASE WHEN p_outcome = 'retry'
        THEN now() + make_interval(secs => COALESCE(p_retry_after_seconds, LEAST(300, 5 * power(2, LEAST(attempts, 6))::integer)))
        ELSE next_attempt_at
      END,
      sent_at = CASE WHEN p_outcome = 'sent' THEN now() ELSE sent_at END,
      last_error_code = CASE WHEN p_outcome = 'sent' THEN NULL ELSE left(COALESCE(p_error_code, 'UNKNOWN'), 80) END,
      updated_at = now()
  WHERE id = p_delivery_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.manage_admin_telegram_broadcast(
  p_admin_user_id uuid,
  p_broadcast_id uuid,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_broadcast public.admin_telegram_broadcasts%ROWTYPE;
  v_status text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Administrator and service authentication required';
  END IF;
  SELECT * INTO v_broadcast FROM public.admin_telegram_broadcasts
  WHERE id = p_broadcast_id AND created_by = p_admin_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Broadcast not found or not owned by this administrator'; END IF;
  IF p_action = 'pause' AND v_broadcast.status IN ('QUEUED', 'SENDING') THEN
    v_status := 'PAUSED';
  ELSIF p_action = 'resume' AND v_broadcast.status = 'PAUSED' THEN
    v_status := 'QUEUED';
  ELSIF p_action = 'cancel' AND v_broadcast.status IN ('QUEUED', 'SENDING', 'PAUSED') THEN
    v_status := 'CANCELLED';
    UPDATE public.admin_telegram_broadcast_deliveries
    SET status = 'CANCELLED', updated_at = now()
    WHERE broadcast_id = p_broadcast_id AND status = 'PENDING';
  ELSE
    RAISE EXCEPTION 'Broadcast cannot perform this action from its current status';
  END IF;
  UPDATE public.admin_telegram_broadcasts
  SET status = v_status, completed_at = CASE WHEN v_status = 'CANCELLED' THEN now() ELSE completed_at END,
      updated_at = now()
  WHERE id = p_broadcast_id;
  INSERT INTO public.admin_telegram_broadcast_audit(
    broadcast_id, admin_user_id, action
  ) VALUES (
    p_broadcast_id, p_admin_user_id,
    CASE p_action
      WHEN 'pause' THEN 'PAUSED'
      WHEN 'resume' THEN 'RESUMED'
      ELSE 'CANCELLED'
    END
  );
  RETURN jsonb_build_object('success', true, 'status', v_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_telegram_broadcast_counts(
  p_admin_user_id uuid,
  p_broadcast_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_counts jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id)
     OR NOT EXISTS (SELECT 1 FROM public.admin_telegram_broadcasts WHERE id = p_broadcast_id) THEN
    RAISE EXCEPTION 'Administrator and service authentication required';
  END IF;
  SELECT jsonb_build_object(
    'sent', count(*) FILTER (WHERE status = 'SENT'),
    'failed', count(*) FILTER (WHERE status = 'FAILED'),
    'blocked', count(*) FILTER (WHERE status = 'BLOCKED'),
    'pending', count(*) FILTER (WHERE status = 'PENDING'),
    'sending', count(*) FILTER (WHERE status = 'SENDING'),
    'cancelled', count(*) FILTER (WHERE status = 'CANCELLED')
  ) INTO v_counts
  FROM public.admin_telegram_broadcast_deliveries
  WHERE broadcast_id = p_broadcast_id;
  RETURN v_counts;
END;
$$;

CREATE OR REPLACE FUNCTION public.pause_admin_telegram_broadcast_for_system_error(
  p_broadcast_id uuid,
  p_error_code text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_broadcast public.admin_telegram_broadcasts%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO v_broadcast FROM public.admin_telegram_broadcasts
  WHERE id = p_broadcast_id FOR UPDATE;
  IF NOT FOUND OR v_broadcast.status NOT IN ('QUEUED', 'SENDING') THEN RETURN false; END IF;
  UPDATE public.admin_telegram_broadcasts
  SET status = 'PAUSED', updated_at = now()
  WHERE id = p_broadcast_id;
  INSERT INTO public.admin_telegram_broadcast_audit(
    broadcast_id, admin_user_id, action, metadata
  ) VALUES (
    p_broadcast_id, v_broadcast.created_by, 'PAUSED',
    jsonb_build_object('source', 'system', 'error_code', left(COALESCE(p_error_code, 'UNKNOWN'), 80))
  );
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.create_admin_telegram_broadcast(uuid, uuid, text, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_admin_telegram_broadcast_draft(uuid, uuid, uuid, text, jsonb, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.queue_admin_telegram_broadcast_draft(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_admin_telegram_broadcast_delivery(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_admin_telegram_broadcast_delivery(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manage_admin_telegram_broadcast(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_admin_telegram_broadcast_counts(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pause_admin_telegram_broadcast_for_system_error(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_admin_telegram_broadcast(uuid, uuid, text, jsonb, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_admin_telegram_broadcast_draft(uuid, uuid, uuid, text, jsonb, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.queue_admin_telegram_broadcast_draft(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_admin_telegram_broadcast_delivery(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_admin_telegram_broadcast_delivery(uuid, text, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.manage_admin_telegram_broadcast(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_admin_telegram_broadcast_counts(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.pause_admin_telegram_broadcast_for_system_error(uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';

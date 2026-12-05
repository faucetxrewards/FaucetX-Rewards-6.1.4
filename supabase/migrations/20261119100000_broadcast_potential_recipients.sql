-- Potential audience membership is based on registered account eligibility.
-- Telegram's API determines whether a private message can actually be delivered.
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

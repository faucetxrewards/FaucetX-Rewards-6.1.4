BEGIN;
SET LOCAL request.jwt.claim.role = 'service_role';

INSERT INTO auth.users (id)
VALUES ('00000000-0000-0000-0000-000000000701');
INSERT INTO public.profiles (id, telegram_id)
VALUES ('00000000-0000-0000-0000-000000000701', 100701);
INSERT INTO public.advertisers (user_id, wallet_balance, status)
VALUES ('00000000-0000-0000-0000-000000000701', 2, 'active');
INSERT INTO public.platform_settings (id, referral_qualification_requirement)
VALUES (1, 'first_earning')
ON CONFLICT (id) DO UPDATE
SET referral_qualification_requirement = EXCLUDED.referral_qualification_requirement;
UPDATE public.platform_settings
SET telegram_channel_min_budget_usd = 0.005,
    telegram_channel_max_budget_usd = 1000,
    telegram_channel_min_participants = 1,
    telegram_chat_minimum_cpc_usd = 0.005,
    telegram_chat_platform_charge_usd = 0.001
WHERE id = 1;

DO $$
DECLARE
  v_result jsonb;
  v_task_id uuid;
  v_notification record;
  v_completed jsonb;
  v_attempt_count integer;
  v_status text;
BEGIN
  v_result := public.create_telegram_channel_campaign_priced(
    '00000000-0000-0000-0000-000000000701',
    'Outbox integration test',
    'Campaign for notification outbox integration testing',
    'https://t.me/OutboxTest',
    '@OutboxTest',
    'Join the test channel',
    24,
    true,
    1,
    0.008,
    NULL,
    ARRAY[]::text[],
    ARRAY[]::text[],
    NULL
  );
  v_task_id := (v_result->>'task_id')::uuid;
  UPDATE public.telegram_channel_campaigns
  SET pause_reason = 'budget_exhausted'
  WHERE task_id = v_task_id;

  SELECT * INTO v_notification
  FROM public.claim_telegram_campaign_notifications(25)
  WHERE task_id = v_task_id;
  IF NOT FOUND OR v_notification.telegram_id <> 100701
     OR v_notification.event_type <> 'budget_exhausted'
     OR v_notification.attempts <> 1 THEN
    RAISE EXCEPTION 'Outbox claim did not return the correct event owner and attempt';
  END IF;
  PERFORM private.enqueue_telegram_campaign_notification(
    v_task_id,
    'budget_exhausted',
    (SELECT event_key FROM private.telegram_campaign_notification_outbox
     WHERE id = v_notification.notification_id),
    '{}'::jsonb
  );
  IF (SELECT count(*) FROM private.telegram_campaign_notification_outbox
      WHERE task_id = v_task_id) <> 1 THEN
    RAISE EXCEPTION 'Outbox event deduplication failed';
  END IF;

  v_completed := public.complete_telegram_campaign_notification(
    v_notification.notification_id, false, 'simulated Telegram failure'
  );
  IF v_completed->>'status' <> 'pending'
     OR (SELECT last_error FROM private.telegram_campaign_notification_outbox
         WHERE id = v_notification.notification_id) <> 'simulated Telegram failure' THEN
    RAISE EXCEPTION 'Failed delivery was not recorded for retry';
  END IF;
  UPDATE private.telegram_campaign_notification_outbox
  SET next_attempt_at = now() - interval '1 second'
  WHERE id = v_notification.notification_id;
  SELECT * INTO v_notification
  FROM public.claim_telegram_campaign_notifications(25)
  WHERE task_id = v_task_id;
  IF NOT FOUND OR v_notification.attempts <> 2 THEN
    RAISE EXCEPTION 'Retry did not claim the event with an incremented attempt';
  END IF;
  v_completed := public.complete_telegram_campaign_notification(
    v_notification.notification_id, true, NULL
  );
  IF v_completed->>'status' <> 'delivered' THEN
    RAISE EXCEPTION 'Successful delivery was not marked delivered';
  END IF;
  v_completed := public.complete_telegram_campaign_notification(
    v_notification.notification_id, true, NULL
  );
  IF v_completed->>'duplicate' <> 'true' THEN
    RAISE EXCEPTION 'Duplicate acknowledgement was not idempotent';
  END IF;
  SELECT status, attempts INTO v_status, v_attempt_count
  FROM private.telegram_campaign_notification_outbox
  WHERE id = v_notification.notification_id;
  IF v_status <> 'delivered' OR v_attempt_count <> 2 THEN
    RAISE EXCEPTION 'Final outbox state is incorrect';
  END IF;
END
$$;

ROLLBACK;

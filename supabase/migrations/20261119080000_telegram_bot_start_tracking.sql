CREATE TABLE IF NOT EXISTS public.telegram_bot_start_updates (
  update_id bigint PRIMARY KEY CHECK (update_id >= 0),
  telegram_id bigint NOT NULL CHECK (telegram_id > 0),
  private_chat_id bigint NOT NULL CHECK (private_chat_id > 0),
  started_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  CHECK (telegram_id = private_chat_id)
);

ALTER TABLE public.telegram_bot_start_updates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_bot_start_updates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.telegram_bot_start_updates TO service_role;

CREATE TABLE IF NOT EXISTS public.telegram_bot_start_backfill_audit (
  profile_id uuid PRIMARY KEY,
  telegram_id bigint NOT NULL CHECK (telegram_id > 0),
  evidence_started_at timestamptz NOT NULL,
  backfilled_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.telegram_bot_start_backfill_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_bot_start_backfill_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.telegram_bot_start_backfill_audit TO service_role;

WITH verified_starts AS (
  SELECT telegram_id, min(started_at) AS started_at
  FROM public.telegram_bot_start_events
  GROUP BY telegram_id
),
backfilled AS (
  UPDATE public.profiles AS p
  SET telegram_bot_started_at = s.started_at
  FROM verified_starts AS s
  WHERE p.telegram_id = s.telegram_id
    AND p.telegram_bot_started_at IS NULL
  RETURNING p.id, p.telegram_id, p.telegram_bot_started_at
)
INSERT INTO public.telegram_bot_start_backfill_audit(
  profile_id, telegram_id, evidence_started_at
)
SELECT id, telegram_id, telegram_bot_started_at
FROM backfilled
ON CONFLICT (profile_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.record_telegram_bot_start(
  p_update_id bigint,
  p_telegram_id bigint,
  p_private_chat_id bigint,
  p_started_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inserted integer;
  v_first_started_at timestamptz;
  v_profile_id uuid;
  v_existing_update public.telegram_bot_start_updates%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_update_id IS NULL OR p_update_id < 0
     OR p_telegram_id IS NULL OR p_telegram_id <= 0
     OR p_private_chat_id IS DISTINCT FROM p_telegram_id
     OR p_started_at IS NULL
     OR p_started_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Service authentication or verified private start data required';
  END IF;

  INSERT INTO public.telegram_bot_start_updates(
    update_id, telegram_id, private_chat_id, started_at
  ) VALUES (
    p_update_id, p_telegram_id, p_private_chat_id, p_started_at
  )
  ON CONFLICT (update_id) DO NOTHING;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted = 0 THEN
    SELECT * INTO v_existing_update
    FROM public.telegram_bot_start_updates
    WHERE update_id = p_update_id;
    IF v_existing_update.telegram_id IS DISTINCT FROM p_telegram_id
       OR v_existing_update.private_chat_id IS DISTINCT FROM p_private_chat_id
       OR v_existing_update.started_at IS DISTINCT FROM p_started_at THEN
      RAISE EXCEPTION 'Telegram update identifier conflicts with previously recorded start data';
    END IF;
    RETURN jsonb_build_object('success', true, 'duplicate', true, 'profile_matched', false);
  END IF;

  INSERT INTO public.telegram_bot_start_events(telegram_id, started_at, last_started_at)
  VALUES (p_telegram_id, p_started_at, p_started_at)
  ON CONFLICT (telegram_id) DO UPDATE
  SET started_at = LEAST(telegram_bot_start_events.started_at, EXCLUDED.started_at),
      last_started_at = GREATEST(telegram_bot_start_events.last_started_at, EXCLUDED.last_started_at)
  RETURNING started_at INTO v_first_started_at;

  UPDATE public.profiles
  SET telegram_bot_started_at = COALESCE(telegram_bot_started_at, v_first_started_at)
  WHERE telegram_id = p_telegram_id
  RETURNING id INTO v_profile_id;

  RETURN jsonb_build_object(
    'success', true,
    'duplicate', false,
    'profile_matched', v_profile_id IS NOT NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_telegram_bot_start(bigint, bigint, bigint, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_telegram_bot_start(bigint, bigint, bigint, timestamptz)
  TO service_role;

NOTIFY pgrst, 'reload schema';

-- Development-only change: review and apply only to the Development Supabase project.
BEGIN;

ALTER TABLE public.telegram_channel_campaigns
  ADD COLUMN IF NOT EXISTS retention_required boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.record_telegram_channel_membership(
  p_session_id uuid,
  p_user_id uuid,
  p_chat_id text,
  p_membership_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_session public.task_sessions%ROWTYPE;
  v_task public.sponsored_tasks%ROWTYPE;
  v_campaign public.telegram_channel_campaigns%ROWTYPE;
  v_deadline timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO v_session FROM public.task_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND OR v_session.user_id <> p_user_id THEN
    RAISE EXCEPTION 'Task session not found';
  END IF;
  SELECT * INTO v_task FROM public.sponsored_tasks WHERE id = v_session.task_id FOR SHARE;
  SELECT * INTO v_campaign FROM public.telegram_channel_campaigns WHERE task_id = v_task.id FOR SHARE;
  IF NOT FOUND OR v_task.status <> 'active' OR v_campaign.channel_chat_id <> p_chat_id THEN
    RAISE EXCEPTION 'Telegram campaign is unavailable';
  END IF;
  IF v_campaign.campaign_type = 'group'
     AND v_session.verification_data->>'group_membership_precheck'
       NOT IN ('left', 'kicked', 'restricted_not_member') THEN
    RAISE EXCEPTION 'This session has no valid server-side new-join eligibility precheck';
  END IF;
  IF p_membership_status NOT IN ('creator', 'administrator', 'member') THEN
    RAISE EXCEPTION 'Telegram did not confirm group membership';
  END IF;
  IF v_session.status = 'retention_pending' THEN
    RETURN jsonb_build_object(
      'success', true, 'status', v_session.status,
      'membership_verified_at', v_session.membership_verified_at,
      'retention_deadline', v_session.retention_deadline
    );
  END IF;
  IF v_session.status NOT IN ('in_progress', 'verification_failed') THEN
    RAISE EXCEPTION 'Task session cannot begin retention';
  END IF;

  v_deadline := CASE
    WHEN v_campaign.retention_required THEN
      now() + make_interval(hours => v_campaign.retention_hours)
    ELSE now()
  END;
  UPDATE public.task_sessions
  SET status = 'retention_pending',
      membership_verified_at = now(),
      retention_deadline = v_deadline,
      expires_at = NULL,
      retention_last_checked_at = now(),
      verified_at = now(),
      verification_data = COALESCE(verification_data, '{}'::jsonb)
        || jsonb_build_object(
          'provider', 'telegram',
          'telegram_campaign_type', v_campaign.campaign_type,
          'channel_chat_id', p_chat_id,
          'membership_status', p_membership_status,
          'initial_membership_verified_at', now()
        ),
      last_error = NULL, last_error_code = NULL, updated_at = now()
  WHERE id = p_session_id
  RETURNING * INTO v_session;
  INSERT INTO public.task_verification_attempts(
    session_id, user_id, method, submitted_data, success, status
  ) VALUES (
    p_session_id, p_user_id, 'telegram_' || v_campaign.campaign_type || '_initial_membership',
    jsonb_build_object('membership_status', p_membership_status),
    true, 'retention_pending'
  );
  RETURN jsonb_build_object(
    'success', true, 'status', v_session.status,
    'membership_verified_at', v_session.membership_verified_at,
    'retention_deadline', v_session.retention_deadline
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_telegram_advertiser_wizard(
  p_profile_id uuid,
  p_telegram_user_id bigint,
  p_wizard_id uuid,
  p_verified_chat_id text,
  p_verified_destination_url text,
  p_bot_username text,
  p_affiliate_tracking_status text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  w public.telegram_advertiser_wizards%ROWTYPE;
  v_advertiser public.advertisers%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_result jsonb;
  v_task_id uuid;
  v_countries text[];
  v_devices text[];
  v_expires_at timestamptz;
  v_url text;
  v_campaign_status text;
  v_retention_required boolean;
  v_retention_hours integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO w FROM public.telegram_advertiser_wizards
  WHERE id = p_wizard_id AND profile_id = p_profile_id
    AND telegram_user_id = p_telegram_user_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Advertiser wizard not found'; END IF;
  IF w.status = 'submitted' THEN
    SELECT status INTO v_campaign_status
    FROM public.sponsored_tasks WHERE id = w.campaign_task_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Submitted campaign record is unavailable'; END IF;
    RETURN jsonb_build_object(
      'success', true, 'duplicate', true, 'task_id', w.campaign_task_id,
      'status', v_campaign_status, 'campaign_type', w.campaign_type
    );
  END IF;
  IF w.status <> 'collecting' OR w.expires_at <= now() THEN
    RAISE EXCEPTION 'Advertiser wizard is no longer active';
  END IF;
  SELECT * INTO v_advertiser FROM public.advertisers
  WHERE user_id = p_profile_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active advertiser account not found'; END IF;

  v_countries := ARRAY(SELECT jsonb_array_elements_text(COALESCE(w.draft->'countries', '[]'::jsonb)));
  v_devices := ARRAY(SELECT jsonb_array_elements_text(COALESCE(w.draft->'devices', '[]'::jsonb)));
  v_expires_at := NULLIF(w.draft->>'expires_at', '')::timestamptz;
  IF w.campaign_type IN ('channel', 'group') THEN
    IF p_verified_chat_id IS NULL OR p_verified_destination_url IS NULL THEN
      RAISE EXCEPTION 'Telegram chat and destination verification are required';
    END IF;
    v_retention_required := COALESCE((w.draft->>'retention_required')::boolean, true);
    IF v_retention_required THEN
      v_retention_hours := (w.draft->>'retention_hours')::integer;
    ELSE
      SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
      IF NOT FOUND THEN RAISE EXCEPTION 'Telegram campaign settings are unavailable'; END IF;
      v_retention_hours := v_settings.telegram_channel_min_retention_hours;
    END IF;
    v_url := p_verified_destination_url;
    IF w.campaign_type = 'channel' THEN
      v_result := public.create_telegram_channel_campaign(
        p_profile_id, w.draft->>'title', w.draft->>'description', v_url,
        p_verified_chat_id, w.draft->>'instructions', v_retention_hours,
        (w.draft->>'budget_usd')::numeric, v_countries, v_devices, v_expires_at
      );
    ELSE
      v_result := public.create_telegram_group_campaign(
        p_profile_id, w.draft->>'title', w.draft->>'description', v_url,
        p_verified_chat_id, w.draft->>'instructions', v_retention_hours,
        (w.draft->>'budget_usd')::numeric, v_countries, v_devices, v_expires_at
      );
    END IF;
  ELSE
    IF p_verified_destination_url IS NULL OR p_bot_username IS NULL THEN
      RAISE EXCEPTION 'Verified Telegram Bot identity and destination are required';
    END IF;
    v_result := public.create_telegram_bot_campaign(
      p_profile_id,
      (w.draft->>'integration_id')::uuid,
      w.draft->>'title',
      w.draft->>'description',
      p_verified_destination_url,
      p_bot_username,
      w.draft->>'instructions',
      w.draft->>'objective',
      w.draft->>'action_description',
      p_affiliate_tracking_status,
      (w.draft->>'budget_usd')::numeric,
      v_countries,
      v_devices,
      v_expires_at
    );
  END IF;
  IF COALESCE((v_result->>'success')::boolean, false) IS NOT TRUE THEN
    RETURN v_result;
  END IF;
  v_task_id := NULLIF(v_result->>'task_id', '')::uuid;
  IF v_task_id IS NULL THEN RAISE EXCEPTION 'Campaign creation returned no task ID'; END IF;

  IF w.campaign_type IN ('channel', 'group') AND NOT v_retention_required THEN
    PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
    UPDATE public.telegram_channel_campaigns
    SET retention_required = false
    WHERE task_id = v_task_id AND advertiser_id = v_advertiser.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Created campaign retention configuration is unavailable'; END IF;
    UPDATE public.sponsored_tasks
    SET task_config = jsonb_set(
      COALESCE(task_config, '{}'::jsonb),
      '{channel_campaign}',
      COALESCE(task_config->'channel_campaign', '{}'::jsonb)
        || jsonb_build_object('retention_required', false),
      true
    )
    WHERE id = v_task_id AND advertiser_id = v_advertiser.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Created task retention configuration is unavailable'; END IF;
  END IF;

  UPDATE public.telegram_advertiser_wizards
  SET status = 'submitted', campaign_task_id = v_task_id, updated_at = now()
  WHERE id = w.id;
  RETURN v_result || jsonb_build_object(
    'campaign_type', w.campaign_type,
    'retention_required', CASE WHEN w.campaign_type IN ('channel', 'group')
      THEN v_retention_required ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_telegram_channel_membership(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_telegram_channel_membership(uuid, uuid, text, text)
  TO service_role;
REVOKE ALL ON FUNCTION public.submit_telegram_advertiser_wizard(uuid, bigint, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_telegram_advertiser_wizard(uuid, bigint, uuid, text, text, text, text)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

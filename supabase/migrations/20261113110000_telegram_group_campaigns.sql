ALTER TABLE public.telegram_channel_campaigns
  ADD COLUMN IF NOT EXISTS campaign_type text NOT NULL DEFAULT 'channel';

ALTER TABLE public.telegram_channel_campaigns
  DROP CONSTRAINT IF EXISTS telegram_campaigns_campaign_type_check,
  ADD CONSTRAINT telegram_campaigns_campaign_type_check
    CHECK (campaign_type IN ('channel', 'group'));

COMMENT ON COLUMN public.telegram_channel_campaigns.channel_url IS
  'Telegram campaign destination. For campaign_type=group this stores the verified public URL or generated invite link.';

CREATE OR REPLACE FUNCTION private.create_telegram_campaign(
  p_campaign_type text,
  p_advertiser_user_id uuid,
  p_title text,
  p_description text,
  p_destination_url text,
  p_chat_id text,
  p_instructions text,
  p_retention_hours integer,
  p_budget_usd numeric,
  p_country_targeting text[],
  p_device_targeting text[],
  p_expires_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  a public.advertisers%ROWTYPE;
  s public.platform_settings%ROWTYPE;
  v_cpc numeric(12,5);
  v_participants integer;
  v_reward_fcx numeric(20,4);
  v_task_id uuid;
  v_countries text[] := COALESCE(p_country_targeting, ARRAY[]::text[]);
  v_devices text[] := COALESCE(p_device_targeting, ARRAY[]::text[]);
  v_destination_is_valid boolean;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF p_campaign_type NOT IN ('channel', 'group') THEN
    RAISE EXCEPTION 'Unsupported Telegram campaign type';
  END IF;
  IF length(btrim(COALESCE(p_title, ''))) NOT BETWEEN 3 AND 80
     OR length(btrim(COALESCE(p_description, ''))) NOT BETWEEN 10 AND 300
     OR length(btrim(COALESCE(p_instructions, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Campaign title, description, and instructions are required';
  END IF;

  IF p_campaign_type = 'channel' THEN
    v_destination_is_valid := p_destination_url ~ '^https://t\.me/[A-Za-z0-9_]{5,32}/?$'
      AND p_chat_id ~ '^(@[A-Za-z0-9_]{5,32}|-?[0-9]{1,20})$';
  ELSE
    v_destination_is_valid := p_destination_url ~ '^https://t\.me/[A-Za-z0-9_]{5,32}/?$'
      OR p_destination_url ~ '^https://t\.me/\+[A-Za-z0-9_-]{8,}/?$'
      OR p_destination_url ~ '^https://t\.me/joinchat/[A-Za-z0-9_-]{8,}/?$';
    v_destination_is_valid := COALESCE(v_destination_is_valid, false)
      AND p_chat_id ~ '^-?[0-9]{1,20}$';
  END IF;
  IF NOT COALESCE(v_destination_is_valid, false) THEN
    RAISE EXCEPTION 'Telegram destination or chat ID is invalid';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_countries) x WHERE x !~ '^[A-Z]{2}$')
     OR cardinality(v_countries) > 250 THEN
    RAISE EXCEPTION 'Invalid country targeting';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_devices) x WHERE x NOT IN ('mobile', 'desktop', 'tablet'))
     OR cardinality(v_devices) > 3 THEN
    RAISE EXCEPTION 'Invalid device targeting';
  END IF;

  SELECT * INTO a FROM public.advertisers
  WHERE user_id = p_advertiser_user_id AND status = 'active'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active advertiser account not found'; END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Campaign pricing or FCX conversion settings are unavailable';
  END IF;
  IF p_budget_usd < s.telegram_channel_min_budget_usd
     OR p_budget_usd > s.telegram_channel_max_budget_usd THEN
    RAISE EXCEPTION 'Campaign budget is outside the administrator-configured limits';
  END IF;
  IF p_retention_hours NOT BETWEEN s.telegram_channel_min_retention_hours
     AND s.telegram_channel_max_retention_hours THEN
    RAISE EXCEPTION 'Retention period is outside the administrator-configured limits';
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'Campaign end date must be in the future';
  END IF;
  v_cpc := s.telegram_channel_global_cpc_usd
    + CASE WHEN cardinality(v_countries) > 0 THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_participants := LEAST(
    floor(p_budget_usd / v_cpc)::integer,
    s.telegram_channel_max_participants
  );
  IF v_participants < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Budget cannot fund the minimum configured participant count';
  END IF;
  v_reward_fcx := round(s.telegram_channel_user_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Configured user reward converts to zero FCX'; END IF;
  IF a.wallet_balance < p_budget_usd THEN
    RAISE EXCEPTION 'Advertiser balance is insufficient for this campaign budget';
  END IF;

  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  INSERT INTO public.sponsored_tasks (
    advertiser_id, title, description, category, url, reward_amount, task_type,
    target_count, completed_count, budget, spent, status, verification_method,
    instructions, starts_at, expires_at, max_participants, country_targeting,
    device_targeting, task_config
  )
  VALUES (
    a.id, btrim(p_title), btrim(p_description), 'telegram_join', p_destination_url,
    v_reward_fcx, 'join', v_participants, 0, v_reward_fcx * v_participants, 0,
    'pending_approval', 'automatic', btrim(p_instructions), now(), p_expires_at,
    v_participants, NULLIF(v_countries, ARRAY[]::text[]),
    NULLIF(v_devices, ARRAY[]::text[]),
    jsonb_build_object(
      'version', 1,
      'experience', 'watch_earn',
      'platform', 'telegram',
      'subcategory', CASE WHEN p_campaign_type = 'group' THEN 'Group join' ELSE 'Channel join' END,
      'channel_campaign', jsonb_build_object(
        'version', 1,
        'campaign_type', p_campaign_type,
        'retention_hours', p_retention_hours
      ),
      'reward', jsonb_build_object(
        'bonus_amount', 0,
        'daily_user_limit', NULL,
        'estimated_completion_minutes', 1,
        'allow_repeats', false,
        'max_repeats', 1
      ),
      'targeting', jsonb_build_object(
        'countries', to_jsonb(v_countries),
        'devices', to_jsonb(v_devices),
        'audience', 'all',
        'user_limit', v_participants
      ),
      'verification', jsonb_build_object(
        'method', 'automatic',
        'telegram_chat_type', CASE WHEN p_campaign_type = 'group' THEN 'group' ELSE 'channel' END,
        'telegram_chat_id', p_chat_id,
        'telegram_membership_status', 'any_member',
        'telegram_auto_verification_enabled', true
      )
    )
  )
  RETURNING id INTO v_task_id;

  INSERT INTO public.telegram_channel_campaigns (
    task_id, advertiser_id, channel_url, channel_chat_id, budget_usd, retention_hours,
    bot_access_verified_at, campaign_type
  )
  VALUES (
    v_task_id, a.id, btrim(p_destination_url), btrim(p_chat_id), p_budget_usd,
    p_retention_hours, now(), p_campaign_type
  );

  RETURN jsonb_build_object(
    'success', true, 'task_id', v_task_id, 'status', 'pending_approval',
    'campaign_type', p_campaign_type, 'cpc_usd', v_cpc,
    'user_reward_usd', s.telegram_channel_user_reward_usd,
    'max_participants', v_participants, 'budget_usd', p_budget_usd,
    'retention_hours', p_retention_hours, 'reward_fcx', v_reward_fcx
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_telegram_channel_campaign(
  p_advertiser_user_id uuid,
  p_title text,
  p_description text,
  p_channel_url text,
  p_channel_chat_id text,
  p_instructions text,
  p_retention_hours integer,
  p_budget_usd numeric,
  p_country_targeting text[] DEFAULT ARRAY[]::text[],
  p_device_targeting text[] DEFAULT ARRAY[]::text[],
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, private
AS $$
  SELECT private.create_telegram_campaign(
    'channel', p_advertiser_user_id, p_title, p_description, p_channel_url,
    p_channel_chat_id, p_instructions, p_retention_hours, p_budget_usd,
    p_country_targeting, p_device_targeting, p_expires_at
  )
$$;

CREATE OR REPLACE FUNCTION public.create_telegram_group_campaign(
  p_advertiser_user_id uuid,
  p_title text,
  p_description text,
  p_group_url text,
  p_group_chat_id text,
  p_instructions text,
  p_retention_hours integer,
  p_budget_usd numeric,
  p_country_targeting text[] DEFAULT ARRAY[]::text[],
  p_device_targeting text[] DEFAULT ARRAY[]::text[],
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, private
AS $$
  SELECT private.create_telegram_campaign(
    'group', p_advertiser_user_id, p_title, p_description, p_group_url,
    p_group_chat_id, p_instructions, p_retention_hours, p_budget_usd,
    p_country_targeting, p_device_targeting, p_expires_at
  )
$$;

CREATE OR REPLACE FUNCTION public.start_telegram_group_campaign_participation(
  p_user_id uuid,
  p_task_id uuid,
  p_country_code text,
  p_device_type text,
  p_membership_precheck text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_task public.sponsored_tasks%ROWTYPE;
  v_result jsonb;
  v_session public.task_sessions%ROWTYPE;
  v_session_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF p_membership_precheck NOT IN ('left', 'kicked', 'restricted_not_member') THEN
    RAISE EXCEPTION 'A server-side check must confirm the user is not currently a group member';
  END IF;
  SELECT * INTO v_task FROM public.sponsored_tasks WHERE id = p_task_id FOR SHARE;
  IF NOT FOUND
     OR v_task.task_config->'channel_campaign'->>'version' <> '1'
     OR v_task.task_config->'channel_campaign'->>'campaign_type' <> 'group'
     OR v_task.status <> 'active' THEN
    RAISE EXCEPTION 'Active Telegram Group campaign not found';
  END IF;

  PERFORM set_config('app.telegram_group_start_rpc', 'on', true);
  v_result := public.start_task_session_for_user(
    p_user_id, p_task_id, p_country_code, p_device_type
  )::jsonb;
  IF COALESCE((v_result->>'success')::boolean, false) IS NOT TRUE THEN
    RETURN v_result::json;
  END IF;
  v_session_id := NULLIF(v_result->'session'->>'id', '')::uuid;
  IF v_session_id IS NULL THEN
    RAISE EXCEPTION 'Task participation session was not created';
  END IF;

  UPDATE public.task_sessions
  SET verification_data = COALESCE(verification_data, '{}'::jsonb)
        || jsonb_build_object(
          'group_membership_precheck', p_membership_precheck,
          'group_membership_prechecked_at', now()
        ),
      updated_at = now()
  WHERE id = v_session_id
    AND user_id = p_user_id
    AND status = 'in_progress'
  RETURNING * INTO v_session;
  IF FOUND THEN
    v_result := jsonb_set(v_result, '{session}', to_jsonb(v_session), true);
  END IF;
  RETURN v_result::json;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_telegram_group_session_start()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.sponsored_tasks t
    WHERE t.id = NEW.task_id
      AND t.task_config->'channel_campaign'->>'campaign_type' = 'group'
  ) AND current_setting('app.telegram_group_start_rpc', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Telegram Group participation must use the server-side membership precheck';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_telegram_group_session_start ON public.task_sessions;
CREATE TRIGGER guard_telegram_group_session_start
  BEFORE INSERT ON public.task_sessions
  FOR EACH ROW EXECUTE FUNCTION private.guard_telegram_group_session_start();

CREATE OR REPLACE FUNCTION private.guard_telegram_channel_campaign_writes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
DECLARE
  v_is_campaign boolean;
  v_authorized boolean := COALESCE(current_setting('app.telegram_channel_campaign_rpc', true), '') = 'on';
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_is_campaign := OLD.task_config->'channel_campaign'->>'version' = '1';
    IF v_is_campaign AND NOT v_authorized THEN
      RAISE EXCEPTION 'Telegram campaigns cannot be deleted directly';
    END IF;
    RETURN OLD;
  END IF;

  v_is_campaign := NEW.task_config->'channel_campaign'->>'version' = '1'
    OR (TG_OP = 'UPDATE' AND OLD.task_config->'channel_campaign'->>'version' = '1');
  IF v_is_campaign AND NOT v_authorized THEN
    RAISE EXCEPTION 'Telegram campaigns must be changed through the campaign workflow';
  END IF;
  RETURN NEW;
END;
$$;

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
  IF NOT FOUND OR v_session.user_id <> p_user_id THEN RAISE EXCEPTION 'Task session not found'; END IF;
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
  v_deadline := now() + make_interval(hours => v_campaign.retention_hours);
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

REVOKE ALL ON FUNCTION private.create_telegram_campaign(text, uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.guard_telegram_group_session_start() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_telegram_channel_campaign(uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_telegram_group_campaign(uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_telegram_group_campaign_participation(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_telegram_channel_membership(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_telegram_channel_campaign(uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_telegram_group_campaign(uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_telegram_group_campaign_participation(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_telegram_channel_membership(uuid, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

CREATE TABLE IF NOT EXISTS public.telegram_advertiser_wizards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  telegram_user_id bigint NOT NULL,
  campaign_type text NOT NULL CHECK (campaign_type IN ('channel', 'group', 'bot')),
  step text NOT NULL,
  draft jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'collecting'
    CHECK (status IN ('collecting', 'submitted', 'cancelled')),
  campaign_task_id uuid REFERENCES public.sponsored_tasks(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS telegram_advertiser_wizards_one_active_per_profile
  ON public.telegram_advertiser_wizards(profile_id)
  WHERE status = 'collecting';
CREATE INDEX IF NOT EXISTS telegram_advertiser_wizards_expiry_idx
  ON public.telegram_advertiser_wizards(expires_at)
  WHERE status = 'collecting';

ALTER TABLE public.telegram_advertiser_wizards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_advertiser_wizards FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_advertiser_wizards TO service_role;

CREATE OR REPLACE FUNCTION public.start_telegram_advertiser_wizard(
  p_profile_id uuid,
  p_telegram_user_id bigint,
  p_campaign_type text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_campaign_type NOT IN ('channel', 'group', 'bot') THEN
    RAISE EXCEPTION 'Service authentication or campaign type is invalid';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_profile_id AND telegram_id = p_telegram_user_id
  ) OR NOT EXISTS (
    SELECT 1 FROM public.advertisers
    WHERE user_id = p_profile_id AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'A linked Telegram identity and active advertiser account are required';
  END IF;

  UPDATE public.telegram_advertiser_wizards
  SET status = 'cancelled', updated_at = now()
  WHERE profile_id = p_profile_id AND status = 'collecting';
  INSERT INTO public.telegram_advertiser_wizards(
    profile_id, telegram_user_id, campaign_type, step
  ) VALUES (p_profile_id, p_telegram_user_id, p_campaign_type, 'title')
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('success', true, 'wizard_id', v_id, 'step', 'title', 'version', 0);
END;
$$;

CREATE OR REPLACE FUNCTION public.save_telegram_advertiser_wizard(
  p_profile_id uuid,
  p_telegram_user_id bigint,
  p_wizard_id uuid,
  p_expected_version integer,
  p_step text,
  p_draft jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_row public.telegram_advertiser_wizards%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_step NOT IN (
       'title', 'description', 'destination_url', 'group_chat_id', 'instructions',
       'retention_hours', 'objective', 'action_description', 'integration_id', 'budget_usd',
       'countries', 'devices', 'expires_at', 'review'
     )
     OR jsonb_typeof(p_draft) <> 'object' THEN
    RAISE EXCEPTION 'Service authentication or wizard data is invalid';
  END IF;
  UPDATE public.telegram_advertiser_wizards
  SET step = p_step,
      draft = p_draft,
      version = version + 1,
      expires_at = now() + interval '24 hours',
      updated_at = now()
  WHERE id = p_wizard_id
    AND profile_id = p_profile_id
    AND telegram_user_id = p_telegram_user_id
    AND status = 'collecting'
    AND expires_at > now()
    AND version = p_expected_version
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Wizard is expired, stale, or belongs to another user';
  END IF;
  RETURN jsonb_build_object(
    'success', true, 'wizard_id', v_row.id, 'step', v_row.step,
    'draft', v_row.draft, 'version', v_row.version, 'campaign_type', v_row.campaign_type
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_telegram_advertiser_wizard(
  p_profile_id uuid,
  p_telegram_user_id bigint,
  p_wizard_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  UPDATE public.telegram_advertiser_wizards
  SET status = 'cancelled', updated_at = now(), version = version + 1
  WHERE id = p_wizard_id
    AND profile_id = p_profile_id
    AND telegram_user_id = p_telegram_user_id
    AND status = 'collecting';
  RETURN jsonb_build_object('success', true, 'cancelled', FOUND);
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
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  w public.telegram_advertiser_wizards%ROWTYPE;
  v_advertiser public.advertisers%ROWTYPE;
  v_result jsonb;
  v_task_id uuid;
  v_countries text[];
  v_devices text[];
  v_expires_at timestamptz;
  v_url text;
  v_campaign_status text;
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
    v_url := p_verified_destination_url;
    IF w.campaign_type = 'channel' THEN
      v_result := public.create_telegram_channel_campaign(
        p_profile_id, w.draft->>'title', w.draft->>'description', v_url,
        p_verified_chat_id, w.draft->>'instructions',
        (w.draft->>'retention_hours')::integer,
        (w.draft->>'budget_usd')::numeric, v_countries, v_devices, v_expires_at
      );
    ELSE
      v_result := public.create_telegram_group_campaign(
        p_profile_id, w.draft->>'title', w.draft->>'description', v_url,
        p_verified_chat_id, w.draft->>'instructions',
        (w.draft->>'retention_hours')::integer,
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
  UPDATE public.telegram_advertiser_wizards
  SET status = 'submitted', campaign_task_id = v_task_id, updated_at = now()
  WHERE id = w.id;
  RETURN v_result || jsonb_build_object('campaign_type', w.campaign_type);
END;
$$;

REVOKE ALL ON FUNCTION public.start_telegram_advertiser_wizard(uuid, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_telegram_advertiser_wizard(uuid, bigint, uuid, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_telegram_advertiser_wizard(uuid, bigint, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_telegram_advertiser_wizard(uuid, bigint, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_telegram_advertiser_wizard(uuid, bigint, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_telegram_advertiser_wizard(uuid, bigint, uuid, integer, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_telegram_advertiser_wizard(uuid, bigint, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_telegram_advertiser_wizard(uuid, bigint, uuid, text, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

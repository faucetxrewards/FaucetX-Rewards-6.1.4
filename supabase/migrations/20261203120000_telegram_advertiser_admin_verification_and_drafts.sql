BEGIN;

ALTER TABLE public.telegram_advertiser_wizards
  DROP CONSTRAINT IF EXISTS telegram_advertiser_wizards_status_check;

ALTER TABLE public.telegram_advertiser_wizards
  ADD CONSTRAINT telegram_advertiser_wizards_status_check
  CHECK (status IN ('collecting', 'saved_draft', 'submitted', 'cancelled'));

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
       'countries', 'devices', 'expires_at', 'verify_admin', 'review'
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

CREATE OR REPLACE FUNCTION public.save_telegram_advertiser_wizard_as_draft(
  p_profile_id uuid,
  p_telegram_user_id bigint,
  p_wizard_id uuid,
  p_expected_version integer
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_row public.telegram_advertiser_wizards%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  UPDATE public.telegram_advertiser_wizards
  SET status = 'saved_draft',
      step = CASE WHEN campaign_type IN ('channel', 'group') THEN 'verify_admin' ELSE step END,
      draft = CASE WHEN campaign_type IN ('channel', 'group')
        THEN draft - 'admin_verification' ELSE draft END,
      version = version + 1,
      expires_at = now() + interval '90 days',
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
    'success', true, 'wizard_id', v_row.id, 'status', v_row.status,
    'step', v_row.step, 'version', v_row.version
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.resume_telegram_advertiser_wizard(
  p_profile_id uuid,
  p_telegram_user_id bigint,
  p_wizard_id uuid,
  p_expected_version integer
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_row public.telegram_advertiser_wizards%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = p_profile_id AND telegram_id = p_telegram_user_id
     )
     OR NOT EXISTS (
       SELECT 1 FROM public.advertisers
       WHERE user_id = p_profile_id AND status = 'active'
     ) THEN
    RAISE EXCEPTION 'Service authentication or advertiser identity is invalid';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.telegram_advertiser_wizards
    WHERE profile_id = p_profile_id AND status = 'collecting'
      AND expires_at > now() AND id <> p_wizard_id
  ) THEN
    RAISE EXCEPTION 'Finish or save your current campaign setup before resuming another draft';
  END IF;
  UPDATE public.telegram_advertiser_wizards
  SET status = 'collecting',
      version = version + 1,
      expires_at = now() + interval '24 hours',
      updated_at = now()
  WHERE id = p_wizard_id
    AND profile_id = p_profile_id
    AND telegram_user_id = p_telegram_user_id
    AND status = 'saved_draft'
    AND expires_at > now()
    AND version = p_expected_version
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Saved draft is expired, stale, or belongs to another user';
  END IF;
  RETURN jsonb_build_object(
    'success', true, 'wizard_id', v_row.id, 'step', v_row.step,
    'draft', v_row.draft, 'version', v_row.version, 'campaign_type', v_row.campaign_type
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_telegram_advertiser_wizard_as_draft(uuid, bigint, uuid, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resume_telegram_advertiser_wizard(uuid, bigint, uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_telegram_advertiser_wizard_as_draft(uuid, bigint, uuid, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.resume_telegram_advertiser_wizard(uuid, bigint, uuid, integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

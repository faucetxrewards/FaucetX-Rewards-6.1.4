ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS telegram_chat_minimum_cpc_usd numeric(12,5) NOT NULL DEFAULT 0.00500,
  ADD COLUMN IF NOT EXISTS telegram_chat_platform_charge_usd numeric(12,5) NOT NULL DEFAULT 0.00239,
  ADD COLUMN IF NOT EXISTS telegram_bot_minimum_cpc_usd numeric(12,5) NOT NULL DEFAULT 0.00500,
  ADD COLUMN IF NOT EXISTS telegram_bot_platform_charge_usd numeric(12,5) NOT NULL DEFAULT 0.00239;

ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_telegram_chat_cpc_check CHECK (
    telegram_chat_minimum_cpc_usd >= 0.00500
    AND telegram_chat_platform_charge_usd >= 0
    AND telegram_chat_platform_charge_usd < telegram_chat_minimum_cpc_usd
  ),
  ADD CONSTRAINT platform_settings_telegram_bot_cpc_check CHECK (
    telegram_bot_minimum_cpc_usd >= 0.00500
    AND telegram_bot_platform_charge_usd >= 0
    AND telegram_bot_platform_charge_usd < telegram_bot_minimum_cpc_usd
  );

CREATE OR REPLACE VIEW public.telegram_campaign_pricing_view AS
SELECT
  exchange_rate_fcx_usd,
  telegram_channel_global_cpc_usd,
  telegram_channel_user_reward_usd,
  telegram_channel_base_commission_usd,
  telegram_channel_geography_surcharge_usd,
  telegram_channel_min_budget_usd,
  telegram_channel_max_budget_usd,
  telegram_channel_min_participants,
  telegram_channel_max_participants,
  telegram_channel_default_retention_hours,
  telegram_channel_min_retention_hours,
  telegram_channel_max_retention_hours,
  telegram_chat_minimum_cpc_usd,
  telegram_chat_platform_charge_usd,
  telegram_bot_minimum_cpc_usd,
  telegram_bot_platform_charge_usd
FROM public.platform_settings
WHERE id = 1;
ALTER VIEW public.telegram_campaign_pricing_view OWNER TO postgres;
GRANT SELECT ON public.telegram_campaign_pricing_view TO anon, authenticated;

ALTER TABLE public.telegram_channel_campaigns
  ADD COLUMN IF NOT EXISTS advertiser_cpc_usd numeric(12,5),
  ADD COLUMN IF NOT EXISTS daily_budget_usd numeric(20,8),
  ADD COLUMN IF NOT EXISTS live_pricing jsonb,
  ADD COLUMN IF NOT EXISTS pause_reason text,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS delete_requested_at timestamptz,
  ADD CONSTRAINT telegram_campaign_advertiser_cpc_check CHECK (
    advertiser_cpc_usd IS NULL OR advertiser_cpc_usd >= 0.00500
  ),
  ADD CONSTRAINT telegram_campaign_daily_budget_check CHECK (
    daily_budget_usd IS NULL OR daily_budget_usd > 0
  ),
  ADD CONSTRAINT telegram_campaign_pause_reason_check CHECK (
    pause_reason IS NULL OR pause_reason IN (
      'manual', 'daily_limit', 'budget_exhausted', 'deletion_pending', 'deleted'
    )
  );

UPDATE public.telegram_channel_campaigns
SET live_pricing = pricing_snapshot,
    advertiser_cpc_usd = CASE
      WHEN pricing_snapshot IS NOT NULL THEN
        round((
          (pricing_snapshot->>'targeted_cpc_usd')::numeric -
          COALESCE((pricing_snapshot->>'geography_surcharge_usd')::numeric, 0)
        ), 5)
      ELSE advertiser_cpc_usd
    END
WHERE pricing_snapshot IS NOT NULL AND live_pricing IS NULL;

UPDATE public.telegram_channel_campaigns c
SET pause_reason = 'manual'
FROM public.sponsored_tasks t
WHERE t.id = c.task_id AND t.status = 'paused' AND c.pause_reason IS NULL;

ALTER TABLE public.task_sessions
  ADD COLUMN IF NOT EXISTS campaign_reward_usd_snapshot numeric(20,8),
  ADD COLUMN IF NOT EXISTS campaign_platform_charge_usd_snapshot numeric(20,8),
  ADD COLUMN IF NOT EXISTS campaign_geography_surcharge_usd_snapshot numeric(20,8),
  ADD COLUMN IF NOT EXISTS campaign_cpc_usd_snapshot numeric(20,8),
  ADD COLUMN IF NOT EXISTS campaign_reward_fcx_snapshot numeric(20,4);

UPDATE public.task_sessions s
SET campaign_reward_usd_snapshot = (c.pricing_snapshot->>'user_reward_usd')::numeric,
    campaign_platform_charge_usd_snapshot = (c.pricing_snapshot->>'base_commission_usd')::numeric,
    campaign_geography_surcharge_usd_snapshot =
      COALESCE((c.pricing_snapshot->>'geography_surcharge_usd')::numeric, 0),
    campaign_cpc_usd_snapshot = (c.pricing_snapshot->>'targeted_cpc_usd')::numeric,
    campaign_reward_fcx_snapshot = (c.pricing_snapshot->>'reward_fcx')::numeric
FROM public.telegram_channel_campaigns c
WHERE s.task_id = c.task_id
  AND c.pricing_snapshot IS NOT NULL
  AND s.status IN ('in_progress', 'verification', 'verification_failed', 'pending_review', 'verified', 'retention_pending')
  AND s.campaign_cpc_usd_snapshot IS NULL;

ALTER TABLE public.telegram_channel_campaign_ledger
  DROP CONSTRAINT telegram_channel_campaign_ledger_entry_type_check,
  ADD CONSTRAINT telegram_channel_campaign_ledger_entry_type_check CHECK (
    entry_type = ANY (ARRAY[
      'reservation'::text, 'user_reward'::text, 'base_commission'::text,
      'geography_surcharge'::text, 'release'::text, 'funding'::text, 'refund'::text
    ])
  );

CREATE TABLE IF NOT EXISTS private.telegram_campaign_financial_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.telegram_channel_campaigns(task_id) ON DELETE RESTRICT,
  advertiser_id uuid NOT NULL REFERENCES public.advertisers(id) ON DELETE RESTRICT,
  transaction_type text NOT NULL CHECK (transaction_type IN ('funding', 'refund')),
  amount_usd numeric(20,8) NOT NULL CHECK (amount_usd > 0),
  idempotency_key text NOT NULL UNIQUE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telegram_campaign_financial_transactions_task_idx
  ON private.telegram_campaign_financial_transactions(task_id, created_at DESC);
ALTER TABLE private.telegram_campaign_financial_transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.telegram_campaign_financial_transactions FROM PUBLIC, anon, authenticated;
GRANT ALL ON private.telegram_campaign_financial_transactions TO service_role;

CREATE TABLE IF NOT EXISTS private.telegram_advertiser_campaign_action_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.telegram_channel_campaigns(task_id) ON DELETE RESTRICT,
  advertiser_id uuid NOT NULL REFERENCES public.advertisers(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  telegram_user_id bigint NOT NULL,
  action_type text NOT NULL CHECK (action_type IN ('funding', 'edit')),
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'cancelled', 'expired')),
  parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.telegram_advertiser_campaign_action_requests
  DROP CONSTRAINT IF EXISTS telegram_advertiser_campaign_action_requests_action_type_check,
  ADD CONSTRAINT telegram_advertiser_campaign_action_requests_action_type_check
    CHECK (action_type IN ('funding', 'edit', 'toggle')),
  ADD COLUMN IF NOT EXISTS result jsonb;
CREATE INDEX IF NOT EXISTS telegram_campaign_action_requests_pending_idx
  ON private.telegram_advertiser_campaign_action_requests(profile_id, telegram_user_id, created_at DESC)
  WHERE status = 'pending';
ALTER TABLE private.telegram_advertiser_campaign_action_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.telegram_advertiser_campaign_action_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON private.telegram_advertiser_campaign_action_requests TO service_role;

CREATE TABLE IF NOT EXISTS private.telegram_advertiser_campaign_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES public.telegram_channel_campaigns(task_id) ON DELETE RESTRICT,
  advertiser_id uuid NOT NULL REFERENCES public.advertisers(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  action text NOT NULL,
  old_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  new_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telegram_advertiser_campaign_audit_task_idx
  ON private.telegram_advertiser_campaign_audit(task_id, created_at DESC);
ALTER TABLE private.telegram_advertiser_campaign_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.telegram_advertiser_campaign_audit FROM PUBLIC, anon, authenticated;
GRANT ALL ON private.telegram_advertiser_campaign_audit TO service_role;

CREATE OR REPLACE FUNCTION private.create_telegram_campaign_priced(
  p_campaign_type text,
  p_advertiser_user_id uuid,
  p_title text,
  p_description text,
  p_destination_url text,
  p_chat_id text,
  p_instructions text,
  p_retention_hours integer,
  p_retention_required boolean,
  p_budget_usd numeric,
  p_advertiser_cpc_usd numeric,
  p_daily_budget_usd numeric,
  p_country_targeting text[],
  p_device_targeting text[],
  p_expires_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  a public.advertisers%ROWTYPE;
  s public.platform_settings%ROWTYPE;
  v_minimum_cpc numeric(12,5);
  v_platform_charge numeric(12,5);
  v_advertiser_cpc numeric(12,5);
  v_reward_usd numeric(12,5);
  v_geo numeric(12,5);
  v_targeted_cost numeric(12,5);
  v_participants integer;
  v_reward_fcx numeric(20,4);
  v_task_id uuid;
  v_countries text[] := COALESCE(p_country_targeting, ARRAY[]::text[]);
  v_devices text[] := COALESCE(p_device_targeting, ARRAY[]::text[]);
  v_destination_is_valid boolean;
  v_retention integer := CASE WHEN p_retention_required THEN p_retention_hours ELSE 1 END;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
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
    v_destination_is_valid :=
      p_destination_url ~ '^https://t\.me/[A-Za-z0-9_]{5,32}/?$'
      OR p_destination_url ~ '^https://t\.me/\+[A-Za-z0-9_-]{8,}/?$'
      OR p_destination_url ~ '^https://t\.me/joinchat/[A-Za-z0-9_-]{8,}/?$';
    v_destination_is_valid := COALESCE(v_destination_is_valid, false)
      AND p_chat_id ~ '^-?[0-9]{1,20}$';
  END IF;
  IF NOT COALESCE(v_destination_is_valid, false) THEN
    RAISE EXCEPTION 'Telegram destination or chat ID is invalid';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_countries) x WHERE x IS NULL OR x !~ '^[A-Z]{2}$')
     OR cardinality(v_countries) > 250
     OR EXISTS (SELECT 1 FROM unnest(v_devices) x WHERE x IS NULL OR x NOT IN ('mobile', 'desktop', 'tablet'))
     OR cardinality(v_devices) > 3 THEN
    RAISE EXCEPTION 'Campaign targeting is invalid';
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'Campaign end date must be in the future';
  END IF;
  IF p_budget_usd IS NULL OR p_budget_usd <> round(p_budget_usd, 8)
     OR p_budget_usd NOT BETWEEN 0.00000001 AND 1000000000 THEN
    RAISE EXCEPTION 'Campaign budget is invalid';
  END IF;
  IF p_daily_budget_usd IS NOT NULL AND (
       p_daily_budget_usd <= 0
       OR p_daily_budget_usd <> round(p_daily_budget_usd, 8)
       OR p_daily_budget_usd > p_budget_usd
     ) THEN
    RAISE EXCEPTION 'Daily budget must be positive and cannot exceed the total campaign budget';
  END IF;
  IF p_advertiser_cpc_usd IS NULL
     OR p_advertiser_cpc_usd <> round(p_advertiser_cpc_usd, 5) THEN
    RAISE EXCEPTION 'Advertiser CPC must be a USD amount with at most five decimal places';
  END IF;

  SELECT * INTO a FROM public.advertisers
  WHERE user_id = p_advertiser_user_id AND status = 'active'
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active advertiser account not found'; END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Campaign pricing or FCX conversion settings are unavailable';
  END IF;
  IF p_budget_usd NOT BETWEEN s.telegram_channel_min_budget_usd AND s.telegram_channel_max_budget_usd THEN
    RAISE EXCEPTION 'Campaign budget is outside administrator-configured limits';
  END IF;
  IF p_retention_required AND (
       p_retention_hours IS NULL OR
       p_retention_hours NOT BETWEEN s.telegram_channel_min_retention_hours
         AND s.telegram_channel_max_retention_hours
     ) THEN
    RAISE EXCEPTION 'Retention period is outside administrator-configured limits';
  END IF;
  v_minimum_cpc := CASE WHEN p_campaign_type = 'bot'
    THEN s.telegram_bot_minimum_cpc_usd ELSE s.telegram_chat_minimum_cpc_usd END;
  v_platform_charge := CASE WHEN p_campaign_type = 'bot'
    THEN s.telegram_bot_platform_charge_usd ELSE s.telegram_chat_platform_charge_usd END;
  v_advertiser_cpc := round(p_advertiser_cpc_usd, 5);
  IF v_advertiser_cpc < 0.00500 OR v_advertiser_cpc < v_minimum_cpc THEN
    RAISE EXCEPTION 'Advertiser CPC is below the administrator-configured minimum of $%', v_minimum_cpc;
  END IF;
  IF v_platform_charge < 0 OR v_platform_charge >= v_advertiser_cpc THEN
    RAISE EXCEPTION 'Platform charge must be less than advertiser CPC';
  END IF;
  v_reward_usd := v_advertiser_cpc - v_platform_charge;
  v_geo := CASE WHEN cardinality(v_countries) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_targeted_cost := v_advertiser_cpc + v_geo;
  IF p_daily_budget_usd IS NOT NULL AND p_daily_budget_usd < v_targeted_cost THEN
    RAISE EXCEPTION 'Daily budget must cover at least one verified completion';
  END IF;
  v_participants := LEAST(
    floor(p_budget_usd / v_targeted_cost)::integer,
    s.telegram_channel_max_participants
  );
  IF v_participants < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Budget cannot fund the minimum configured participant count';
  END IF;
  v_reward_fcx := round(v_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Participant reward converts to zero FCX'; END IF;
  IF a.wallet_balance < p_budget_usd THEN
    RAISE EXCEPTION 'Advertising Balance is insufficient for this campaign budget';
  END IF;

  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  INSERT INTO public.sponsored_tasks (
    advertiser_id, title, description, category, url, reward_amount, task_type,
    target_count, completed_count, budget, spent, status, verification_method,
    instructions, starts_at, expires_at, max_participants, country_targeting,
    device_targeting, task_config
  ) VALUES (
    a.id, btrim(p_title), btrim(p_description), 'telegram_join', p_destination_url,
    v_reward_fcx, 'join', v_participants, 0, 1000000000000000, 0,
    'pending_approval', 'automatic', btrim(p_instructions), now(), p_expires_at,
    2147483647, NULLIF(v_countries, ARRAY[]::text[]),
    NULLIF(v_devices, ARRAY[]::text[]),
    jsonb_build_object(
      'version', 1,
      'experience', 'watch_earn',
      'platform', 'telegram',
      'subcategory', CASE WHEN p_campaign_type = 'group' THEN 'Group join' ELSE 'Channel join' END,
      'channel_campaign', jsonb_build_object(
        'version', 1, 'campaign_type', p_campaign_type,
        'retention_hours', v_retention, 'retention_required', p_retention_required
      ),
      'reward', jsonb_build_object(
        'bonus_amount', 0, 'daily_user_limit', NULL,
        'estimated_completion_minutes', 1, 'allow_repeats', false, 'max_repeats', 1
      ),
      'targeting', jsonb_build_object(
        'countries', to_jsonb(v_countries), 'devices', to_jsonb(v_devices),
        'audience', 'all', 'user_limit', v_participants
      ),
      'verification', jsonb_build_object(
        'method', 'automatic',
        'telegram_chat_type', p_campaign_type,
        'telegram_chat_id', p_chat_id,
        'telegram_membership_status', 'any_member',
        'telegram_auto_verification_enabled', true
      )
    )
  ) RETURNING id INTO v_task_id;

  INSERT INTO public.telegram_channel_campaigns (
    task_id, advertiser_id, channel_url, channel_chat_id, budget_usd,
    retention_hours, retention_required, bot_access_verified_at, campaign_type,
    advertiser_cpc_usd, daily_budget_usd
  ) VALUES (
    v_task_id, a.id, btrim(p_destination_url), btrim(p_chat_id), round(p_budget_usd, 8),
    v_retention, p_retention_required, now(), p_campaign_type,
    v_advertiser_cpc, round(p_daily_budget_usd, 8)
  );
  RETURN jsonb_build_object(
    'success', true, 'task_id', v_task_id, 'status', 'pending_approval',
    'campaign_type', p_campaign_type, 'advertiser_cpc_usd', v_advertiser_cpc,
    'participant_reward_usd', v_reward_usd, 'platform_charge_usd', v_platform_charge,
    'geography_surcharge_usd', v_geo, 'targeted_cost_usd', v_targeted_cost,
    'max_participants', v_participants, 'budget_usd', p_budget_usd,
    'daily_budget_usd', p_daily_budget_usd, 'retention_hours', v_retention,
    'reward_fcx', v_reward_fcx, 'advertising_balance_usd', a.wallet_balance
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_telegram_channel_campaign_priced(
  p_advertiser_user_id uuid,
  p_title text,
  p_description text,
  p_channel_url text,
  p_channel_chat_id text,
  p_instructions text,
  p_retention_hours integer,
  p_retention_required boolean,
  p_budget_usd numeric,
  p_advertiser_cpc_usd numeric,
  p_daily_budget_usd numeric,
  p_country_targeting text[] DEFAULT ARRAY[]::text[],
  p_device_targeting text[] DEFAULT ARRAY[]::text[],
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path = public, private
AS $$
  SELECT private.create_telegram_campaign_priced(
    'channel', p_advertiser_user_id, p_title, p_description, p_channel_url,
    p_channel_chat_id, p_instructions, p_retention_hours, p_retention_required,
    p_budget_usd, p_advertiser_cpc_usd, p_daily_budget_usd,
    p_country_targeting, p_device_targeting, p_expires_at
  )
$$;

CREATE OR REPLACE FUNCTION public.create_telegram_group_campaign_priced(
  p_advertiser_user_id uuid,
  p_title text,
  p_description text,
  p_group_url text,
  p_group_chat_id text,
  p_instructions text,
  p_retention_hours integer,
  p_retention_required boolean,
  p_budget_usd numeric,
  p_advertiser_cpc_usd numeric,
  p_daily_budget_usd numeric,
  p_country_targeting text[] DEFAULT ARRAY[]::text[],
  p_device_targeting text[] DEFAULT ARRAY[]::text[],
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path = public, private
AS $$
  SELECT private.create_telegram_campaign_priced(
    'group', p_advertiser_user_id, p_title, p_description, p_group_url,
    p_group_chat_id, p_instructions, p_retention_hours, p_retention_required,
    p_budget_usd, p_advertiser_cpc_usd, p_daily_budget_usd,
    p_country_targeting, p_device_targeting, p_expires_at
  )
$$;

REVOKE ALL ON FUNCTION private.create_telegram_campaign_priced(text, uuid, text, text, text, text, text, integer, boolean, numeric, numeric, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_telegram_channel_campaign_priced(uuid, text, text, text, text, text, integer, boolean, numeric, numeric, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_telegram_group_campaign_priced(uuid, text, text, text, text, text, integer, boolean, numeric, numeric, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_telegram_channel_campaign_priced(uuid, text, text, text, text, text, integer, boolean, numeric, numeric, numeric, text[], text[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_telegram_group_campaign_priced(uuid, text, text, text, text, text, integer, boolean, numeric, numeric, numeric, text[], text[], timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.create_telegram_channel_campaign(uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_telegram_group_campaign(uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_telegram_bot_campaign_priced(
  p_advertiser_user_id uuid,
  p_integration_id uuid,
  p_title text,
  p_description text,
  p_bot_url text,
  p_bot_username text,
  p_instructions text,
  p_objective text,
  p_action_description text,
  p_affiliate_tracking_status text,
  p_budget_usd numeric,
  p_advertiser_cpc_usd numeric,
  p_daily_budget_usd numeric,
  p_country_targeting text[] DEFAULT ARRAY[]::text[],
  p_device_targeting text[] DEFAULT ARRAY[]::text[],
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  s public.platform_settings%ROWTYPE;
  v_countries text[] := COALESCE(p_country_targeting, ARRAY[]::text[]);
  v_cpc numeric(12,5);
  v_platform_charge numeric(12,5);
  v_geo numeric(12,5);
  v_participants integer;
  v_result jsonb;
  v_task_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bot campaign pricing settings are unavailable'; END IF;
  IF p_advertiser_cpc_usd IS NULL
     OR p_advertiser_cpc_usd <> round(p_advertiser_cpc_usd, 5) THEN
    RAISE EXCEPTION 'Advertiser CPC must have at most five decimal places';
  END IF;
  v_cpc := p_advertiser_cpc_usd;
  v_platform_charge := s.telegram_bot_platform_charge_usd;
  IF v_cpc < GREATEST(0.00500, s.telegram_bot_minimum_cpc_usd)
     OR v_platform_charge < 0 OR v_platform_charge >= v_cpc THEN
    RAISE EXCEPTION 'Advertiser CPC is below the configured minimum or platform charge';
  END IF;
  IF p_budget_usd IS NULL OR p_budget_usd <> round(p_budget_usd, 8)
     OR p_budget_usd <= 0 THEN
    RAISE EXCEPTION 'Campaign budget must be positive with at most eight decimal places';
  END IF;
  IF p_daily_budget_usd IS NOT NULL AND (
       p_daily_budget_usd <= 0
       OR p_daily_budget_usd > p_budget_usd
       OR p_daily_budget_usd <> round(p_daily_budget_usd, 8)
     ) THEN
    RAISE EXCEPTION 'Daily budget must be positive and cannot exceed total budget';
  END IF;
  v_geo := CASE WHEN cardinality(v_countries) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  IF p_daily_budget_usd IS NOT NULL AND p_daily_budget_usd < v_cpc + v_geo THEN
    RAISE EXCEPTION 'Daily budget must cover at least one verified completion';
  END IF;
  IF p_budget_usd NOT BETWEEN s.telegram_channel_min_budget_usd AND s.telegram_channel_max_budget_usd THEN
    RAISE EXCEPTION 'Campaign budget is outside administrator-configured limits';
  END IF;
  v_participants := LEAST(
    floor(p_budget_usd / (v_cpc + v_geo))::integer,
    s.telegram_channel_max_participants
  );
  IF v_participants < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Budget cannot fund the minimum configured participant count';
  END IF;
  v_result := public.create_telegram_bot_campaign(
    p_advertiser_user_id, p_integration_id, p_title, p_description, p_bot_url,
    p_bot_username, p_instructions, p_objective, p_action_description,
    p_affiliate_tracking_status, p_budget_usd, v_countries,
    p_device_targeting, p_expires_at
  );
  IF COALESCE((v_result->>'success')::boolean, false) IS NOT TRUE THEN
    RETURN v_result;
  END IF;
  v_task_id := NULLIF(v_result->>'task_id', '')::uuid;
  UPDATE public.telegram_channel_campaigns
  SET advertiser_cpc_usd = v_cpc,
      daily_budget_usd = p_daily_budget_usd,
      updated_at = now()
  WHERE task_id = v_task_id AND campaign_type = 'bot';
  IF NOT FOUND THEN RAISE EXCEPTION 'Created Bot campaign pricing could not be saved'; END IF;
  RETURN v_result || jsonb_build_object(
    'advertiser_cpc_usd', v_cpc,
    'participant_reward_usd', v_cpc - v_platform_charge,
    'platform_charge_usd', v_platform_charge,
    'geography_surcharge_usd', v_geo,
    'targeted_cost_usd', v_cpc + v_geo,
    'daily_budget_usd', p_daily_budget_usd
  );
END;
$$;
REVOKE ALL ON FUNCTION public.create_telegram_bot_campaign_priced(uuid, uuid, text, text, text, text, text, text, text, text, numeric, numeric, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_telegram_bot_campaign_priced(uuid, uuid, text, text, text, text, text, text, text, text, numeric, numeric, numeric, text[], text[], timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.create_telegram_bot_campaign(uuid, uuid, text, text, text, text, text, text, text, text, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated, service_role;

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
  a public.advertisers%ROWTYPE;
  s public.platform_settings%ROWTYPE;
  v_result jsonb;
  v_task_id uuid;
  v_countries text[];
  v_devices text[];
  v_expires_at timestamptz;
  v_retention_required boolean;
  v_retention_hours integer;
  v_budget numeric(20,8);
  v_daily_budget numeric(20,8);
  v_raw_cpc numeric;
  v_cpc numeric(12,5);
  v_minimum_cpc numeric(12,5);
  v_platform_charge numeric(12,5);
  v_geo numeric(12,5);
  v_participants integer;
  v_campaign_type text;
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
    SELECT status INTO v_campaign_type
    FROM public.sponsored_tasks WHERE id = w.campaign_task_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Submitted campaign record is unavailable'; END IF;
    RETURN jsonb_build_object(
      'success', true, 'duplicate', true, 'task_id', w.campaign_task_id,
      'status', v_campaign_type, 'campaign_type', w.campaign_type
    );
  END IF;
  IF w.status <> 'collecting' OR w.expires_at <= now() OR w.step <> 'review' THEN
    RAISE EXCEPTION 'Advertiser wizard is not ready to submit';
  END IF;
  SELECT * INTO a FROM public.advertisers
  WHERE user_id = p_profile_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active advertiser account not found'; END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campaign pricing settings are unavailable'; END IF;

  v_campaign_type := w.campaign_type;
  v_budget := (w.draft->>'budget_usd')::numeric;
  v_daily_budget := NULLIF(w.draft->>'daily_budget_usd', '')::numeric;
  v_raw_cpc := (w.draft->>'cpc_usd')::numeric;
  v_countries := ARRAY(SELECT jsonb_array_elements_text(COALESCE(w.draft->'countries', '[]'::jsonb)));
  v_devices := ARRAY(SELECT jsonb_array_elements_text(COALESCE(w.draft->'devices', '[]'::jsonb)));
  v_expires_at := NULLIF(w.draft->>'expires_at', '')::timestamptz;
  v_minimum_cpc := CASE WHEN v_campaign_type = 'bot'
    THEN s.telegram_bot_minimum_cpc_usd ELSE s.telegram_chat_minimum_cpc_usd END;
  v_platform_charge := CASE WHEN v_campaign_type = 'bot'
    THEN s.telegram_bot_platform_charge_usd ELSE s.telegram_chat_platform_charge_usd END;
  IF v_raw_cpc IS NULL OR v_raw_cpc <> round(v_raw_cpc, 5) THEN
    RAISE EXCEPTION 'Advertiser CPC must have at most five decimal places';
  END IF;
  v_cpc := v_raw_cpc;
  IF v_cpc < GREATEST(0.00500, v_minimum_cpc) THEN
    RAISE EXCEPTION 'Advertiser CPC is below the administrator-configured minimum of $%', v_minimum_cpc;
  END IF;
  IF v_platform_charge < 0 OR v_platform_charge >= v_cpc THEN
    RAISE EXCEPTION 'Platform charge must be less than advertiser CPC';
  END IF;
  IF v_daily_budget IS NOT NULL AND (
       v_daily_budget <= 0 OR round(v_daily_budget, 8) > round(v_budget, 8)
     ) THEN
    RAISE EXCEPTION 'Daily budget must be positive and cannot exceed total budget';
  END IF;
  IF v_budget NOT BETWEEN s.telegram_channel_min_budget_usd AND s.telegram_channel_max_budget_usd
     OR (v_expires_at IS NOT NULL AND v_expires_at <= now()) THEN
    RAISE EXCEPTION 'Campaign budget or end date is outside current limits';
  END IF;
  v_geo := CASE WHEN cardinality(v_countries) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_participants := LEAST(
    floor(v_budget / (v_cpc + v_geo))::integer,
    s.telegram_channel_max_participants
  );
  IF v_participants < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Campaign budget cannot fund the minimum configured participant count';
  END IF;
  IF a.wallet_balance < v_budget THEN
    RAISE EXCEPTION 'Advertising Balance is insufficient for this campaign budget';
  END IF;

  IF v_campaign_type IN ('channel', 'group') THEN
    IF p_verified_chat_id IS NULL OR p_verified_destination_url IS NULL
       OR w.draft->'admin_verification'->>'wizard_id' <> w.id::text
       OR (w.draft->'admin_verification'->>'wizard_version')::integer <> w.version
       OR w.draft->'admin_verification'->>'chat_id' <> p_verified_chat_id
       OR w.draft->'admin_verification'->>'destination_url' <> p_verified_destination_url THEN
      RAISE EXCEPTION 'Verified chat identity does not match the current campaign review';
    END IF;
    v_retention_required := COALESCE((w.draft->>'retention_required')::boolean, true);
    IF v_retention_required THEN
      v_retention_hours := (w.draft->>'retention_hours')::integer;
    ELSE
      v_retention_hours := s.telegram_channel_min_retention_hours;
    END IF;
    IF v_retention_required AND v_retention_hours NOT BETWEEN
         s.telegram_channel_min_retention_hours AND s.telegram_channel_max_retention_hours THEN
      RAISE EXCEPTION 'Retention period is outside administrator-configured limits';
    END IF;
    IF v_campaign_type = 'channel' THEN
      v_result := public.create_telegram_channel_campaign_priced(
        p_profile_id, w.draft->>'title', w.draft->>'description',
        p_verified_destination_url, p_verified_chat_id, w.draft->>'instructions',
        v_retention_hours, v_retention_required, v_budget, v_cpc, v_daily_budget,
        v_countries, v_devices, v_expires_at
      );
    ELSE
      v_result := public.create_telegram_group_campaign_priced(
        p_profile_id, w.draft->>'title', w.draft->>'description',
        p_verified_destination_url, p_verified_chat_id, w.draft->>'instructions',
        v_retention_hours, v_retention_required, v_budget, v_cpc, v_daily_budget,
        v_countries, v_devices, v_expires_at
      );
    END IF;
  ELSIF v_campaign_type = 'bot' THEN
    IF p_verified_destination_url IS NULL OR p_bot_username IS NULL THEN
      RAISE EXCEPTION 'Verified Telegram Bot identity and destination are required';
    END IF;
    v_result := public.create_telegram_bot_campaign_priced(
      p_profile_id, (w.draft->>'integration_id')::uuid,
      w.draft->>'title', w.draft->>'description', p_verified_destination_url,
      p_bot_username, w.draft->>'instructions', w.draft->>'objective',
      w.draft->>'action_description', p_affiliate_tracking_status,
      v_budget, v_cpc, v_daily_budget, v_countries, v_devices, v_expires_at
    );
  ELSE
    RAISE EXCEPTION 'Unsupported advertiser campaign type';
  END IF;
  IF COALESCE((v_result->>'success')::boolean, false) IS NOT TRUE THEN
    RETURN v_result;
  END IF;
  v_task_id := NULLIF(v_result->>'task_id', '')::uuid;
  IF v_task_id IS NULL THEN RAISE EXCEPTION 'Campaign creation returned no task ID'; END IF;

  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  UPDATE public.telegram_channel_campaigns
  SET advertiser_cpc_usd = v_cpc, daily_budget_usd = v_daily_budget,
      retention_required = COALESCE(v_retention_required, true), updated_at = now()
  WHERE task_id = v_task_id AND advertiser_id = a.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Created campaign pricing could not be saved'; END IF;
  UPDATE public.telegram_advertiser_wizards
  SET status = 'submitted', campaign_task_id = v_task_id, updated_at = now()
  WHERE id = w.id;
  RETURN v_result || jsonb_build_object(
    'campaign_type', w.campaign_type,
    'advertiser_cpc_usd', v_cpc,
    'daily_budget_usd', v_daily_budget,
    'retention_required', CASE WHEN w.campaign_type IN ('channel', 'group')
      THEN v_retention_required ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_telegram_channel_campaign(
  p_task_id uuid,
  p_admin_user_id uuid,
  p_verified_chat_id text,
  p_bot_status text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  t public.sponsored_tasks%ROWTYPE;
  c public.telegram_channel_campaigns%ROWTYPE;
  a public.advertisers%ROWTYPE;
  s public.platform_settings%ROWTYPE;
  v_advertiser_cpc numeric(12,5);
  v_platform_charge numeric(12,5);
  v_reward_usd numeric(12,5);
  v_geo numeric(12,5);
  v_targeted_cost numeric(12,5);
  v_users integer;
  v_reward_fcx numeric(20,4);
  v_snapshot jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Authorized administrator and service authentication required';
  END IF;
  IF p_bot_status NOT IN ('administrator', 'creator') THEN
    RAISE EXCEPTION 'The FaucetX verification bot must be a chat administrator';
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR c.campaign_type NOT IN ('channel', 'group')
     OR t.task_config->'channel_campaign'->>'version' <> '1' THEN
    RAISE EXCEPTION 'Telegram Chat campaign not found';
  END IF;
  IF t.status <> 'pending_approval' OR c.pricing_snapshot IS NOT NULL
     OR c.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Campaign is not awaiting approval';
  END IF;
  IF c.channel_chat_id <> p_verified_chat_id THEN
    RAISE EXCEPTION 'Verified Telegram chat does not match the campaign';
  END IF;
  SELECT * INTO a FROM public.advertisers WHERE id = c.advertiser_id FOR UPDATE;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF a.status <> 'active' OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Advertiser or pricing configuration is unavailable';
  END IF;
  IF c.budget_usd NOT BETWEEN s.telegram_channel_min_budget_usd AND s.telegram_channel_max_budget_usd
     OR (c.retention_required AND c.retention_hours NOT BETWEEN
         s.telegram_channel_min_retention_hours AND s.telegram_channel_max_retention_hours) THEN
    RAISE EXCEPTION 'Campaign is outside current administrator-configured limits';
  END IF;
  v_platform_charge := CASE WHEN c.advertiser_cpc_usd IS NULL
    THEN s.telegram_channel_base_commission_usd ELSE s.telegram_chat_platform_charge_usd END;
  v_advertiser_cpc := COALESCE(c.advertiser_cpc_usd, s.telegram_channel_global_cpc_usd);
  IF c.advertiser_cpc_usd IS NOT NULL AND (
       v_advertiser_cpc < GREATEST(0.00500, s.telegram_chat_minimum_cpc_usd)
       OR v_advertiser_cpc <> round(v_advertiser_cpc, 5)
     ) THEN
    RAISE EXCEPTION 'Advertiser CPC is below the administrator-configured minimum';
  END IF;
  IF v_platform_charge < 0 OR v_platform_charge >= v_advertiser_cpc THEN
    RAISE EXCEPTION 'Platform charge must be less than advertiser CPC';
  END IF;
  v_reward_usd := v_advertiser_cpc - v_platform_charge;
  v_geo := CASE WHEN COALESCE(cardinality(t.country_targeting), 0) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_targeted_cost := v_advertiser_cpc + v_geo;
  v_users := LEAST(
    floor(c.budget_usd / v_targeted_cost)::integer,
    s.telegram_channel_max_participants
  );
  IF v_users < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Campaign budget no longer funds the minimum configured participant count';
  END IF;
  IF a.wallet_balance < c.budget_usd THEN
    RAISE EXCEPTION 'Advertising Balance is insufficient to reserve the campaign budget';
  END IF;
  v_reward_fcx := round(v_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Participant reward converts to zero FCX'; END IF;
  v_snapshot := jsonb_build_object(
    'currency', 'USD', 'advertiser_cpc_usd', v_advertiser_cpc,
    'user_reward_usd', v_reward_usd, 'participant_reward_usd', v_reward_usd,
    'platform_charge_usd', v_platform_charge, 'base_commission_usd', v_platform_charge,
    'geography_surcharge_usd', v_geo, 'targeted_cpc_usd', v_targeted_cost,
    'exchange_rate_fcx_usd', s.exchange_rate_fcx_usd, 'reward_fcx', v_reward_fcx,
    'max_participants', v_users, 'budget_usd', c.budget_usd,
    'daily_budget_usd', c.daily_budget_usd, 'approved_at', now(),
    'campaign_type', c.campaign_type
  );
  UPDATE public.advertisers
  SET wallet_balance = wallet_balance - c.budget_usd, updated_at = now()
  WHERE id = a.id AND wallet_balance >= c.budget_usd;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unable to reserve Advertising Balance'; END IF;
  UPDATE public.telegram_channel_campaigns
  SET pricing_snapshot = v_snapshot, live_pricing = v_snapshot,
      advertiser_cpc_usd = v_advertiser_cpc,
      reserved_budget_usd = c.budget_usd, bot_access_verified_at = now(), updated_at = now()
  WHERE task_id = p_task_id;
  INSERT INTO public.telegram_channel_campaign_ledger(task_id, entry_type, amount_usd, metadata)
  VALUES (p_task_id, 'reservation', c.budget_usd, v_snapshot);
  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  UPDATE public.sponsored_tasks
  SET reward_amount = v_reward_fcx, max_participants = 2147483647,
      target_count = 2147483647, budget = 1000000000000000,
      status = 'active', starts_at = now(),
      task_config = jsonb_set(
        jsonb_set(task_config, '{channel_campaign,pricing_snapshot}', v_snapshot, true),
        '{targeting,user_limit}', to_jsonb(2147483647), true
      )
  WHERE id = p_task_id;
  RETURN jsonb_build_object('success', true, 'status', 'active', 'pricing_snapshot', v_snapshot);
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_telegram_bot_campaign(
  p_task_id uuid,
  p_admin_user_id uuid,
  p_integration_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  t public.sponsored_tasks%ROWTYPE;
  c public.telegram_channel_campaigns%ROWTYPE;
  a public.advertisers%ROWTYPE;
  s public.platform_settings%ROWTYPE;
  i public.telegram_bot_integrations%ROWTYPE;
  v_advertiser_cpc numeric(12,5);
  v_platform_charge numeric(12,5);
  v_reward_usd numeric(12,5);
  v_geo numeric(12,5);
  v_targeted_cost numeric(12,5);
  v_users integer;
  v_reward_fcx numeric(20,4);
  v_snapshot jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Authorized administrator and service authentication required';
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR c.campaign_type <> 'bot' OR t.status <> 'pending_approval'
     OR c.pricing_snapshot IS NOT NULL OR c.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Telegram Bot campaign is not awaiting approval';
  END IF;
  IF c.bot_integration_id <> p_integration_id THEN
    RAISE EXCEPTION 'Campaign bot integration does not match';
  END IF;
  SELECT * INTO i FROM public.telegram_bot_integrations
  WHERE id = c.bot_integration_id AND advertiser_id = c.advertiser_id
    AND status = 'active' AND identity_verified_at IS NOT NULL AND last_tested_at IS NOT NULL
  FOR SHARE;
  IF NOT FOUND OR i.bot_id::text <> c.channel_chat_id
     OR lower(i.bot_username) <> lower(c.bot_username) THEN
    RAISE EXCEPTION 'Advertiser bot integration is not active or verified';
  END IF;
  SELECT * INTO a FROM public.advertisers WHERE id = c.advertiser_id FOR UPDATE;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF a.status <> 'active' OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Advertiser or pricing configuration is unavailable';
  END IF;
  IF c.budget_usd NOT BETWEEN s.telegram_channel_min_budget_usd AND s.telegram_channel_max_budget_usd THEN
    RAISE EXCEPTION 'Campaign is outside current administrator-configured limits';
  END IF;
  v_platform_charge := CASE WHEN c.advertiser_cpc_usd IS NULL
    THEN s.telegram_channel_base_commission_usd ELSE s.telegram_bot_platform_charge_usd END;
  v_advertiser_cpc := COALESCE(c.advertiser_cpc_usd, s.telegram_channel_global_cpc_usd);
  IF c.advertiser_cpc_usd IS NOT NULL AND (
       v_advertiser_cpc < GREATEST(0.00500, s.telegram_bot_minimum_cpc_usd)
       OR v_advertiser_cpc <> round(v_advertiser_cpc, 5)
     ) THEN
    RAISE EXCEPTION 'Advertiser CPC is below the administrator-configured minimum';
  END IF;
  IF v_platform_charge < 0 OR v_platform_charge >= v_advertiser_cpc THEN
    RAISE EXCEPTION 'Platform charge must be less than advertiser CPC';
  END IF;
  v_reward_usd := v_advertiser_cpc - v_platform_charge;
  v_geo := CASE WHEN COALESCE(cardinality(t.country_targeting), 0) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_targeted_cost := v_advertiser_cpc + v_geo;
  v_users := LEAST(
    floor(c.budget_usd / v_targeted_cost)::integer,
    s.telegram_channel_max_participants
  );
  IF v_users < s.telegram_channel_min_participants OR a.wallet_balance < c.budget_usd THEN
    RAISE EXCEPTION 'Campaign budget or Advertising Balance is insufficient';
  END IF;
  v_reward_fcx := round(v_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Participant reward converts to zero FCX'; END IF;
  v_snapshot := jsonb_build_object(
    'currency', 'USD', 'advertiser_cpc_usd', v_advertiser_cpc,
    'user_reward_usd', v_reward_usd, 'participant_reward_usd', v_reward_usd,
    'platform_charge_usd', v_platform_charge, 'base_commission_usd', v_platform_charge,
    'geography_surcharge_usd', v_geo, 'targeted_cpc_usd', v_targeted_cost,
    'exchange_rate_fcx_usd', s.exchange_rate_fcx_usd, 'reward_fcx', v_reward_fcx,
    'max_participants', v_users, 'budget_usd', c.budget_usd,
    'daily_budget_usd', c.daily_budget_usd, 'approved_at', now(), 'campaign_type', 'bot'
  );
  UPDATE public.advertisers
  SET wallet_balance = wallet_balance - c.budget_usd, updated_at = now()
  WHERE id = a.id AND wallet_balance >= c.budget_usd;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unable to reserve Advertising Balance'; END IF;
  UPDATE public.telegram_channel_campaigns
  SET pricing_snapshot = v_snapshot, live_pricing = v_snapshot,
      advertiser_cpc_usd = v_advertiser_cpc,
      reserved_budget_usd = c.budget_usd, bot_access_verified_at = now(), updated_at = now()
  WHERE task_id = p_task_id;
  INSERT INTO public.telegram_channel_campaign_ledger(task_id, entry_type, amount_usd, metadata)
  VALUES (p_task_id, 'reservation', c.budget_usd, v_snapshot);
  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  UPDATE public.sponsored_tasks
  SET reward_amount = v_reward_fcx, max_participants = 2147483647,
      target_count = 2147483647, budget = 1000000000000000,
      status = 'active', starts_at = now(),
      task_config = jsonb_set(
        jsonb_set(task_config, '{channel_campaign,pricing_snapshot}', v_snapshot, true),
        '{targeting,user_limit}', to_jsonb(2147483647), true
      )
  WHERE id = p_task_id;
  RETURN jsonb_build_object('success', true, 'status', 'active', 'pricing_snapshot', v_snapshot);
END;
$$;

CREATE OR REPLACE FUNCTION private.finish_telegram_advertiser_campaign_deletion(p_task_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  c public.telegram_channel_campaigns%ROWTYPE;
  t public.sponsored_tasks%ROWTYPE;
  v_refund numeric(20,8);
  v_transaction_id uuid;
  v_advertising_balance numeric(20,8);
BEGIN
  SELECT * INTO t FROM public.sponsored_tasks
  WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', true, 'status', 'deleted', 'duplicate', true);
  END IF;
  SELECT * INTO c FROM public.telegram_channel_campaigns
  WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR c.deleted_at IS NOT NULL OR c.delete_requested_at IS NULL THEN
    RETURN jsonb_build_object('success', true, 'status', 'deleted', 'duplicate', true);
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.task_sessions
    WHERE task_id = p_task_id
      AND status IN (
        'in_progress', 'verification', 'verification_failed', 'pending_review',
        'verified', 'retention_pending'
      )
  ) THEN
    RETURN jsonb_build_object('success', true, 'status', 'deletion_pending');
  END IF;

  v_refund := CASE WHEN c.pricing_snapshot IS NULL THEN 0
    ELSE GREATEST(0, c.reserved_budget_usd - c.spent_usd - c.released_usd) END;
  IF v_refund > 0 THEN
    INSERT INTO private.telegram_campaign_financial_transactions(
      task_id, advertiser_id, transaction_type, amount_usd, idempotency_key, metadata
    ) VALUES (
      p_task_id, c.advertiser_id, 'refund', v_refund,
      'delete-refund:' || p_task_id::text,
      jsonb_build_object('reason', 'advertiser_deleted_campaign')
    )
    ON CONFLICT (idempotency_key) DO NOTHING
    RETURNING id INTO v_transaction_id;
    IF v_transaction_id IS NULL THEN
      RAISE EXCEPTION 'Campaign refund was already recorded without final deletion';
    END IF;
    UPDATE public.advertisers
    SET wallet_balance = wallet_balance + v_refund, updated_at = now()
    WHERE id = c.advertiser_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Advertiser account is unavailable for refund'; END IF;
    UPDATE public.telegram_channel_campaigns
    SET released_usd = released_usd + v_refund, updated_at = now()
    WHERE task_id = p_task_id;
    INSERT INTO public.telegram_channel_campaign_ledger(
      task_id, entry_type, amount_usd, metadata
    ) VALUES (
      p_task_id, 'refund', v_refund,
      jsonb_build_object('transaction_id', v_transaction_id, 'reason', 'advertiser_deleted_campaign')
    );
  END IF;

  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  UPDATE public.telegram_channel_campaigns
  SET deleted_at = now(), pause_reason = 'deleted', updated_at = now()
  WHERE task_id = p_task_id;
  UPDATE public.sponsored_tasks
  SET status = 'cancelled'
  WHERE id = p_task_id AND status <> 'cancelled';
  RETURN jsonb_build_object(
    'success', true, 'status', 'deleted', 'refunded_usd', v_refund,
    'advertiser_id', c.advertiser_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.finalize_deleted_telegram_campaign_after_session()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status NOT IN (
       'in_progress', 'verification', 'verification_failed', 'pending_review',
       'verified', 'retention_pending'
     )
     AND EXISTS (
       SELECT 1 FROM public.telegram_channel_campaigns
       WHERE task_id = NEW.task_id
         AND delete_requested_at IS NOT NULL
         AND deleted_at IS NULL
     ) THEN
    PERFORM private.finish_telegram_advertiser_campaign_deletion(NEW.task_id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.finalize_telegram_campaign_deletions()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_campaign record;
  v_session record;
  v_count integer := 0;
BEGIN
  FOR v_campaign IN
    SELECT task_id
    FROM public.telegram_channel_campaigns
    WHERE delete_requested_at IS NOT NULL AND deleted_at IS NULL
  LOOP
    FOR v_session IN
      SELECT id
      FROM public.task_sessions
      WHERE task_id = v_campaign.task_id
        AND expires_at IS NOT NULL
        AND expires_at <= now()
        AND status IN (
          'in_progress', 'verification', 'verification_failed', 'pending_review',
          'verified', 'retention_pending'
        )
      FOR UPDATE SKIP LOCKED
    LOOP
      UPDATE public.task_sessions
      SET status = 'expired',
          last_error = 'Campaign deletion expired this pending verification',
          last_error_code = 'campaign_deleted',
          updated_at = now()
      WHERE id = v_session.id;
    END LOOP;
    PERFORM private.finish_telegram_advertiser_campaign_deletion(v_campaign.task_id);
    IF EXISTS (
      SELECT 1 FROM public.telegram_channel_campaigns
      WHERE task_id = v_campaign.task_id AND deleted_at IS NOT NULL
    ) THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

DROP TRIGGER IF EXISTS telegram_campaign_finalize_deletion_after_session
  ON public.task_sessions;
CREATE TRIGGER telegram_campaign_finalize_deletion_after_session
AFTER UPDATE OF status ON public.task_sessions
FOR EACH ROW
EXECUTE FUNCTION private.finalize_deleted_telegram_campaign_after_session();

CREATE OR REPLACE FUNCTION public.manage_telegram_advertiser_campaign(
  p_profile_id uuid,
  p_telegram_user_id bigint,
  p_task_id uuid,
  p_action text,
  p_request_key text,
  p_amount_usd numeric DEFAULT NULL,
  p_changes jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_advertiser_id uuid;
  v_task public.sponsored_tasks%ROWTYPE;
  v_campaign public.telegram_channel_campaigns%ROWTYPE;
  v_request private.telegram_advertiser_campaign_action_requests%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_pricing jsonb;
  v_field text;
  v_value text;
  v_result jsonb;
  v_old jsonb;
  v_new jsonb;
  v_transaction_id uuid;
  v_minimum_cpc numeric(12,5);
  v_cpc numeric(12,5);
  v_platform_charge numeric(12,5);
  v_reward_usd numeric(12,5);
  v_reward_fcx numeric(20,4);
  v_geo numeric(12,5);
  v_targeted_cost numeric(12,5);
  v_remaining numeric(20,8);
  v_daily_spent numeric(20,8);
  v_daily_limit numeric(20,8);
  v_advertising_balance numeric(20,8);
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_profile_id IS NULL OR p_telegram_user_id IS NULL
     OR p_task_id IS NULL OR p_action IS NULL
     OR p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 1 AND 160
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = p_profile_id AND telegram_id = p_telegram_user_id
     ) THEN
    RAISE EXCEPTION 'Authenticated advertiser Telegram identity required';
  END IF;
  SELECT id INTO v_advertiser_id FROM public.advertisers
  WHERE user_id = p_profile_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Active advertiser account not found'; END IF;
  SELECT * INTO v_task FROM public.sponsored_tasks
  WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO v_campaign FROM public.telegram_channel_campaigns
  WHERE task_id = p_task_id AND advertiser_id = v_advertiser_id FOR UPDATE;
  IF NOT FOUND OR v_task.task_config->'channel_campaign'->>'version' <> '1' THEN
    RAISE EXCEPTION 'Advertiser campaign not found';
  END IF;

  IF p_action IN ('fund_prompt', 'edit_prompt', 'toggle') THEN
    SELECT * INTO v_request FROM private.telegram_advertiser_campaign_action_requests
    WHERE idempotency_key = p_request_key FOR UPDATE;
    IF FOUND THEN
      IF v_request.task_id <> p_task_id OR v_request.advertiser_id <> v_advertiser_id
         OR v_request.profile_id <> p_profile_id
         OR v_request.telegram_user_id <> p_telegram_user_id THEN
        RAISE EXCEPTION 'Campaign action request does not match the advertiser';
      END IF;
      IF v_request.status = 'completed' THEN
        RETURN COALESCE(v_request.result, '{}'::jsonb) || jsonb_build_object('duplicate', true);
      END IF;
      IF v_request.expires_at <= now() OR v_request.status <> 'pending' THEN
        RAISE EXCEPTION 'Campaign action request has expired';
      END IF;
    ELSE
      INSERT INTO private.telegram_advertiser_campaign_action_requests(
        task_id, advertiser_id, profile_id, telegram_user_id, action_type,
        idempotency_key, parameters
      ) VALUES (
        p_task_id, v_advertiser_id, p_profile_id, p_telegram_user_id,
        CASE WHEN p_action = 'fund_prompt' THEN 'funding'
          WHEN p_action = 'toggle' THEN 'toggle' ELSE 'edit' END,
        p_request_key,
        CASE WHEN p_action = 'edit_prompt' THEN COALESCE(p_changes, '{}'::jsonb)
          ELSE '{}'::jsonb END
      )
      RETURNING * INTO v_request;
    END IF;
  END IF;

  IF v_campaign.deleted_at IS NOT NULL AND p_action <> 'delete_confirm' THEN
    v_result := jsonb_build_object('success', false, 'status', 'deleted', 'reason', 'deleted');
    IF v_request.id IS NOT NULL THEN
      UPDATE private.telegram_advertiser_campaign_action_requests
      SET status = 'completed', result = v_result, updated_at = now()
      WHERE id = v_request.id;
    END IF;
    RETURN v_result;
  END IF;
  v_remaining := GREATEST(
    0, v_campaign.reserved_budget_usd - v_campaign.spent_usd - v_campaign.released_usd
  );
  v_pricing := COALESCE(v_campaign.live_pricing, v_campaign.pricing_snapshot, '{}'::jsonb);
  v_targeted_cost := COALESCE((v_pricing->>'targeted_cpc_usd')::numeric, 0);
  SELECT COALESCE(sum(amount_usd), 0) INTO v_daily_spent
  FROM public.telegram_channel_campaign_ledger
  WHERE task_id = p_task_id
    AND created_at >= v_today_start
    AND entry_type IN ('user_reward', 'base_commission', 'geography_surcharge');
  v_daily_limit := v_campaign.daily_budget_usd;

  IF p_action = 'toggle' THEN
    IF v_task.status = 'active' THEN
      PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = p_task_id;
      UPDATE public.telegram_channel_campaigns
      SET pause_reason = 'manual', updated_at = now() WHERE task_id = p_task_id;
      v_result := jsonb_build_object('success', true, 'status', 'paused', 'pause_reason', 'manual');
    ELSIF v_task.status = 'paused' THEN
      IF v_campaign.pause_reason IN ('deleted', 'deletion_pending') OR v_campaign.delete_requested_at IS NOT NULL THEN
        v_result := jsonb_build_object('success', false, 'status', 'paused', 'reason', 'deletion_pending');
        UPDATE private.telegram_advertiser_campaign_action_requests
        SET status = 'completed', result = v_result, updated_at = now()
        WHERE id = v_request.id;
        RETURN v_result;
      END IF;
      IF v_campaign.pricing_snapshot IS NULL THEN
        v_result := jsonb_build_object('success', false, 'status', v_task.status, 'reason', 'not_approved');
        UPDATE private.telegram_advertiser_campaign_action_requests
        SET status = 'completed', result = v_result, updated_at = now()
        WHERE id = v_request.id;
        RETURN v_result;
      END IF;
      IF v_remaining < v_targeted_cost THEN
        v_result := jsonb_build_object(
          'success', false, 'status', 'paused', 'reason', 'budget_exhausted',
          'available_budget_usd', v_remaining, 'add_funds', true
        );
        UPDATE private.telegram_advertiser_campaign_action_requests
        SET status = 'completed', result = v_result, updated_at = now()
        WHERE id = v_request.id;
        RETURN v_result;
      END IF;
      IF v_daily_limit IS NOT NULL AND v_daily_limit - v_daily_spent < v_targeted_cost THEN
        v_result := jsonb_build_object(
          'success', false, 'status', 'paused', 'reason', 'daily_limit',
          'daily_remaining_usd', GREATEST(0, v_daily_limit - v_daily_spent)
        );
        UPDATE private.telegram_advertiser_campaign_action_requests
        SET status = 'completed', result = v_result, updated_at = now()
        WHERE id = v_request.id;
        RETURN v_result;
      END IF;
      PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      UPDATE public.sponsored_tasks SET status = 'active' WHERE id = p_task_id;
      UPDATE public.telegram_channel_campaigns
      SET pause_reason = NULL, updated_at = now() WHERE task_id = p_task_id;
      v_result := jsonb_build_object('success', true, 'status', 'active');
    ELSE
      v_result := jsonb_build_object('success', false, 'status', v_task.status, 'reason', 'not_resumable');
      UPDATE private.telegram_advertiser_campaign_action_requests
      SET status = 'completed', result = v_result, updated_at = now()
      WHERE id = v_request.id;
      RETURN v_result;
    END IF;
    UPDATE private.telegram_advertiser_campaign_action_requests
    SET status = 'completed', result = v_result, updated_at = now()
    WHERE id = v_request.id;
    RETURN v_result;
  ELSIF p_action = 'fund_prompt' THEN
    IF v_campaign.pricing_snapshot IS NULL OR v_campaign.delete_requested_at IS NOT NULL THEN
      RAISE EXCEPTION 'Only approved, undeleted campaigns can be funded';
    END IF;
    SELECT wallet_balance INTO v_advertising_balance
    FROM public.advertisers WHERE id = v_advertiser_id;
    RETURN jsonb_build_object(
      'success', true, 'status', 'awaiting_amount', 'request_id', v_request.id,
      'campaign_balance_usd', v_remaining,
      'advertising_balance_usd', v_advertising_balance
    );
  ELSIF p_action = 'edit_prompt' THEN
    v_field := v_request.parameters->>'field';
    IF v_campaign.pricing_snapshot IS NULL OR v_campaign.delete_requested_at IS NOT NULL
       OR v_task.status NOT IN ('active', 'paused')
       OR v_field NOT IN ('cpc', 'daily_budget', 'title', 'description', 'instructions', 'end_date') THEN
      RAISE EXCEPTION 'This campaign cannot be edited in its current state';
    END IF;
    RETURN jsonb_build_object(
      'success', true, 'status', 'awaiting_value', 'request_id', v_request.id,
      'field', v_field
    );
  ELSIF p_action = 'delete_confirm' THEN
    IF v_campaign.deleted_at IS NOT NULL THEN
      RETURN jsonb_build_object('success', true, 'status', 'deleted', 'duplicate', true);
    END IF;
    IF v_campaign.delete_requested_at IS NULL THEN
      UPDATE public.telegram_channel_campaigns
      SET delete_requested_at = now(), pause_reason = 'deletion_pending', updated_at = now()
      WHERE task_id = p_task_id;
      IF v_task.status IN ('active', 'paused') THEN
        PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
        UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = p_task_id;
      ELSIF v_task.status IN ('pending_approval', 'draft') THEN
        PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      ELSIF v_task.status NOT IN ('completed', 'cancelled', 'rejected') THEN
        RAISE EXCEPTION 'Campaign cannot be deleted from its current state';
      END IF;
    END IF;
    v_result := private.finish_telegram_advertiser_campaign_deletion(p_task_id);
    RETURN v_result || jsonb_build_object('status', COALESCE(v_result->>'status', 'deletion_pending'));
  ELSIF p_action = 'complete_input' THEN
    SELECT * INTO v_request FROM private.telegram_advertiser_campaign_action_requests
    WHERE id::text = p_request_key AND task_id = p_task_id
      AND advertiser_id = v_advertiser_id AND profile_id = p_profile_id
      AND telegram_user_id = p_telegram_user_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Campaign action request has expired';
    END IF;
    IF v_request.status = 'completed' THEN
      RETURN COALESCE(v_request.result, '{}'::jsonb) || jsonb_build_object('duplicate', true);
    END IF;
    IF v_request.status <> 'pending' OR v_request.expires_at <= now() THEN
      RAISE EXCEPTION 'Campaign action request has expired';
    END IF;
    IF v_request.action_type = 'funding' THEN
      IF p_amount_usd IS NULL OR p_amount_usd <> round(p_amount_usd, 8)
         OR p_amount_usd <= 0 OR p_amount_usd > 1000000000
         OR v_campaign.pricing_snapshot IS NULL OR v_campaign.delete_requested_at IS NOT NULL THEN
        RAISE EXCEPTION 'Funding amount or campaign state is invalid';
      END IF;
      SELECT wallet_balance INTO STRICT v_advertising_balance FROM public.advertisers
      WHERE id = v_advertiser_id FOR UPDATE;
      IF v_advertising_balance < p_amount_usd
         OR v_campaign.budget_usd + p_amount_usd > 1000000000 THEN
        RAISE EXCEPTION 'Advertising Balance is insufficient or campaign budget limit would be exceeded';
      END IF;
      INSERT INTO private.telegram_campaign_financial_transactions(
        task_id, advertiser_id, transaction_type, amount_usd, idempotency_key, metadata
      ) VALUES (
        p_task_id, v_advertiser_id, 'funding', p_amount_usd,
        'fund:' || v_request.id::text,
        jsonb_build_object('action_request_id', v_request.id)
      )
      ON CONFLICT (idempotency_key) DO NOTHING
      RETURNING id INTO v_transaction_id;
      IF v_transaction_id IS NULL THEN
        RETURN jsonb_build_object('success', true, 'status', 'funded', 'duplicate', true);
      END IF;
      UPDATE public.advertisers
      SET wallet_balance = wallet_balance - p_amount_usd, updated_at = now()
      WHERE id = v_advertiser_id AND wallet_balance >= p_amount_usd;
      IF NOT FOUND THEN RAISE EXCEPTION 'Advertising Balance changed before funding completed'; END IF;
      UPDATE public.telegram_channel_campaigns
      SET budget_usd = budget_usd + p_amount_usd,
          reserved_budget_usd = reserved_budget_usd + p_amount_usd,
          updated_at = now()
      WHERE task_id = p_task_id;
      INSERT INTO public.telegram_channel_campaign_ledger(
        task_id, entry_type, amount_usd, metadata
      ) VALUES (
        p_task_id, 'funding', p_amount_usd,
        jsonb_build_object('transaction_id', v_transaction_id, 'action_request_id', v_request.id)
      );
      v_result := jsonb_build_object(
        'success', true, 'status', 'funded', 'amount_usd', p_amount_usd,
        'campaign_balance_usd', v_remaining + p_amount_usd
      );
    ELSIF v_request.action_type = 'edit' THEN
      v_field := v_request.parameters->>'field';
      v_value := p_changes->>'value';
      IF v_value IS NULL OR v_campaign.pricing_snapshot IS NULL
         OR v_campaign.delete_requested_at IS NOT NULL
         OR v_task.status NOT IN ('active', 'paused') THEN
        RAISE EXCEPTION 'Edit value or campaign state is invalid';
      END IF;
      PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      v_old := jsonb_build_object('field', v_field);
      CASE v_field
        WHEN 'cpc' THEN
          SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
          v_cpc := v_value::numeric;
          v_minimum_cpc := CASE WHEN v_campaign.campaign_type = 'bot'
            THEN v_settings.telegram_bot_minimum_cpc_usd
            ELSE v_settings.telegram_chat_minimum_cpc_usd END;
          v_platform_charge := COALESCE(
            (v_pricing->>'platform_charge_usd')::numeric,
            (v_pricing->>'base_commission_usd')::numeric
          );
          v_geo := COALESCE((v_pricing->>'geography_surcharge_usd')::numeric, 0);
          IF v_cpc <> round(v_cpc, 5) OR v_cpc < GREATEST(0.00500, v_minimum_cpc)
             OR v_platform_charge >= v_cpc THEN
            RAISE EXCEPTION 'CPC is below the current minimum or does not fund the platform charge';
          END IF;
          v_targeted_cost := v_cpc + v_geo;
          IF v_campaign.daily_budget_usd IS NOT NULL
             AND v_campaign.daily_budget_usd < v_targeted_cost THEN
            RAISE EXCEPTION 'Daily budget must cover at least one verified completion';
          END IF;
          v_reward_usd := v_cpc - v_platform_charge;
          v_reward_fcx := round(v_reward_usd / v_settings.exchange_rate_fcx_usd, 4);
          IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Participant reward converts to zero FCX'; END IF;
          v_old := v_old || jsonb_build_object('advertiser_cpc_usd', v_campaign.advertiser_cpc_usd);
          v_new := jsonb_build_object(
            'advertiser_cpc_usd', v_cpc,
            'user_reward_usd', v_reward_usd,
            'participant_reward_usd', v_reward_usd,
            'targeted_cpc_usd', v_targeted_cost,
            'reward_fcx', v_reward_fcx,
            'exchange_rate_fcx_usd', v_settings.exchange_rate_fcx_usd
          );
          UPDATE public.telegram_channel_campaigns
          SET advertiser_cpc_usd = v_cpc, live_pricing = v_pricing || v_new, updated_at = now()
          WHERE task_id = p_task_id;
          PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
          UPDATE public.sponsored_tasks SET reward_amount = v_reward_fcx WHERE id = p_task_id;
          IF v_remaining < v_targeted_cost AND v_task.status = 'active' THEN
            UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = p_task_id;
            UPDATE public.telegram_channel_campaigns
            SET pause_reason = 'budget_exhausted', updated_at = now() WHERE task_id = p_task_id;
          END IF;
        WHEN 'daily_budget' THEN
          IF lower(v_value) IN ('none', 'no limit') THEN
            v_old := v_old || jsonb_build_object('daily_budget_usd', v_campaign.daily_budget_usd);
            UPDATE public.telegram_channel_campaigns
            SET daily_budget_usd = NULL, updated_at = now()
            WHERE task_id = p_task_id;
            v_new := jsonb_build_object('daily_budget_usd', NULL);
          ELSE
            v_daily_limit := v_value::numeric;
            IF v_daily_limit <= 0 OR v_daily_limit > v_campaign.budget_usd
               OR round(v_daily_limit, 8) <> v_daily_limit
               OR v_daily_limit < v_targeted_cost THEN
              RAISE EXCEPTION 'Daily budget must be positive, cover one completion, and not exceed total budget';
            END IF;
            v_old := v_old || jsonb_build_object('daily_budget_usd', v_campaign.daily_budget_usd);
            UPDATE public.telegram_channel_campaigns
            SET daily_budget_usd = v_daily_limit, updated_at = now()
            WHERE task_id = p_task_id;
            v_new := jsonb_build_object('daily_budget_usd', v_daily_limit);
            IF v_daily_spent >= v_daily_limit AND v_task.status = 'active' THEN
              PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
              UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = p_task_id;
              UPDATE public.telegram_channel_campaigns
              SET pause_reason = 'daily_limit', updated_at = now() WHERE task_id = p_task_id;
            END IF;
          END IF;
        WHEN 'title' THEN
          IF length(btrim(v_value)) NOT BETWEEN 3 AND 80 THEN
            RAISE EXCEPTION 'Campaign title must be 3 to 80 characters';
          END IF;
          v_old := v_old || jsonb_build_object('title', v_task.title);
          v_new := jsonb_build_object('title', btrim(v_value));
          UPDATE public.sponsored_tasks SET title = btrim(v_value) WHERE id = p_task_id;
        WHEN 'description' THEN
          IF length(btrim(v_value)) NOT BETWEEN 10 AND 300 THEN
            RAISE EXCEPTION 'Campaign description must be 10 to 300 characters';
          END IF;
          v_old := v_old || jsonb_build_object('description', v_task.description);
          v_new := jsonb_build_object('description', btrim(v_value));
          UPDATE public.sponsored_tasks SET description = btrim(v_value) WHERE id = p_task_id;
        WHEN 'instructions' THEN
          IF length(btrim(v_value)) NOT BETWEEN 3 AND 1000 THEN
            RAISE EXCEPTION 'Campaign instructions must be 3 to 1,000 characters';
          END IF;
          v_old := v_old || jsonb_build_object('instructions', v_task.instructions);
          v_new := jsonb_build_object('instructions', btrim(v_value));
          UPDATE public.sponsored_tasks SET instructions = btrim(v_value) WHERE id = p_task_id;
        WHEN 'end_date' THEN
          IF lower(v_value) IN ('none', 'no end date') THEN
            v_old := v_old || jsonb_build_object('expires_at', v_task.expires_at);
            v_new := jsonb_build_object('expires_at', NULL);
            UPDATE public.sponsored_tasks SET expires_at = NULL WHERE id = p_task_id;
          ELSE
            IF v_value::timestamptz <= now() THEN
              RAISE EXCEPTION 'Campaign end date must be in the future';
            END IF;
            v_old := v_old || jsonb_build_object('expires_at', v_task.expires_at);
            v_new := jsonb_build_object('expires_at', v_value::timestamptz);
            UPDATE public.sponsored_tasks SET expires_at = v_value::timestamptz WHERE id = p_task_id;
          END IF;
        ELSE
          RAISE EXCEPTION 'Unsupported campaign edit field';
      END CASE;
      INSERT INTO private.telegram_advertiser_campaign_audit(
        task_id, advertiser_id, profile_id, action, old_values, new_values
      ) VALUES (p_task_id, v_advertiser_id, p_profile_id, 'edit_' || v_field, v_old, v_new);
      v_result := jsonb_build_object('success', true, 'status', 'edited', 'field', v_field);
    ELSE
      RAISE EXCEPTION 'Campaign action request type is invalid';
    END IF;
    UPDATE private.telegram_advertiser_campaign_action_requests
    SET status = 'completed', result = v_result, updated_at = now()
    WHERE id = v_request.id;
    RETURN v_result;
  ELSE
    RAISE EXCEPTION 'Unsupported advertiser campaign action';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_telegram_advertiser_campaign_pending_action(
  p_profile_id uuid,
  p_telegram_user_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_request private.telegram_advertiser_campaign_action_requests%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = p_profile_id AND telegram_id = p_telegram_user_id
     ) THEN
    RAISE EXCEPTION 'Authenticated advertiser Telegram identity required';
  END IF;
  SELECT * INTO v_request
  FROM private.telegram_advertiser_campaign_action_requests
  WHERE profile_id = p_profile_id
    AND telegram_user_id = p_telegram_user_id
    AND status = 'pending'
    AND expires_at > now()
  ORDER BY created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', true, 'found', false); END IF;
  RETURN jsonb_build_object(
    'success', true, 'found', true,
    'request_id', v_request.id, 'task_id', v_request.task_id,
    'action_type', v_request.action_type,
    'field', v_request.parameters->>'field',
    'expires_at', v_request.expires_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_telegram_advertiser_campaign_action(
  p_profile_id uuid,
  p_telegram_user_id bigint,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_updated_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles
       WHERE id = p_profile_id AND telegram_id = p_telegram_user_id
     ) THEN
    RAISE EXCEPTION 'Authenticated advertiser Telegram identity required';
  END IF;
  UPDATE private.telegram_advertiser_campaign_action_requests
  SET status = 'cancelled', updated_at = now()
  WHERE id = p_request_id
    AND profile_id = p_profile_id
    AND telegram_user_id = p_telegram_user_id
    AND status = 'pending'
  RETURNING id INTO v_updated_id;
  RETURN jsonb_build_object('success', true, 'cancelled', v_updated_id IS NOT NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.get_telegram_advertiser_campaign_pending_action(uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_telegram_advertiser_campaign_action(uuid, bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_telegram_advertiser_campaign_pending_action(uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_telegram_advertiser_campaign_action(uuid, bigint, uuid) TO service_role;

CREATE OR REPLACE FUNCTION private.snapshot_telegram_campaign_session_pricing()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
DECLARE
  c public.telegram_channel_campaigns%ROWTYPE;
  v_pricing jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF ROW(
      NEW.campaign_reward_usd_snapshot,
      NEW.campaign_platform_charge_usd_snapshot,
      NEW.campaign_geography_surcharge_usd_snapshot,
      NEW.campaign_cpc_usd_snapshot,
      NEW.campaign_reward_fcx_snapshot
    ) IS DISTINCT FROM ROW(
      OLD.campaign_reward_usd_snapshot,
      OLD.campaign_platform_charge_usd_snapshot,
      OLD.campaign_geography_surcharge_usd_snapshot,
      OLD.campaign_cpc_usd_snapshot,
      OLD.campaign_reward_fcx_snapshot
    ) THEN
      RAISE EXCEPTION 'Campaign session pricing snapshots are immutable';
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO c FROM public.telegram_channel_campaigns
  WHERE task_id = NEW.task_id;
  IF NOT FOUND OR c.pricing_snapshot IS NULL THEN RETURN NEW; END IF;
  v_pricing := COALESCE(c.live_pricing, c.pricing_snapshot);
  NEW.campaign_reward_usd_snapshot := (v_pricing->>'user_reward_usd')::numeric;
  NEW.campaign_platform_charge_usd_snapshot := (v_pricing->>'base_commission_usd')::numeric;
  NEW.campaign_geography_surcharge_usd_snapshot :=
    COALESCE((v_pricing->>'geography_surcharge_usd')::numeric, 0);
  NEW.campaign_cpc_usd_snapshot := (v_pricing->>'targeted_cpc_usd')::numeric;
  NEW.campaign_reward_fcx_snapshot := (v_pricing->>'reward_fcx')::numeric;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS snapshot_telegram_campaign_session_pricing ON public.task_sessions;
CREATE TRIGGER snapshot_telegram_campaign_session_pricing
  BEFORE INSERT OR UPDATE OF campaign_reward_usd_snapshot,
    campaign_platform_charge_usd_snapshot, campaign_geography_surcharge_usd_snapshot,
    campaign_cpc_usd_snapshot, campaign_reward_fcx_snapshot
  ON public.task_sessions
  FOR EACH ROW EXECUTE FUNCTION private.snapshot_telegram_campaign_session_pricing();

CREATE OR REPLACE FUNCTION private.finalize_task_session(p_session_id uuid)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  s public.task_sessions%ROWTYPE;
  t public.sponsored_tasks%ROWTYPE;
  p public.profiles%ROWTYPE;
  v_reward numeric;
  v_max_repeats integer := 1;
  v_existing integer;
  v_completion uuid;
  v_balance numeric;
  v_eligibility text;
BEGIN
  SELECT * INTO s FROM public.task_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN private.task_result(false, 'rejected', 0, NULL, 'Session not found', 'not_found');
  END IF;
  IF s.status = 'rewarded' THEN
    SELECT wallet_balance INTO v_balance FROM public.profiles WHERE id = s.user_id;
    RETURN private.task_result(true, s.status, 0, v_balance, NULL, NULL, false, false, s);
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = s.task_id FOR UPDATE;
  SELECT * INTO p FROM public.profiles WHERE id = s.user_id FOR UPDATE;
  IF s.status <> 'verified' THEN
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, 'Session is not verified', 'not_verified', false, false, s);
  END IF;
  IF (t.expires_at IS NOT NULL AND t.expires_at < now())
     OR (s.expires_at IS NOT NULL AND s.expires_at < now()) THEN
    UPDATE public.task_sessions
    SET status = 'expired', last_error = 'Task session expired',
        last_error_code = 'expired', updated_at = now()
    WHERE id = s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, s.last_error_code, false, false, s);
  END IF;
  v_eligibility := private.task_eligibility(s, t, p);
  IF v_eligibility IS NOT NULL THEN
    UPDATE public.task_sessions
    SET status = 'verification_failed', last_error = 'Task is no longer eligible for reward',
        last_error_code = v_eligibility, updated_at = now()
    WHERE id = s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, v_eligibility, false, false, s);
  END IF;
  IF t.max_participants > 0 AND t.completed_count >= t.max_participants THEN
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, 'Task has reached its completion limit', 'full', false, false, s);
  END IF;
  v_reward := CASE
    WHEN s.campaign_reward_fcx_snapshot IS NOT NULL
      AND t.task_config->'channel_campaign'->>'version' = '1'
      THEN s.campaign_reward_fcx_snapshot
    ELSE t.reward_amount
  END;
  IF t.budget > 0 AND t.spent + v_reward > t.budget THEN
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, 'Task budget is exhausted', 'budget_exhausted', false, false, s);
  END IF;
  IF COALESCE(t.task_config->'reward'->>'allow_repeats', 'false') = 'true' THEN
    BEGIN
      v_max_repeats := GREATEST(1, (t.task_config->'reward'->>'max_repeats')::integer);
    EXCEPTION WHEN others THEN
      v_max_repeats := 1;
    END;
  END IF;
  IF s.repeat_number > v_max_repeats THEN
    UPDATE public.task_sessions
    SET status = 'verification_failed', last_error = 'Repeat limit reached',
        last_error_code = 'repeat_limit', updated_at = now()
    WHERE id = s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, s.last_error_code, false, false, s);
  END IF;
  SELECT count(*) INTO v_existing FROM public.task_completions
  WHERE user_id = s.user_id AND task_id = s.task_id;
  IF v_existing >= v_max_repeats THEN
    UPDATE public.task_sessions
    SET status = 'verification_failed', last_error = 'Repeat limit reached',
        last_error_code = 'repeat_limit', updated_at = now()
    WHERE id = s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, s.last_error_code, false, false, s);
  END IF;
  INSERT INTO public.task_completions(
    user_id, task_id, reward_amount, verified, verification_data, repeat_number
  ) VALUES (
    s.user_id, s.task_id, v_reward, true, s.verification_data, s.repeat_number
  )
  ON CONFLICT (user_id, task_id, repeat_number) DO NOTHING
  RETURNING id INTO v_completion;
  IF v_completion IS NULL THEN
    UPDATE public.task_sessions
    SET status = 'verification_failed', last_error = 'This repeat was already rewarded',
        last_error_code = 'already_completed', updated_at = now()
    WHERE id = s.id RETURNING * INTO s;
    RETURN private.task_result(false, s.status, 0, p.wallet_balance, s.last_error, s.last_error_code, false, false, s);
  END IF;
  UPDATE public.sponsored_tasks
  SET spent = spent + v_reward, completed_count = completed_count + 1
  WHERE id = t.id;
  UPDATE public.profiles
  SET wallet_balance = wallet_balance + v_reward,
      total_earned = total_earned + v_reward,
      total_tasks_done = total_tasks_done + 1,
      updated_at = now()
  WHERE id = p.id RETURNING wallet_balance INTO v_balance;
  INSERT INTO public.transactions(
    user_id, type, amount, balance_after, description, reference_id, metadata
  ) VALUES (
    s.user_id, 'task', v_reward, v_balance, 'Task reward: ' || t.title,
    v_completion,
    jsonb_build_object('task_id', t.id, 'session_id', s.id, 'repeat_number', s.repeat_number)
  );
  UPDATE public.task_sessions
  SET status = 'rewarded', completion_id = v_completion,
      rewarded_at = now(), updated_at = now()
  WHERE id = s.id RETURNING * INTO s;
  RETURN private.task_result(true, s.status, v_reward, v_balance, NULL, NULL, false, false, s);
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_telegram_channel_campaign_participation(
  p_session_id uuid,
  p_user_id uuid,
  p_membership_status text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_session public.task_sessions%ROWTYPE;
  v_task public.sponsored_tasks%ROWTYPE;
  v_campaign public.telegram_channel_campaigns%ROWTYPE;
  v_pricing jsonb;
  v_reward_usd numeric(20,8);
  v_commission_usd numeric(20,8);
  v_surcharge_usd numeric(20,8);
  v_cpc_usd numeric(20,8);
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_daily_spent numeric(20,8);
  v_remaining numeric(20,8);
  v_settlement jsonb;
  v_delete_result jsonb;
  v_pause_reason text;
  v_paused_now boolean := false;
  v_released numeric(20,8) := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO v_session FROM public.task_sessions
  WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND OR v_session.user_id <> p_user_id THEN
    RAISE EXCEPTION 'Task session not found';
  END IF;
  IF v_session.status = 'rewarded' THEN
    RETURN jsonb_build_object('success', true, 'status', 'rewarded', 'already_processed', true);
  END IF;
  IF v_session.status <> 'retention_pending'
     OR v_session.retention_deadline IS NULL
     OR v_session.retention_deadline > now() THEN
    RAISE EXCEPTION 'Retention period has not elapsed';
  END IF;
  IF p_membership_status IS NULL
     OR p_membership_status NOT IN ('creator', 'administrator', 'member') THEN
    UPDATE public.task_sessions
    SET status = 'rejected', retention_last_checked_at = now(),
        last_error = 'Chat membership ended before retention completed',
        last_error_code = 'retention_membership_lost', updated_at = now()
    WHERE id = p_session_id;
    INSERT INTO public.task_verification_attempts(
      session_id, user_id, method, submitted_data, success, status, error_code, error
    ) VALUES (
      p_session_id, p_user_id, 'telegram_channel_retention_membership',
      jsonb_build_object('membership_status', p_membership_status),
      false, 'rejected', 'retention_membership_lost',
      'Chat membership ended before retention completed'
    );
    RETURN jsonb_build_object(
      'success', false, 'status', 'rejected',
      'error_code', 'retention_membership_lost',
      'error', 'Chat membership ended before retention completed'
    );
  END IF;
  SELECT * INTO v_task FROM public.sponsored_tasks
  WHERE id = v_session.task_id FOR UPDATE;
  SELECT * INTO v_campaign FROM public.telegram_channel_campaigns
  WHERE task_id = v_task.id FOR UPDATE;
  v_pricing := COALESCE(v_campaign.live_pricing, v_campaign.pricing_snapshot);
  IF v_campaign.task_id IS NULL OR v_campaign.deleted_at IS NOT NULL
     OR v_campaign.pricing_snapshot IS NULL
     OR v_task.status NOT IN ('active', 'paused')
     OR v_campaign.pause_reason = 'deleted' THEN
    UPDATE public.task_sessions
    SET status = 'rejected', retention_last_checked_at = now(),
        last_error = 'Campaign is no longer available',
        last_error_code = 'campaign_unavailable', updated_at = now()
    WHERE id = p_session_id;
    RETURN jsonb_build_object(
      'success', false, 'status', 'rejected',
      'error_code', 'campaign_unavailable', 'error', 'Campaign is no longer available'
    );
  END IF;
  v_reward_usd := COALESCE(
    v_session.campaign_reward_usd_snapshot,
    (v_campaign.pricing_snapshot->>'user_reward_usd')::numeric
  );
  v_commission_usd := COALESCE(
    v_session.campaign_platform_charge_usd_snapshot,
    (v_campaign.pricing_snapshot->>'base_commission_usd')::numeric
  );
  v_surcharge_usd := COALESCE(
    v_session.campaign_geography_surcharge_usd_snapshot,
    COALESCE((v_campaign.pricing_snapshot->>'geography_surcharge_usd')::numeric, 0)
  );
  v_cpc_usd := COALESCE(
    v_session.campaign_cpc_usd_snapshot,
    (v_campaign.pricing_snapshot->>'targeted_cpc_usd')::numeric
  );
  IF v_reward_usd <= 0 OR v_commission_usd < 0 OR v_surcharge_usd < 0
     OR v_cpc_usd <> v_reward_usd + v_commission_usd + v_surcharge_usd THEN
    RAISE EXCEPTION 'Campaign session pricing snapshot is invalid';
  END IF;
  v_remaining := v_campaign.reserved_budget_usd
    - v_campaign.spent_usd - v_campaign.released_usd;
  IF v_remaining < v_cpc_usd THEN
    IF v_task.status = 'active' OR v_campaign.pause_reason <> 'manual' THEN
      PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = v_task.id;
      UPDATE public.telegram_channel_campaigns
      SET pause_reason = 'budget_exhausted', updated_at = now()
      WHERE task_id = v_task.id AND pause_reason IS DISTINCT FROM 'manual';
      v_paused_now := v_campaign.pause_reason IS DISTINCT FROM 'budget_exhausted'
        AND v_campaign.pause_reason IS DISTINCT FROM 'manual';
    END IF;
    IF v_campaign.delete_requested_at IS NOT NULL THEN
      UPDATE public.task_sessions
      SET status = 'rejected', last_error = 'Campaign was deleted before this completion could be funded',
          last_error_code = 'campaign_deleted', updated_at = now()
      WHERE id = p_session_id;
      v_delete_result := private.finish_telegram_advertiser_campaign_deletion(v_task.id);
      RETURN jsonb_build_object(
        'success', false, 'status', 'rejected', 'error_code', 'campaign_deleted',
        'paused_now', v_paused_now, 'deletion', v_delete_result
      );
    END IF;
    RETURN jsonb_build_object(
      'success', false, 'status', 'paused', 'error_code', 'budget_exhausted',
      'pause_reason', 'budget_exhausted', 'paused_now', v_paused_now,
      'add_funds', true, 'available_budget_usd', GREATEST(0, v_remaining)
    );
  END IF;
  SELECT COALESCE(sum(amount_usd), 0) INTO v_daily_spent
  FROM public.telegram_channel_campaign_ledger
  WHERE task_id = v_task.id AND created_at >= v_today_start
    AND entry_type IN ('user_reward', 'base_commission', 'geography_surcharge');
  IF v_campaign.daily_budget_usd IS NOT NULL
     AND v_daily_spent + v_cpc_usd > v_campaign.daily_budget_usd THEN
    IF v_task.status = 'active' THEN
      PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = v_task.id;
      UPDATE public.telegram_channel_campaigns
      SET pause_reason = 'daily_limit', updated_at = now()
      WHERE task_id = v_task.id;
    END IF;
    RETURN jsonb_build_object(
      'success', false, 'status', 'paused', 'error_code', 'daily_limit',
      'pause_reason', 'daily_limit', 'daily_spent_usd', v_daily_spent,
      'daily_budget_usd', v_campaign.daily_budget_usd
    );
  END IF;

  UPDATE public.task_sessions
  SET status = 'verified', retention_last_checked_at = now(),
      verification_data = COALESCE(verification_data, '{}'::jsonb)
        || jsonb_build_object(
          'retention_verified', true,
          'retention_membership_status', p_membership_status,
          'retention_verified_at', now()
        ),
      updated_at = now()
  WHERE id = p_session_id;
  INSERT INTO public.task_verification_attempts(
    session_id, user_id, method, submitted_data, success, status
  ) VALUES (
    p_session_id, p_user_id, 'telegram_channel_retention_membership',
    jsonb_build_object('membership_status', p_membership_status), true, 'verified'
  );

  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  IF v_task.status = 'paused' THEN
    UPDATE public.sponsored_tasks SET status = 'active' WHERE id = v_task.id;
  END IF;
  v_settlement := private.finalize_task_session(p_session_id)::jsonb;
  IF COALESCE((v_settlement->>'success')::boolean, false) IS NOT TRUE
     OR v_settlement->>'status' <> 'rewarded' THEN
    RAISE EXCEPTION 'Existing FaucetX task settlement rejected the completion: %',
      v_settlement->>'error';
  END IF;
  UPDATE public.telegram_channel_campaigns
  SET spent_usd = spent_usd + v_cpc_usd, updated_at = now()
  WHERE task_id = v_task.id;
  UPDATE public.advertisers
  SET total_spent = total_spent + v_cpc_usd, updated_at = now()
  WHERE id = v_campaign.advertiser_id;
  INSERT INTO public.telegram_channel_campaign_ledger(
    task_id, session_id, entry_type, amount_usd, metadata
  ) VALUES
    (v_task.id, p_session_id, 'user_reward', v_reward_usd,
      jsonb_build_object('reward_fcx', v_session.campaign_reward_fcx_snapshot)),
    (v_task.id, p_session_id, 'base_commission', v_commission_usd,
      jsonb_build_object('recognized_at', now()));
  IF v_surcharge_usd > 0 THEN
    INSERT INTO public.telegram_channel_campaign_ledger(
      task_id, session_id, entry_type, amount_usd, metadata
    ) VALUES (
      v_task.id, p_session_id, 'geography_surcharge', v_surcharge_usd,
      jsonb_build_object('country_count', cardinality(COALESCE(v_task.country_targeting, ARRAY[]::text[])))
    );
  END IF;
  SELECT * INTO v_campaign FROM public.telegram_channel_campaigns
  WHERE task_id = v_task.id;
  v_remaining := v_campaign.reserved_budget_usd - v_campaign.spent_usd - v_campaign.released_usd;
  SELECT COALESCE(sum(amount_usd), 0) INTO v_daily_spent
  FROM public.telegram_channel_campaign_ledger
  WHERE task_id = v_task.id AND created_at >= v_today_start
    AND entry_type IN ('user_reward', 'base_commission', 'geography_surcharge');
  v_pause_reason := CASE
    WHEN v_campaign.pause_reason = 'manual' THEN 'manual'
    WHEN v_campaign.delete_requested_at IS NOT NULL THEN 'deletion_pending'
    WHEN v_campaign.pause_reason = 'budget_exhausted' THEN 'budget_exhausted'
    WHEN v_remaining < v_cpc_usd THEN 'budget_exhausted'
    WHEN v_campaign.daily_budget_usd IS NOT NULL
      AND v_daily_spent >= v_campaign.daily_budget_usd THEN 'daily_limit'
    ELSE NULL
  END;
  IF v_pause_reason IS NOT NULL THEN
    UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = v_task.id;
    UPDATE public.telegram_channel_campaigns
    SET pause_reason = v_pause_reason, updated_at = now()
    WHERE task_id = v_task.id;
    v_paused_now := v_pause_reason = 'budget_exhausted'
      AND v_campaign.pause_reason IS DISTINCT FROM 'budget_exhausted'
      AND v_campaign.pause_reason IS DISTINCT FROM 'manual';
  ELSIF v_campaign.pause_reason = 'daily_limit' THEN
    UPDATE public.telegram_channel_campaigns
    SET pause_reason = NULL, updated_at = now()
    WHERE task_id = v_task.id;
  END IF;
  IF v_campaign.delete_requested_at IS NOT NULL THEN
    v_delete_result := private.finish_telegram_advertiser_campaign_deletion(v_task.id);
  END IF;
  RETURN v_settlement || jsonb_build_object(
    'status', 'rewarded', 'advertiser_spent_usd', v_cpc_usd,
    'faucetx_revenue_usd', v_commission_usd + v_surcharge_usd,
    'pause_reason', v_pause_reason, 'paused_now', v_paused_now,
    'released_usd', COALESCE((v_delete_result->>'refunded_usd')::numeric, v_released, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.try_settle_telegram_bot_campaign_session(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  b private.telegram_bot_campaign_sessions%ROWTYPE;
  s public.task_sessions%ROWTYPE;
  t public.sponsored_tasks%ROWTYPE;
  c public.telegram_channel_campaigns%ROWTYPE;
  i public.telegram_bot_integrations%ROWTYPE;
  v_pricing jsonb;
  v_cpc numeric(20,8);
  v_reward_usd numeric(20,8);
  v_commission_usd numeric(20,8);
  v_surcharge_usd numeric(20,8);
  v_daily_spent numeric(20,8);
  v_remaining numeric(20,8);
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_result jsonb;
  v_delete_result jsonb;
  v_pause_reason text;
  v_paused_now boolean := false;
BEGIN
  SELECT * INTO b FROM private.telegram_bot_campaign_sessions
  WHERE session_id = p_session_id FOR UPDATE;
  SELECT * INTO s FROM public.task_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND OR b.session_id IS NULL THEN
    RAISE EXCEPTION 'Telegram Bot campaign session not found';
  END IF;
  IF s.status = 'rewarded' THEN
    RETURN jsonb_build_object('success', true, 'status', 'rewarded', 'already_processed', true);
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = s.task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = t.id FOR UPDATE;
  SELECT * INTO i FROM public.telegram_bot_integrations WHERE id = c.bot_integration_id FOR SHARE;
  IF NOT FOUND OR c.campaign_type <> 'bot' OR c.deleted_at IS NOT NULL
     OR c.pricing_snapshot IS NULL OR t.status NOT IN ('active', 'paused')
     OR i.status <> 'active' THEN
    UPDATE public.task_sessions SET status = 'rejected',
      last_error = 'Campaign is no longer active',
      last_error_code = 'campaign_unavailable', updated_at = now()
    WHERE id = p_session_id;
    IF c.delete_requested_at IS NOT NULL THEN
      v_delete_result := private.finish_telegram_advertiser_campaign_deletion(t.id);
    END IF;
    RETURN jsonb_build_object('success', false, 'status', 'rejected', 'error_code', 'campaign_unavailable');
  END IF;
  IF (t.expires_at IS NOT NULL AND t.expires_at <= now())
     OR b.expires_at <= now() OR s.expires_at <= now() THEN
    UPDATE public.task_sessions SET status = 'expired', updated_at = now()
    WHERE id = p_session_id;
    IF c.delete_requested_at IS NOT NULL THEN
      v_delete_result := private.finish_telegram_advertiser_campaign_deletion(t.id);
    END IF;
    RETURN jsonb_build_object('success', false, 'status', 'expired', 'error_code', 'expired');
  END IF;
  IF NOT b.code_verified OR NOT b.callback_verified THEN
    RETURN jsonb_build_object(
      'success', true,
      'status', CASE
        WHEN b.code_verified THEN 'code_submitted'
        WHEN b.callback_verified THEN 'bot_started'
        ELSE 'pending'
      END,
      'code_verified', b.code_verified,
      'callback_verified', b.callback_verified,
      'attempts_remaining', GREATEST(0, 5 - b.code_attempts)
    );
  END IF;
  v_pricing := COALESCE(c.live_pricing, c.pricing_snapshot);
  v_cpc := COALESCE(s.campaign_cpc_usd_snapshot, (c.pricing_snapshot->>'targeted_cpc_usd')::numeric);
  v_reward_usd := COALESCE(s.campaign_reward_usd_snapshot, (c.pricing_snapshot->>'user_reward_usd')::numeric);
  v_commission_usd := COALESCE(s.campaign_platform_charge_usd_snapshot, (c.pricing_snapshot->>'base_commission_usd')::numeric);
  v_surcharge_usd := COALESCE(
    s.campaign_geography_surcharge_usd_snapshot,
    COALESCE((c.pricing_snapshot->>'geography_surcharge_usd')::numeric, 0)
  );
  IF v_cpc <= 0 OR v_reward_usd <= 0 OR v_commission_usd < 0 OR v_surcharge_usd < 0
     OR v_cpc <> v_reward_usd + v_commission_usd + v_surcharge_usd THEN
    RAISE EXCEPTION 'Campaign session pricing snapshot is invalid';
  END IF;
  v_remaining := c.reserved_budget_usd - c.spent_usd - c.released_usd;
  IF v_remaining < v_cpc THEN
    IF t.status = 'active' OR c.pause_reason IS DISTINCT FROM 'manual' THEN
      PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = t.id;
      UPDATE public.telegram_channel_campaigns
      SET pause_reason = 'budget_exhausted', updated_at = now()
      WHERE task_id = t.id AND pause_reason IS DISTINCT FROM 'manual';
      v_paused_now := c.pause_reason IS DISTINCT FROM 'budget_exhausted'
        AND c.pause_reason IS DISTINCT FROM 'manual';
    END IF;
    IF c.delete_requested_at IS NOT NULL THEN
      UPDATE public.task_sessions
      SET status = 'rejected', last_error = 'Campaign was deleted before this completion could be funded',
          last_error_code = 'campaign_deleted', updated_at = now()
      WHERE id = p_session_id;
      v_delete_result := private.finish_telegram_advertiser_campaign_deletion(t.id);
      RETURN jsonb_build_object(
        'success', false, 'status', 'rejected', 'error_code', 'campaign_deleted',
        'paused_now', v_paused_now, 'deletion', v_delete_result
      );
    END IF;
    RETURN jsonb_build_object(
      'success', false, 'status', 'paused', 'error_code', 'budget_exhausted',
      'pause_reason', 'budget_exhausted', 'paused_now', v_paused_now,
      'add_funds', true, 'available_budget_usd', GREATEST(0, v_remaining)
    );
  END IF;
  SELECT COALESCE(sum(amount_usd), 0) INTO v_daily_spent
  FROM public.telegram_channel_campaign_ledger
  WHERE task_id = t.id AND created_at >= v_today_start
    AND entry_type IN ('user_reward', 'base_commission', 'geography_surcharge');
  IF c.daily_budget_usd IS NOT NULL
     AND v_daily_spent + v_cpc > c.daily_budget_usd THEN
    IF t.status = 'active' THEN
      PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = t.id;
      UPDATE public.telegram_channel_campaigns
      SET pause_reason = 'daily_limit', updated_at = now() WHERE task_id = t.id;
    END IF;
    RETURN jsonb_build_object(
      'success', false, 'status', 'paused', 'error_code', 'daily_limit',
      'pause_reason', 'daily_limit', 'daily_spent_usd', v_daily_spent,
      'daily_budget_usd', c.daily_budget_usd
    );
  END IF;
  IF s.status NOT IN ('in_progress', 'verification', 'verification_failed') THEN
    RAISE EXCEPTION 'Bot campaign session cannot be verified from its current state';
  END IF;
  UPDATE public.task_sessions
  SET status = 'verified', verified_at = now(),
      verification_data = COALESCE(verification_data, '{}'::jsonb)
        || jsonb_build_object(
          'telegram_bot_code_verified', true,
          'telegram_bot_callback_verified', true,
          'telegram_bot_verified_at', now()
        ),
      last_error = NULL, last_error_code = NULL, updated_at = now()
  WHERE id = p_session_id;
  UPDATE private.telegram_bot_campaign_sessions
  SET verified_at = now(), updated_at = now()
  WHERE session_id = p_session_id;
  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  IF t.status = 'paused' THEN
    UPDATE public.sponsored_tasks SET status = 'active' WHERE id = t.id;
  END IF;
  v_result := private.finalize_task_session(p_session_id)::jsonb;
  IF COALESCE((v_result->>'success')::boolean, false) IS NOT TRUE
     OR v_result->>'status' <> 'rewarded' THEN
    RAISE EXCEPTION 'FaucetX task settlement rejected the verified Bot campaign: %',
      v_result->>'error';
  END IF;
  UPDATE public.telegram_channel_campaigns
  SET spent_usd = spent_usd + v_cpc, updated_at = now()
  WHERE task_id = t.id;
  UPDATE public.advertisers SET total_spent = total_spent + v_cpc, updated_at = now()
  WHERE id = c.advertiser_id;
  INSERT INTO public.telegram_channel_campaign_ledger(
    task_id, session_id, entry_type, amount_usd, metadata
  ) VALUES
    (t.id, p_session_id, 'user_reward', v_reward_usd,
      jsonb_build_object('reward_fcx', s.campaign_reward_fcx_snapshot, 'campaign_type', 'bot')),
    (t.id, p_session_id, 'base_commission', v_commission_usd,
      jsonb_build_object('recognized_at', now(), 'campaign_type', 'bot'));
  IF v_surcharge_usd > 0 THEN
    INSERT INTO public.telegram_channel_campaign_ledger(
      task_id, session_id, entry_type, amount_usd, metadata
    ) VALUES (
      t.id, p_session_id, 'geography_surcharge', v_surcharge_usd,
      jsonb_build_object('campaign_type', 'bot')
    );
  END IF;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = t.id;
  v_remaining := c.reserved_budget_usd - c.spent_usd - c.released_usd;
  SELECT COALESCE(sum(amount_usd), 0) INTO v_daily_spent
  FROM public.telegram_channel_campaign_ledger
  WHERE task_id = t.id AND created_at >= v_today_start
    AND entry_type IN ('user_reward', 'base_commission', 'geography_surcharge');
  v_pause_reason := CASE
    WHEN c.pause_reason = 'manual' THEN 'manual'
    WHEN c.delete_requested_at IS NOT NULL THEN 'deletion_pending'
    WHEN c.pause_reason = 'budget_exhausted' THEN 'budget_exhausted'
    WHEN v_remaining < v_cpc THEN 'budget_exhausted'
    WHEN c.daily_budget_usd IS NOT NULL AND v_daily_spent >= c.daily_budget_usd THEN 'daily_limit'
    ELSE NULL
  END;
  IF v_pause_reason IS NOT NULL THEN
    UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = t.id;
    UPDATE public.telegram_channel_campaigns
    SET pause_reason = v_pause_reason, updated_at = now() WHERE task_id = t.id;
    v_paused_now := v_pause_reason = 'budget_exhausted'
      AND c.pause_reason IS DISTINCT FROM 'budget_exhausted'
      AND c.pause_reason IS DISTINCT FROM 'manual';
  ELSIF c.pause_reason = 'daily_limit' THEN
    UPDATE public.telegram_channel_campaigns
    SET pause_reason = NULL, updated_at = now() WHERE task_id = t.id;
  END IF;
  IF c.delete_requested_at IS NOT NULL THEN
    v_delete_result := private.finish_telegram_advertiser_campaign_deletion(t.id);
  END IF;
  RETURN v_result || jsonb_build_object(
    'status', 'rewarded', 'advertiser_spent_usd', v_cpc,
    'faucetx_revenue_usd', v_commission_usd + v_surcharge_usd,
    'pause_reason', v_pause_reason, 'paused_now', v_paused_now,
    'released_usd', COALESCE((v_delete_result->>'refunded_usd')::numeric, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.resume_telegram_daily_limited_campaigns()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_campaign record;
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_daily_spent numeric(20,8);
  v_remaining numeric(20,8);
  v_targeted_cost numeric(20,8);
  v_count integer := 0;
BEGIN
  FOR v_campaign IN
    SELECT t.id, c.daily_budget_usd, c.reserved_budget_usd, c.spent_usd,
      c.released_usd, c.live_pricing, c.pricing_snapshot
    FROM public.sponsored_tasks t
    JOIN public.telegram_channel_campaigns c ON c.task_id = t.id
    WHERE t.status = 'paused' AND c.pause_reason = 'daily_limit'
      AND c.deleted_at IS NULL AND c.delete_requested_at IS NULL
      AND c.daily_budget_usd IS NOT NULL
      AND (t.expires_at IS NULL OR t.expires_at > now())
    FOR UPDATE OF t SKIP LOCKED
  LOOP
    SELECT COALESCE(sum(amount_usd), 0) INTO v_daily_spent
    FROM public.telegram_channel_campaign_ledger
    WHERE task_id = v_campaign.id AND created_at >= v_today_start
      AND entry_type IN ('user_reward', 'base_commission', 'geography_surcharge');
    v_remaining := v_campaign.reserved_budget_usd
      - v_campaign.spent_usd - v_campaign.released_usd;
    v_targeted_cost := COALESCE(
      (COALESCE(v_campaign.live_pricing, v_campaign.pricing_snapshot)->>'targeted_cpc_usd')::numeric,
      0
    );
    IF v_daily_spent < v_campaign.daily_budget_usd
       AND v_remaining >= v_targeted_cost AND v_targeted_cost > 0 THEN
      PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
      UPDATE public.sponsored_tasks SET status = 'active' WHERE id = v_campaign.id;
      UPDATE public.telegram_channel_campaigns
      SET pause_reason = NULL, updated_at = now()
      WHERE task_id = v_campaign.id AND pause_reason = 'daily_limit';
      v_count := v_count + 1;
    ELSIF v_remaining < v_targeted_cost THEN
      UPDATE public.telegram_channel_campaigns
      SET pause_reason = 'budget_exhausted', updated_at = now()
      WHERE task_id = v_campaign.id AND pause_reason = 'daily_limit';
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION private.expire_telegram_channel_campaigns()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_task record;
  v_count integer := 0;
BEGIN
  FOR v_task IN
    SELECT t.id
    FROM public.sponsored_tasks t
    JOIN public.telegram_channel_campaigns c ON c.task_id = t.id
    WHERE t.status IN ('active', 'paused')
      AND c.delete_requested_at IS NULL
      AND t.expires_at IS NOT NULL AND t.expires_at <= now()
    FOR UPDATE OF t
  LOOP
    PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
    UPDATE public.sponsored_tasks SET status = 'completed' WHERE id = v_task.id;
    PERFORM private.release_telegram_channel_campaign_budget(v_task.id, 'campaign_expired');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION private.finish_telegram_advertiser_campaign_deletion(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.finalize_telegram_campaign_deletions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.finalize_deleted_telegram_campaign_after_session() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.snapshot_telegram_campaign_session_pricing() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.resume_telegram_daily_limited_campaigns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.try_settle_telegram_bot_campaign_session(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manage_telegram_advertiser_campaign(uuid, bigint, uuid, text, text, numeric, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_telegram_advertiser_wizard(uuid, bigint, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_telegram_advertiser_campaign(uuid, bigint, uuid, text, text, numeric, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_telegram_advertiser_wizard(uuid, bigint, uuid, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION private.try_settle_telegram_bot_campaign_session(uuid) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'faucetx-telegram-campaign-daily-resume';
    PERFORM cron.schedule(
      'faucetx-telegram-campaign-daily-resume',
      '*/5 * * * *',
      'SELECT private.resume_telegram_daily_limited_campaigns()'
    );
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'faucetx-telegram-campaign-deletion-finalize';
    PERFORM cron.schedule(
      'faucetx-telegram-campaign-deletion-finalize',
      '*/5 * * * *',
      'SELECT private.finalize_telegram_campaign_deletions()'
    );
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

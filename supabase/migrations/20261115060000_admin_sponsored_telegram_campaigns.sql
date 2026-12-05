ALTER TABLE public.telegram_channel_campaigns
  ADD COLUMN IF NOT EXISTS funding_source text NOT NULL DEFAULT 'advertiser'
    CHECK (funding_source IN ('advertiser', 'platform_sponsored')),
  ADD COLUMN IF NOT EXISTS created_by_admin_user_id uuid REFERENCES public.profiles(id);

CREATE TABLE IF NOT EXISTS private.telegram_campaign_sponsor_fund (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  available_usd numeric(20,8) NOT NULL DEFAULT 0 CHECK (available_usd >= 0),
  reserved_usd numeric(20,8) NOT NULL DEFAULT 0 CHECK (reserved_usd >= 0),
  spent_usd numeric(20,8) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO private.telegram_campaign_sponsor_fund(id)
VALUES (true) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS private.telegram_campaign_sponsor_fund_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_type text NOT NULL CHECK (entry_type IN (
    'allocation', 'withdrawal', 'reservation', 'spend', 'release'
  )),
  amount_usd numeric(20,8) NOT NULL CHECK (amount_usd > 0),
  available_delta_usd numeric(20,8) NOT NULL,
  reserved_delta_usd numeric(20,8) NOT NULL,
  spent_delta_usd numeric(20,8) NOT NULL,
  task_id uuid REFERENCES public.telegram_channel_campaigns(task_id) ON DELETE RESTRICT,
  campaign_ledger_id uuid UNIQUE
    REFERENCES public.telegram_channel_campaign_ledger(id) ON DELETE RESTRICT,
  admin_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reference text,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (available_delta_usd + reserved_delta_usd + spent_delta_usd = 0
    OR entry_type IN ('allocation', 'withdrawal'))
);
CREATE UNIQUE INDEX IF NOT EXISTS telegram_campaign_sponsor_adjustment_reference_key
  ON private.telegram_campaign_sponsor_fund_ledger(reference)
  WHERE entry_type IN ('allocation', 'withdrawal') AND reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS telegram_campaign_sponsor_fund_ledger_created_idx
  ON private.telegram_campaign_sponsor_fund_ledger(created_at DESC);

ALTER TABLE private.telegram_campaign_sponsor_fund ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.telegram_campaign_sponsor_fund_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.telegram_campaign_sponsor_fund,
  private.telegram_campaign_sponsor_fund_ledger FROM PUBLIC, anon, authenticated;
GRANT ALL ON private.telegram_campaign_sponsor_fund,
  private.telegram_campaign_sponsor_fund_ledger TO service_role;

CREATE OR REPLACE FUNCTION public.get_admin_telegram_campaign_sponsor_context(
  p_admin_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_advertiser public.advertisers%ROWTYPE;
  v_fund private.telegram_campaign_sponsor_fund%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.admin_users
       WHERE user_id = p_admin_user_id AND role = 'super_admin'
     ) THEN
    RAISE EXCEPTION 'Super administrator and service authentication required';
  END IF;

  INSERT INTO public.advertisers(user_id, company_name, status)
  VALUES (p_admin_user_id, 'FaucetX Sponsored', 'active')
  ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_advertiser FROM public.advertisers
  WHERE user_id = p_admin_user_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Active sponsor campaign owner is unavailable'; END IF;

  SELECT * INTO v_fund FROM private.telegram_campaign_sponsor_fund WHERE id = true;
  RETURN jsonb_build_object(
    'advertiser_id', v_advertiser.id,
    'company_name', 'FaucetX Sponsored',
    'available_usd', v_fund.available_usd,
    'reserved_usd', v_fund.reserved_usd,
    'spent_usd', v_fund.spent_usd
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_admin_telegram_campaign_sponsor_fund(
  p_admin_user_id uuid,
  p_action text,
  p_amount_usd numeric,
  p_reference text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  f private.telegram_campaign_sponsor_fund%ROWTYPE;
  v_amount numeric(20,8) := round(p_amount_usd, 8);
  v_available_delta numeric(20,8);
  v_type text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.admin_users
       WHERE user_id = p_admin_user_id AND role = 'super_admin'
     ) THEN
    RAISE EXCEPTION 'Super administrator and service authentication required';
  END IF;
  IF p_action NOT IN ('allocate', 'withdraw')
     OR p_amount_usd IS NULL OR v_amount <= 0
     OR length(btrim(COALESCE(p_reference, ''))) NOT BETWEEN 6 AND 128
     OR length(btrim(COALESCE(p_reason, ''))) NOT BETWEEN 6 AND 500 THEN
    RAISE EXCEPTION 'A valid action, positive amount, treasury reference, and reason are required';
  END IF;
  SELECT * INTO f FROM private.telegram_campaign_sponsor_fund
  WHERE id = true FOR UPDATE;
  v_available_delta := CASE WHEN p_action = 'allocate' THEN v_amount ELSE -v_amount END;
  v_type := CASE WHEN p_action = 'allocate' THEN 'allocation' ELSE 'withdrawal' END;
  IF f.available_usd + v_available_delta < 0 THEN
    RAISE EXCEPTION 'Withdrawal exceeds the unreserved sponsor pool balance';
  END IF;
  UPDATE private.telegram_campaign_sponsor_fund
  SET available_usd = available_usd + v_available_delta, updated_at = now()
  WHERE id = true RETURNING * INTO f;
  INSERT INTO private.telegram_campaign_sponsor_fund_ledger(
    entry_type, amount_usd, available_delta_usd, reserved_delta_usd,
    spent_delta_usd, admin_user_id, reference, reason
  ) VALUES (
    v_type, v_amount, v_available_delta, 0, 0, p_admin_user_id,
    btrim(p_reference), btrim(p_reason)
  );
  RETURN jsonb_build_object(
    'success', true, 'available_usd', f.available_usd,
    'reserved_usd', f.reserved_usd, 'spent_usd', f.spent_usd
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_admin_sponsored_telegram_campaign(
  p_admin_user_id uuid,
  p_campaign_type text,
  p_title text,
  p_description text,
  p_destination_url text,
  p_chat_id text,
  p_instructions text,
  p_retention_hours integer,
  p_budget_usd numeric,
  p_country_targeting text[] DEFAULT ARRAY[]::text[],
  p_device_targeting text[] DEFAULT ARRAY[]::text[],
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  a public.advertisers%ROWTYPE;
  s public.platform_settings%ROWTYPE;
  f private.telegram_campaign_sponsor_fund%ROWTYPE;
  v_task_id uuid;
  v_cpc numeric(12,5);
  v_participants integer;
  v_reward_fcx numeric(20,4);
  v_geo numeric(12,5);
  v_countries text[] := COALESCE(p_country_targeting, ARRAY[]::text[]);
  v_devices text[] := COALESCE(p_device_targeting, ARRAY[]::text[]);
  v_destination_is_valid boolean;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.admin_users
       WHERE user_id = p_admin_user_id AND role = 'super_admin'
     ) THEN
    RAISE EXCEPTION 'Super administrator and service authentication required';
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
  IF EXISTS (SELECT 1 FROM unnest(v_countries) x WHERE x IS NULL OR x !~ '^[A-Z]{2}$')
     OR cardinality(v_countries) > 250
     OR EXISTS (
       SELECT 1 FROM unnest(v_devices) x
       WHERE x IS NULL OR x NOT IN ('mobile', 'desktop', 'tablet')
     )
     OR cardinality(v_devices) > 3 THEN
    RAISE EXCEPTION 'Campaign targeting is invalid';
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'Campaign end date must be in the future';
  END IF;
  IF p_budget_usd IS NULL OR p_budget_usd <= 0 THEN
    RAISE EXCEPTION 'A positive campaign budget is required';
  END IF;

  INSERT INTO public.advertisers(user_id, company_name, status)
  VALUES (p_admin_user_id, 'FaucetX Sponsored', 'active')
  ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO a FROM public.advertisers
  WHERE user_id = p_admin_user_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active sponsor campaign owner is unavailable'; END IF;
  SELECT * INTO f FROM private.telegram_campaign_sponsor_fund
  WHERE id = true FOR UPDATE;
  IF f.available_usd < p_budget_usd THEN
    RAISE EXCEPTION 'Platform sponsor pool does not have enough available funds';
  END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Campaign pricing or FCX conversion settings are unavailable';
  END IF;
  IF p_budget_usd NOT BETWEEN s.telegram_channel_min_budget_usd
     AND s.telegram_channel_max_budget_usd THEN
    RAISE EXCEPTION 'Campaign budget is outside administrator-configured limits';
  END IF;
  IF p_retention_hours IS NULL
     OR p_retention_hours NOT BETWEEN s.telegram_channel_min_retention_hours
     AND s.telegram_channel_max_retention_hours THEN
    RAISE EXCEPTION 'Retention period is outside administrator-configured limits';
  END IF;
  v_geo := CASE WHEN cardinality(v_countries) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_cpc := s.telegram_channel_global_cpc_usd + v_geo;
  v_participants := LEAST(
    floor(p_budget_usd / v_cpc)::integer,
    s.telegram_channel_max_participants
  );
  IF v_participants < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Budget cannot fund the minimum configured participant count';
  END IF;
  v_reward_fcx := round(s.telegram_channel_user_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Configured user reward converts to zero FCX'; END IF;

  INSERT INTO public.sponsored_tasks (
    advertiser_id, title, description, category, url, reward_amount, task_type,
    target_count, completed_count, budget, spent, status, verification_method,
    instructions, starts_at, expires_at, max_participants, country_targeting,
    device_targeting, task_config
  ) VALUES (
    a.id, btrim(p_title), btrim(p_description), 'telegram_join',
    btrim(p_destination_url), v_reward_fcx, 'join', v_participants, 0,
    v_reward_fcx * v_participants, 0, 'pending_approval', 'automatic',
    btrim(p_instructions), now(), p_expires_at, v_participants,
    NULLIF(v_countries, ARRAY[]::text[]), NULLIF(v_devices, ARRAY[]::text[]),
    jsonb_build_object(
      'version', 1,
      'experience', 'watch_earn',
      'platform', 'telegram',
      'subcategory', CASE WHEN p_campaign_type = 'group' THEN 'Group join' ELSE 'Channel join' END,
      'channel_campaign', jsonb_build_object(
        'version', 1, 'campaign_type', p_campaign_type, 'retention_hours', p_retention_hours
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
    retention_hours, bot_access_verified_at, campaign_type,
    funding_source, created_by_admin_user_id
  ) VALUES (
    v_task_id, a.id, btrim(p_destination_url), btrim(p_chat_id), p_budget_usd,
    p_retention_hours, now(), p_campaign_type, 'platform_sponsored', p_admin_user_id
  );
  RETURN jsonb_build_object(
    'success', true, 'task_id', v_task_id, 'status', 'pending_approval',
    'campaign_type', p_campaign_type, 'funding_source', 'platform_sponsored',
    'cpc_usd', v_cpc, 'user_reward_usd', s.telegram_channel_user_reward_usd,
    'max_participants', v_participants, 'budget_usd', p_budget_usd,
    'reward_fcx', v_reward_fcx
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_admin_sponsored_telegram_bot_campaign(
  p_admin_user_id uuid,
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
  p_country_targeting text[] DEFAULT ARRAY[]::text[],
  p_device_targeting text[] DEFAULT ARRAY[]::text[],
  p_expires_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  a public.advertisers%ROWTYPE;
  s public.platform_settings%ROWTYPE;
  f private.telegram_campaign_sponsor_fund%ROWTYPE;
  i public.telegram_bot_integrations%ROWTYPE;
  v_task_id uuid;
  v_reward_fcx numeric(20,4);
  v_cpc numeric(12,5);
  v_users integer;
  v_countries text[] := COALESCE(p_country_targeting, ARRAY[]::text[]);
  v_devices text[] := COALESCE(p_device_targeting, ARRAY[]::text[]);
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.admin_users
       WHERE user_id = p_admin_user_id AND role = 'super_admin'
     ) THEN
    RAISE EXCEPTION 'Super administrator and service authentication required';
  END IF;
  IF p_title IS NULL OR p_description IS NULL OR p_instructions IS NULL
     OR length(btrim(p_title)) NOT BETWEEN 3 AND 80
     OR length(btrim(p_description)) NOT BETWEEN 10 AND 300
     OR length(btrim(p_instructions)) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Campaign title, description, and instructions are required';
  END IF;
  IF p_objective IS NULL OR p_objective NOT IN ('start_bot', 'complete_interaction', 'advertiser_action')
     OR (p_objective = 'advertiser_action'
       AND (p_action_description IS NULL
         OR length(btrim(p_action_description)) NOT BETWEEN 3 AND 500)) THEN
    RAISE EXCEPTION 'A valid bot campaign objective and action are required';
  END IF;
  IF p_affiliate_tracking_status IS NULL
     OR p_affiliate_tracking_status NOT IN ('supported', 'unsupported', 'not_configured') THEN
    RAISE EXCEPTION 'Affiliate tracking status is invalid';
  END IF;
  IF p_bot_url IS NULL OR p_bot_username IS NULL
     OR (p_bot_url ~ '[?&]start=' AND p_affiliate_tracking_status <> 'supported') THEN
    RAISE EXCEPTION 'This affiliate link requires verified FaucetX attribution support';
  END IF;
  IF p_affiliate_tracking_status = 'unsupported' THEN
    RAISE EXCEPTION 'This affiliate link format is not supported by the integration';
  END IF;
  IF p_bot_url !~ '^https://t\.me/[A-Za-z0-9_]{5,32}(\?start=[A-Za-z0-9_-]{1,64})?$'
     OR p_bot_username !~ '^[A-Za-z0-9_]{5,32}$' THEN
    RAISE EXCEPTION 'Telegram bot URL or username is invalid';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_countries) x WHERE x IS NULL OR x !~ '^[A-Z]{2}$')
     OR cardinality(v_countries) > 250
     OR EXISTS (
       SELECT 1 FROM unnest(v_devices) x
       WHERE x IS NULL OR x NOT IN ('mobile', 'desktop', 'tablet')
     )
     OR cardinality(v_devices) > 3 THEN
    RAISE EXCEPTION 'Campaign targeting is invalid';
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'Campaign end date must be in the future';
  END IF;
  INSERT INTO public.advertisers(user_id, company_name, status)
  VALUES (p_admin_user_id, 'FaucetX Sponsored', 'active')
  ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO a FROM public.advertisers
  WHERE user_id = p_admin_user_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active sponsor campaign owner is unavailable'; END IF;
  SELECT * INTO f FROM private.telegram_campaign_sponsor_fund
  WHERE id = true FOR UPDATE;
  IF p_budget_usd IS NULL OR p_budget_usd NOT BETWEEN
    (SELECT telegram_channel_min_budget_usd FROM public.platform_settings WHERE id = 1)
    AND (SELECT telegram_channel_max_budget_usd FROM public.platform_settings WHERE id = 1)
     OR f.available_usd < p_budget_usd THEN
    RAISE EXCEPTION 'Campaign budget is invalid or exceeds the available platform sponsor pool';
  END IF;
  SELECT * INTO i FROM public.telegram_bot_integrations
  WHERE id = p_integration_id AND advertiser_id = a.id AND status = 'active'
  FOR SHARE;
  IF i.id IS NULL OR lower(i.bot_username) <> lower(p_bot_username) OR i.last_tested_at IS NULL THEN
    RAISE EXCEPTION 'An active, tested integration for this admin sponsor account is required';
  END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Campaign pricing or FCX conversion settings are unavailable';
  END IF;
  v_cpc := s.telegram_channel_global_cpc_usd
    + CASE WHEN cardinality(v_countries) > 0
      THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_users := LEAST(
    floor(p_budget_usd / v_cpc)::integer,
    s.telegram_channel_max_participants
  );
  IF v_users < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Budget cannot fund the minimum configured participant count';
  END IF;
  IF v_users < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Budget cannot fund the minimum configured participant count';
  END IF;
  v_reward_fcx := round(s.telegram_channel_user_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Configured user reward converts to zero FCX'; END IF;

  INSERT INTO public.sponsored_tasks (
    advertiser_id, title, description, category, url, reward_amount, task_type,
    target_count, completed_count, budget, spent, status, verification_method,
    instructions, starts_at, expires_at, max_participants, country_targeting,
    device_targeting, task_config
  ) VALUES (
    a.id, btrim(p_title), btrim(p_description), 'telegram_join',
    format('https://t.me/%s', i.bot_username), v_reward_fcx, 'join',
    v_users, 0, v_reward_fcx * v_users, 0, 'pending_approval', 'automatic',
    btrim(p_instructions), now(), p_expires_at, v_users,
    NULLIF(v_countries, ARRAY[]::text[]), NULLIF(v_devices, ARRAY[]::text[]),
    jsonb_build_object(
      'version', 1,
      'experience', 'watch_earn',
      'platform', 'telegram',
      'subcategory', 'Bot interaction',
      'channel_campaign', jsonb_build_object('version', 1, 'campaign_type', 'bot'),
      'telegram_bot_campaign', jsonb_build_object(
        'version', 1, 'bot_username', i.bot_username, 'objective', p_objective,
        'action_description', nullif(btrim(p_action_description), ''),
        'affiliate_tracking_status', p_affiliate_tracking_status
      ),
      'reward', jsonb_build_object(
        'bonus_amount', 0, 'daily_user_limit', null, 'allow_repeats', false, 'max_repeats', 1
      ),
      'targeting', jsonb_build_object(
        'countries', to_jsonb(v_countries), 'devices', to_jsonb(v_devices),
        'audience', 'all', 'user_limit', v_users
      ),
      'verification', jsonb_build_object(
        'method', 'automatic', 'telegram_bot_dual_verification', true
      )
    )
  ) RETURNING id INTO v_task_id;
  INSERT INTO public.telegram_channel_campaigns (
    task_id, advertiser_id, channel_url, channel_chat_id, budget_usd,
    retention_hours, bot_access_verified_at, campaign_type,
    bot_integration_id, bot_username, bot_objective, bot_action_description,
    affiliate_tracking_status, bot_affiliate_reference, funding_source,
    created_by_admin_user_id
  ) VALUES (
    v_task_id, a.id, btrim(p_bot_url), i.bot_id::text, p_budget_usd,
    1, i.identity_verified_at, 'bot', i.id, i.bot_username, p_objective,
    nullif(btrim(p_action_description), ''), p_affiliate_tracking_status,
    NULLIF(substring(p_bot_url from '[?&]start=([^&]+)'), ''),
    'platform_sponsored', p_admin_user_id
  );
  RETURN jsonb_build_object(
    'success', true, 'task_id', v_task_id, 'status', 'pending_approval',
    'campaign_type', 'bot', 'funding_source', 'platform_sponsored',
    'cpc_usd', v_cpc, 'user_reward_usd', s.telegram_channel_user_reward_usd,
    'max_participants', v_users, 'budget_usd', p_budget_usd,
    'reward_fcx', v_reward_fcx
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_admin_sponsored_telegram_campaign(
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
  s public.platform_settings%ROWTYPE;
  f private.telegram_campaign_sponsor_fund%ROWTYPE;
  v_cpc numeric(12,5);
  v_users integer;
  v_reward_fcx numeric(20,4);
  v_geo numeric(12,5);
  v_snapshot jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id AND role = 'super_admin'
     ) THEN
    RAISE EXCEPTION 'Super administrator and service authentication required';
  END IF;
  IF p_bot_status NOT IN ('administrator', 'creator') THEN
    RAISE EXCEPTION 'The FaucetX verification bot must be a channel or group administrator';
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR c.funding_source <> 'platform_sponsored'
     OR c.campaign_type NOT IN ('channel', 'group')
     OR t.status <> 'pending_approval' OR c.pricing_snapshot IS NOT NULL THEN
    RAISE EXCEPTION 'Platform-sponsored Telegram campaign is not awaiting approval';
  END IF;
  IF c.channel_chat_id <> p_verified_chat_id THEN
    RAISE EXCEPTION 'Verified Telegram destination does not match the campaign';
  END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  SELECT * INTO f FROM private.telegram_campaign_sponsor_fund WHERE id = true FOR UPDATE;
  IF s.exchange_rate_fcx_usd <= 0 OR c.budget_usd NOT BETWEEN
    s.telegram_channel_min_budget_usd AND s.telegram_channel_max_budget_usd
    OR c.retention_hours NOT BETWEEN s.telegram_channel_min_retention_hours
      AND s.telegram_channel_max_retention_hours THEN
    RAISE EXCEPTION 'Campaign or pricing configuration is unavailable';
  END IF;
  IF f.available_usd < c.budget_usd THEN
    RAISE EXCEPTION 'Platform sponsor pool has insufficient unreserved funds';
  END IF;
  v_geo := CASE WHEN COALESCE(cardinality(t.country_targeting), 0) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_cpc := s.telegram_channel_global_cpc_usd + v_geo;
  v_users := LEAST(
    floor(c.budget_usd / v_cpc)::integer,
    s.telegram_channel_max_participants
  );
  IF v_users < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Campaign budget no longer funds the minimum configured participant count';
  END IF;
  v_reward_fcx := round(s.telegram_channel_user_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Configured user reward converts to zero FCX'; END IF;
  v_snapshot := jsonb_build_object(
    'currency', 'USD', 'global_cpc_usd', s.telegram_channel_global_cpc_usd,
    'user_reward_usd', s.telegram_channel_user_reward_usd,
    'base_commission_usd', s.telegram_channel_base_commission_usd,
    'geography_surcharge_usd', v_geo, 'targeted_cpc_usd', v_cpc,
    'exchange_rate_fcx_usd', s.exchange_rate_fcx_usd, 'reward_fcx', v_reward_fcx,
    'max_participants', v_users, 'budget_usd', c.budget_usd,
    'approved_at', now(), 'campaign_type', c.campaign_type,
    'funding_source', 'platform_sponsored'
  );
  UPDATE public.telegram_channel_campaigns
  SET pricing_snapshot = v_snapshot, reserved_budget_usd = c.budget_usd,
      bot_access_verified_at = now(), updated_at = now()
  WHERE task_id = p_task_id;
  INSERT INTO public.telegram_channel_campaign_ledger(task_id, entry_type, amount_usd, metadata)
  VALUES (p_task_id, 'reservation', c.budget_usd, v_snapshot);
  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  UPDATE public.sponsored_tasks
  SET reward_amount = v_reward_fcx, max_participants = v_users,
      target_count = v_users, budget = v_reward_fcx * v_users, status = 'active',
      starts_at = now(),
      task_config = jsonb_set(task_config, '{channel_campaign,pricing_snapshot}', v_snapshot, true)
  WHERE id = p_task_id;
  RETURN jsonb_build_object('success', true, 'status', 'active', 'pricing_snapshot', v_snapshot);
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_admin_sponsored_telegram_bot_campaign(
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
  s public.platform_settings%ROWTYPE;
  f private.telegram_campaign_sponsor_fund%ROWTYPE;
  i public.telegram_bot_integrations%ROWTYPE;
  v_cpc numeric(12,5);
  v_users integer;
  v_reward_fcx numeric(20,4);
  v_geo numeric(12,5);
  v_snapshot jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     OR NOT EXISTS (
       SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id AND role = 'super_admin'
     ) THEN
    RAISE EXCEPTION 'Super administrator and service authentication required';
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR c.campaign_type <> 'bot' OR c.funding_source <> 'platform_sponsored'
     OR t.status <> 'pending_approval' OR c.pricing_snapshot IS NOT NULL THEN
    RAISE EXCEPTION 'Platform-sponsored Bot campaign is not awaiting approval';
  END IF;
  IF c.bot_integration_id <> p_integration_id THEN
    RAISE EXCEPTION 'Campaign bot integration does not match';
  END IF;
  SELECT * INTO i FROM public.telegram_bot_integrations
  WHERE id = c.bot_integration_id AND advertiser_id = c.advertiser_id
    AND status = 'active' AND identity_verified_at IS NOT NULL
    AND last_tested_at IS NOT NULL
  FOR SHARE;
  IF NOT FOUND OR i.bot_id::text <> c.channel_chat_id
     OR lower(i.bot_username) <> lower(c.bot_username) THEN
    RAISE EXCEPTION 'Advertiser bot integration is not active or verified';
  END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  SELECT * INTO f FROM private.telegram_campaign_sponsor_fund WHERE id = true FOR UPDATE;
  IF s.exchange_rate_fcx_usd <= 0 OR c.budget_usd NOT BETWEEN
    s.telegram_channel_min_budget_usd AND s.telegram_channel_max_budget_usd THEN
    RAISE EXCEPTION 'Campaign or pricing configuration is unavailable';
  END IF;
  IF f.available_usd < c.budget_usd THEN
    RAISE EXCEPTION 'Platform sponsor pool has insufficient unreserved funds';
  END IF;
  v_geo := CASE WHEN COALESCE(cardinality(t.country_targeting), 0) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_cpc := s.telegram_channel_global_cpc_usd + v_geo;
  v_users := LEAST(
    floor(c.budget_usd / v_cpc)::integer,
    s.telegram_channel_max_participants
  );
  IF v_users < s.telegram_channel_min_participants THEN
    RAISE EXCEPTION 'Budget cannot fund the minimum configured participant count';
  END IF;
  v_reward_fcx := round(s.telegram_channel_user_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Configured user reward converts to zero FCX'; END IF;
  v_snapshot := jsonb_build_object(
    'currency', 'USD', 'global_cpc_usd', s.telegram_channel_global_cpc_usd,
    'user_reward_usd', s.telegram_channel_user_reward_usd,
    'base_commission_usd', s.telegram_channel_base_commission_usd,
    'geography_surcharge_usd', v_geo, 'targeted_cpc_usd', v_cpc,
    'exchange_rate_fcx_usd', s.exchange_rate_fcx_usd, 'reward_fcx', v_reward_fcx,
    'max_participants', v_users, 'budget_usd', c.budget_usd,
    'approved_at', now(), 'campaign_type', 'bot',
    'funding_source', 'platform_sponsored'
  );
  UPDATE public.telegram_channel_campaigns
  SET pricing_snapshot = v_snapshot, reserved_budget_usd = c.budget_usd,
      bot_access_verified_at = now(), updated_at = now()
  WHERE task_id = p_task_id;
  INSERT INTO public.telegram_channel_campaign_ledger(task_id, entry_type, amount_usd, metadata)
  VALUES (p_task_id, 'reservation', c.budget_usd, v_snapshot);
  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  UPDATE public.sponsored_tasks
  SET reward_amount = v_reward_fcx, max_participants = v_users,
      target_count = v_users, budget = v_reward_fcx * v_users, status = 'active',
      starts_at = now(),
      task_config = jsonb_set(task_config, '{channel_campaign,pricing_snapshot}', v_snapshot, true)
  WHERE id = p_task_id;
  RETURN jsonb_build_object('success', true, 'status', 'active', 'pricing_snapshot', v_snapshot);
END;
$$;

CREATE OR REPLACE FUNCTION private.release_telegram_channel_campaign_budget(
  p_task_id uuid,
  p_reason text
)
RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  c public.telegram_channel_campaigns%ROWTYPE;
  v_release numeric(20,8);
BEGIN
  SELECT * INTO c FROM public.telegram_channel_campaigns
  WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR c.pricing_snapshot IS NULL OR c.reserved_budget_usd = 0 THEN
    RETURN 0;
  END IF;
  v_release := GREATEST(0, c.reserved_budget_usd - c.spent_usd - c.released_usd);
  IF v_release = 0 THEN RETURN 0; END IF;
  IF c.funding_source <> 'platform_sponsored' THEN
    UPDATE public.advertisers
    SET wallet_balance = wallet_balance + v_release, updated_at = now()
    WHERE id = c.advertiser_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Advertiser not found while releasing campaign funds'; END IF;
  END IF;
  UPDATE public.telegram_channel_campaigns
  SET released_usd = released_usd + v_release, updated_at = now()
  WHERE task_id = p_task_id;
  INSERT INTO public.telegram_channel_campaign_ledger(task_id, entry_type, amount_usd, metadata)
  VALUES (
    p_task_id, 'release', v_release,
    jsonb_build_object('reason', p_reason, 'funding_source', c.funding_source)
  );
  RETURN v_release;
END;
$$;

CREATE OR REPLACE FUNCTION private.track_telegram_campaign_sponsor_fund_ledger()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  c public.telegram_channel_campaigns%ROWTYPE;
  f private.telegram_campaign_sponsor_fund%ROWTYPE;
  v_available_delta numeric(20,8) := 0;
  v_reserved_delta numeric(20,8) := 0;
  v_spent_delta numeric(20,8) := 0;
  v_type text;
  v_admin_user_id uuid;
  v_reason text;
  v_cpc numeric(20,8);
BEGIN
  SELECT * INTO c FROM public.telegram_channel_campaigns
  WHERE task_id = NEW.task_id;
  IF NOT FOUND OR c.funding_source <> 'platform_sponsored' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO f FROM private.telegram_campaign_sponsor_fund
  WHERE id = true FOR UPDATE;

  IF NEW.entry_type = 'reservation' THEN
    v_type := 'reservation';
    v_available_delta := -NEW.amount_usd;
    v_reserved_delta := NEW.amount_usd;
    v_admin_user_id := COALESCE(c.created_by_admin_user_id, c.advertiser_id);
    v_reason := 'Platform-sponsored campaign budget reserved';
  ELSIF NEW.entry_type = 'release' THEN
    v_type := 'release';
    v_reserved_delta := -NEW.amount_usd;
    v_available_delta := NEW.amount_usd;
    v_admin_user_id := COALESCE(c.created_by_admin_user_id, c.advertiser_id);
    v_reason := COALESCE(NEW.metadata->>'reason', 'Unspent campaign budget released');
  ELSIF NEW.entry_type = 'user_reward' THEN
    v_cpc := (c.pricing_snapshot->>'targeted_cpc_usd')::numeric;
    v_type := 'spend';
    v_reserved_delta := -v_cpc;
    v_spent_delta := v_cpc;
    v_admin_user_id := COALESCE(c.created_by_admin_user_id, c.advertiser_id);
    v_reason := 'Verified campaign completion settled';
    UPDATE public.advertisers
    SET total_spent = total_spent - v_cpc, updated_at = now()
    WHERE id = c.advertiser_id;
  ELSE
    RETURN NEW;
  END IF;

  UPDATE private.telegram_campaign_sponsor_fund
  SET available_usd = available_usd + v_available_delta,
      reserved_usd = reserved_usd + v_reserved_delta,
      spent_usd = spent_usd + v_spent_delta,
      updated_at = now()
  WHERE id = true
    AND available_usd + v_available_delta >= 0
    AND reserved_usd + v_reserved_delta >= 0
    AND spent_usd + v_spent_delta >= 0
  RETURNING * INTO f;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Platform sponsor pool cannot cover this campaign ledger entry';
  END IF;
  INSERT INTO private.telegram_campaign_sponsor_fund_ledger(
    entry_type, amount_usd, available_delta_usd, reserved_delta_usd,
    spent_delta_usd, task_id, campaign_ledger_id, admin_user_id, reason
  ) VALUES (
    v_type, CASE WHEN NEW.entry_type = 'user_reward' THEN v_cpc ELSE NEW.amount_usd END,
    v_available_delta, v_reserved_delta,
    v_spent_delta, NEW.task_id, NEW.id, v_admin_user_id, v_reason
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS track_telegram_campaign_sponsor_fund_ledger
  ON public.telegram_channel_campaign_ledger;
CREATE TRIGGER track_telegram_campaign_sponsor_fund_ledger
  AFTER INSERT ON public.telegram_channel_campaign_ledger
  FOR EACH ROW EXECUTE FUNCTION private.track_telegram_campaign_sponsor_fund_ledger();

REVOKE ALL ON FUNCTION public.get_admin_telegram_campaign_sponsor_context(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.adjust_admin_telegram_campaign_sponsor_fund(uuid, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_admin_sponsored_telegram_campaign(uuid, text, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_admin_sponsored_telegram_bot_campaign(uuid, uuid, text, text, text, text, text, text, text, text, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_admin_sponsored_telegram_campaign(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_admin_sponsored_telegram_bot_campaign(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.track_telegram_campaign_sponsor_fund_ledger() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_telegram_campaign_sponsor_context(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.adjust_admin_telegram_campaign_sponsor_fund(uuid, text, numeric, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_admin_sponsored_telegram_campaign(uuid, text, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_admin_sponsored_telegram_bot_campaign(uuid, uuid, text, text, text, text, text, text, text, text, numeric, text[], text[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_admin_sponsored_telegram_campaign(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_admin_sponsored_telegram_bot_campaign(uuid, uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

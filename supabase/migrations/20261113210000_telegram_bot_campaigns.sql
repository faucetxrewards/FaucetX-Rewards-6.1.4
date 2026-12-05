ALTER TABLE public.telegram_channel_campaigns
  DROP CONSTRAINT IF EXISTS telegram_campaigns_campaign_type_check,
  ADD CONSTRAINT telegram_campaigns_campaign_type_check
    CHECK (campaign_type IN ('channel', 'group', 'bot')),
  ADD COLUMN IF NOT EXISTS bot_integration_id uuid,
  ADD COLUMN IF NOT EXISTS bot_username text,
  ADD COLUMN IF NOT EXISTS bot_objective text,
  ADD COLUMN IF NOT EXISTS bot_action_description text,
  ADD COLUMN IF NOT EXISTS affiliate_tracking_status text,
  ADD COLUMN IF NOT EXISTS bot_affiliate_reference text;

CREATE TABLE IF NOT EXISTS public.telegram_bot_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  advertiser_id uuid NOT NULL REFERENCES public.advertisers(id) ON DELETE RESTRICT,
  bot_id bigint NOT NULL UNIQUE,
  bot_username text NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'revoked')),
  affiliate_tracking_status text NOT NULL DEFAULT 'not_configured'
    CHECK (affiliate_tracking_status IN ('not_configured', 'supported', 'unsupported')),
  identity_verified_at timestamptz NOT NULL DEFAULT now(),
  last_tested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (advertiser_id, bot_id)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.telegram_channel_campaigns'::regclass
      AND conname = 'telegram_bot_campaign_integration_fk'
  ) THEN
    ALTER TABLE public.telegram_channel_campaigns
      ADD CONSTRAINT telegram_bot_campaign_integration_fk
      FOREIGN KEY (bot_integration_id)
      REFERENCES public.telegram_bot_integrations(id) ON DELETE RESTRICT;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.telegram_bot_integration_challenges (
  challenge_hash text PRIMARY KEY,
  advertiser_id uuid NOT NULL REFERENCES public.advertisers(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telegram_bot_integration_challenges_expiry_idx
  ON public.telegram_bot_integration_challenges(expires_at);

CREATE TABLE IF NOT EXISTS private.telegram_bot_integration_secrets (
  integration_id uuid PRIMARY KEY
    REFERENCES public.telegram_bot_integrations(id) ON DELETE RESTRICT,
  encrypted_secret text NOT NULL,
  nonce text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS private.telegram_bot_campaign_sessions (
  session_id uuid PRIMARY KEY REFERENCES public.task_sessions(id) ON DELETE RESTRICT,
  task_id uuid NOT NULL REFERENCES public.sponsored_tasks(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  integration_id uuid NOT NULL REFERENCES public.telegram_bot_integrations(id) ON DELETE RESTRICT,
  telegram_user_id text NOT NULL,
  referral_token_hash text NOT NULL UNIQUE,
  referral_token_ciphertext text NOT NULL,
  referral_token_nonce text NOT NULL,
  verification_code_hash text NOT NULL,
  original_bot_url text NOT NULL,
  affiliate_reference text,
  verification_code_ciphertext text NOT NULL,
  verification_code_nonce text NOT NULL,
  expires_at timestamptz NOT NULL,
  code_attempts integer NOT NULL DEFAULT 0 CHECK (code_attempts BETWEEN 0 AND 5),
  code_verified boolean NOT NULL DEFAULT false,
  callback_verified boolean NOT NULL DEFAULT false,
  bot_started_at timestamptz,
  callback_event_id text UNIQUE,
  callback_event_type text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telegram_bot_campaign_sessions_expiry_idx
  ON private.telegram_bot_campaign_sessions(expires_at)
  WHERE verified_at IS NULL;

CREATE TABLE IF NOT EXISTS private.telegram_bot_campaign_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  integration_id uuid REFERENCES public.telegram_bot_integrations(id) ON DELETE SET NULL,
  session_id uuid REFERENCES public.task_sessions(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  event_id text,
  outcome text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS telegram_bot_campaign_audit_event_key
  ON private.telegram_bot_campaign_audit(integration_id, event_id)
  WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS telegram_bot_campaign_audit_session_idx
  ON private.telegram_bot_campaign_audit(session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS private.telegram_bot_api_rate_buckets (
  integration_id uuid NOT NULL REFERENCES public.telegram_bot_integrations(id) ON DELETE CASCADE,
  minute_bucket timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (integration_id, minute_bucket)
);

CREATE OR REPLACE FUNCTION public.create_telegram_bot_integration_challenge(
  p_user_id uuid,
  p_challenge_hash text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_advertiser_id uuid;
  v_expires_at timestamptz := now() + interval '1 hour';
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_challenge_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Service authentication required or challenge invalid';
  END IF;
  SELECT id INTO v_advertiser_id FROM public.advertisers
  WHERE user_id = p_user_id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Active advertiser account not found'; END IF;
  DELETE FROM public.telegram_bot_integration_challenges
  WHERE advertiser_id = v_advertiser_id AND used_at IS NULL;
  INSERT INTO public.telegram_bot_integration_challenges(
    challenge_hash, advertiser_id, expires_at
  ) VALUES (p_challenge_hash, v_advertiser_id, v_expires_at);
  RETURN jsonb_build_object('expires_at', v_expires_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.register_telegram_bot_integration(
  p_challenge_hash text,
  p_bot_id bigint,
  p_bot_username text,
  p_affiliate_tracking_status text,
  p_encrypted_secret text,
  p_secret_nonce text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_challenge public.telegram_bot_integration_challenges%ROWTYPE;
  v_integration_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_challenge_hash !~ '^[a-f0-9]{64}$'
     OR p_bot_id <= 0
     OR p_bot_username !~ '^[A-Za-z0-9_]{5,32}$'
     OR p_affiliate_tracking_status NOT IN ('supported', 'unsupported', 'not_configured')
     OR length(p_encrypted_secret) < 32 OR length(p_secret_nonce) < 12 THEN
    RAISE EXCEPTION 'Service authentication required or integration data invalid';
  END IF;
  SELECT * INTO v_challenge FROM public.telegram_bot_integration_challenges
  WHERE challenge_hash = p_challenge_hash AND used_at IS NULL AND expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Integration challenge is invalid or expired'; END IF;
  INSERT INTO public.telegram_bot_integrations AS existing_integration(
    advertiser_id, bot_id, bot_username, affiliate_tracking_status,
    status, identity_verified_at, updated_at
  ) VALUES (
    v_challenge.advertiser_id, p_bot_id, p_bot_username,
    p_affiliate_tracking_status, 'active', now(), now()
  )
  ON CONFLICT (advertiser_id, bot_id) DO UPDATE SET
    bot_username = EXCLUDED.bot_username,
    affiliate_tracking_status = EXCLUDED.affiliate_tracking_status,
    identity_verified_at = now(),
    last_tested_at = NULL,
    updated_at = now()
  WHERE existing_integration.status <> 'revoked'
  RETURNING id INTO v_integration_id;
  IF v_integration_id IS NULL THEN
    RAISE EXCEPTION 'A revoked bot integration cannot be reconnected';
  END IF;
  INSERT INTO private.telegram_bot_integration_secrets(
    integration_id, encrypted_secret, nonce, updated_at
  ) VALUES (v_integration_id, p_encrypted_secret, p_secret_nonce, now())
  ON CONFLICT (integration_id) DO UPDATE SET
    encrypted_secret = EXCLUDED.encrypted_secret,
    nonce = EXCLUDED.nonce, updated_at = now();
  UPDATE public.telegram_bot_integration_challenges
  SET used_at = now() WHERE challenge_hash = p_challenge_hash;
  RETURN jsonb_build_object('success', true, 'integration_id', v_integration_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_telegram_bot_integration_credential(p_integration_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  i public.telegram_bot_integrations%ROWTYPE;
  s private.telegram_bot_integration_secrets%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO i FROM public.telegram_bot_integrations WHERE id = p_integration_id;
  SELECT * INTO s FROM private.telegram_bot_integration_secrets WHERE integration_id = p_integration_id;
  IF NOT FOUND OR i.status <> 'active' THEN RAISE EXCEPTION 'Active integration not found'; END IF;
  RETURN jsonb_build_object(
    'integration_id', i.id, 'bot_id', i.bot_id, 'bot_username', i.bot_username,
    'status', i.status, 'encrypted_secret', s.encrypted_secret,
    'nonce', s.nonce
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.exchange_telegram_bot_start_token(
  p_integration_id uuid,
  p_telegram_user_id text,
  p_referral_token_hash text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  b private.telegram_bot_campaign_sessions%ROWTYPE;
  t public.sponsored_tasks%ROWTYPE;
  c public.telegram_channel_campaigns%ROWTYPE;
  i public.telegram_bot_integrations%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR p_telegram_user_id !~ '^[0-9]{1,20}$'
     OR p_referral_token_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Service authentication required or exchange parameters invalid';
  END IF;
  SELECT * INTO b FROM private.telegram_bot_campaign_sessions
  WHERE referral_token_hash = p_referral_token_hash FOR UPDATE;
  SELECT * INTO i FROM public.telegram_bot_integrations WHERE id = b.integration_id;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = b.task_id;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = b.task_id;
  IF b.session_id IS NULL OR i.id IS NULL OR t.id IS NULL OR c.task_id IS NULL
     OR i.status <> 'active' OR b.integration_id <> p_integration_id
     OR b.telegram_user_id <> p_telegram_user_id OR b.expires_at <= now()
     OR t.status <> 'active' OR c.campaign_type <> 'bot' THEN
    RAISE EXCEPTION 'Referral token, Telegram identity, campaign, or integration is invalid';
  END IF;
  UPDATE private.telegram_bot_campaign_sessions
  SET bot_started_at = COALESCE(bot_started_at, now()), updated_at = now()
  WHERE session_id = b.session_id RETURNING * INTO b;
  INSERT INTO private.telegram_bot_campaign_audit(
    integration_id, session_id, event_type, outcome
  ) VALUES (i.id, b.session_id, 'bot_start_exchange', 'accepted');
  RETURN jsonb_build_object(
    'success', true, 'session_id', b.session_id, 'task_id', b.task_id,
    'verification_code_ciphertext', b.verification_code_ciphertext,
    'verification_code_nonce', b.verification_code_nonce,
    'expires_at', b.expires_at, 'objective', c.bot_objective,
    'action_description', c.bot_action_description,
    'affiliate_reference', b.affiliate_reference,
    'bot_username', c.bot_username
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_telegram_bot_integration_tested(p_integration_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  UPDATE public.telegram_bot_integrations
  SET last_tested_at = now(), updated_at = now()
  WHERE id = p_integration_id AND status = 'active';
  RETURN FOUND;
END;
$$;

ALTER TABLE public.telegram_bot_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_bot_integration_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.telegram_bot_integration_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.telegram_bot_campaign_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.telegram_bot_campaign_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.telegram_bot_api_rate_buckets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS telegram_bot_integrations_select_owner_admin
  ON public.telegram_bot_integrations;
CREATE POLICY telegram_bot_integrations_select_owner_admin
  ON public.telegram_bot_integrations FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.advertisers a
      WHERE a.id = advertiser_id AND a.user_id = auth.uid()
    )
    OR EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = auth.uid())
  );
REVOKE ALL ON public.telegram_bot_integration_challenges FROM PUBLIC, anon, authenticated;
REVOKE ALL ON private.telegram_bot_integration_secrets,
  private.telegram_bot_campaign_sessions, private.telegram_bot_campaign_audit
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON private.telegram_bot_api_rate_buckets FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.telegram_bot_integrations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.telegram_bot_integrations,
  public.telegram_bot_integration_challenges TO service_role;
GRANT ALL ON private.telegram_bot_integration_secrets,
  private.telegram_bot_campaign_sessions, private.telegram_bot_campaign_audit
  TO service_role;
GRANT ALL ON private.telegram_bot_api_rate_buckets TO service_role;

CREATE OR REPLACE FUNCTION public.create_telegram_bot_campaign(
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
  i public.telegram_bot_integrations%ROWTYPE;
  v_task_id uuid;
  v_reward_fcx numeric(20,4);
  v_cpc numeric(12,5);
  v_users integer;
  v_countries text[] := COALESCE(p_country_targeting, ARRAY[]::text[]);
  v_devices text[] := COALESCE(p_device_targeting, ARRAY[]::text[]);
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF p_title IS NULL OR p_description IS NULL OR p_instructions IS NULL
     OR length(btrim(COALESCE(p_title, ''))) NOT BETWEEN 3 AND 80
     OR length(btrim(COALESCE(p_description, ''))) NOT BETWEEN 10 AND 300
     OR length(btrim(COALESCE(p_instructions, ''))) NOT BETWEEN 3 AND 1000 THEN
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
     OR p_bot_url ~ '[?&]start=' AND p_affiliate_tracking_status <> 'supported' THEN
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
     OR EXISTS (SELECT 1 FROM unnest(v_devices) x WHERE x IS NULL OR x NOT IN ('mobile', 'desktop', 'tablet'))
     OR cardinality(v_devices) > 3 THEN
    RAISE EXCEPTION 'Campaign targeting is invalid';
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'Campaign end date must be in the future';
  END IF;
  SELECT * INTO a FROM public.advertisers
  WHERE user_id = p_advertiser_user_id AND status = 'active' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active advertiser account not found'; END IF;
  SELECT * INTO i FROM public.telegram_bot_integrations
  WHERE id = p_integration_id AND advertiser_id = a.id AND status = 'active'
  FOR SHARE;
  IF i.id IS NULL OR lower(i.bot_username) <> lower(p_bot_username) OR i.last_tested_at IS NULL THEN
    RAISE EXCEPTION 'A verified, active advertiser bot integration is required';
  END IF;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF NOT FOUND OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Campaign pricing or FCX conversion settings are unavailable';
  END IF;
  IF p_budget_usd IS NULL OR p_budget_usd NOT BETWEEN s.telegram_channel_min_budget_usd
     AND s.telegram_channel_max_budget_usd THEN
    RAISE EXCEPTION 'Campaign budget is outside administrator-configured limits';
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
  v_reward_fcx := round(s.telegram_channel_user_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 OR a.wallet_balance < p_budget_usd THEN
    RAISE EXCEPTION 'Reward conversion or advertiser balance is insufficient';
  END IF;

  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  INSERT INTO public.sponsored_tasks (
    advertiser_id, title, description, category, url, reward_amount, task_type,
    target_count, completed_count, budget, spent, status, verification_method,
    instructions, starts_at, expires_at, max_participants, country_targeting,
    device_targeting, task_config
  ) VALUES (
    a.id, btrim(p_title), btrim(p_description), 'telegram_join',
    format('https://t.me/%s', i.bot_username),
    v_reward_fcx, 'join', v_users, 0, v_reward_fcx * v_users, 0,
    'pending_approval', 'automatic', btrim(p_instructions), now(), p_expires_at,
    v_users, NULLIF(v_countries, ARRAY[]::text[]), NULLIF(v_devices, ARRAY[]::text[]),
    jsonb_build_object(
      'version', 1,
      'experience', 'watch_earn',
      'platform', 'telegram',
      'subcategory', 'Bot interaction',
      'channel_campaign', jsonb_build_object('version', 1, 'campaign_type', 'bot'),
      'telegram_bot_campaign', jsonb_build_object(
        'version', 1,
        'bot_username', i.bot_username,
        'objective', p_objective,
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
      'verification', jsonb_build_object('method', 'automatic', 'telegram_bot_dual_verification', true)
    )
  ) RETURNING id INTO v_task_id;

  INSERT INTO public.telegram_channel_campaigns (
    task_id, advertiser_id, channel_url, channel_chat_id, budget_usd,
    retention_hours, bot_access_verified_at, campaign_type,
    bot_integration_id, bot_username, bot_objective, bot_action_description,
    affiliate_tracking_status, bot_affiliate_reference
  ) VALUES (
    v_task_id, a.id, btrim(p_bot_url), i.bot_id::text, p_budget_usd,
    1, i.identity_verified_at, 'bot', i.id, i.bot_username, p_objective,
    nullif(btrim(p_action_description), ''), p_affiliate_tracking_status,
    NULLIF(substring(p_bot_url from '[?&]start=([^&]+)'), '')
  );
  RETURN jsonb_build_object(
    'success', true, 'task_id', v_task_id, 'status', 'pending_approval',
    'campaign_type', 'bot', 'cpc_usd', v_cpc,
    'user_reward_usd', s.telegram_channel_user_reward_usd,
    'max_participants', v_users, 'budget_usd', p_budget_usd, 'reward_fcx', v_reward_fcx
  );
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
  v_cpc numeric(12,5);
  v_users integer;
  v_reward_fcx numeric(20,4);
  v_geo numeric(12,5);
  v_snapshot jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Authorized administrator and service authentication required';
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR c.campaign_type <> 'bot'
     OR t.status <> 'pending_approval' OR c.pricing_snapshot IS NOT NULL THEN
    RAISE EXCEPTION 'Telegram Bot campaign is not awaiting approval';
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
  SELECT * INTO a FROM public.advertisers WHERE id = c.advertiser_id FOR UPDATE;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF a.status <> 'active' OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Advertiser or pricing configuration is unavailable';
  END IF;
  IF c.budget_usd NOT BETWEEN s.telegram_channel_min_budget_usd
     AND s.telegram_channel_max_budget_usd THEN
    RAISE EXCEPTION 'Campaign is outside current administrator-configured limits';
  END IF;
  v_geo := CASE WHEN COALESCE(cardinality(t.country_targeting), 0) > 0
    THEN s.telegram_channel_geography_surcharge_usd ELSE 0 END;
  v_cpc := s.telegram_channel_global_cpc_usd + v_geo;
  v_users := LEAST(
    floor(c.budget_usd / v_cpc)::integer,
    s.telegram_channel_max_participants
  );
  IF v_users < s.telegram_channel_min_participants OR a.wallet_balance < c.budget_usd THEN
    RAISE EXCEPTION 'Campaign budget or advertiser balance is insufficient';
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
    'approved_at', now(), 'campaign_type', 'bot'
  );
  UPDATE public.advertisers
  SET wallet_balance = wallet_balance - c.budget_usd, updated_at = now()
  WHERE id = a.id AND wallet_balance >= c.budget_usd;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unable to reserve campaign budget'; END IF;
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

CREATE OR REPLACE FUNCTION public.start_telegram_bot_campaign_session(
  p_user_id uuid,
  p_task_id uuid,
  p_country_code text,
  p_device_type text,
  p_telegram_user_id text,
  p_referral_token_hash text,
  p_referral_token_ciphertext text,
  p_referral_token_nonce text,
  p_verification_code_hash text,
  p_verification_code_ciphertext text,
  p_verification_code_nonce text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  t public.sponsored_tasks%ROWTYPE;
  c public.telegram_channel_campaigns%ROWTYPE;
  i public.telegram_bot_integrations%ROWTYPE;
  p public.profiles%ROWTYPE;
  v_result jsonb;
  v_session_id uuid;
  v_expires_at timestamptz := now() + interval '10 minutes';
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF p_telegram_user_id IS NULL OR p_telegram_user_id !~ '^[0-9]{1,20}$'
     OR p_referral_token_hash IS NULL OR p_referral_token_hash !~ '^[a-f0-9]{64}$'
     OR p_verification_code_hash IS NULL OR p_verification_code_hash !~ '^[a-f0-9]{64}$'
     OR p_referral_token_ciphertext IS NULL
     OR p_referral_token_nonce IS NULL
     OR p_verification_code_ciphertext IS NULL
     OR p_verification_code_nonce IS NULL THEN
    RAISE EXCEPTION 'Bot session parameters are invalid';
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = p_task_id FOR SHARE;
  SELECT * INTO i FROM public.telegram_bot_integrations
    WHERE id = c.bot_integration_id AND status = 'active' FOR SHARE;
  SELECT * INTO p FROM public.profiles WHERE id = p_user_id FOR SHARE;
  IF NOT FOUND OR t.status <> 'active' OR c.campaign_type <> 'bot'
     OR i.id IS NULL OR p.telegram_id::text <> p_telegram_user_id THEN
    RAISE EXCEPTION 'Active bot campaign or linked Telegram account is required';
  END IF;
  IF EXISTS (
    SELECT 1 FROM private.telegram_bot_campaign_sessions b
    WHERE b.task_id = p_task_id AND b.user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'This bot campaign participation has already started';
  END IF;
  PERFORM set_config('app.telegram_bot_start_rpc', 'on', true);
  v_result := public.start_task_session_for_user(
    p_user_id, p_task_id, p_country_code, p_device_type
  )::jsonb;
  IF COALESCE((v_result->>'success')::boolean, false) IS NOT TRUE THEN
    RETURN v_result;
  END IF;
  v_session_id := NULLIF(v_result->'session'->>'id', '')::uuid;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'Task participation session was not created'; END IF;
  IF v_result->'session'->>'status' <> 'in_progress' THEN
    RAISE EXCEPTION 'This task participation session is no longer active';
  END IF;
  INSERT INTO private.telegram_bot_campaign_sessions (
    session_id, task_id, user_id, integration_id, telegram_user_id,
    referral_token_hash, referral_token_ciphertext, referral_token_nonce,
    verification_code_hash, original_bot_url,
    affiliate_reference, verification_code_ciphertext, verification_code_nonce, expires_at
  ) VALUES (
    v_session_id, p_task_id, p_user_id, i.id, p_telegram_user_id,
    p_referral_token_hash, p_referral_token_ciphertext, p_referral_token_nonce,
    p_verification_code_hash, c.channel_url,
    c.bot_affiliate_reference, p_verification_code_ciphertext,
    p_verification_code_nonce, v_expires_at
  );
  IF NOT FOUND THEN RAISE EXCEPTION 'Bot campaign session cannot be restarted'; END IF;
  UPDATE public.task_sessions SET expires_at = v_expires_at, updated_at = now()
  WHERE id = v_session_id AND user_id = p_user_id AND status = 'in_progress';
  IF NOT FOUND THEN RAISE EXCEPTION 'Bot campaign session could not be activated'; END IF;
  RETURN jsonb_build_object(
    'success', true, 'session_id', v_session_id, 'expires_at', v_expires_at,
    'integration_id', i.id, 'bot_id', i.bot_id, 'bot_username', i.bot_username,
    'bot_url', c.channel_url,
    'objective', c.bot_objective, 'action_description', c.bot_action_description,
    'affiliate_tracking_status', c.affiliate_tracking_status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_telegram_bot_campaign_session(
  p_user_id uuid,
  p_session_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  b private.telegram_bot_campaign_sessions%ROWTYPE;
  c public.telegram_channel_campaigns%ROWTYPE;
  t public.sponsored_tasks%ROWTYPE;
  s public.task_sessions%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  SELECT * INTO b FROM private.telegram_bot_campaign_sessions
  WHERE session_id = p_session_id AND user_id = p_user_id;
  SELECT * INTO s FROM public.task_sessions WHERE id = p_session_id AND user_id = p_user_id;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = b.task_id;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = b.task_id;
  IF NOT FOUND OR b.user_id <> p_user_id OR c.campaign_type <> 'bot' THEN
    RAISE EXCEPTION 'Bot campaign session not found';
  END IF;
  RETURN jsonb_build_object(
    'session_id', b.session_id,
    'task_session_status', s.status,
    'integration_id', b.integration_id,
    'referral_token_ciphertext', b.referral_token_ciphertext,
    'referral_token_nonce', b.referral_token_nonce,
    'expires_at', b.expires_at,
    'status', CASE
      WHEN s.status = 'rewarded' THEN 'rewarded'
      WHEN s.status = 'rejected' THEN 'rejected'
      WHEN s.status = 'expired' THEN 'expired'
      WHEN b.expires_at <= now() THEN 'expired'
      WHEN b.code_verified AND b.callback_verified THEN 'verified'
      WHEN b.code_verified THEN 'code_submitted'
      WHEN b.callback_verified THEN 'bot_started'
      ELSE 'created'
    END,
    'attempts_remaining', GREATEST(0, 5 - b.code_attempts),
    'objective', c.bot_objective,
    'action_description', c.bot_action_description,
    'bot_username', c.bot_username,
    'bot_url', c.channel_url,
    'campaign_status', t.status
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_telegram_bot_campaign_admin_sessions(
  p_admin_user_id uuid,
  p_task_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Authorized administrator and service authentication required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.telegram_channel_campaigns
    WHERE task_id = p_task_id AND campaign_type = 'bot'
  ) THEN
    RAISE EXCEPTION 'Telegram Bot campaign not found';
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', b.session_id,
    'session_id', b.session_id,
    'user_id', b.user_id,
    'profiles', jsonb_build_object('first_name', p.first_name, 'username', p.username),
    'status', s.status,
    'expires_at', b.expires_at,
    'code_verified', b.code_verified,
    'callback_verified', b.callback_verified,
    'callback_event_type', b.callback_event_type,
    'code_attempts', b.code_attempts,
    'verified_at', b.verified_at,
    'rewarded_at', s.rewarded_at,
    'created_at', b.created_at
  ) ORDER BY b.created_at DESC), '[]'::jsonb)
  INTO v_result
  FROM private.telegram_bot_campaign_sessions b
  JOIN public.task_sessions s ON s.id = b.session_id
  JOIN public.profiles p ON p.id = b.user_id
  WHERE b.task_id = p_task_id;
  RETURN v_result;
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
  v_snapshot jsonb;
  v_cpc numeric(20,8);
  v_reward_usd numeric(20,8);
  v_commission_usd numeric(20,8);
  v_surcharge_usd numeric(20,8);
  v_result jsonb;
  v_released numeric(20,8);
BEGIN
  SELECT * INTO b FROM private.telegram_bot_campaign_sessions
    WHERE session_id = p_session_id FOR UPDATE;
  SELECT * INTO s FROM public.task_sessions WHERE id = p_session_id FOR UPDATE;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = s.task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = t.id FOR UPDATE;
  SELECT * INTO i FROM public.telegram_bot_integrations WHERE id = c.bot_integration_id FOR SHARE;
  IF NOT FOUND OR c.campaign_type <> 'bot' THEN
    RAISE EXCEPTION 'Telegram Bot campaign session not found';
  END IF;
  IF s.status = 'rewarded' THEN
    RETURN jsonb_build_object('success', true, 'status', 'rewarded', 'already_processed', true);
  END IF;
  IF t.status <> 'active' OR i.status <> 'active' THEN
    UPDATE public.task_sessions SET status = 'rejected',
      last_error = 'Campaign is no longer active',
      last_error_code = 'campaign_unavailable', updated_at = now()
    WHERE id = p_session_id;
    RETURN jsonb_build_object('success', false, 'status', 'rejected', 'error_code', 'campaign_unavailable');
  END IF;
  IF (t.expires_at IS NOT NULL AND t.expires_at <= now())
     OR b.expires_at <= now() OR s.expires_at <= now() THEN
    UPDATE public.task_sessions SET status = 'expired', updated_at = now()
    WHERE id = p_session_id;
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
  v_snapshot := c.pricing_snapshot;
  IF v_snapshot IS NULL THEN RAISE EXCEPTION 'Campaign pricing snapshot is unavailable'; END IF;
  v_cpc := (v_snapshot->>'targeted_cpc_usd')::numeric;
  v_reward_usd := (v_snapshot->>'user_reward_usd')::numeric;
  v_commission_usd := (v_snapshot->>'base_commission_usd')::numeric;
  v_surcharge_usd := (v_snapshot->>'geography_surcharge_usd')::numeric;
  IF v_cpc <> v_reward_usd + v_commission_usd + v_surcharge_usd
     OR c.reserved_budget_usd - c.spent_usd - c.released_usd < v_cpc THEN
    UPDATE public.task_sessions SET status = 'rejected',
      last_error = 'Campaign budget is exhausted',
      last_error_code = 'budget_exhausted', updated_at = now()
    WHERE id = p_session_id;
    RETURN jsonb_build_object('success', false, 'status', 'rejected', 'error_code', 'budget_exhausted');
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
  v_result := private.finalize_task_session(p_session_id)::jsonb;
  IF COALESCE((v_result->>'success')::boolean, false) IS NOT TRUE
     OR v_result->>'status' <> 'rewarded' THEN
    RAISE EXCEPTION 'FaucetX task settlement rejected the verified bot campaign: %',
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
      jsonb_build_object('reward_fcx', v_snapshot->>'reward_fcx', 'campaign_type', 'bot')),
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
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = t.id;
  IF t.completed_count >= t.max_participants THEN
    PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
    UPDATE public.sponsored_tasks SET status = 'completed' WHERE id = t.id;
    v_released := private.release_telegram_channel_campaign_budget(t.id, 'participant_limit_reached');
  END IF;
  RETURN v_result || jsonb_build_object(
    'status', 'rewarded', 'advertiser_spent_usd', v_cpc,
    'faucetx_revenue_usd', v_commission_usd + v_surcharge_usd,
    'released_usd', COALESCE(v_released, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_telegram_bot_campaign_code(
  p_session_id uuid,
  p_user_id uuid,
  p_code_hash text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  b private.telegram_bot_campaign_sessions%ROWTYPE;
  t public.sponsored_tasks%ROWTYPE;
  s public.task_sessions%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF p_code_hash IS NULL OR p_code_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Verification code hash is invalid';
  END IF;
  SELECT * INTO b FROM private.telegram_bot_campaign_sessions
    WHERE session_id = p_session_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bot campaign session not found'; END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = b.task_id FOR SHARE;
  SELECT * INTO s FROM public.task_sessions WHERE id = p_session_id FOR UPDATE;
  IF s.status = 'rewarded' THEN
    RETURN private.try_settle_telegram_bot_campaign_session(p_session_id);
  END IF;
  IF s.status IN ('rejected', 'expired') THEN
    RETURN jsonb_build_object('success', false, 'status', s.status, 'error_code', s.last_error_code);
  END IF;
  IF b.expires_at <= now() OR (t.expires_at IS NOT NULL AND t.expires_at <= now()) THEN
    UPDATE public.task_sessions SET status = 'expired', updated_at = now()
      WHERE id = p_session_id AND status <> 'rewarded';
    RETURN jsonb_build_object('success', false, 'status', 'expired', 'error_code', 'expired');
  END IF;
  IF t.status <> 'active' THEN
    RETURN jsonb_build_object(
      'success', false, 'status', 'pending', 'error_code', 'campaign_inactive'
    );
  END IF;
  IF b.code_verified THEN
    RETURN private.try_settle_telegram_bot_campaign_session(p_session_id);
  END IF;
  IF b.code_attempts >= 5 THEN
    RETURN jsonb_build_object('success', false, 'status', 'rejected', 'error_code', 'attempt_limit');
  END IF;
  IF b.verification_code_hash <> p_code_hash THEN
    UPDATE private.telegram_bot_campaign_sessions
    SET code_attempts = code_attempts + 1, updated_at = now()
    WHERE session_id = p_session_id RETURNING * INTO b;
    INSERT INTO private.telegram_bot_campaign_audit(
      integration_id, session_id, event_type, outcome, details
    ) VALUES (b.integration_id, p_session_id, 'code_submission', 'incorrect',
      jsonb_build_object('attempt', b.code_attempts));
    IF b.code_attempts >= 5 THEN
      UPDATE public.task_sessions
      SET status = 'rejected', last_error = 'Verification attempt limit reached',
          last_error_code = 'attempt_limit', updated_at = now()
      WHERE id = p_session_id AND status <> 'rewarded';
    END IF;
    RETURN jsonb_build_object(
      'success', false, 'status', CASE WHEN b.code_attempts >= 5 THEN 'rejected' ELSE 'pending' END,
      'verification_status', CASE WHEN b.callback_verified THEN 'bot_started' ELSE 'pending' END,
      'attempts_remaining', GREATEST(0, 5 - b.code_attempts),
      'error_code', CASE WHEN b.code_attempts >= 5 THEN 'attempt_limit' ELSE 'incorrect_code' END
    );
  END IF;
  UPDATE private.telegram_bot_campaign_sessions
  SET code_verified = true, updated_at = now()
  WHERE session_id = p_session_id RETURNING * INTO b;
  INSERT INTO private.telegram_bot_campaign_audit(
    integration_id, session_id, event_type, outcome
  ) VALUES (b.integration_id, p_session_id, 'code_submission', 'verified');
  UPDATE public.task_sessions SET verification_data =
    COALESCE(verification_data, '{}'::jsonb) || jsonb_build_object('telegram_bot_code_verified', true),
    updated_at = now()
  WHERE id = p_session_id;
  RETURN private.try_settle_telegram_bot_campaign_session(p_session_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_telegram_bot_campaign_callback(
  p_integration_id uuid,
  p_referral_token_hash text,
  p_event_id text,
  p_event_type text,
  p_bot_id bigint,
  p_telegram_user_id text,
  p_campaign_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  b private.telegram_bot_campaign_sessions%ROWTYPE;
  c public.telegram_channel_campaigns%ROWTYPE;
  t public.sponsored_tasks%ROWTYPE;
  i public.telegram_bot_integrations%ROWTYPE;
  s public.task_sessions%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF p_referral_token_hash IS NULL OR p_referral_token_hash !~ '^[a-f0-9]{64}$'
     OR p_event_id IS NULL OR p_event_id !~ '^[A-Za-z0-9._:-]{8,128}$'
     OR p_event_type IS NULL OR p_event_type NOT IN (
       'bot_start_verified', 'interaction_completed', 'advertiser_action_completed'
     )
     OR p_bot_id IS NULL OR p_bot_id <= 0
     OR p_telegram_user_id IS NULL OR p_telegram_user_id !~ '^[0-9]{1,20}$'
     OR p_campaign_id IS NULL THEN
    RAISE EXCEPTION 'Callback event parameters are invalid';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_event_id, 0));
  SELECT * INTO b FROM private.telegram_bot_campaign_sessions
    WHERE referral_token_hash = p_referral_token_hash FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns
    WHERE task_id = b.task_id FOR SHARE;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = b.task_id FOR SHARE;
  SELECT * INTO i FROM public.telegram_bot_integrations WHERE id = b.integration_id FOR SHARE;
  SELECT * INTO s FROM public.task_sessions WHERE id = b.session_id FOR SHARE;
  IF b.session_id IS NULL OR c.task_id IS NULL OR t.id IS NULL OR i.id IS NULL
     OR s.id IS NULL OR i.status <> 'active' OR b.integration_id <> p_integration_id
     OR c.campaign_type <> 'bot'
     OR p_bot_id <> i.bot_id OR p_bot_id::text <> c.channel_chat_id
     OR p_telegram_user_id <> b.telegram_user_id
     OR p_campaign_id <> b.task_id THEN
    INSERT INTO private.telegram_bot_campaign_audit(
      integration_id, session_id, event_type, event_id, outcome, details
    ) VALUES (
      p_integration_id, b.session_id, 'callback', p_event_id, 'identity_mismatch',
      jsonb_build_object('event_type', p_event_type)
    ) ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object(
      'success', false, 'status', 'rejected', 'error_code', 'callback_identity_mismatch'
    );
  END IF;
  IF p_event_type IS DISTINCT FROM (CASE c.bot_objective
    WHEN 'start_bot' THEN 'bot_start_verified'
    WHEN 'complete_interaction' THEN 'interaction_completed'
    WHEN 'advertiser_action' THEN 'advertiser_action_completed'
    ELSE NULL END) THEN
    INSERT INTO private.telegram_bot_campaign_audit(
      integration_id, session_id, event_type, event_id, outcome, details
    ) VALUES (
      p_integration_id, b.session_id, 'callback', p_event_id, 'objective_mismatch',
      jsonb_build_object('event_type', p_event_type)
    ) ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object(
      'success', false, 'status', 'rejected', 'error_code', 'callback_objective_mismatch'
    );
  END IF;
  IF EXISTS (
    SELECT 1 FROM private.telegram_bot_campaign_sessions
    WHERE callback_event_id = p_event_id AND session_id <> b.session_id
  ) THEN
    INSERT INTO private.telegram_bot_campaign_audit(
      integration_id, session_id, event_type, event_id, outcome
    ) VALUES (p_integration_id, b.session_id, 'callback', NULL, 'replayed')
    ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object(
      'success', false, 'status', 'rejected', 'error_code', 'callback_replayed'
    );
  END IF;
  IF b.callback_verified THEN
    IF b.callback_event_id = p_event_id THEN
      IF s.status = 'rewarded' THEN
        RETURN private.try_settle_telegram_bot_campaign_session(b.session_id);
      END IF;
      IF t.status <> 'active' THEN
        RETURN jsonb_build_object(
          'success', false, 'status', s.status, 'error_code', 'campaign_inactive'
        );
      END IF;
      RETURN private.try_settle_telegram_bot_campaign_session(b.session_id);
    END IF;
    INSERT INTO private.telegram_bot_campaign_audit(
      integration_id, session_id, event_type, event_id, outcome
    ) VALUES (p_integration_id, b.session_id, 'callback', NULL, 'duplicate')
    ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object(
      'success', false, 'status', 'rejected', 'error_code', 'callback_already_recorded'
    );
  END IF;
  IF t.status <> 'active' OR b.expires_at <= now()
     OR (t.expires_at IS NOT NULL AND t.expires_at <= now()) THEN
    INSERT INTO private.telegram_bot_campaign_audit(
      integration_id, session_id, event_type, event_id, outcome
    ) VALUES (
      p_integration_id, b.session_id, 'callback', p_event_id,
      CASE WHEN t.status = 'active' THEN 'expired' ELSE 'campaign_inactive' END
    ) ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object(
      'success', false,
      'status', CASE WHEN t.status = 'active' THEN 'expired' ELSE 'pending' END,
      'error_code', CASE WHEN t.status = 'active' THEN 'expired' ELSE 'campaign_inactive' END
    );
  END IF;
  UPDATE private.telegram_bot_campaign_sessions
  SET callback_verified = true, callback_event_id = p_event_id,
      callback_event_type = p_event_type, bot_started_at = COALESCE(bot_started_at, now()),
      updated_at = now()
  WHERE session_id = b.session_id RETURNING * INTO b;
  INSERT INTO private.telegram_bot_campaign_audit(
    integration_id, session_id, event_type, event_id, outcome
  ) VALUES (p_integration_id, b.session_id, p_event_type, p_event_id, 'verified');
  UPDATE public.task_sessions SET verification_data =
    COALESCE(verification_data, '{}'::jsonb) || jsonb_build_object('telegram_bot_callback_verified', true),
    updated_at = now()
  WHERE id = b.session_id;
  RETURN private.try_settle_telegram_bot_campaign_session(b.session_id);
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_telegram_bot_session_start()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.sponsored_tasks t
    WHERE t.id = NEW.task_id
      AND t.task_config->'channel_campaign'->>'campaign_type' = 'bot'
  ) AND current_setting('app.telegram_bot_start_rpc', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Telegram Bot participation must use the secure session flow';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_telegram_bot_session_start ON public.task_sessions;
CREATE TRIGGER guard_telegram_bot_session_start
  BEFORE INSERT ON public.task_sessions
  FOR EACH ROW EXECUTE FUNCTION private.guard_telegram_bot_session_start();

CREATE OR REPLACE FUNCTION public.consume_telegram_bot_api_rate_limit(
  p_integration_id uuid,
  p_limit integer DEFAULT 60
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  v_count integer;
  v_minute timestamptz := date_trunc('minute', now());
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' OR p_limit < 1 OR p_limit > 600 THEN
    RAISE EXCEPTION 'Service authentication required or rate limit invalid';
  END IF;
  DELETE FROM private.telegram_bot_api_rate_buckets
  WHERE integration_id = p_integration_id
    AND minute_bucket < v_minute - interval '1 day';
  INSERT INTO private.telegram_bot_api_rate_buckets(integration_id, minute_bucket, request_count)
  VALUES (p_integration_id, v_minute, 1)
  ON CONFLICT (integration_id, minute_bucket)
  DO UPDATE SET request_count = private.telegram_bot_api_rate_buckets.request_count + 1
    WHERE private.telegram_bot_api_rate_buckets.request_count < p_limit
  RETURNING request_count INTO v_count;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.audit_telegram_bot_callback_security_event(
  p_integration_id uuid,
  p_outcome text,
  p_event_id text DEFAULT NULL,
  p_timestamp text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role'
     OR p_outcome NOT IN ('invalid_signature', 'invalid_payload', 'wrong_bot') THEN
    RAISE EXCEPTION 'Service authentication required or audit outcome invalid';
  END IF;
  INSERT INTO private.telegram_bot_campaign_audit(
    integration_id, event_type, outcome, details
  ) VALUES (
    p_integration_id, 'callback_security', p_outcome,
    jsonb_build_object(
      'event_id', CASE WHEN p_event_id ~ '^[A-Za-z0-9._:-]{8,128}$' THEN p_event_id ELSE NULL END,
      'timestamp', CASE WHEN p_timestamp ~ '^[0-9]{10}$' THEN p_timestamp ELSE NULL END
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_telegram_channel_completion_settlement()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
DECLARE
  v_campaign_type text;
BEGIN
  SELECT t.task_config->'channel_campaign'->>'campaign_type'
    INTO v_campaign_type
  FROM public.sponsored_tasks t WHERE t.id = NEW.task_id;
  IF v_campaign_type IN ('channel', 'group') AND NOT EXISTS (
    SELECT 1 FROM public.task_sessions s
    WHERE s.task_id = NEW.task_id AND s.user_id = NEW.user_id
      AND s.status = 'verified' AND s.retention_deadline <= now()
      AND s.verification_data->>'retention_verified' = 'true'
      AND s.verification_data->>'retention_verified_at' IS NOT NULL
      AND NEW.verification_data->>'retention_verified' = 'true'
  ) THEN
    RAISE EXCEPTION 'Telegram Channel and Group rewards require retention verification';
  END IF;
  IF v_campaign_type = 'bot' AND NOT EXISTS (
    SELECT 1 FROM public.task_sessions s
    JOIN private.telegram_bot_campaign_sessions b ON b.session_id = s.id
    WHERE s.task_id = NEW.task_id AND s.user_id = NEW.user_id
      AND s.status = 'verified'
      AND b.code_verified AND b.callback_verified
      AND b.verified_at IS NOT NULL AND b.expires_at > now()
      AND NEW.verification_data->>'telegram_bot_code_verified' = 'true'
      AND NEW.verification_data->>'telegram_bot_callback_verified' = 'true'
  ) THEN
    RAISE EXCEPTION 'Telegram Bot rewards require both verifications';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.create_telegram_bot_campaign(uuid, uuid, text, text, text, text, text, text, text, text, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_telegram_bot_integration_challenge(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.register_telegram_bot_integration(text, bigint, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_telegram_bot_integration_credential(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.exchange_telegram_bot_start_token(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_telegram_bot_campaign_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_telegram_bot_campaign_admin_sessions(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_telegram_bot_integration_tested(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_telegram_bot_campaign(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_telegram_bot_campaign_session(uuid, uuid, text, text, text, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_telegram_bot_campaign_code(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_telegram_bot_campaign_callback(uuid, text, text, text, bigint, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_telegram_bot_api_rate_limit(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.audit_telegram_bot_callback_security_event(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.try_settle_telegram_bot_campaign_session(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.guard_telegram_bot_session_start() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_telegram_bot_campaign(uuid, uuid, text, text, text, text, text, text, text, text, numeric, text[], text[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_telegram_bot_integration_challenge(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.register_telegram_bot_integration(text, bigint, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_telegram_bot_integration_credential(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.exchange_telegram_bot_start_token(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_telegram_bot_campaign_session(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_telegram_bot_campaign_admin_sessions(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_telegram_bot_integration_tested(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_telegram_bot_campaign(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_telegram_bot_campaign_session(uuid, uuid, text, text, text, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_telegram_bot_campaign_code(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_telegram_bot_campaign_callback(uuid, text, text, text, bigint, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_telegram_bot_api_rate_limit(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.audit_telegram_bot_callback_security_event(uuid, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';

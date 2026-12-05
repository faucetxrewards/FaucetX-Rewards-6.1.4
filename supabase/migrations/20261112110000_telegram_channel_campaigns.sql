ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS telegram_channel_global_cpc_usd numeric(12,5) NOT NULL DEFAULT 0.00799,
  ADD COLUMN IF NOT EXISTS telegram_channel_user_reward_usd numeric(12,5) NOT NULL DEFAULT 0.00560,
  ADD COLUMN IF NOT EXISTS telegram_channel_base_commission_usd numeric(12,5) NOT NULL DEFAULT 0.00239,
  ADD COLUMN IF NOT EXISTS telegram_channel_geography_surcharge_usd numeric(12,5) NOT NULL DEFAULT 0.00150,
  ADD COLUMN IF NOT EXISTS telegram_channel_default_retention_hours integer NOT NULL DEFAULT 48,
  ADD COLUMN IF NOT EXISTS telegram_channel_min_budget_usd numeric(20,8) NOT NULL DEFAULT 0.79900,
  ADD COLUMN IF NOT EXISTS telegram_channel_max_budget_usd numeric(20,8) NOT NULL DEFAULT 10000,
  ADD COLUMN IF NOT EXISTS telegram_channel_min_participants integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS telegram_channel_max_participants integer NOT NULL DEFAULT 1000000,
  ADD COLUMN IF NOT EXISTS telegram_channel_min_retention_hours integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS telegram_channel_max_retention_hours integer NOT NULL DEFAULT 720;

ALTER TABLE public.platform_settings
  DROP CONSTRAINT IF EXISTS platform_settings_telegram_channel_pricing_check,
  DROP CONSTRAINT IF EXISTS platform_settings_telegram_channel_limits_check;
ALTER TABLE public.platform_settings
  ADD CONSTRAINT platform_settings_telegram_channel_pricing_check CHECK (
    telegram_channel_user_reward_usd > 0
    AND telegram_channel_base_commission_usd >= 0
    AND telegram_channel_geography_surcharge_usd >= 0
    AND telegram_channel_global_cpc_usd =
      telegram_channel_user_reward_usd + telegram_channel_base_commission_usd
  ),
  ADD CONSTRAINT platform_settings_telegram_channel_limits_check CHECK (
    telegram_channel_min_budget_usd > 0
    AND telegram_channel_max_budget_usd >= telegram_channel_min_budget_usd
    AND telegram_channel_min_participants > 0
    AND telegram_channel_max_participants >= telegram_channel_min_participants
    AND telegram_channel_min_retention_hours > 0
    AND telegram_channel_default_retention_hours BETWEEN
      telegram_channel_min_retention_hours AND telegram_channel_max_retention_hours
    AND telegram_channel_max_retention_hours >= telegram_channel_min_retention_hours
  );

CREATE OR REPLACE VIEW public.public_settings_view AS
SELECT exchange_rate_fcx_usd, mining_duration_hours, base_mining_reward, ad_boost_multiplier,
  daily_bonus_base, daily_bonus_max, referral_reward_referrer, referral_reward_referred,
  min_withdrawal_fcx, min_swap_fcx, max_daily_swap_fcx, swap_fee_percent,
  withdrawal_fee_percent, max_mining_level, adsgram_enabled, monetag_enabled,
  adsgram_block_id, monetag_zone_id, monetag_sdk_url, max_ads_per_session,
  nowpayments_enabled, min_deposit_usd, platform_fee_percent, maintenance_mode,
  advertising_enabled, signup_bonus, referral_enabled, referral_reward_type,
  referral_reward_amount, referral_qualification_requirement, referral_max_reward,
  referral_multi_level_enabled, referral_level_2_reward, rewarded_popup_enabled,
  rewarded_popup_global_cooldown_seconds, rewarded_popup_individual_cooldown_seconds,
  rewarded_popup_default_reward, rewarded_popup_max_ads, weekly_leaderboard_enabled,
  weekly_leaderboard_reward_pool, weekly_leaderboard_first_reward,
  weekly_leaderboard_second_reward, weekly_leaderboard_third_reward,
  weekly_leaderboard_4_10_reward, weekly_leaderboard_participation_reward,
  cpx_enabled, cpx_reward_share, cpx_min_reward, cpx_max_reward,
  cpx_daily_reward_limit, cpx_cache_seconds,
  telegram_official_channel_url, telegram_payment_channel_url,
  mining_boost_enabled, mining_boost_reward, mining_boost_adsgram_fallback_enabled,
  offerwallme_enabled, offerwallme_reward_share, offerwallme_reward_value,
  adsgram_task_block_id, daily_adsgram_task_enabled, daily_monetag_task_enabled,
  telegram_channel_global_cpc_usd, telegram_channel_user_reward_usd,
  telegram_channel_base_commission_usd, telegram_channel_geography_surcharge_usd,
  telegram_channel_default_retention_hours, telegram_channel_min_budget_usd,
  telegram_channel_max_budget_usd, telegram_channel_min_participants,
  telegram_channel_max_participants, telegram_channel_min_retention_hours,
  telegram_channel_max_retention_hours
FROM public.platform_settings
WHERE id = 1;
ALTER VIEW public.public_settings_view OWNER TO postgres;
GRANT SELECT ON public.public_settings_view TO anon, authenticated;

ALTER TABLE public.advertisers
  ALTER COLUMN wallet_balance TYPE numeric(20,8),
  ALTER COLUMN total_spent TYPE numeric(20,8);

ALTER TABLE public.sponsored_tasks
  DROP CONSTRAINT IF EXISTS sponsored_tasks_status_check;
ALTER TABLE public.sponsored_tasks
  ADD CONSTRAINT sponsored_tasks_status_check
  CHECK (status = ANY (ARRAY[
    'draft'::text, 'pending_approval'::text, 'active'::text, 'paused'::text,
    'completed'::text, 'rejected'::text, 'cancelled'::text
  ]));

ALTER TABLE public.task_sessions
  ADD COLUMN IF NOT EXISTS membership_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS retention_deadline timestamptz,
  ADD COLUMN IF NOT EXISTS retention_last_checked_at timestamptz;
ALTER TABLE public.task_sessions
  DROP CONSTRAINT IF EXISTS task_sessions_status_check;
ALTER TABLE public.task_sessions
  ADD CONSTRAINT task_sessions_status_check
  CHECK (status = ANY (ARRAY[
    'in_progress'::text, 'verification'::text, 'verification_failed'::text,
    'pending_review'::text, 'verified'::text, 'rewarded'::text, 'rejected'::text,
    'expired'::text, 'retention_pending'::text
  ]));

CREATE TABLE IF NOT EXISTS public.telegram_channel_campaigns (
  task_id uuid PRIMARY KEY REFERENCES public.sponsored_tasks(id) ON DELETE RESTRICT,
  advertiser_id uuid NOT NULL REFERENCES public.advertisers(id) ON DELETE RESTRICT,
  channel_url text NOT NULL,
  channel_chat_id text NOT NULL,
  rejection_reason text,
  budget_usd numeric(20,8) NOT NULL CHECK (budget_usd > 0),
  retention_hours integer NOT NULL CHECK (retention_hours > 0),
  bot_access_verified_at timestamptz,
  pricing_snapshot jsonb,
  reserved_budget_usd numeric(20,8) NOT NULL DEFAULT 0 CHECK (reserved_budget_usd >= 0),
  spent_usd numeric(20,8) NOT NULL DEFAULT 0 CHECK (spent_usd >= 0),
  released_usd numeric(20,8) NOT NULL DEFAULT 0 CHECK (released_usd >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (spent_usd <= reserved_budget_usd),
  CHECK (released_usd <= reserved_budget_usd)
);

CREATE TABLE IF NOT EXISTS public.telegram_channel_campaign_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.telegram_channel_campaigns(task_id) ON DELETE RESTRICT,
  session_id uuid REFERENCES public.task_sessions(id) ON DELETE RESTRICT,
  entry_type text NOT NULL CHECK (entry_type IN (
    'reservation', 'user_reward', 'base_commission', 'geography_surcharge', 'release'
  )),
  amount_usd numeric(20,8) NOT NULL CHECK (amount_usd > 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS telegram_channel_ledger_session_type_key
  ON public.telegram_channel_campaign_ledger(session_id, entry_type)
  WHERE session_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS telegram_channel_ledger_single_reservation_key
  ON public.telegram_channel_campaign_ledger(task_id)
  WHERE entry_type = 'reservation';
CREATE UNIQUE INDEX IF NOT EXISTS telegram_channel_ledger_single_release_key
  ON public.telegram_channel_campaign_ledger(task_id)
  WHERE entry_type = 'release';

ALTER TABLE public.telegram_channel_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_channel_campaign_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS telegram_channel_campaigns_select_owner_admin ON public.telegram_channel_campaigns;
CREATE POLICY telegram_channel_campaigns_select_owner_admin
  ON public.telegram_channel_campaigns FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.advertisers a WHERE a.id = advertiser_id AND a.user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = auth.uid())
  );
DROP POLICY IF EXISTS telegram_channel_campaign_ledger_select_owner_admin ON public.telegram_channel_campaign_ledger;
CREATE POLICY telegram_channel_campaign_ledger_select_owner_admin
  ON public.telegram_channel_campaign_ledger FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.telegram_channel_campaigns c
      JOIN public.advertisers a ON a.id = c.advertiser_id
      WHERE c.task_id = telegram_channel_campaign_ledger.task_id AND a.user_id = auth.uid()
    )
    OR EXISTS (SELECT 1 FROM public.admin_users au WHERE au.user_id = auth.uid())
  );
REVOKE INSERT, UPDATE, DELETE ON public.telegram_channel_campaigns,
  public.telegram_channel_campaign_ledger FROM anon, authenticated;
GRANT SELECT ON public.telegram_channel_campaigns,
  public.telegram_channel_campaign_ledger TO authenticated;

CREATE OR REPLACE FUNCTION private.guard_telegram_channel_campaign_writes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
DECLARE
  v_is_channel_campaign boolean;
  v_authorized boolean := current_setting('app.telegram_channel_campaign_rpc', true) = 'on';
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_is_channel_campaign := OLD.task_config->'channel_campaign'->>'version' = '1';
    IF v_is_channel_campaign AND NOT v_authorized THEN
      RAISE EXCEPTION 'Telegram Channel campaigns cannot be deleted directly';
    END IF;
    RETURN OLD;
  END IF;

  v_is_channel_campaign := NEW.task_config->'channel_campaign'->>'version' = '1'
    OR (TG_OP = 'UPDATE' AND OLD.task_config->'channel_campaign'->>'version' = '1');
  IF v_is_channel_campaign AND NOT v_authorized THEN
    RAISE EXCEPTION 'Telegram Channel campaigns must be changed through the campaign workflow';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_telegram_channel_campaign_writes ON public.sponsored_tasks;
CREATE TRIGGER guard_telegram_channel_campaign_writes
  BEFORE INSERT OR UPDATE OR DELETE ON public.sponsored_tasks
  FOR EACH ROW EXECUTE FUNCTION private.guard_telegram_channel_campaign_writes();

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
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR c.pricing_snapshot IS NULL OR c.reserved_budget_usd = 0 THEN
    RETURN 0;
  END IF;
  v_release := GREATEST(0, c.reserved_budget_usd - c.spent_usd - c.released_usd);
  IF v_release = 0 THEN RETURN 0; END IF;

  UPDATE public.advertisers
  SET wallet_balance = wallet_balance + v_release, updated_at = now()
  WHERE id = c.advertiser_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Advertiser not found while releasing campaign funds'; END IF;

  UPDATE public.telegram_channel_campaigns
  SET released_usd = released_usd + v_release, updated_at = now()
  WHERE task_id = p_task_id;
  INSERT INTO public.telegram_channel_campaign_ledger(task_id, entry_type, amount_usd, metadata)
  VALUES (p_task_id, 'release', v_release, jsonb_build_object('reason', p_reason));
  RETURN v_release;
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
LANGUAGE plpgsql SECURITY DEFINER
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
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF p_advertiser_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF length(btrim(COALESCE(p_title, ''))) NOT BETWEEN 3 AND 80
     OR length(btrim(COALESCE(p_description, ''))) NOT BETWEEN 10 AND 300
     OR length(btrim(COALESCE(p_instructions, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Campaign title, description, and instructions are required';
  END IF;
  IF p_channel_url !~ '^https://t\.me/[A-Za-z0-9_]{5,}/?$'
     OR p_channel_chat_id !~ '^(@[A-Za-z0-9_]{5,}|-?[0-9]{1,20})$' THEN
    RAISE EXCEPTION 'A public Telegram channel username or URL is required';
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
    a.id, btrim(p_title), btrim(p_description), 'telegram_join', p_channel_url,
    v_reward_fcx, 'join', v_participants, 0, v_reward_fcx * v_participants, 0,
    'pending_approval', 'automatic', btrim(p_instructions), now(), p_expires_at,
    v_participants, NULLIF(v_countries, ARRAY[]::text[]),
    NULLIF(v_devices, ARRAY[]::text[]),
    jsonb_build_object(
      'version', 1,
      'experience', 'watch_earn',
      'platform', 'telegram',
      'subcategory', 'Channel join',
      'channel_campaign', jsonb_build_object('version', 1, 'retention_hours', p_retention_hours),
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
        'telegram_chat_type', 'channel',
        'telegram_chat_id', p_channel_chat_id,
        'telegram_membership_status', 'any_member',
        'telegram_auto_verification_enabled', true
      )
    )
  )
  RETURNING id INTO v_task_id;

  INSERT INTO public.telegram_channel_campaigns (
    task_id, advertiser_id, channel_url, channel_chat_id, budget_usd, retention_hours,
    bot_access_verified_at
  )
  VALUES (v_task_id, a.id, btrim(p_channel_url), btrim(p_channel_chat_id), p_budget_usd, p_retention_hours, now());

  RETURN jsonb_build_object(
    'success', true, 'task_id', v_task_id, 'status', 'pending_approval',
    'cpc_usd', v_cpc, 'user_reward_usd', s.telegram_channel_user_reward_usd,
    'max_participants', v_participants, 'budget_usd', p_budget_usd,
    'retention_hours', p_retention_hours, 'reward_fcx', v_reward_fcx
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
  v_cpc numeric(12,5);
  v_users integer;
  v_reward_fcx numeric(20,4);
  v_geo numeric(12,5);
  v_snapshot jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Administrator access required';
  END IF;
  IF p_bot_status NOT IN ('administrator', 'creator') THEN
    RAISE EXCEPTION 'The FaucetX verification bot must be a channel administrator';
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  SELECT * INTO c FROM public.telegram_channel_campaigns WHERE task_id = p_task_id FOR UPDATE;
  IF NOT FOUND OR t.task_config->'channel_campaign'->>'version' <> '1' THEN
    RAISE EXCEPTION 'Telegram Channel campaign not found';
  END IF;
  IF t.status <> 'pending_approval' OR c.pricing_snapshot IS NOT NULL THEN
    RAISE EXCEPTION 'Campaign is not awaiting approval';
  END IF;
  IF c.channel_chat_id <> p_verified_chat_id THEN
    RAISE EXCEPTION 'Verified Telegram channel does not match the campaign';
  END IF;
  SELECT * INTO a FROM public.advertisers WHERE id = c.advertiser_id FOR UPDATE;
  SELECT * INTO s FROM public.platform_settings WHERE id = 1;
  IF a.status <> 'active' OR s.exchange_rate_fcx_usd <= 0 THEN
    RAISE EXCEPTION 'Advertiser or pricing configuration is unavailable';
  END IF;
  IF c.budget_usd NOT BETWEEN s.telegram_channel_min_budget_usd AND s.telegram_channel_max_budget_usd
     OR c.retention_hours NOT BETWEEN s.telegram_channel_min_retention_hours AND s.telegram_channel_max_retention_hours THEN
    RAISE EXCEPTION 'Campaign is outside current administrator-configured limits';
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
  IF a.wallet_balance < c.budget_usd THEN
    RAISE EXCEPTION 'Advertiser balance is insufficient to reserve the campaign budget';
  END IF;
  v_reward_fcx := round(s.telegram_channel_user_reward_usd / s.exchange_rate_fcx_usd, 4);
  IF v_reward_fcx <= 0 THEN RAISE EXCEPTION 'Configured user reward converts to zero FCX'; END IF;
  v_snapshot := jsonb_build_object(
    'currency', 'USD',
    'global_cpc_usd', s.telegram_channel_global_cpc_usd,
    'user_reward_usd', s.telegram_channel_user_reward_usd,
    'base_commission_usd', s.telegram_channel_base_commission_usd,
    'geography_surcharge_usd', v_geo,
    'targeted_cpc_usd', v_cpc,
    'exchange_rate_fcx_usd', s.exchange_rate_fcx_usd,
    'reward_fcx', v_reward_fcx,
    'max_participants', v_users,
    'budget_usd', c.budget_usd,
    'retention_hours', c.retention_hours,
    'approved_at', now()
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
  SET reward_amount = v_reward_fcx,
      max_participants = v_users,
      target_count = v_users,
      budget = v_reward_fcx * v_users,
      status = 'active',
      starts_at = now(),
      task_config = jsonb_set(task_config, '{channel_campaign,pricing_snapshot}', v_snapshot, true)
  WHERE id = p_task_id;
  RETURN jsonb_build_object('success', true, 'status', 'active', 'pricing_snapshot', v_snapshot);
END;
$$;

CREATE OR REPLACE FUNCTION public.manage_telegram_channel_campaign(
  p_task_id uuid,
  p_admin_user_id uuid,
  p_action text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
DECLARE
  t public.sponsored_tasks%ROWTYPE;
  v_released numeric(20,8) := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = p_admin_user_id) THEN
    RAISE EXCEPTION 'Administrator access required';
  END IF;
  SELECT * INTO t FROM public.sponsored_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR t.task_config->'channel_campaign'->>'version' <> '1' THEN
    RAISE EXCEPTION 'Telegram Channel campaign not found';
  END IF;
  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  IF p_action = 'reject' AND t.status = 'pending_approval' THEN
    UPDATE public.sponsored_tasks SET status = 'rejected' WHERE id = p_task_id;
    UPDATE public.telegram_channel_campaigns
    SET rejection_reason = nullif(btrim(p_reason), ''), updated_at = now()
    WHERE task_id = p_task_id;
  ELSIF p_action = 'pause' AND t.status = 'active' THEN
    UPDATE public.sponsored_tasks SET status = 'paused' WHERE id = p_task_id;
  ELSIF p_action = 'resume' AND t.status = 'paused' THEN
    UPDATE public.sponsored_tasks SET status = 'active' WHERE id = p_task_id;
  ELSIF p_action = 'cancel' AND t.status IN ('active', 'paused', 'pending_approval') THEN
    UPDATE public.sponsored_tasks SET status = 'cancelled' WHERE id = p_task_id;
    v_released := private.release_telegram_channel_campaign_budget(p_task_id, COALESCE(p_reason, 'cancelled'));
  ELSE
    RAISE EXCEPTION 'Campaign cannot perform requested action from its current status';
  END IF;
  RETURN jsonb_build_object('success', true, 'status', p_action, 'released_usd', v_released);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_telegram_channel_membership(
  p_session_id uuid,
  p_user_id uuid,
  p_chat_id text,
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
  v_deadline timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'Service authentication required'; END IF;
  SELECT * INTO v_session FROM public.task_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND OR v_session.user_id <> p_user_id THEN RAISE EXCEPTION 'Task session not found'; END IF;
  SELECT * INTO v_task FROM public.sponsored_tasks WHERE id = v_session.task_id FOR SHARE;
  SELECT * INTO v_campaign FROM public.telegram_channel_campaigns WHERE task_id = v_task.id FOR SHARE;
  IF NOT FOUND OR v_task.status <> 'active' OR v_campaign.channel_chat_id <> p_chat_id THEN
    RAISE EXCEPTION 'Channel campaign is unavailable';
  END IF;
  IF p_membership_status NOT IN ('creator', 'administrator', 'member') THEN
    RAISE EXCEPTION 'Telegram did not confirm channel membership';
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
    p_session_id, p_user_id, 'telegram_channel_initial_membership',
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
  v_snapshot jsonb;
  v_reward_usd numeric(20,8);
  v_commission_usd numeric(20,8);
  v_surcharge_usd numeric(20,8);
  v_cpc_usd numeric(20,8);
  v_settlement jsonb;
  v_released numeric(20,8);
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN RAISE EXCEPTION 'Service authentication required'; END IF;
  SELECT * INTO v_session FROM public.task_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND OR v_session.user_id <> p_user_id THEN RAISE EXCEPTION 'Task session not found'; END IF;
  IF v_session.status = 'rewarded' THEN
    RETURN jsonb_build_object('success', true, 'status', 'rewarded', 'already_processed', true);
  END IF;
  IF v_session.status <> 'retention_pending'
     OR v_session.retention_deadline IS NULL
     OR v_session.retention_deadline > now() THEN
    RAISE EXCEPTION 'Retention period has not elapsed';
  END IF;
  IF p_membership_status NOT IN ('creator', 'administrator', 'member') THEN
    UPDATE public.task_sessions
    SET status = 'rejected', retention_last_checked_at = now(),
        last_error = 'Channel membership ended before retention completed',
        last_error_code = 'retention_membership_lost', updated_at = now()
    WHERE id = p_session_id;
    INSERT INTO public.task_verification_attempts(
      session_id, user_id, method, submitted_data, success, status, error_code, error
    ) VALUES (
      p_session_id, p_user_id, 'telegram_channel_retention_membership',
      jsonb_build_object('membership_status', p_membership_status),
      false, 'rejected', 'retention_membership_lost',
      'Channel membership ended before retention completed'
    );
    RETURN jsonb_build_object(
      'success', false, 'status', 'rejected',
      'error_code', 'retention_membership_lost',
      'error', 'Channel membership ended before retention completed'
    );
  END IF;

  SELECT * INTO v_task FROM public.sponsored_tasks WHERE id = v_session.task_id FOR UPDATE;
  SELECT * INTO v_campaign FROM public.telegram_channel_campaigns WHERE task_id = v_task.id FOR UPDATE;
  v_snapshot := v_campaign.pricing_snapshot;
  IF v_task.status <> 'active' OR v_snapshot IS NULL THEN
    UPDATE public.task_sessions
    SET status = 'rejected', retention_last_checked_at = now(),
        last_error = 'Campaign is no longer active', last_error_code = 'campaign_unavailable',
        updated_at = now()
    WHERE id = p_session_id;
    RETURN jsonb_build_object(
      'success', false, 'status', 'rejected',
      'error_code', 'campaign_unavailable', 'error', 'Campaign is no longer active'
    );
  END IF;

  v_reward_usd := (v_snapshot->>'user_reward_usd')::numeric;
  v_commission_usd := (v_snapshot->>'base_commission_usd')::numeric;
  v_surcharge_usd := (v_snapshot->>'geography_surcharge_usd')::numeric;
  v_cpc_usd := (v_snapshot->>'targeted_cpc_usd')::numeric;
  IF v_cpc_usd <> v_reward_usd + v_commission_usd + v_surcharge_usd
     OR v_campaign.reserved_budget_usd - v_campaign.spent_usd - v_campaign.released_usd < v_cpc_usd THEN
    RAISE EXCEPTION 'Campaign reservation is insufficient or pricing snapshot is invalid';
  END IF;

  UPDATE public.task_sessions
  SET status = 'verified',
      retention_last_checked_at = now(),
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
    jsonb_build_object('membership_status', p_membership_status),
    true, 'verified'
  );

  PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
  v_settlement := private.finalize_task_session(p_session_id)::jsonb;
  IF COALESCE((v_settlement->>'success')::boolean, false) IS NOT TRUE
     OR v_settlement->>'status' <> 'rewarded' THEN
    RAISE EXCEPTION 'Existing FaucetX task settlement rejected the completion: %', v_settlement->>'error';
  END IF;

  UPDATE public.telegram_channel_campaigns
  SET spent_usd = spent_usd + v_cpc_usd, updated_at = now()
  WHERE task_id = v_task.id;
  UPDATE public.advertisers
  SET total_spent = total_spent + v_cpc_usd, updated_at = now()
  WHERE id = v_campaign.advertiser_id;
  INSERT INTO public.telegram_channel_campaign_ledger(task_id, session_id, entry_type, amount_usd, metadata)
  VALUES
    (v_task.id, p_session_id, 'user_reward', v_reward_usd,
      jsonb_build_object('reward_fcx', v_snapshot->>'reward_fcx')),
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

  SELECT * INTO v_task FROM public.sponsored_tasks WHERE id = v_task.id;
  IF v_task.completed_count >= v_task.max_participants THEN
    PERFORM set_config('app.telegram_channel_campaign_rpc', 'on', true);
    UPDATE public.sponsored_tasks SET status = 'completed' WHERE id = v_task.id;
    v_released := private.release_telegram_channel_campaign_budget(v_task.id, 'participant_limit_reached');
  END IF;
  RETURN v_settlement || jsonb_build_object(
    'status', 'rewarded', 'advertiser_spent_usd', v_cpc_usd,
    'faucetx_revenue_usd', v_commission_usd + v_surcharge_usd,
    'released_usd', COALESCE(v_released, 0)
  );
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

CREATE OR REPLACE FUNCTION public.manage_expired_telegram_channel_campaigns()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, private
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service authentication required';
  END IF;
  RETURN private.expire_telegram_channel_campaigns();
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_telegram_channel_completion_settlement()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, private
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.sponsored_tasks t
    WHERE t.id = NEW.task_id
      AND t.task_config->'channel_campaign'->>'version' = '1'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.task_sessions s
    WHERE s.task_id = NEW.task_id
      AND s.user_id = NEW.user_id
      AND s.status = 'verified'
      AND s.retention_deadline <= now()
      AND s.verification_data->>'retention_verified' = 'true'
      AND s.verification_data->>'retention_verified_at' IS NOT NULL
      AND NEW.verification_data->>'retention_verified' = 'true'
  ) THEN
    RAISE EXCEPTION 'Telegram Channel rewards require a completed retention verification';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_telegram_channel_completion_settlement ON public.task_completions;
CREATE TRIGGER guard_telegram_channel_completion_settlement
  BEFORE INSERT ON public.task_completions
  FOR EACH ROW EXECUTE FUNCTION private.guard_telegram_channel_completion_settlement();

REVOKE ALL ON FUNCTION private.guard_telegram_channel_campaign_writes() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.release_telegram_channel_campaign_budget(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION private.expire_telegram_channel_campaigns() FROM PUBLIC;
REVOKE ALL ON FUNCTION private.guard_telegram_channel_completion_settlement() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_telegram_channel_campaign(uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_telegram_channel_campaign(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manage_telegram_channel_campaign(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_telegram_channel_membership(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_telegram_channel_campaign_participation(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manage_expired_telegram_channel_campaigns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_telegram_channel_campaign(uuid, text, text, text, text, text, integer, numeric, text[], text[], timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_telegram_channel_campaign(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.manage_telegram_channel_campaign(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_telegram_channel_membership(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_telegram_channel_campaign_participation(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.manage_expired_telegram_channel_campaigns() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'faucetx-telegram-channel-campaign-expiry';
    PERFORM cron.schedule(
      'faucetx-telegram-channel-campaign-expiry',
      '*/5 * * * *',
      'SELECT private.expire_telegram_channel_campaigns()'
    );
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

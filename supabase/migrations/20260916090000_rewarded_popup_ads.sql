-- Monetag Rewarded Popup sessions and configurable Visit & Earn slots.
-- Client-side SDK callbacks are intentionally not treated as proof of completion.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS earned_balance numeric(20,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS promotional_balance numeric(20,4) NOT NULL DEFAULT 0;

ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS transactions_type_check;
ALTER TABLE public.transactions
  ADD CONSTRAINT transactions_type_check CHECK (type IN (
    'mining','ad','rewarded_popup','task','bonus','referral','withdrawal',
    'adjustment','deposit','penalty'
  ));

ALTER TABLE public.platform_settings
  ADD COLUMN IF NOT EXISTS rewarded_popup_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rewarded_popup_global_cooldown_seconds integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS rewarded_popup_individual_cooldown_seconds integer NOT NULL DEFAULT 86400,
  ADD COLUMN IF NOT EXISTS rewarded_popup_default_reward numeric(20,4) NOT NULL DEFAULT 0.50,
  ADD COLUMN IF NOT EXISTS rewarded_popup_max_ads integer NOT NULL DEFAULT 5;

CREATE TABLE IF NOT EXISTS public.rewarded_popup_ads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_number integer NOT NULL UNIQUE CHECK (slot_number BETWEEN 1 AND 5),
  name text NOT NULL,
  description text,
  reward_amount numeric(20,4) NOT NULL DEFAULT 0.50 CHECK (reward_amount >= 0),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  monetag_placement_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.rewarded_popup_ads (slot_number, name, description, reward_amount, sort_order)
VALUES
  (1, 'Visit & Earn #1', 'Watch a rewarded popup and earn FCX.', 0.50, 1),
  (2, 'Visit & Earn #2', 'Watch a rewarded popup and earn FCX.', 0.50, 2),
  (3, 'Visit & Earn #3', 'Watch a rewarded popup and earn FCX.', 0.50, 3),
  (4, 'Visit & Earn #4', 'Watch a rewarded popup and earn FCX.', 0.50, 4),
  (5, 'Visit & Earn #5', 'Watch a rewarded popup and earn FCX.', 0.50, 5)
ON CONFLICT (slot_number) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.rewarded_popup_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  ad_id uuid NOT NULL REFERENCES public.rewarded_popup_ads(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'STARTED' CHECK (status IN ('STARTED','PENDING','COMPLETED','REJECTED','EXPIRED')),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  reward_amount numeric(20,4) NOT NULL CHECK (reward_amount >= 0),
  monetag_event_id text,
  idempotency_key uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rewarded_popup_sessions_user_idx ON public.rewarded_popup_sessions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS rewarded_popup_sessions_status_idx ON public.rewarded_popup_sessions(status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS rewarded_popup_one_active_user_idx
  ON public.rewarded_popup_sessions(user_id)
  WHERE status IN ('STARTED','PENDING');

CREATE TABLE IF NOT EXISTS public.rewarded_popup_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id uuid NOT NULL UNIQUE REFERENCES public.rewarded_popup_sessions(id) ON DELETE RESTRICT,
  ad_id uuid NOT NULL REFERENCES public.rewarded_popup_ads(id) ON DELETE RESTRICT,
  amount numeric(20,4) NOT NULL CHECK (amount > 0),
  balance_type text NOT NULL DEFAULT 'earned' CHECK (balance_type = 'earned'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS rewarded_popup_event_idx
  ON public.rewarded_popup_sessions(monetag_event_id)
  WHERE monetag_event_id IS NOT NULL;

ALTER TABLE public.rewarded_popup_ads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rewarded_popup_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rewarded_popup_rewards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rewarded_popup_ads_read ON public.rewarded_popup_ads;
CREATE POLICY rewarded_popup_ads_read ON public.rewarded_popup_ads FOR SELECT TO authenticated USING (active OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS rewarded_popup_sessions_read ON public.rewarded_popup_sessions;
CREATE POLICY rewarded_popup_sessions_read ON public.rewarded_popup_sessions FOR SELECT TO authenticated USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS rewarded_popup_rewards_read ON public.rewarded_popup_rewards;
CREATE POLICY rewarded_popup_rewards_read ON public.rewarded_popup_rewards FOR SELECT TO authenticated USING (user_id = auth.uid() OR EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.start_rewarded_popup_session(p_ad_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ad public.rewarded_popup_ads%ROWTYPE;
  v_settings public.platform_settings%ROWTYPE;
  v_last timestamptz;
  v_session public.rewarded_popup_sessions%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Not authenticated'); END IF;
  SELECT * INTO v_settings FROM public.platform_settings WHERE id = 1;
  SELECT * INTO v_ad FROM public.rewarded_popup_ads WHERE id = p_ad_id AND active FOR SHARE;
  IF NOT FOUND OR NOT COALESCE(v_settings.rewarded_popup_enabled, false) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Rewarded Popup ads are unavailable');
  END IF;
  UPDATE public.rewarded_popup_sessions
  SET status = 'EXPIRED', updated_at = now()
  WHERE user_id = v_user AND status IN ('STARTED','PENDING') AND expires_at <= now();
  IF EXISTS (SELECT 1 FROM public.rewarded_popup_sessions WHERE user_id = v_user AND status IN ('STARTED','PENDING')) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Another ad session is already active');
  END IF;
  SELECT max(started_at) INTO v_last FROM public.rewarded_popup_sessions WHERE user_id = v_user;
  IF v_last IS NOT NULL AND v_last > now() - make_interval(secs => COALESCE(v_settings.rewarded_popup_global_cooldown_seconds, 30)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Global cooldown is active', 'available_at', v_last + make_interval(secs => COALESCE(v_settings.rewarded_popup_global_cooldown_seconds, 30)));
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.rewarded_popup_sessions s
    WHERE s.user_id = v_user AND s.ad_id = v_ad.id AND s.status = 'COMPLETED'
      AND s.completed_at > now() - make_interval(secs => COALESCE(v_settings.rewarded_popup_individual_cooldown_seconds, 86400))
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'This ad is on its individual cooldown');
  END IF;
  INSERT INTO public.rewarded_popup_sessions(user_id, ad_id, expires_at, reward_amount, idempotency_key)
  VALUES (v_user, v_ad.id, now() + interval '10 minutes', v_ad.reward_amount, gen_random_uuid())
  RETURNING * INTO v_session;
  RETURN jsonb_build_object('success', true, 'session_id', v_session.id, 'idempotency_key', v_session.idempotency_key, 'expires_at', v_session.expires_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_rewarded_popup_session(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.rewarded_popup_sessions
  SET status = CASE WHEN expires_at <= now() THEN 'EXPIRED' ELSE 'REJECTED' END, updated_at = now()
  WHERE id = p_session_id AND user_id = auth.uid() AND status = 'STARTED';
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Session is no longer active'); END IF;
  RETURN jsonb_build_object('success', true);
END;
$$;

-- The browser can report a correlation id, but this function deliberately keeps
-- the session pending until a trusted Monetag server callback is integrated.
CREATE OR REPLACE FUNCTION public.submit_rewarded_popup_event(p_session_id uuid, p_event_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_session public.rewarded_popup_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_session FROM public.rewarded_popup_sessions WHERE id = p_session_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Session not found'); END IF;
  IF v_session.status IN ('COMPLETED','REJECTED','EXPIRED') THEN RETURN jsonb_build_object('success', false, 'error', 'Session is not rewardable'); END IF;
  IF v_session.expires_at <= now() THEN UPDATE public.rewarded_popup_sessions SET status = 'EXPIRED', updated_at = now() WHERE id = v_session.id; RETURN jsonb_build_object('success', false, 'error', 'Session expired'); END IF;
  IF NULLIF(btrim(p_event_id), '') IS NULL OR length(p_event_id) > 256 THEN RETURN jsonb_build_object('success', false, 'error', 'Missing Monetag event correlation id'); END IF;
  UPDATE public.rewarded_popup_sessions SET status = 'PENDING', monetag_event_id = p_event_id, updated_at = now() WHERE id = v_session.id;
  RETURN jsonb_build_object('success', true, 'rewarded', false, 'status', 'PENDING', 'message', 'Completion is pending server verification');
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success', false, 'error', 'Duplicate Monetag event');
END;
$$;

REVOKE ALL ON FUNCTION public.start_rewarded_popup_session(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_rewarded_popup_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.reject_rewarded_popup_session(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reject_rewarded_popup_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.submit_rewarded_popup_event(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_rewarded_popup_event(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_rewarded_popup_settings(p_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_role text;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin','super_admin','finance') THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  UPDATE public.platform_settings SET
    rewarded_popup_enabled = COALESCE((p_settings->>'enabled')::boolean, rewarded_popup_enabled),
    rewarded_popup_global_cooldown_seconds = GREATEST(1, LEAST(86400, COALESCE((p_settings->>'global_cooldown_seconds')::integer, rewarded_popup_global_cooldown_seconds))),
    rewarded_popup_individual_cooldown_seconds = GREATEST(60, LEAST(2592000, COALESCE((p_settings->>'individual_cooldown_seconds')::integer, rewarded_popup_individual_cooldown_seconds))),
    rewarded_popup_default_reward = GREATEST(0, COALESCE((p_settings->>'default_reward')::numeric, rewarded_popup_default_reward)),
    rewarded_popup_max_ads = 5,
    updated_at = now()
  WHERE id = 1;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_update_rewarded_popup_settings(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_rewarded_popup_settings(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_update_rewarded_popup_slot(p_slot_id uuid, p_name text, p_description text, p_reward numeric, p_active boolean, p_sort_order integer, p_placement text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_role text;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin','super_admin','finance') THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  UPDATE public.rewarded_popup_ads SET name = left(trim(p_name), 120), description = nullif(left(trim(coalesce(p_description, '')), 500), ''), reward_amount = GREATEST(0, p_reward), active = p_active, sort_order = p_sort_order, monetag_placement_id = nullif(left(trim(coalesce(p_placement, '')), 120), ''), updated_at = now() WHERE id = p_slot_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Slot not found'; END IF;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_update_rewarded_popup_slot(uuid,text,text,numeric,boolean,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_update_rewarded_popup_slot(uuid,text,text,numeric,boolean,integer,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_rewarded_popup_monitoring()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_role text; v_result jsonb;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin','super_admin','finance','moderator') THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT jsonb_build_object(
    'total_sessions', count(*),
    'successful_rewards', count(*) FILTER (WHERE status = 'COMPLETED'),
    'pending_sessions', count(*) FILTER (WHERE status = 'PENDING'),
    'rejected_sessions', count(*) FILTER (WHERE status = 'REJECTED'),
    'expired_sessions', count(*) FILTER (WHERE status = 'EXPIRED'),
    'total_fcx_rewarded', coalesce(sum(reward_amount) FILTER (WHERE status = 'COMPLETED'), 0),
    'rewards_today', coalesce(sum(reward_amount) FILTER (WHERE status = 'COMPLETED' AND completed_at >= date_trunc('day', now())), 0),
    'rewards_this_week', coalesce(sum(reward_amount) FILTER (WHERE status = 'COMPLETED' AND completed_at >= date_trunc('week', now())), 0),
    'rewards_this_month', coalesce(sum(reward_amount) FILTER (WHERE status = 'COMPLETED' AND completed_at >= date_trunc('month', now())), 0),
    'unique_users', count(DISTINCT user_id),
    'slot_performance', coalesce((SELECT jsonb_agg(performance ORDER BY (performance->>'slot_number')::integer) FROM (SELECT jsonb_build_object('slot_number', a.slot_number, 'name', a.name, 'sessions', count(s.id), 'completed', count(s.id) FILTER (WHERE s.status = 'COMPLETED'), 'fcx_rewarded', coalesce(sum(s.reward_amount) FILTER (WHERE s.status = 'COMPLETED'), 0)) AS performance FROM public.rewarded_popup_ads a LEFT JOIN public.rewarded_popup_sessions s ON s.ad_id = a.id GROUP BY a.id) AS grouped_slots), '[]'::jsonb)
  ) INTO v_result
  FROM public.rewarded_popup_sessions;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_rewarded_popup_monitoring() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_rewarded_popup_monitoring() TO authenticated;

CREATE OR REPLACE FUNCTION public.settle_rewarded_popup_postback(p_session_id uuid, p_event_id text, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_session public.rewarded_popup_sessions%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_new_earned numeric(20,4);
  v_new_wallet numeric(20,4);
BEGIN
  IF p_event_id IS NULL OR length(btrim(p_event_id)) = 0 OR length(p_event_id) > 256 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid event id');
  END IF;
  SELECT * INTO v_session FROM public.rewarded_popup_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND OR v_session.user_id <> p_user_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Session not found');
  END IF;
  IF v_session.status = 'COMPLETED' THEN
    RETURN jsonb_build_object('success', true, 'rewarded', false, 'duplicate', true);
  END IF;
  IF v_session.status <> 'PENDING' OR v_session.expires_at <= now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Session is not pending verification');
  END IF;
  IF EXISTS (SELECT 1 FROM public.rewarded_popup_sessions WHERE monetag_event_id = p_event_id AND id <> v_session.id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Event already used');
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_session.user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Profile not found'); END IF;
  v_new_earned := COALESCE(v_profile.earned_balance, 0) + v_session.reward_amount;
  v_new_wallet := COALESCE(v_profile.wallet_balance, 0) + v_session.reward_amount;
  UPDATE public.profiles
  SET earned_balance = v_new_earned,
      wallet_balance = v_new_wallet,
      total_earned = COALESCE(total_earned, 0) + v_session.reward_amount,
      updated_at = now()
  WHERE id = v_profile.id;
  INSERT INTO public.rewarded_popup_rewards(user_id, session_id, ad_id, amount, balance_type)
  VALUES (v_session.user_id, v_session.id, v_session.ad_id, v_session.reward_amount, 'earned');
  INSERT INTO public.transactions(user_id, type, amount, balance_after, description, reference_id, metadata)
  VALUES (v_session.user_id, 'rewarded_popup', v_session.reward_amount, v_new_wallet,
    'Rewarded Popup - Visit & Earn', v_session.id,
    jsonb_build_object('balance_type', 'earned', 'monetag_event_id', p_event_id, 'ad_id', v_session.ad_id));
  UPDATE public.rewarded_popup_sessions
  SET status = 'COMPLETED', monetag_event_id = p_event_id, completed_at = now(), updated_at = now()
  WHERE id = v_session.id;
  RETURN jsonb_build_object('success', true, 'rewarded', true, 'reward', v_session.reward_amount);
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success', true, 'rewarded', false, 'duplicate', true);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_rewarded_popup_postback(uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_rewarded_popup_postback(uuid,text,uuid) TO service_role;

DROP VIEW IF EXISTS public_settings_view;
CREATE VIEW public_settings_view AS
  SELECT exchange_rate_fcx_usd, mining_duration_hours, base_mining_reward, ad_boost_multiplier,
    daily_bonus_base, daily_bonus_max, referral_reward_referrer, referral_reward_referred,
    min_withdrawal_fcx, withdrawal_fee_percent, max_mining_level, adsgram_enabled, monetag_enabled,
    adsgram_block_id, monetag_zone_id, monetag_sdk_url, max_ads_per_session, nowpayments_enabled,
    min_deposit_usd, platform_fee_percent, maintenance_mode, advertising_enabled, signup_bonus,
    referral_enabled, referral_reward_type, referral_reward_amount, referral_qualification_requirement,
    referral_max_reward, referral_multi_level_enabled, referral_level_2_reward,
    rewarded_popup_enabled, rewarded_popup_global_cooldown_seconds,
    rewarded_popup_individual_cooldown_seconds, rewarded_popup_default_reward,
    rewarded_popup_max_ads
  FROM public.platform_settings WHERE id = 1;
ALTER VIEW public_settings_view OWNER TO postgres;
GRANT SELECT ON public_settings_view TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
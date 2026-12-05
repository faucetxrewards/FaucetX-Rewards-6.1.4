-- Server-side anti-abuse controls. Raw IP addresses and device identifiers are never stored.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS risk_score integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS risk_level text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS risk_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS risk_updated_at timestamptz;

ALTER TABLE public.withdrawal_requests
  ADD COLUMN IF NOT EXISTS risk_review_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS risk_score_at_request integer,
  ADD COLUMN IF NOT EXISTS risk_reasons_at_request jsonb;

ALTER TABLE public.crypto_withdrawal_requests
  ADD COLUMN IF NOT EXISTS risk_review_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS risk_score_at_request integer,
  ADD COLUMN IF NOT EXISTS risk_reasons_at_request jsonb;

CREATE TABLE IF NOT EXISTS public.account_risk_contexts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_hash text,
  ip_hash text,
  event_type text NOT NULL CHECK (event_type IN ('auth', 'account_created', 'activity')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_risk_contexts_device_idx ON public.account_risk_contexts(device_hash, created_at DESC) WHERE device_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS account_risk_contexts_ip_idx ON public.account_risk_contexts(ip_hash, created_at DESC) WHERE ip_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS account_risk_contexts_user_idx ON public.account_risk_contexts(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.account_risk_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  score_delta integer NOT NULL DEFAULT 0,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_risk_events_user_idx ON public.account_risk_events(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.account_risk_admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES auth.users(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id),
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.account_risk_contexts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_risk_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_risk_admin_actions ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.prevent_risk_record_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Risk records are immutable';
END;
$$;
DROP TRIGGER IF EXISTS account_risk_contexts_immutable ON public.account_risk_contexts;
CREATE TRIGGER account_risk_contexts_immutable BEFORE UPDATE OR DELETE ON public.account_risk_contexts FOR EACH ROW EXECUTE FUNCTION public.prevent_risk_record_mutation();
DROP TRIGGER IF EXISTS account_risk_events_immutable ON public.account_risk_events;
CREATE TRIGGER account_risk_events_immutable BEFORE UPDATE OR DELETE ON public.account_risk_events FOR EACH ROW EXECUTE FUNCTION public.prevent_risk_record_mutation();
DROP TRIGGER IF EXISTS account_risk_admin_actions_immutable ON public.account_risk_admin_actions;
CREATE TRIGGER account_risk_admin_actions_immutable BEFORE UPDATE OR DELETE ON public.account_risk_admin_actions FOR EACH ROW EXECUTE FUNCTION public.prevent_risk_record_mutation();

CREATE OR REPLACE FUNCTION public.risk_level_for_score(p_score integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_score >= 80 THEN 'manual_review' WHEN p_score >= 60 THEN 'restricted' WHEN p_score >= 30 THEN 'monitor' ELSE 'normal' END
$$;

CREATE OR REPLACE FUNCTION public.refresh_account_risk(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_score integer := 0;
  v_reasons jsonb := '[]'::jsonb;
  v_device_accounts integer := 0;
  v_ip_accounts integer := 0;
  v_rapid_accounts integer := 0;
  v_failed integer := 0;
  v_referrals integer := 0;
  v_withdrawals integer := 0;
  v_level text;
BEGIN
  SELECT count(DISTINCT user_id) INTO v_device_accounts
  FROM account_risk_contexts c
  WHERE c.device_hash IS NOT NULL AND c.device_hash IN (
    SELECT device_hash FROM account_risk_contexts WHERE user_id = p_user_id AND device_hash IS NOT NULL
  );
  SELECT count(DISTINCT user_id) INTO v_ip_accounts
  FROM account_risk_contexts c
  WHERE c.ip_hash IS NOT NULL AND c.ip_hash IN (
    SELECT ip_hash FROM account_risk_contexts WHERE user_id = p_user_id AND ip_hash IS NOT NULL
  );
  SELECT count(*) INTO v_rapid_accounts
  FROM account_risk_contexts c
  WHERE c.user_id = p_user_id AND c.event_type = 'account_created' AND c.created_at > now() - interval '24 hours';
  SELECT count(*) INTO v_failed
  FROM task_verification_attempts WHERE user_id = p_user_id AND success = false AND created_at > now() - interval '7 days';
  SELECT count(*) INTO v_referrals
  FROM referrals WHERE referrer_id = p_user_id AND created_at > now() - interval '7 days';
  SELECT count(*) INTO v_withdrawals
  FROM withdrawal_requests WHERE user_id = p_user_id AND created_at > now() - interval '7 days';

  IF v_device_accounts > 1 THEN
    v_score := v_score + LEAST(45, (v_device_accounts - 1) * 20);
    v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code','shared_device','detail',v_device_accounts || ' accounts observed on one device signal'));
  END IF;
  IF v_ip_accounts > 3 THEN
    v_score := v_score + LEAST(20, (v_ip_accounts - 3) * 5);
    v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code','shared_ip_pattern','detail',v_ip_accounts || ' accounts observed on related IP signals'));
  END IF;
  IF v_rapid_accounts > 2 THEN
    v_score := v_score + LEAST(25, (v_rapid_accounts - 2) * 10);
    v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code','rapid_account_creation','detail',v_rapid_accounts || ' auth events in 24 hours'));
  END IF;
  IF v_failed > 3 THEN
    v_score := v_score + LEAST(20, (v_failed - 3) * 4);
    v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code','failed_verification','detail',v_failed || ' failed verification attempts in 7 days'));
  END IF;
  IF v_referrals > 10 THEN
    v_score := v_score + 15;
    v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code','referral_velocity','detail',v_referrals || ' referrals in 7 days'));
  END IF;
  IF v_withdrawals > 3 THEN
    v_score := v_score + 10;
    v_reasons := v_reasons || jsonb_build_array(jsonb_build_object('code','withdrawal_velocity','detail',v_withdrawals || ' withdrawals in 7 days'));
  END IF;
  v_score := LEAST(100, v_score);
  v_level := public.risk_level_for_score(v_score);

  UPDATE profiles SET risk_score = v_score, risk_level = v_level, risk_reasons = v_reasons, risk_updated_at = now(), updated_at = now() WHERE id = p_user_id;
  INSERT INTO account_risk_events(user_id, event_type, score_delta, details)
  VALUES (p_user_id, 'risk_snapshot', v_score, jsonb_build_object('score',v_score,'level',v_level,'reasons',v_reasons));
  RETURN jsonb_build_object('score',v_score,'level',v_level,'reasons',v_reasons);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_account_risk_context(
  p_user_id uuid, p_device_hash text DEFAULT NULL, p_ip_hash text DEFAULT NULL, p_event_type text DEFAULT 'auth'
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_event_type NOT IN ('auth','account_created','activity') THEN RAISE EXCEPTION 'Invalid risk event'; END IF;
  INSERT INTO account_risk_contexts(user_id, device_hash, ip_hash, event_type)
  VALUES (p_user_id, nullif(left(p_device_hash,128),''), nullif(left(p_ip_hash,128),''), p_event_type);
  RETURN public.refresh_account_risk(p_user_id);
END;
$$;
REVOKE ALL ON FUNCTION public.record_account_risk_context(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_account_risk_context(uuid,text,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.refresh_account_risk(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_account_risk(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.get_admin_user_risk(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_role text; v_profile public.profiles%ROWTYPE;
BEGIN
  SELECT role INTO v_role FROM admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin','super_admin','moderator','finance') THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  SELECT * INTO v_profile FROM profiles WHERE id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;
  RETURN jsonb_build_object(
    'score',v_profile.risk_score,'level',v_profile.risk_level,'reasons',v_profile.risk_reasons,
    'created_at',v_profile.created_at,'failed_verifications',(SELECT count(*) FROM task_verification_attempts WHERE user_id=p_user_id AND success=false),
    'related_accounts',(SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',p.id,'telegram_id',p.telegram_id,'created_at',p.created_at,'score',p.risk_score)),'[]'::jsonb) FROM profiles p WHERE p.id<>p_user_id AND EXISTS (SELECT 1 FROM account_risk_contexts a JOIN account_risk_contexts b ON a.device_hash=b.device_hash OR a.ip_hash=b.ip_hash WHERE a.user_id=p_user_id AND b.user_id=p.id AND ((a.device_hash IS NOT NULL AND a.device_hash=b.device_hash) OR (a.ip_hash IS NOT NULL AND a.ip_hash=b.ip_hash)))),
    'shared_device_count',(SELECT count(DISTINCT user_id) FROM account_risk_contexts c WHERE c.device_hash IN (SELECT device_hash FROM account_risk_contexts WHERE user_id=p_user_id AND device_hash IS NOT NULL)),
    'shared_ip_count',(SELECT count(DISTINCT user_id) FROM account_risk_contexts c WHERE c.ip_hash IN (SELECT ip_hash FROM account_risk_contexts WHERE user_id=p_user_id AND ip_hash IS NOT NULL)),
    'referral_count',(SELECT count(*) FROM referrals WHERE referrer_id=p_user_id OR referred_id=p_user_id),
    'withdrawal_risk_count',(SELECT count(*) FROM withdrawal_requests WHERE user_id=p_user_id AND risk_review_required)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_admin_user_risk(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_user_risk(uuid) TO authenticated;

-- Referral attribution remains one-shot and cannot create cycles.
CREATE OR REPLACE FUNCTION public.prevent_referral_cycle()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.referrer_id = NEW.referred_id THEN RAISE EXCEPTION 'Self-referrals are not allowed'; END IF;
  IF EXISTS (SELECT 1 FROM referrals r WHERE r.referrer_id = NEW.referred_id AND r.referred_id = NEW.referrer_id) THEN
    RAISE EXCEPTION 'Circular referrals are not allowed';
  END IF;
  IF EXISTS (SELECT 1 FROM referrals r WHERE r.referred_id = NEW.referred_id) THEN
    RAISE EXCEPTION 'Duplicate referral attribution';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS referrals_anti_abuse_guard ON public.referrals;
CREATE TRIGGER referrals_anti_abuse_guard BEFORE INSERT ON public.referrals FOR EACH ROW EXECUTE FUNCTION public.prevent_referral_cycle();

-- Rewards remain server-owned. Risk >= 60 cannot receive positive reward ledger entries.
CREATE OR REPLACE FUNCTION public.prevent_restricted_rewards()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_score integer;
BEGIN
  IF NEW.type IN ('mining','ad','task','bonus','referral') AND NEW.amount > 0 THEN
    SELECT risk_score INTO v_score FROM profiles WHERE id=NEW.user_id;
    IF COALESCE(v_score,0) >= 60 THEN RAISE EXCEPTION 'Reward is pending risk review'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS transactions_risk_guard ON public.transactions;
CREATE TRIGGER transactions_risk_guard BEFORE INSERT ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.prevent_restricted_rewards();

CREATE OR REPLACE FUNCTION public.flag_withdrawal_risk()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_score integer; v_reasons jsonb;
BEGIN
  SELECT risk_score, risk_reasons INTO v_score, v_reasons FROM profiles WHERE id=NEW.user_id;
  NEW.risk_score_at_request := COALESCE(v_score,0);
  NEW.risk_reasons_at_request := COALESCE(v_reasons,'[]'::jsonb);
  NEW.risk_review_required := COALESCE(v_score,0) >= 60;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS withdrawals_risk_guard ON public.withdrawal_requests;
CREATE TRIGGER withdrawals_risk_guard BEFORE INSERT ON public.withdrawal_requests FOR EACH ROW EXECUTE FUNCTION public.flag_withdrawal_risk();
DROP TRIGGER IF EXISTS crypto_withdrawals_risk_guard ON public.crypto_withdrawal_requests;
CREATE TRIGGER crypto_withdrawals_risk_guard BEFORE INSERT ON public.crypto_withdrawal_requests FOR EACH ROW EXECUTE FUNCTION public.flag_withdrawal_risk();

CREATE OR REPLACE FUNCTION public.prevent_unreviewed_withdrawal_completion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status IN ('approved','paid','completed') AND OLD.risk_review_required AND NEW.processed_by IS NULL THEN
    RAISE EXCEPTION 'Withdrawal requires manual risk review';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS withdrawal_review_guard ON public.withdrawal_requests;
CREATE TRIGGER withdrawal_review_guard BEFORE UPDATE ON public.withdrawal_requests FOR EACH ROW EXECUTE FUNCTION public.prevent_unreviewed_withdrawal_completion();
DROP TRIGGER IF EXISTS crypto_withdrawal_review_guard ON public.crypto_withdrawal_requests;
CREATE TRIGGER crypto_withdrawal_review_guard BEFORE UPDATE ON public.crypto_withdrawal_requests FOR EACH ROW EXECUTE FUNCTION public.prevent_unreviewed_withdrawal_completion();

REVOKE ALL ON public.account_risk_contexts, public.account_risk_events, public.account_risk_admin_actions FROM anon, authenticated;
NOTIFY pgrst, 'reload schema';

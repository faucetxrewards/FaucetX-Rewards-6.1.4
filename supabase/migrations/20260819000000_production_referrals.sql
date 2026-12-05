-- Production referral attribution and reward settlement.

ALTER TABLE referrals
  ADD COLUMN IF NOT EXISTS attributed_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS rewarded_at timestamptz;

CREATE OR REPLACE FUNCTION prevent_referral_identity_changes()
RETURNS trigger AS $$
BEGIN
  IF OLD.referred_by IS NOT NULL AND NEW.referred_by IS DISTINCT FROM OLD.referred_by THEN
    RAISE EXCEPTION 'A user referral attribution cannot be changed';
  END IF;
  IF NEW.referral_code IS DISTINCT FROM OLD.referral_code THEN
    RAISE EXCEPTION 'A user referral identifier cannot be changed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS profiles_referral_identity_guard ON profiles;
CREATE TRIGGER profiles_referral_identity_guard
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION prevent_referral_identity_changes();

-- Attribution and referral rows are created only by the auth RPC.
DROP POLICY IF EXISTS "insert_own_referrals" ON referrals;
REVOKE INSERT, UPDATE, DELETE ON referrals FROM authenticated;
REVOKE UPDATE (referred_by, referral_code) ON profiles FROM authenticated;

CREATE OR REPLACE FUNCTION process_referral(p_referred_id uuid, p_referral_code text)
RETURNS jsonb AS $$
DECLARE
  v_referrer profiles%ROWTYPE;
  v_referred profiles%ROWTYPE;
  v_ref_reward numeric(20,4);
  v_referral_id uuid;
BEGIN
  SELECT * INTO v_referred FROM profiles WHERE id = p_referred_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referred user not found');
  END IF;
  IF v_referred.referred_by IS NOT NULL OR EXISTS (
    SELECT 1 FROM referrals WHERE referred_id = p_referred_id
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already referred');
  END IF;

  -- New links use the immutable profile UUID. Accept the legacy code during rollout.
  SELECT * INTO v_referrer
  FROM profiles
  WHERE id::text = p_referral_code OR referral_code = p_referral_code
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid referral link');
  END IF;
  IF v_referrer.id = p_referred_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot refer yourself');
  END IF;

  SELECT referral_reward_referrer INTO v_ref_reward
  FROM platform_settings WHERE id = 1;

  UPDATE profiles SET referred_by = v_referrer.id WHERE id = p_referred_id;
  INSERT INTO referrals (
    referrer_id, referred_id, reward_amount, referrer_reward, referred_reward, status
  ) VALUES (
    v_referrer.id, p_referred_id, v_ref_reward, v_ref_reward, 0, 'pending'
  )
  ON CONFLICT (referred_id) DO NOTHING
  RETURNING id INTO v_referral_id;

  IF v_referral_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Already referred');
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'referral_id', v_referral_id,
    'referrer_id', v_referrer.id,
    'status', 'pending'
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION settle_referral_reward()
RETURNS trigger AS $$
DECLARE
  v_referral referrals%ROWTYPE;
  v_new_balance numeric(20,4);
BEGIN
  IF NEW.type NOT IN ('mining', 'ad', 'task') OR NEW.amount <= 0 THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_referral
  FROM referrals
  WHERE referred_id = NEW.user_id AND status = 'pending'
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  UPDATE profiles
  SET wallet_balance = wallet_balance + v_referral.referrer_reward,
      total_earned = total_earned + v_referral.referrer_reward,
      referral_count = referral_count + 1
  WHERE id = v_referral.referrer_id
  RETURNING wallet_balance INTO v_new_balance;

  UPDATE referrals
  SET status = 'completed', rewarded_at = now()
  WHERE id = v_referral.id;

  INSERT INTO transactions (
    user_id, type, amount, balance_after, description, reference_id, metadata
  ) VALUES (
    v_referral.referrer_id, 'referral', v_referral.referrer_reward, v_new_balance,
    'Referral reward', v_referral.id,
    jsonb_build_object('qualifying_transaction_id', NEW.id, 'referred_id', NEW.user_id)
  );

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS transactions_settle_referral ON transactions;
CREATE TRIGGER transactions_settle_referral
  AFTER INSERT ON transactions
  FOR EACH ROW EXECUTE FUNCTION settle_referral_reward();

-- Earning transactions must come from server-side RPCs. Preserve admin adjustments.
DROP POLICY IF EXISTS "insert_own_tx" ON transactions;
REVOKE INSERT ON transactions FROM authenticated;
CREATE POLICY "admin_insert_transactions" ON transactions FOR INSERT
  TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM admin_users WHERE user_id = auth.uid()));

CREATE OR REPLACE FUNCTION get_referral_dashboard()
RETURNS jsonb AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  RETURN jsonb_build_object(
    'total_referrals', (SELECT count(*) FROM referrals WHERE referrer_id = v_user_id),
    'active_referrals', (SELECT count(*) FROM referrals WHERE referrer_id = v_user_id AND status = 'completed'),
    'fcx_earned', COALESCE((SELECT sum(amount) FROM transactions WHERE user_id = v_user_id AND type = 'referral'), 0),
    'ledger', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id,
        'amount', t.amount,
        'description', t.description,
        'created_at', t.created_at
      ) ORDER BY t.created_at DESC)
      FROM transactions t
      WHERE t.user_id = v_user_id AND t.type = 'referral'
    ), '[]'::jsonb),
    'referrals', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'referred_id', r.referred_id,
        'first_name', p.first_name,
        'last_name', p.last_name,
        'username', p.username,
        'joined_at', r.created_at,
        'status', r.status,
        'reward', CASE WHEN r.status = 'completed' THEN r.referrer_reward ELSE 0 END
      ) ORDER BY r.created_at DESC)
      FROM referrals r JOIN profiles p ON p.id = r.referred_id
      WHERE r.referrer_id = v_user_id
    ), '[]'::jsonb)
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

REVOKE EXECUTE ON FUNCTION process_referral(uuid, text) FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION process_referral(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION get_referral_dashboard() TO authenticated;
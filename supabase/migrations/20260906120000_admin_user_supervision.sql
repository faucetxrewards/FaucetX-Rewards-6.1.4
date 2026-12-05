ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS last_active_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_profiles_last_active_at
  ON public.profiles(last_active_at DESC);

CREATE TABLE IF NOT EXISTS public.admin_user_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  admin_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  note text NOT NULL CHECK (char_length(trim(note)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_user_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read user notes" ON public.admin_user_notes;
CREATE POLICY "Admins read user notes" ON public.admin_user_notes
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.touch_user_activity()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.profiles
  SET last_active_at = now()
  WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_status(
  p_user_id uuid,
  p_suspended boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'moderator') THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  UPDATE public.profiles
  SET is_banned = p_suspended, updated_at = now()
  WHERE id = p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;

  INSERT INTO public.audit_logs(actor_id, action, target_type, target_id, details)
  VALUES (auth.uid(), CASE WHEN p_suspended THEN 'suspend_user' ELSE 'unsuspend_user' END,
    'profiles', p_user_id, jsonb_build_object('suspended', p_suspended));

  RETURN jsonb_build_object('success', true, 'is_banned', p_suspended);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_adjust_user_balance(
  p_user_id uuid,
  p_amount numeric,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_balance numeric;
  v_new_balance numeric;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'finance') THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_amount IS NULL OR p_amount = 0 OR char_length(trim(coalesce(p_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'A non-zero amount and reason are required';
  END IF;

  SELECT wallet_balance INTO v_balance
  FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'User not found'; END IF;
  v_new_balance := v_balance + p_amount;
  IF v_new_balance < 0 THEN RAISE EXCEPTION 'Adjustment exceeds current balance'; END IF;

  UPDATE public.profiles
  SET wallet_balance = v_new_balance, updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.transactions(user_id, type, amount, balance_after, description, metadata)
  VALUES (p_user_id, 'adjustment', p_amount, v_new_balance, trim(p_reason),
    jsonb_build_object('admin_id', auth.uid(), 'reason', trim(p_reason)));

  INSERT INTO public.audit_logs(actor_id, action, target_type, target_id, details)
  VALUES (auth.uid(), 'adjust_user_balance', 'profiles', p_user_id,
    jsonb_build_object('amount', p_amount, 'reason', trim(p_reason)));

  RETURN jsonb_build_object('success', true, 'balance_after', v_new_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_add_user_note(
  p_user_id uuid,
  p_note text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  SELECT role INTO v_role FROM public.admin_users WHERE user_id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin', 'moderator') THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF char_length(trim(coalesce(p_note, ''))) = 0 THEN
    RAISE EXCEPTION 'A note is required';
  END IF;

  INSERT INTO public.admin_user_notes(user_id, admin_id, note)
  VALUES (p_user_id, auth.uid(), trim(p_note));
  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.touch_user_activity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.touch_user_activity() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_set_user_status(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_user_status(uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_adjust_user_balance(uuid, numeric, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_adjust_user_balance(uuid, numeric, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_add_user_note(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_add_user_note(uuid, text) TO authenticated;

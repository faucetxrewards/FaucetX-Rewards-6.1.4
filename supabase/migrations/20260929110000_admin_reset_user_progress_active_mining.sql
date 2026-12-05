CREATE OR REPLACE FUNCTION public.admin_reset_user_progress(
  p_user_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_role text;
  v_reason text := trim(coalesce(p_reason, ''));
  v_profile public.profiles%ROWTYPE;
  v_has_unclaimed_mining boolean;
BEGIN
  SELECT role INTO v_role
  FROM public.admin_users
  WHERE user_id = v_admin_id;

  IF v_role IS NULL OR v_role NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Only admins and super admins can reset user progress' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required' USING ERRCODE = '22023';
  END IF;
  IF v_reason = '' THEN
    RAISE EXCEPTION 'A reason is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.mining_sessions
    WHERE user_id = p_user_id
      AND status IN ('active', 'completed')
      AND claimed_at IS NULL
  ) INTO v_has_unclaimed_mining;

  UPDATE public.profiles
  SET mining_level = CASE WHEN v_has_unclaimed_mining THEN mining_level ELSE 1 END,
      mining_power = CASE WHEN v_has_unclaimed_mining THEN mining_power ELSE 1 END,
      total_mines = 0,
      total_ads_watched = 0,
      total_tasks_done = 0,
      referral_count = 0,
      streak_days = 0,
      last_bonus_date = NULL,
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.audit_logs(actor_id, action, target_type, target_id, details)
  VALUES (
    v_admin_id,
    'admin_reset_user_progress',
    'profiles',
    p_user_id,
    jsonb_build_object(
      'reason', v_reason,
      'before', jsonb_build_object(
        'mining_level', v_profile.mining_level,
        'mining_power', v_profile.mining_power,
        'total_mines', v_profile.total_mines,
        'total_ads_watched', v_profile.total_ads_watched,
        'total_tasks_done', v_profile.total_tasks_done,
        'referral_count', v_profile.referral_count,
        'streak_days', v_profile.streak_days,
        'last_bonus_date', v_profile.last_bonus_date
      ),
      'after', jsonb_build_object(
        'mining_level', CASE WHEN v_has_unclaimed_mining THEN v_profile.mining_level ELSE 1 END,
        'mining_power', CASE WHEN v_has_unclaimed_mining THEN v_profile.mining_power ELSE 1 END,
        'total_mines', 0,
        'total_ads_watched', 0,
        'total_tasks_done', 0,
        'referral_count', 0,
        'streak_days', 0,
        'last_bonus_date', NULL
      ),
      'deferred_fields', CASE WHEN v_has_unclaimed_mining THEN jsonb_build_array('mining_level', 'mining_power') ELSE '[]'::jsonb END,
      'preserved', jsonb_build_array(
        'FCX and crypto balances',
        'financial ledgers and transactions',
        'task, mining, and referral history',
        'referral relationships',
        'withdrawal records'
      )
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'user_id', p_user_id,
    'reset_fields', CASE WHEN v_has_unclaimed_mining
      THEN jsonb_build_array('total_mines', 'total_ads_watched', 'total_tasks_done', 'referral_count', 'streak_days', 'last_bonus_date')
      ELSE jsonb_build_array('mining_level', 'mining_power', 'total_mines', 'total_ads_watched', 'total_tasks_done', 'referral_count', 'streak_days', 'last_bonus_date')
    END,
    'deferred_fields', CASE WHEN v_has_unclaimed_mining THEN jsonb_build_array('mining_level', 'mining_power') ELSE '[]'::jsonb END,
    'preserved_financial_data', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reset_user_progress(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reset_user_progress(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

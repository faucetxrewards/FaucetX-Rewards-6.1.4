CREATE OR REPLACE FUNCTION public.begin_mining_boost_adsgram(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_boost public.mining_boost_sessions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Unauthorized');
  END IF;
  SELECT * INTO v_boost
  FROM public.mining_boost_sessions
  WHERE id = p_session_id AND user_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Mining Boost session not found');
  END IF;
  IF v_boost.completion_status <> 'pending' OR v_boost.adsgram_status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Adsgram is not ready for this session');
  END IF;
  IF v_boost.adsgram_started_at IS NOT NULL
    AND v_boost.adsgram_started_at > now() - interval '2 minutes'
  THEN
    RETURN jsonb_build_object('success', true, 'started', false, 'retry_after', v_boost.adsgram_started_at + interval '2 minutes');
  END IF;

  UPDATE public.mining_boost_sessions
  SET adsgram_started_at = now()
  WHERE id = p_session_id;
  RETURN jsonb_build_object('success', true, 'started', true, 'resumed', v_boost.adsgram_started_at IS NOT NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.begin_mining_boost_adsgram(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_mining_boost_adsgram(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

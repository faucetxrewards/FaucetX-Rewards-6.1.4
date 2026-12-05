REVOKE INSERT, UPDATE ON TABLE public.ad_views FROM PUBLIC, anon, authenticated;
GRANT INSERT (user_id, mining_session_id, provider_order) ON TABLE public.ad_views TO authenticated;
DROP POLICY IF EXISTS "update_own_adviews" ON public.ad_views;

CREATE OR REPLACE FUNCTION public.enforce_ad_view_session_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session_user_id uuid;
BEGIN
  IF NEW.mining_session_id IS NULL THEN
    RAISE EXCEPTION 'A mining session is required';
  END IF;

  SELECT user_id INTO v_session_user_id
  FROM public.mining_sessions
  WHERE id = NEW.mining_session_id;

  IF v_session_user_id IS NULL OR v_session_user_id <> NEW.user_id THEN
    RAISE EXCEPTION 'Ad view must belong to the session owner';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_ad_view_session_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ad_views_enforce_session_owner ON public.ad_views;
CREATE TRIGGER ad_views_enforce_session_owner
  BEFORE INSERT OR UPDATE OF user_id, mining_session_id ON public.ad_views
  FOR EACH ROW EXECUTE FUNCTION public.enforce_ad_view_session_owner();

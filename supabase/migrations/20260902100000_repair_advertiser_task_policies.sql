-- Ensure advertisers can see drafts and pending-review tasks after saving them.
-- The original task read policy intentionally exposes only participant-visible
-- statuses, so advertiser-owned management views need their own policy.
DROP POLICY IF EXISTS "advertiser_select_own_tasks" ON public.sponsored_tasks;

CREATE POLICY "advertiser_select_own_tasks"
  ON public.sponsored_tasks FOR SELECT
  TO authenticated
  USING (advertiser_id IN (
    SELECT id FROM public.advertisers WHERE user_id = auth.uid()
  ));

NOTIFY pgrst, 'reload schema';
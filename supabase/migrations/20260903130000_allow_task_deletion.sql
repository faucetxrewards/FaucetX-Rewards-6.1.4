-- Allow task owners and admins to permanently remove sponsored tasks.
-- Deleting a task also removes its task_completions through the existing
-- sponsored_tasks -> task_completions cascade.

DROP POLICY IF EXISTS "admin_delete_tasks" ON public.sponsored_tasks;
CREATE POLICY "admin_delete_tasks"
  ON public.sponsored_tasks FOR DELETE
  TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.admin_users
    WHERE user_id = auth.uid()
  ));

DROP POLICY IF EXISTS "advertiser_delete_own_tasks" ON public.sponsored_tasks;
CREATE POLICY "advertiser_delete_own_tasks"
  ON public.sponsored_tasks FOR DELETE
  TO authenticated
  USING (advertiser_id IN (
    SELECT id
    FROM public.advertisers
    WHERE user_id = auth.uid()
  ));

NOTIFY pgrst, 'reload schema';

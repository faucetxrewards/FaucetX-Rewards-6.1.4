-- Add missing advertiser INSERT/UPDATE policies so advertisers can create and edit their own sponsored_tasks
-- Migration: 20260906000000_add_advertiser_task_policies.sql

BEGIN;

-- Ensure RLS is enabled (should already be)
ALTER TABLE IF EXISTS public.sponsored_tasks ENABLE ROW LEVEL SECURITY;

-- INSERT policy: allow authenticated users who have an advertiser row to insert tasks
DROP POLICY IF EXISTS advertiser_insert_tasks ON public.sponsored_tasks;
CREATE POLICY advertiser_insert_tasks
  ON public.sponsored_tasks
  FOR INSERT
  TO authenticated
  WITH CHECK (advertiser_id IN (SELECT id FROM public.advertisers WHERE user_id = auth.uid()));

-- UPDATE policy: allow advertisers to update their own tasks
DROP POLICY IF EXISTS advertiser_update_tasks ON public.sponsored_tasks;
CREATE POLICY advertiser_update_tasks
  ON public.sponsored_tasks
  FOR UPDATE
  TO authenticated
  USING (advertiser_id IN (SELECT id FROM public.advertisers WHERE user_id = auth.uid()))
  WITH CHECK (advertiser_id IN (SELECT id FROM public.advertisers WHERE user_id = auth.uid()));

-- SELECT policy for advertisers (if missing) — keep existing select behavior but ensure advertisers can read their own tasks
DROP POLICY IF EXISTS advertiser_select_own_tasks ON public.sponsored_tasks;
CREATE POLICY advertiser_select_own_tasks
  ON public.sponsored_tasks
  FOR SELECT
  TO authenticated
  USING (advertiser_id IN (SELECT id FROM public.advertisers WHERE user_id = auth.uid()));

COMMIT;

-- The live project used this additional legacy policy name. Direct completion
-- writes must remain impossible; only the atomic reward finalizer may insert.
DROP POLICY IF EXISTS insert_own_completions ON public.task_completions;
REVOKE INSERT, UPDATE, DELETE ON public.task_completions FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
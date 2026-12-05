-- Avoid recursively querying admin_users from its own SELECT policy.
-- Other admin-gated policies can safely check this table once authenticated
-- users are limited to reading only the row matching their own auth identity.

drop policy if exists "select_admin_if_admin" on public.admin_users;

create policy "select_admin_if_admin"
  on public.admin_users
  for select
  to authenticated
  using (user_id = auth.uid());
-- Fix RLS policy that referenced auth.users.
--
-- The previous policy used:
--   SELECT email FROM auth.users WHERE id = auth.uid()
-- which fails for client roles (authenticated/anon) with:
--   permission denied for table users
--
-- We instead rely on the existing app_user_identities mapping.

begin;

drop policy if exists "Users can read own record by email" on public.app_users;

create policy "Users can read own record by email"
on public.app_users
for select
to public
using (
  email = public.get_user_email()
);

commit;

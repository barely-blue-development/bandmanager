-- Fix infinite recursion in RLS policies on public.app_users
--
-- Root cause: policies referencing public.app_users (directly or via functions)
-- while RLS is being evaluated for public.app_users.
--
-- Solution:
-- - Ensure helper functions run with row_security=off (SECURITY DEFINER)
-- - Remove self-referential admin policies and re-create them using helper function

begin;

-- 1) Helper functions must bypass RLS to avoid recursion

create or replace function public.get_user_email()
returns text
language sql
security definer
set search_path to 'public'
set row_security = off
as $function$
  select email
  from public.app_user_identities
  where auth_uid = auth.uid();
$function$;

create or replace function public.is_active_user()
returns boolean
language sql
security definer
set search_path to 'public'
set row_security = off
as $function$
  select exists (
    select 1
    from public.app_users
    where email = public.get_user_email()
      and is_active = true
  );
$function$;

create or replace function public.is_admin_user()
returns boolean
language sql
security definer
set search_path to 'public'
set row_security = off
as $function$
  select exists (
    select 1
    from public.app_users
    where email = public.get_user_email()
      and is_active = true
      and role = 'admin'
  );
$function$;

-- 2) Drop self-referential admin policies (these can recurse)

drop policy if exists "Admins can read all users" on public.app_users;
drop policy if exists "Admins can update users" on public.app_users;

-- 3) Recreate admin policies using helper (safe now)

create policy "Admins can read all users"
  on public.app_users
  for select
  to authenticated
  using (public.is_admin_user());

create policy "Admins can update users"
  on public.app_users
  for update
  to authenticated
  using (public.is_admin_user())
  with check (public.is_admin_user());

commit;

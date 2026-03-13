-- App membership + RLS policies for BandManager
--
-- Symptoms this addresses:
-- - 403 Forbidden from PostgREST when selecting from `app_users`
-- - "permission denied" errors after Google OAuth sign-in
--
-- Apply:
-- - Supabase Cloud: paste into SQL Editor and run
-- - Supabase Local (once supabase is initialized): `npm run supabase:migrate`

begin;

-- 1) Tables (created only if missing)

do $$
begin
  if not exists (
    select 1
    from pg_tables
    where schemaname = 'public' and tablename = 'app_users'
  ) then
    create table public.app_users (
      email text primary key,
      name text,
      role text not null default 'member' check (role in ('admin', 'member')),
      is_active boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  end if;
end $$;


do $$
begin
  if not exists (
    select 1
    from pg_tables
    where schemaname = 'public' and tablename = 'app_user_identities'
  ) then
    create table public.app_user_identities (
      auth_uid text primary key,
      email text not null,
      last_login_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
  end if;
end $$;

-- 2) Grants (PostgREST runs as `anon` or `authenticated`)

do $$
begin
  -- app_users: readable (subject to RLS)
  grant select on table public.app_users to anon;
  grant select on table public.app_users to authenticated;

  -- app_user_identities: authenticated users manage their own mapping
  grant select, insert, update on table public.app_user_identities to authenticated;
end $$;

-- 3) RLS

alter table public.app_users enable row level security;
alter table public.app_user_identities enable row level security;

-- Create policies only if they don't already exist.

do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public' and tablename = 'app_user_identities' and policyname = 'app_user_identities_select_own'
  ) then
    create policy app_user_identities_select_own
      on public.app_user_identities
      for select
      to authenticated
      using (auth_uid = auth.uid()::text);
  end if;

  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public' and tablename = 'app_user_identities' and policyname = 'app_user_identities_upsert_own'
  ) then
    create policy app_user_identities_upsert_own
      on public.app_user_identities
      for insert
      to authenticated
      with check (auth_uid = auth.uid()::text);
  end if;

  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public' and tablename = 'app_user_identities' and policyname = 'app_user_identities_update_own'
  ) then
    create policy app_user_identities_update_own
      on public.app_user_identities
      for update
      to authenticated
      using (auth_uid = auth.uid()::text)
      with check (auth_uid = auth.uid()::text);
  end if;
end $$;


do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public' and tablename = 'app_users' and policyname = 'app_users_select_self'
  ) then
    create policy app_users_select_self
      on public.app_users
      for select
      to authenticated
      using (
        exists (
          select 1
          from public.app_user_identities i
          where i.auth_uid = auth.uid()::text
            and i.email = app_users.email
        )
      );
  end if;
end $$;

commit;

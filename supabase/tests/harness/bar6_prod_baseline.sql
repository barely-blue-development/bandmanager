-- Réplique minimale de l'état prod (relevé le 4 déc. 2026) pour tester BAR-6
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create schema extensions;
grant usage on schema auth, public, extensions to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, last_sign_in_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
    (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')), '')::uuid $$;
create function auth.role() returns text language sql stable as $$
  select current_setting('request.jwt.claims', true)::jsonb ->> 'role' $$;

create type user_role as enum ('admin', 'member', 'viewer');
create type decision_template_type as enum ('story','post','reel','date','binary','google_drive');
create type decision_status as enum ('open','closed');
create type decision_vote_value as enum ('approve','reject','abstain');

create table public.app_users (email text primary key, name text, role user_role default 'member',
  is_active boolean default true, created_at timestamptz default now(), updated_at timestamptz default now(), color text);
create table public.app_user_identities (auth_uid uuid primary key references auth.users(id) on delete cascade,
  email text unique not null references public.app_users(email) on delete cascade,
  last_login_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());
create table public.decisions (id uuid primary key default gen_random_uuid(), title text not null, description text,
  template_type decision_template_type not null, status decision_status not null default 'open',
  created_by uuid references auth.users(id), deadline timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.decision_votes (id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.decisions(id) on delete cascade, version_id uuid,
  user_id uuid not null references auth.users(id) on delete cascade, vote decision_vote_value not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(decision_id, user_id));
create table public.decision_comments (id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.decisions(id) on delete cascade, version_id uuid,
  user_id uuid not null references auth.users(id) on delete cascade, content text not null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.integration_tokens (service text primary key, access_token text, refresh_token text,
  expires_at bigint, updated_at timestamptz not null default now());

grant all on all tables in schema public to anon, authenticated, service_role;
alter table public.app_users enable row level security;
alter table public.app_user_identities enable row level security;
alter table public.decisions enable row level security;
alter table public.decision_votes enable row level security;
alter table public.decision_comments enable row level security;
alter table public.integration_tokens enable row level security;

create function public.get_user_email() returns text language sql security definer set search_path to 'public' set row_security = off
as $$ select email from public.app_user_identities where auth_uid = auth.uid(); $$;
create function public.is_active_user() returns boolean language sql security definer set search_path to 'public' set row_security = off
as $$ select exists (select 1 from public.app_users where email = public.get_user_email() and is_active = true); $$;
create function public.is_admin_user() returns boolean language sql security definer set search_path to 'public' set row_security = off
as $$ select exists (select 1 from public.app_users where email = public.get_user_email() and is_active = true and role = 'admin'); $$;
create function public.update_updated_at_column() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;
create trigger update_app_users_updated_at before update on public.app_users for each row execute function update_updated_at_column();
create trigger update_app_user_identities_updated_at before update on public.app_user_identities for each row execute function update_updated_at_column();

-- Trigger prod sur auth.users (relevé le 4 déc. 2026) : upsert de l'identité
-- à chaque création et à chaque mise à jour du compte (donc à chaque connexion).
create function public.handle_new_auth_user() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.app_user_identities (auth_uid, email) values (new.id, new.email)
  on conflict (auth_uid) do update set email = excluded.email, updated_at = now();
  return new;
end $$;
create trigger on_auth_user_created after insert or update on auth.users for each row execute function handle_new_auth_user();

-- Règles prod actuelles
create policy app_user_identities_upsert_own on app_user_identities for insert to authenticated with check (auth_uid = auth.uid());
create policy "Users can insert their own identity" on app_user_identities for insert with check (auth_uid = auth.uid());
create policy "Users can upsert own identity" on app_user_identities for insert with check (auth_uid = auth.uid());
create policy "Users can read own identity" on app_user_identities for select using (auth_uid = auth.uid());
create policy app_user_identities_select_own on app_user_identities for select to authenticated using (auth_uid = auth.uid());
create policy "Users can view their own identity" on app_user_identities for select using (auth_uid = auth.uid());
create policy "Users can update their own identity" on app_user_identities for update using (auth_uid = auth.uid());
create policy "Users can update own identity" on app_user_identities for update using (auth_uid = auth.uid());
create policy app_user_identities_update_own on app_user_identities for update to authenticated using (auth_uid = auth.uid()) with check (auth_uid = auth.uid());
create policy "Admins can manage all users" on app_users for all using (is_admin_user());
create policy app_users_select_self on app_users for select to authenticated using (exists (select 1 from app_user_identities i where i.auth_uid = auth.uid() and i.email = app_users.email));
create policy "Admins can read all users" on app_users for select to authenticated using (is_admin_user());
create policy "Users can read own profile" on app_users for select using (email = (select email from app_user_identities where auth_uid = auth.uid()));
create policy "Users can read own record by email" on app_users for select using (email = get_user_email());
create policy "Users can view all active users" on app_users for select using (is_active_user());
create policy "Admins can update users" on app_users for update to authenticated using (is_admin_user()) with check (is_admin_user());
create policy "Users can update their own profile" on app_users for update using (email = get_user_email());
create policy "Active users can read decisions" on decisions for select using (is_active_user());
create policy "Active users can delete decision_comments" on decision_comments for delete using (is_active_user());
create policy "Active users can insert decision_comments" on decision_comments for insert with check (is_active_user());
create policy "Active users can read decision_comments" on decision_comments for select using (is_active_user());
create policy "Active users can update decision_comments" on decision_comments for update using (is_active_user());
create policy "Active users can delete decision_votes" on decision_votes for delete using (is_active_user());
create policy "Active users can insert decision_votes" on decision_votes for insert with check (is_active_user());
create policy "Active users can read decision_votes" on decision_votes for select using (is_active_user());
create policy "Active users can update decision_votes" on decision_votes for update using (is_active_user());
create policy "Service role can manage integration tokens" on integration_tokens for all using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

-- Mini pgTAP (plan, ok, is, throws_ok, lives_ok, finish)
create function extensions.plan(n int) returns text language plpgsql as $$
begin perform set_config('tap.n', '0', false); perform set_config('tap.fail', '0', false); return '1..' || n; end $$;
create function extensions._tap(okv boolean, descr text, extra text default '') returns text language plpgsql as $$
declare n int := current_setting('tap.n')::int + 1;
begin
  perform set_config('tap.n', n::text, false);
  if not coalesce(okv, false) then perform set_config('tap.fail', (current_setting('tap.fail')::int + 1)::text, false); end if;
  return case when coalesce(okv,false) then 'ok ' else 'not ok ' end || n || ' - ' || descr || extra;
end $$;
create function extensions.is(a anyelement, b anyelement, descr text) returns text language sql as $$
  select extensions._tap(a is not distinct from b, descr, case when a is distinct from b then ' (obtenu: ' || coalesce(a::text,'NULL') || ', attendu: ' || coalesce(b::text,'NULL') || ')' else '' end) $$;
create function extensions.throws_ok(q text, code char(5), msg text, descr text) returns text language plpgsql as $$
begin
  execute q;
  return extensions._tap(false, descr, ' (aucune erreur levée)');
exception when others then
  return extensions._tap(sqlstate = code, descr, case when sqlstate <> code then ' (erreur ' || sqlstate || ': ' || sqlerrm || ')' else '' end);
end $$;
create function extensions.lives_ok(q text, descr text) returns text language plpgsql as $$
begin
  execute q;
  return extensions._tap(true, descr);
exception when others then
  return extensions._tap(false, descr, ' (erreur ' || sqlstate || ': ' || sqlerrm || ')');
end $$;
create function extensions.finish() returns text language sql as $$
  select 'FIN: ' || current_setting('tap.n') || ' tests, ' || current_setting('tap.fail') || ' échec(s)' $$;
grant execute on all functions in schema extensions to anon, authenticated;

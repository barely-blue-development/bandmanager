-- BAR-6 : correction des failles RLS critiques (audit BAR-5, points 2, 3 et 5)
--
-- 2. app_users           : un membre ne peut plus modifier son propre rôle,
--                          son statut actif ni son e-mail.
-- 3. app_user_identities : l'e-mail d'identité est toujours recopié depuis
--                          auth.users (plus d'usurpation possible), aucune
--                          identité pour un e-mail non confirmé, garde-fou
--                          contre une usurpation antérieure, et les règles en
--                          double sont regroupées.
-- 5. decision_votes / decision_comments : chacun ne crée, ne modifie et ne
--                          supprime que ses propres votes et commentaires.
--
-- Bonus défensif : integration_tokens (jetons Gmail) n'est plus accessible
-- aux rôles anon/authenticated, même au niveau des droits SQL (seule la
-- clé service-role des fonctions edge en a besoin).
--
-- Retour arrière : voir supabase/rollback/20261204190918_bar6_securite_rls_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 2. app_users : colonnes sensibles protégées
-- ---------------------------------------------------------------------------

-- SECURITY INVOKER volontaire : current_user vaut alors le rôle PostgREST
-- (anon / authenticated) ; service_role et postgres ne sont pas restreints.
create or replace function public.app_users_protect_sensitive_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin_user() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active
       or new.email is distinct from old.email then
      raise exception 'Seul un administrateur peut modifier le rôle, le statut ou l''e-mail d''un membre'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists app_users_protect_sensitive_columns on public.app_users;
create trigger app_users_protect_sensitive_columns
  before update on public.app_users
  for each row
  execute function public.app_users_protect_sensitive_columns();

-- La règle existante n'avait pas de WITH CHECK et s'appliquait à « public ».
drop policy if exists "Users can update their own profile" on public.app_users;
create policy "Users can update their own profile"
  on public.app_users
  for update
  to authenticated
  using (email = (select public.get_user_email()))
  with check (email = (select public.get_user_email()));

-- ---------------------------------------------------------------------------
-- 3. app_user_identities : e-mail imposé par auth.users
-- ---------------------------------------------------------------------------

-- SECURITY DEFINER pour pouvoir lire auth.users. S'applique à tous les rôles :
-- l'e-mail d'une identité doit toujours être celui du compte Supabase Auth.
create or replace function public.app_user_identities_enforce_auth_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
  v_confirmed timestamptz;
begin
  if tg_op = 'UPDATE' and new.auth_uid is distinct from old.auth_uid then
    raise exception 'auth_uid ne peut pas être modifié' using errcode = '42501';
  end if;

  select u.email, u.email_confirmed_at into v_email, v_confirmed
    from auth.users u where u.id = new.auth_uid;
  if v_email is null then
    raise exception 'Aucun compte auth.users avec e-mail pour cette identité' using errcode = '42501';
  end if;

  -- E-mail non confirmé : pas d'identité, donc aucun droit. Elle sera créée à
  -- la confirmation, par handle_new_auth_user sur l'UPDATE de auth.users.
  if v_confirmed is null then
    return null;
  end if;

  new.email := v_email;
  return new;
end;
$$;

revoke all on function public.app_user_identities_enforce_auth_email() from public, anon, authenticated;

drop trigger if exists app_user_identities_enforce_auth_email on public.app_user_identities;
create trigger app_user_identities_enforce_auth_email
  before insert or update on public.app_user_identities
  for each row
  execute function public.app_user_identities_enforce_auth_email();

-- Garde-fou : le trigger ne corrige que les écritures futures. Si une identité
-- existante diverge déjà de auth.users (usurpation antérieure, compte supprimé
-- ou non confirmé), on interrompt toute la migration pour enquêter d'abord.
do $$
begin
  if exists (
    select 1
    from public.app_user_identities i
    left join auth.users u on u.id = i.auth_uid
    where u.id is null
       or u.email is distinct from i.email
       or u.email_confirmed_at is null
  ) then
    raise exception 'BAR-6 : identités incohérentes avec auth.users, migration interrompue';
  end if;
end $$;

-- Regroupement des 9 règles en double (créées par des migrations successives).
drop policy if exists "Users can insert their own identity" on public.app_user_identities;
drop policy if exists "Users can upsert own identity" on public.app_user_identities;
drop policy if exists "app_user_identities_upsert_own" on public.app_user_identities;
drop policy if exists "Users can read own identity" on public.app_user_identities;
drop policy if exists "Users can view their own identity" on public.app_user_identities;
drop policy if exists "app_user_identities_select_own" on public.app_user_identities;
drop policy if exists "Users can update their own identity" on public.app_user_identities;
drop policy if exists "Users can update own identity" on public.app_user_identities;
drop policy if exists "app_user_identities_update_own" on public.app_user_identities;

create policy app_user_identities_select_own
  on public.app_user_identities
  for select
  to authenticated
  using (auth_uid = (select auth.uid()));

create policy app_user_identities_insert_own
  on public.app_user_identities
  for insert
  to authenticated
  with check (auth_uid = (select auth.uid()));

create policy app_user_identities_update_own
  on public.app_user_identities
  for update
  to authenticated
  using (auth_uid = (select auth.uid()))
  with check (auth_uid = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 5. Votes et commentaires des décisions : uniquement les siens
-- ---------------------------------------------------------------------------

drop policy if exists "Active users can insert decision_votes" on public.decision_votes;
drop policy if exists "Active users can update decision_votes" on public.decision_votes;
drop policy if exists "Active users can delete decision_votes" on public.decision_votes;

create policy "Members can insert own decision_votes"
  on public.decision_votes
  for insert
  to authenticated
  with check ((select public.is_active_user()) and user_id = (select auth.uid()));

create policy "Members can update own decision_votes"
  on public.decision_votes
  for update
  to authenticated
  using ((select public.is_active_user()) and user_id = (select auth.uid()))
  with check ((select public.is_active_user()) and user_id = (select auth.uid()));

create policy "Members can delete own decision_votes"
  on public.decision_votes
  for delete
  to authenticated
  using ((select public.is_active_user()) and user_id = (select auth.uid()));

drop policy if exists "Active users can insert decision_comments" on public.decision_comments;
drop policy if exists "Active users can update decision_comments" on public.decision_comments;
drop policy if exists "Active users can delete decision_comments" on public.decision_comments;

create policy "Members can insert own decision_comments"
  on public.decision_comments
  for insert
  to authenticated
  with check ((select public.is_active_user()) and user_id = (select auth.uid()));

create policy "Members can update own decision_comments"
  on public.decision_comments
  for update
  to authenticated
  using ((select public.is_active_user()) and user_id = (select auth.uid()))
  with check ((select public.is_active_user()) and user_id = (select auth.uid()));

create policy "Members can delete own decision_comments"
  on public.decision_comments
  for delete
  to authenticated
  using ((select public.is_active_user()) and user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Défense en profondeur : jetons Gmail réservés à service_role
-- ---------------------------------------------------------------------------

revoke all on table public.integration_tokens from anon, authenticated;

commit;

-- BAR-73 (suite BAR-48 / BAR-67 / BAR-68, recette BAR-53 constat 1) :
-- connexion d'un compte qui n'est pas membre.
--
-- Constat 1 : « Database error granting user » sur /login pour un non-membre.
--   handle_new_auth_user() (trigger on_auth_user_created, AFTER INSERT OR UPDATE
--   sur auth.users, créé hors migrations, cf. supabase/tests/harness/
--   bar6_prod_baseline.sql) upserte l'identité à chaque mise à jour du compte,
--   donc à chaque connexion (GoTrue met à jour last_sign_in_at). Pour un
--   non-membre, l'e-mail n'existe pas dans app_users : la FK
--   app_user_identities_email_fkey échoue, la transaction GoTrue est annulée et
--   le client reçoit l'erreur brute.
--   Après : pas de fiche app_users pour cet e-mail -> aucune identité créée, et
--   une identité existante qui ne correspond plus à l'e-mail du compte est
--   supprimée (le compte n'est plus rattaché à un membre, il perd ses droits).
--   La connexion GoTrue aboutit ; l'application affiche alors AccessDeniedPage.
--
-- Constat 2 : activity_log_capture_sign_in() journalise tout le monde, alors
--   que log_sign_out() est réservé aux membres actifs depuis BAR-68.
--   Après : seule la connexion d'un membre ACTIF, avec e-mail confirmé, est
--   journalisée. Le test se fait sur new.email (et non via app_user_identities)
--   parce que, à la première connexion, activity_log_sign_in s'exécute AVANT
--   on_auth_user_created (ordre alphabétique des triggers AFTER) : l'identité
--   n'existe pas encore. Depuis BAR-6, l'e-mail d'une identité est imposé égal à
--   celui de auth.users, les deux critères sont donc équivalents.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261208190000_connexion_non_membre_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Identité : uniquement pour un e-mail présent dans app_users
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is null
     or not exists (select 1 from public.app_users u where u.email = new.email) then
    -- Non-membre : rien à créer, et surtout pas d'erreur (elle ferait échouer
    -- la connexion GoTrue). Une identité restée sur un ancien e-mail est retirée.
    delete from public.app_user_identities i
     where i.auth_uid = new.id
       and i.email is distinct from new.email;
    return new;
  end if;

  insert into public.app_user_identities (auth_uid, email)
  values (new.id, new.email)
  on conflict (auth_uid) do update
    set email = excluded.email, updated_at = pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Journal des connexions : membres actifs uniquement
-- ---------------------------------------------------------------------------
create or replace function public.activity_log_capture_sign_in()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Non-membre, membre désactivé ou e-mail non confirmé : rien à journaliser.
  if new.email is null
     or new.email_confirmed_at is null
     or not exists (
       select 1 from public.app_users u
        where u.email = new.email
          and u.is_active
     ) then
    return null;
  end if;

  -- Le journal ne doit jamais bloquer une connexion (inchangé, cf. BAR-51).
  begin
    insert into public.activity_log (event_type, module, entity_type, entity_id, actor_uid)
    values ('login', 'auth', null, null, new.id);
  exception when others then
    raise warning 'activity_log: connexion non journalisée (%)', sqlstate;
  end;
  return null;
end;
$$;

revoke all on function public.activity_log_capture_sign_in() from public, anon, authenticated;

commit;

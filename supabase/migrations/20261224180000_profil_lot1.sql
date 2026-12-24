-- BAR-842 (Paramètres > Profil, lot 1 ; développement BAR-839 ; maquette BAR-838
-- § 7, points A1 et A5) : colonnes, contraintes et droits du profil, appliqués
-- par la base.
--
-- 1. app_users.instruments text[] NOT NULL DEFAULT '{}' : 10 éléments au plus,
--    chacun de 1 à 30 caractères, non vide après btrim, sans NULL, liste à une
--    dimension (fonction app_users_instruments_valides, appelée par la
--    contrainte CHECK : une sous-requête directe n'y est pas permise).
-- 2. app_users.phone text, facultatif : NULL ou E.164 (^\+[1-9][0-9]{6,14}$).
--    Le front normalise la saisie (« 06 12 34 56 78 » → +33612345678).
-- 3. app_users.name : NOT NULL, non vide après btrim, 40 caractères au plus
--    (A5). Relevé du 24/12/2026 avant d'écrire la contrainte (lecture seule) :
--    aucune fiche ne la viole, ni sur la base de test (22 fiches, 37 caractères
--    au plus) ni en prod (5 fiches, 6 caractères au plus), aucun nom NULL, vide
--    ou bordé d'espaces. NOT NULL : sans lui, « non vide » laissait passer
--    name = NULL (un CHECK est satisfait par NULL), donc un membre pouvait
--    effacer son nom par l'API.
-- 4. Couleur réservée aux administrateurs (arbitrage de l'utilisateur, BAR-834) :
--    color rejoint role, is_active et email dans
--    app_users_protect_sensitive_columns (42501 pour un non-admin). Les
--    politiques RLS de app_users ne changent pas : un membre ne modifie que sa
--    propre fiche (« Users can update their own profile »), un admin toutes.
-- 5. A1, connexion précédente : app_user_identities.previous_login_at, tenue
--    par le déclencheur app_user_identities_track_login (BEFORE INSERT OR
--    UPDATE), jamais par le client :
--      * INSERT : previous_login_at := NULL, quelle que soit la valeur envoyée ;
--      * UPDATE : previous_login_at := old.last_login_at quand last_login_at
--        avance de plus de 30 minutes, sinon old.previous_login_at (la valeur
--        envoyée est toujours écrasée) ;
--      * pour les rôles de l'API (anon, authenticated), un last_login_at envoyé
--        (INSERT non NULL, ou UPDATE qui le change) est remplacé par now() :
--        le client ne peut pas non plus forcer previous_login_at en deux temps
--        (poser last_login_at à une date choisie, puis se reconnecter).
--    Pourquoi 30 minutes : supabase-js (auth-js 2.91) émet SIGNED_IN à
--    l'ouverture de l'app et à chaque retour sur l'onglet (_recoverAndRefresh
--    sur visibilitychange), et AuthContext fait alors l'upsert d'identité, en
--    plus de celui d'« initial-session ». Avec un simple « ancienne valeur à
--    chaque changement », la connexion précédente vaudrait presque toujours
--    « il y a quelques secondes ». Les upserts rapprochés (moins de 30 min)
--    comptent donc pour une même visite : last_login_at suit la dernière
--    activité, previous_login_at reste la fin de la visite d'avant.
--    AuthContext ne change pas. Exposition : previous_login_at est lisible
--    comme last_login_at (sa ligne, et celles des membres actifs pour un membre
--    actif, BAR-109, exposition acceptée en revue sécurité, PR #57).
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261224180000_profil_lot1_rollback.sql

begin;

-- 1 à 3. app_users : instruments, téléphone, nom ---------------------------

create or replace function public.app_users_instruments_valides(p_instruments text[])
  returns boolean
  language sql
  immutable
  parallel safe
  set search_path to ''
as $function$
  select p_instruments is not null
    and coalesce(array_ndims(p_instruments), 1) = 1
    and cardinality(p_instruments) <= 10
    and not exists (
      select 1
        from unnest(p_instruments) as e(valeur)
       where e.valeur is null
          or btrim(e.valeur) = ''
          or char_length(e.valeur) > 30
    );
$function$;

-- Le droit EXECUTE est vérifié quand la contrainte est évaluée : il reste
-- accordé aux rôles qui écrivent dans app_users (authenticated pour l'API,
-- service_role), retiré à public et anon.
revoke execute on function public.app_users_instruments_valides(text[]) from public, anon;
grant execute on function public.app_users_instruments_valides(text[]) to authenticated, service_role;

alter table public.app_users
  add column instruments text[] not null default '{}'::text[],
  add column phone text;

alter table public.app_users
  alter column name set not null;

alter table public.app_users
  add constraint app_users_instruments_check
    check (public.app_users_instruments_valides(instruments)),
  add constraint app_users_phone_check
    check (phone is null or phone ~ '^\+[1-9][0-9]{6,14}$'),
  add constraint app_users_name_check
    check (btrim(name) <> '' and char_length(name) <= 40);

-- 4. Couleur réservée aux administrateurs ----------------------------------

create or replace function public.app_users_protect_sensitive_columns()
  returns trigger
  language plpgsql
  set search_path to ''
as $function$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin_user() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active
       or new.email is distinct from old.email
       or new.color is distinct from old.color then
      raise exception 'Seul un administrateur peut modifier le rôle, le statut, la couleur ou l''e-mail d''un membre'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;

-- 5. Connexion précédente (A1) ---------------------------------------------

alter table public.app_user_identities
  add column previous_login_at timestamp with time zone;

create or replace function public.app_user_identities_track_login()
  returns trigger
  language plpgsql
  set search_path to ''
as $function$
begin
  -- Rôles de l'API : l'heure de connexion est celle du serveur.
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      if new.last_login_at is not null then
        new.last_login_at := now();
      end if;
    elsif new.last_login_at is distinct from old.last_login_at then
      new.last_login_at := now();
    end if;
  end if;

  -- previous_login_at n'est jamais celle envoyée.
  if tg_op = 'INSERT' then
    new.previous_login_at := null;
  elsif old.last_login_at is not null
        and new.last_login_at is not null
        and new.last_login_at > old.last_login_at + interval '30 minutes' then
    new.previous_login_at := old.last_login_at;
  else
    new.previous_login_at := old.previous_login_at;
  end if;

  return new;
end;
$function$;

-- Fonction de déclencheur : non appelable directement ; EXECUTE retiré par
-- hygiène (il n'est pas vérifié quand le déclencheur se déclenche).
revoke execute on function public.app_user_identities_track_login() from public, anon, authenticated;

-- Nom choisi pour l'ordre alphabétique des déclencheurs BEFORE : après
-- app_user_identities_enforce_auth_email (qui peut écarter la ligne), avant
-- update_app_user_identities_updated_at.
drop trigger if exists app_user_identities_track_login on public.app_user_identities;
create trigger app_user_identities_track_login
  before insert or update on public.app_user_identities
  for each row
  execute function public.app_user_identities_track_login();

commit;

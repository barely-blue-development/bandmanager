-- BAR-921 (suite de BAR-894 ; recommandation de Charles sur BAR-913,
-- minimisation des données) : une fiche app_users inactive n'a jamais de
-- téléphone, quel que soit le chemin d'écriture.
--
-- Constat après 20261224203000 (BAR-894) : le déclencheur
-- app_users_clear_phone_on_deactivation ne réagit qu'au changement de
-- is_active. Un admin actif pouvait encore saisir un numéro sur une fiche déjà
-- inactive, ou créer une fiche inactive avec un numéro. Pas une faille (acteur
-- de confiance), mais l'invariant n'était pas tenu.
--
-- « Inactive » = is_active n'est pas « vrai » (false ou null), comme
-- is_active_user() et le déclencheur de BAR-894.
--
-- Version (anciennement 20261225030000, SQL inchangé) : après le multi-groupe
-- (20261230120000 à 20261230160000, BAR-1168) et après les versions déjà
-- appliquées sur la base de test (20261230180000, 20261230200000). L'invariant
-- vaut pour tous les groupes : le passage du point 1 et la contrainte du point 3
-- portent sur toute la table.
--
-- 1. Une fois : téléphone effacé sur les fiches inactives qui en portent un.
--    Relevé du 25/12/2026 (lecture seule) : 0 fiche concernée, ni sur la base
--    de test (22 fiches, 3 inactives) ni en prod (5 fiches, aucune inactive).
--    Relevé du 30/12/2026 sur la base de test (lecture seule) : 0 fiche
--    concernée (24 fiches, 3 inactives, 2 groupes).
--    À relever de nouveau avant le db push. Sans ce passage, la contrainte du
--    point 3 ne pourrait pas être posée.
--
-- 2. Déclencheur redéfini : app_users_clear_phone_on_deactivation devient
--    BEFORE INSERT OR UPDATE OF is_active, phone, quand la nouvelle ligne est
--    inactive et porte un numéro. new.phone passe à NULL. Il couvre donc :
--      * la désactivation (comportement de BAR-894 inchangé, y compris quand
--        la même requête envoie un numéro) ;
--      * la saisie d'un numéro sur une fiche déjà inactive, par un admin ou
--        hors app (service-role) : la requête réussit, le numéro n'est pas
--        enregistré ;
--      * la création d'une fiche inactive avec un numéro (INSERT, upsert,
--        COPY).
--    Une fiche active n'est pas touchée, et la réactivation ne recrée rien.
--    Une requête qui ne nomme ni is_active ni phone ne le déclenche pas : la
--    ligne existante respecte déjà l'invariant (contrainte du point 3), et
--    aucun autre déclencheur BEFORE de app_users ne modifie ces colonnes.
--    Noms conservés : la fonction public.clear_phone_on_deactivation() de
--    BAR-894 n'est pas modifiée (corps « new.phone := null », security
--    invoker, search_path vide, EXECUTE retiré à public, anon et
--    authenticated), seul le déclencheur change de portée. Un commentaire
--    posé sur le déclencheur (comment on trigger) donne sa portée réelle dans
--    le schéma (\d app_users, Studio), pas seulement dans ce fichier.
--    Ordre des déclencheurs BEFORE UPDATE (alphabétique), inchangé : celui-ci,
--    puis app_users_protect_sensitive_columns, update_app_users_updated_at et
--    zz_activity_log_capture_mod, qui voit la valeur finale. Si le numéro
--    saisi est effacé et que rien d'autre ne change, le journal n'enregistre
--    rien (rien de significatif n'a changé) ; il ne garde jamais de valeurs.
--
-- 3. Contrainte app_users_phone_inactive_check : CHECK (is_active is true or
--    phone is null). Le déclencheur la satisfait toujours avant qu'elle soit
--    évaluée ; elle tient l'invariant même quand les déclencheurs ne
--    s'exécutent pas (session_replication_role = replica, ALTER TABLE …
--    DISABLE TRIGGER) : l'écriture est alors refusée (23514) au lieu
--    d'enregistrer le numéro.
--
-- Dépendances : le déclencheur (liste de colonnes et WHEN) et la contrainte
-- portent sur la colonne phone (BAR-842). Les retours arrière s'appliquent dans
-- l'ordre inverse : celui-ci avant ceux du multi-groupe (20261230120000), de
-- 20261224203000 et de 20261224180000.
--
-- Ne modifie aucune migration existante, aucune colonne, aucune politique ni
-- aucune fonction.
-- Retour arrière : supabase/rollback/20261230220000_fiche_inactive_sans_telephone_rollback.sql
-- (les numéros effacés ne sont pas restaurés).

begin;

-- 1. Fiches inactives qui portent un numéro ---------------------------------

update public.app_users
   set phone = null
 where is_active is not true
   and phone is not null;

-- 2. Déclencheur : toute écriture d'une fiche inactive ---------------------

drop trigger if exists app_users_clear_phone_on_deactivation on public.app_users;
create trigger app_users_clear_phone_on_deactivation
  before insert or update of is_active, phone on public.app_users
  for each row
  when (new.is_active is not true and new.phone is not null)
  execute function public.clear_phone_on_deactivation();

comment on trigger app_users_clear_phone_on_deactivation on public.app_users is
  'BAR-921 : efface le téléphone de toute fiche inactive (is_active false ou null), à la création comme à toute mise à jour de is_active ou de phone, pas seulement à la désactivation (nom hérité de BAR-894).';

-- 3. Contrainte : l'invariant dans le schéma -------------------------------

alter table public.app_users
  add constraint app_users_phone_inactive_check
    check (is_active is true or phone is null);

commit;

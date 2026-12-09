-- BAR-78 (constat de revue BAR-73) : contact_roles lisible par les seuls membres actifs.
--
-- Avant : contact_roles_select autorisait tout compte authentifié
--   (auth.role() = 'authenticated'). Depuis BAR-73, un compte Google non membre
--   obtient une session authentifiée et pouvait donc lire la table (6 libellés,
--   aucune donnée personnelle : impact très faible).
-- Après : lecture réservée aux membres actifs (public.is_active_user(), comme les
--   autres tables métier). Les politiques d'écriture (admin) ne changent pas.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261208210000_contact_roles_select_membres_rollback.sql

begin;

drop policy if exists contact_roles_select on public.contact_roles;

create policy contact_roles_select on public.contact_roles
  as permissive for select to authenticated
  using (public.is_active_user());

commit;

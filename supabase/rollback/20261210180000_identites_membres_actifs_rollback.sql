-- Retour arrière de 20261210180000_identites_membres_actifs.sql (BAR-109).
-- Restaure app_user_identities_select_own telle que définie par la baseline
-- 20261204190919_baseline_prod.sql et supprime identite_visible_par_membre().
-- Attention : un membre non admin ne pourra plus identifier les autres votants
-- (BAR-108 se dégrade : statut par avatar limité à soi-même).

begin;

drop policy if exists app_user_identities_select on public.app_user_identities;
drop policy if exists app_user_identities_select_own on public.app_user_identities;

create policy app_user_identities_select_own on public.app_user_identities
  as permissive for select to authenticated
  using ((auth_uid = ( select auth.uid() as uid)));

drop function if exists public.identite_visible_par_membre(text);

commit;

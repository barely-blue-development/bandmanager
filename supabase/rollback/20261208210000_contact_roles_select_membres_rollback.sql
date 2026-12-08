-- Retour arrière de 20261208210000_contact_roles_select_membres.sql (BAR-78).
-- Restaure contact_roles_select telle que définie par la baseline
-- 20261204190919_baseline_prod.sql.
-- Attention : ce retour arrière rouvre la lecture de contact_roles à tout compte
-- authentifié, membre ou non.

begin;

drop policy if exists contact_roles_select on public.contact_roles;

create policy contact_roles_select on public.contact_roles
  as permissive for select to public
  using ((auth.role() = 'authenticated'::text));

commit;

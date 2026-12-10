-- BAR-124, suite de la revue sécurité (BAR-33) : decision_version_verrouillee
-- ne répond qu'aux membres actifs.
--
-- La fonction est security definer et exécutable par authenticated (le trigger
-- decision_versions_garde_verrou l'appelle sous le rôle de l'appelant). Sans
-- garde, un compte authentifié qui n'est pas membre actif obtenait un booléen
-- sur une version qu'il ne peut pas lire. Désormais elle renvoie false pour lui.
-- Le trigger ne l'appelle que pour des lignes déjà admises par la RLS, donc
-- pour des membres actifs : son comportement ne change pas.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261210140000_decision_version_verrouillee_membres_rollback.sql

begin;

create or replace function public.decision_version_verrouillee(p_version_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.is_active_user())
     and (
           exists (select 1 from public.decision_votes vo where vo.version_id = p_version_id)
        or exists (
             select 1
               from public.decision_versions v
               join public.decisions d on d.id = v.decision_id
              where v.id = p_version_id
                and d.status = 'closed'
           )
         );
$$;

revoke all on function public.decision_version_verrouillee(uuid) from public, anon;
grant execute on function public.decision_version_verrouillee(uuid) to authenticated;

commit;

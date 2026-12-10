-- Retour arrière de 20261210140000_decision_version_verrouillee_membres.sql (BAR-124).
-- Remet decision_version_verrouillee sans la garde « membre actif », telle que
-- 20261210100000_decisions_versions_votes_durcissement.sql l'a créée.

begin;

create or replace function public.decision_version_verrouillee(p_version_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.decision_votes vo where vo.version_id = p_version_id)
      or exists (
           select 1
             from public.decision_versions v
             join public.decisions d on d.id = v.decision_id
            where v.id = p_version_id
              and d.status = 'closed'
         );
$$;

revoke all on function public.decision_version_verrouillee(uuid) from public, anon;
grant execute on function public.decision_version_verrouillee(uuid) to authenticated;

commit;

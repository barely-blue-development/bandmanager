-- Retour arrière de 20261210100000_decisions_versions_votes_durcissement.sql (BAR-124).
-- Retire le verrouillage des versions votées ou closes et remet la clé
-- étrangère simple decision_votes.version_id -> decision_versions.id.
-- Attention : ce retour arrière rouvre la modification et la suppression d'une
-- version déjà votée, et le rattachement d'un vote à une version d'une autre
-- décision.
-- Les votes détachés par la migration (version_id remis à null) ne sont pas
-- rattachés de nouveau : leur version appartenait à une autre décision.

begin;

drop trigger if exists decision_versions_garde_verrou on public.decision_versions;
drop function if exists public.decision_versions_garde_verrou();
drop function if exists public.decision_version_verrouillee(uuid);

alter table public.decision_votes
  drop constraint if exists decision_votes_version_id_decision_id_fkey;
drop index if exists public.decision_votes_version_id_decision_id_idx;

alter table public.decision_votes
  add constraint decision_votes_version_id_fkey
  foreign key (version_id) references public.decision_versions (id) on delete set null;

alter table public.decision_versions
  drop constraint if exists decision_versions_id_decision_id_key;

commit;

-- Retour arrière de 20261209143000_decisions_droits_base.sql (BAR-107).
-- Restaure les politiques de decisions / decision_versions telles que définies
-- par la baseline 20261204190919_baseline_prod.sql (l. 836-847) et retire
-- triggers, RPC et contrainte d'unicité.
-- Attention : ce retour arrière rouvre la modification et la suppression de
-- toute décision à tout membre actif, et le vote sur une décision close.
-- L'application doit revenir en même temps à la version qui n'appelle pas
-- create_decision / add_decision_version.
-- La renumérotation des doublons de version_number n'est pas annulée (elle ne
-- concerne que des numéros en double, sans perte de données).

begin;

drop function if exists public.create_decision(text, public.decision_template_type, text, timestamptz, jsonb);
drop function if exists public.add_decision_version(uuid, jsonb);

drop trigger if exists decision_votes_ouverts on public.decision_votes;
drop function if exists public.decision_votes_ouverts();

drop trigger if exists decision_versions_garde_immuables on public.decision_versions;
drop function if exists public.decision_versions_garde_immuables();
drop trigger if exists decision_versions_numerote on public.decision_versions;
drop function if exists public.decision_versions_numerote();

drop trigger if exists decisions_garde_created_by on public.decisions;
drop function if exists public.decisions_garde_created_by();

alter table public.decision_versions
  drop constraint if exists decision_versions_decision_id_version_number_key;

drop policy if exists "Members can read decision_versions" on public.decision_versions;
drop policy if exists "Creator or admin can insert decision_versions" on public.decision_versions;
drop policy if exists "Creator or admin can update decision_versions" on public.decision_versions;
drop policy if exists "Creator or admin can delete decision_versions" on public.decision_versions;

create policy "Active users can delete decision_versions" on public.decision_versions as permissive for delete to public using (is_active_user());
create policy "Active users can insert decision_versions" on public.decision_versions as permissive for insert to public with check (is_active_user());
create policy "Active users can read decision_versions" on public.decision_versions as permissive for select to public using (is_active_user());
create policy "Active users can update decision_versions" on public.decision_versions as permissive for update to public using (is_active_user());

drop policy if exists "Members can read decisions" on public.decisions;
drop policy if exists "Members can insert own decisions" on public.decisions;
drop policy if exists "Creator or admin can update decisions" on public.decisions;
drop policy if exists "Creator or admin can delete decisions" on public.decisions;

create policy "Active users can delete decisions" on public.decisions as permissive for delete to public using (is_active_user());
create policy "Active users can insert decisions" on public.decisions as permissive for insert to public with check (is_active_user());
create policy "Active users can read decisions" on public.decisions as permissive for select to public using (is_active_user());
create policy "Active users can update decisions" on public.decisions as permissive for update to public using (is_active_user());

commit;

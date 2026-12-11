-- Retour arrière de 20261211120000_decisions_moteur_vote.sql (BAR-140, lot 2).
-- Revient au modèle du lot 0 : un vote par membre et par décision, statut
-- modifiable par le créateur ou un admin (réouverture possible), plus de
-- résultat figé ni de clôture automatique.
--
-- ⚠️ Pertes assumées :
--   - decision_results est supprimée (les résultats figés disparaissent ; les
--     décisions closes restent closes) ;
--   - l'historique des votes des anciennes versions est supprimé : pour chaque
--     membre et décision, seul le vote de la version la plus récente est gardé ;
--   - subject / vote_system / privacy / auto_close_when_all_voted /
--     client_request_id sont supprimés ; une décision créée sans template_type
--     reçoit celui de son sujet (options -> binary, social_post -> post).
-- Les versions 1 créées par la reprise sont conservées (sans effet).
-- Avant : désactiver la tâche pg_cron (supabase/ops/decisions_cloture_auto_cron_rollback.sql).

begin;

-- 1. Clôture automatique, gardes, RPC et vue
drop trigger if exists decision_votes_cloture_auto on public.decision_votes;
drop function if exists public.decision_votes_cloture_auto();
drop trigger if exists decisions_garde_moteur on public.decisions;
drop function if exists public.decisions_garde_moteur();
drop trigger if exists decision_versions_garde_ouverte on public.decision_versions;
drop function if exists public.decision_versions_garde_ouverte();
drop view if exists public.decision_current_votes;
drop function if exists public.close_decision(uuid);
drop function if exists public.cast_decision_vote(uuid, public.decision_vote_value, uuid, jsonb);
drop function if exists public.retract_decision_vote(uuid, uuid);
drop function if exists public.decisions_close_due();
drop function if exists public.decision_close_if_all_voted(uuid);
drop function if exists public.decision_freeze_result(uuid, public.decision_close_reason, uuid, timestamptz, boolean);
drop function if exists public.decision_all_voted(uuid);
drop function if exists public.decision_has_votes(uuid);

-- 2. Résultats figés
drop table if exists public.decision_results;
drop function if exists public.decision_results_figes();

-- 3. Votes : un par membre et par décision (le plus récent), version facultative
alter table public.decision_votes disable trigger decision_votes_ouverts;

do $$
declare
  n integer;
begin
  delete from public.decision_votes vo
   using public.decision_versions v
   where v.id = vo.version_id
     and exists (
           select 1
             from public.decision_votes vo2
             join public.decision_versions v2 on v2.id = vo2.version_id
            where vo2.decision_id = vo.decision_id
              and vo2.user_id = vo.user_id
              and v2.version_number > v.version_number
         );
  get diagnostics n = row_count;
  raise notice 'BAR-140 retour arrière : % vote(s) d''anciennes versions supprimé(s)', n;
end;
$$;

alter table public.decision_votes enable trigger decision_votes_ouverts;

alter table public.decision_votes drop constraint decision_votes_version_id_user_id_key;
alter table public.decision_votes
  add constraint decision_votes_decision_id_user_id_key unique (decision_id, user_id);
alter table public.decision_votes drop constraint decision_votes_version_id_decision_id_fkey;
alter table public.decision_votes alter column version_id drop not null;
alter table public.decision_votes
  add constraint decision_votes_version_id_decision_id_fkey
  foreign key (version_id, decision_id)
  references public.decision_versions (id, decision_id)
  on delete set null (version_id);
alter table public.decision_votes drop constraint decision_votes_choice_object;
alter table public.decision_votes drop column choice;
drop index if exists public.decision_votes_decision_id_user_id_idx;
comment on column public.decision_votes.version_id is null;

-- Fonction de vote du lot 0 (20261209143000), sans le verrou ni la version.
create or replace function public.decision_votes_ouverts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_decision_id uuid;
  v_status public.decision_status;
  v_deadline timestamptz;
begin
  if tg_op = 'UPDATE'
     and old.version_id is not null
     and new.version_id is null
     and (new.decision_id, new.user_id, new.vote)
         is not distinct from (old.decision_id, old.user_id, old.vote)
     and not exists (select 1 from public.decision_versions v where v.id = old.version_id) then
    -- Seul version_id est remis à null et la version n'existe plus : cascade
    -- ON DELETE SET NULL d'une version supprimée. Ce n'est pas un vote.
    return new;
  end if;

  v_decision_id := case when tg_op = 'DELETE' then old.decision_id else new.decision_id end;

  select d.status, d.deadline
    into v_status, v_deadline
    from public.decisions d
   where d.id = v_decision_id;

  if not found then
    -- Décision invisible ou inexistante : cascade de sa suppression, ou appel
    -- que la RLS / la clé étrangère refuseront d'elles-mêmes.
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if v_status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001',
            hint = 'La décision est close : les votes sont fermés.';
  end if;

  if v_deadline is not null and pg_catalog.now() > v_deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001',
            hint = 'L''échéance de la décision est passée : les votes sont fermés.';
  end if;

  if tg_op = 'UPDATE' and new.decision_id is distinct from old.decision_id then
    -- Un vote ne change pas de décision : l'ancienne doit aussi être ouverte.
    raise exception 'decision_vote_immutable'
      using errcode = '42501',
            hint = 'Un vote ne peut pas être déplacé vers une autre décision.';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- 4. decisions : réglages retirés, template_type de nouveau obligatoire
update public.decisions
   set template_type = case subject::text
                         when 'question' then 'binary'
                         when 'date' then 'date'
                         when 'options' then 'binary'
                         when 'social_post' then 'post'
                         when 'document' then 'google_drive'
                       end::public.decision_template_type
 where template_type is null;

alter table public.decisions drop constraint decisions_template_subject_check;
alter table public.decisions drop constraint decisions_privacy_lot5;
drop index if exists public.decisions_created_by_client_request_id_key;
alter table public.decisions alter column template_type set not null;
alter table public.decisions
  drop column subject,
  drop column vote_system,
  drop column privacy,
  drop column auto_close_when_all_voted,
  drop column client_request_id;

-- 5. create_decision du lot 0
drop function if exists public.create_decision(
  text, public.decision_template_type, text, timestamptz, jsonb,
  public.decision_subject, public.decision_vote_system, public.decision_privacy, boolean, uuid
);
create or replace function public.create_decision(
  p_title text,
  p_template_type public.decision_template_type,
  p_description text default null,
  p_deadline timestamptz default null,
  p_versions jsonb default '[]'::jsonb
)
returns public.decisions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d public.decisions;
  v jsonb;
begin
  if nullif(btrim(p_title), '') is null then
    raise exception 'decision_title_required'
      using errcode = '22023', hint = 'Le titre de la décision est obligatoire.';
  end if;
  if jsonb_typeof(p_versions) is distinct from 'array'
     or jsonb_array_length(p_versions) = 0 then
    raise exception 'decision_requires_version'
      using errcode = '22023', hint = 'Une décision doit avoir au moins une version.';
  end if;

  insert into public.decisions (title, description, template_type, status, created_by, deadline)
  values (btrim(p_title), nullif(btrim(p_description), ''), p_template_type, 'open',
          auth.uid(), p_deadline)
  returning * into d;

  for v in select e.value from jsonb_array_elements(p_versions) with ordinality e
            order by e.ordinality loop
    perform public.add_decision_version(d.id, v);
  end loop;

  return d;
end;
$$;

revoke all on function public.create_decision(text, public.decision_template_type, text, timestamptz, jsonb) from public, anon;
grant execute on function public.create_decision(text, public.decision_template_type, text, timestamptz, jsonb) to authenticated;

-- 6. Fonctions utilitaires et types
drop function if exists public.decision_latest_version_id(uuid);
drop function if exists public.decision_lock(uuid);
drop function if exists public.decision_subject_from_template(public.decision_template_type);
drop type if exists public.decision_verdict;
drop type if exists public.decision_close_reason;
drop type if exists public.decision_privacy;
drop type if exists public.decision_vote_system;
drop type if exists public.decision_subject;

commit;

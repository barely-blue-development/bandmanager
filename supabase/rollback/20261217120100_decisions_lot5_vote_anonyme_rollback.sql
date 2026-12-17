-- Retour arrière de 20261217120100_decisions_lot5_vote_anonyme.sql (BAR-410).
-- Revient au moteur du lot 4 (état après 20261212200200).
--
-- Préalable : aucune décision anonyme ne doit exister. Sinon ce script s'arrête
-- sans rien changer : une décision anonyme ne redevient jamais nominative, et la
-- supprimer ferait perdre ses participations et son résultat. La traiter d'abord
-- (clôture ou suppression), avec le feu vert de Tom.
-- Pertes : aucune si le préalable est respecté. Les lignes du journal
-- d'activité « decision_participations » restent (historique).
-- La valeur withheld reste dans decision_verdict (voir
-- 20261217120000_decisions_lot5_types_rollback.sql).
-- Puis : delete from supabase_migrations.schema_migrations where version = '20261217120100';

begin;

do $$
declare
  n integer;
begin
  select count(*) into n from public.decisions where privacy::text = 'anonymous';
  if n > 0 then
    raise exception 'BAR-410 retour arrière : % décision(s) anonyme(s) : arrêt, rien n''est modifié', n;
  end if;
  select count(*) into n from public.decision_results
   where privacy::text = 'anonymous' or verdict::text = 'withheld';
  if n > 0 then
    raise exception 'BAR-410 retour arrière : % résultat(s) anonyme(s) : arrêt, rien n''est modifié', n;
  end if;
end;
$$;

-- 1. Objets ajoutés par le lot 5
drop trigger if exists decisions_anonymous_open on public.decisions;
drop trigger if exists decision_versions_garde_anonyme on public.decision_versions;
drop trigger if exists decision_options_garde_anonyme on public.decision_options;
drop function if exists public.decision_anonyme_tour_unique();
drop trigger if exists decision_results_confidentialite on public.decision_results;
drop function if exists public.decision_results_confidentialite();
drop function if exists public.cast_anonymous_ballot(uuid, uuid, jsonb);

-- 2. Fonctions du lot 4 (corps identiques à leur dernière migration)

-- decision_freeze_result : 20261212200100_decisions_lot4_publication.sql
create or replace function public.decision_freeze_result(
  p_decision_id uuid,
  p_reason public.decision_close_reason,
  p_closed_by uuid default null,
  p_closed_at timestamptz default null,
  p_migrated boolean default false
)
returns public.decision_results
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.decisions;
  r public.decision_results;
  v_version public.decision_versions;
  v_approve integer := 0;
  v_reject integer := 0;
  v_abstain integer := 0;
  v_voters integer := 0;
  v_non_voters integer := 0;
  v_verdict public.decision_verdict;
  v_tally jsonb;
begin
  perform public.decision_lock(p_decision_id);

  select * into r from public.decision_results where decision_id = p_decision_id;
  if found then
    return r;
  end if;

  select * into d from public.decisions where id = p_decision_id for update;
  if not found then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette décision n''existe plus.';
  end if;

  if d.vote_system = 'element_review' then
    return public.decision_freeze_publication(p_decision_id, 'withdrawn', p_reason, p_closed_by, p_closed_at, p_migrated);
  end if;

  select * into v_version
    from public.decision_versions v
   where v.decision_id = p_decision_id and not v.is_draft
   order by v.version_number desc
   limit 1;

  if v_version.id is not null then
    select count(*) filter (where vo.vote = 'approve'),
           count(*) filter (where vo.vote = 'reject'),
           count(*) filter (where vo.vote = 'abstain'),
           count(distinct coalesce(vo.voter_email, vo.user_id::text))
      into v_approve, v_reject, v_abstain, v_voters
      from public.decision_votes vo
     where vo.version_id = v_version.id;
  end if;

  if d.vote_system <> 'approve_reject' then
    select count(distinct coalesce(vo.voter_email, vo.user_id::text))::integer into v_voters
      from public.decision_votes vo
     where vo.version_id = v_version.id and public.decision_ballot_nonempty(vo.choice);
  end if;

  if d.vote_system = 'approve_reject' then
    -- Lot 2 : adopté si Pour > Contre ; égalité (dont 0 - 0) = rejet.
    v_verdict := case when v_approve > v_reject then 'adopted' else 'rejected' end;
    v_tally := jsonb_build_object('approve', v_approve, 'reject', v_reject, 'abstain', v_abstain);
  else
    select c.verdict, c.tally into v_verdict, v_tally
      from public.decision_compute_result(v_version.id, d.vote_system, d.allow_multiple) c;
  end if;

  select count(*)::integer into v_non_voters
    from public.app_users u
   where u.is_active
     and not exists (
           select 1
             from public.decision_votes vo
            where vo.voter_email = u.email
              and vo.version_id = v_version.id
              and (d.vote_system = 'approve_reject' or public.decision_ballot_nonempty(vo.choice))
         );

  insert into public.decision_results (
    decision_id, version_id, version_number, vote_system, verdict, tally,
    voters_count, active_members_count, non_voters_count, closed_at, close_reason, closed_by, migrated
  ) values (
    d.id,
    v_version.id,
    v_version.version_number,
    d.vote_system,
    v_verdict,
    v_tally,
    v_voters,
    (select count(*)::integer from public.app_users u where u.is_active),
    v_non_voters,
    coalesce(p_closed_at, pg_catalog.now()),
    p_reason,
    case when p_reason = 'manual' then p_closed_by end,
    p_migrated
  )
  returning * into r;

  if d.status <> 'closed' then
    update public.decisions set status = 'closed' where id = d.id;
  end if;

  return r;
end;
$$;

-- decisions_close_due : 20261212200100_decisions_lot4_publication.sql
create or replace function public.decisions_close_due()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec record;
  n integer := 0;
begin
  for rec in
    select d.id, d.deadline
      from public.decisions d
     where d.status = 'open'
       and d.vote_system <> 'element_review'
       and d.deadline is not null
       and d.deadline <= pg_catalog.now()
     order by d.deadline
  loop
    begin
      perform public.decision_freeze_result(rec.id, 'auto_deadline', null, rec.deadline);
      n := n + 1;
    exception when others then
      raise warning 'BAR-140 decisions_close_due : décision % non close (échéance) : %', rec.id, sqlerrm;
    end;
  end loop;

  for rec in
    select d.id
      from public.decisions d
     where d.status = 'open'
       and d.auto_close_when_all_voted
  loop
    begin
      if public.decision_close_if_all_voted(rec.id) then
        n := n + 1;
      end if;
    exception when others then
      raise warning 'BAR-140 decisions_close_due : décision % non close (tous votants) : %', rec.id, sqlerrm;
    end;
  end loop;

  return n;
end;
$$;

-- decisions_garde_moteur : 20261212200100_decisions_lot4_publication.sql
create or replace function public.decisions_garde_moteur()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  api boolean := current_user in ('anon', 'authenticated');
begin
  if tg_op = 'INSERT' then
    if new.subject is null and new.template_type is not null then
      new.subject := public.decision_subject_from_template(new.template_type);
    end if;
    if new.privacy = 'anonymous' then
      raise exception 'decision_privacy_unavailable'
        using errcode = '22023', hint = 'Le vote anonyme n''est pas encore disponible.';
    end if;
    if api then
      if new.vote_system = 'element_review' then
        raise exception 'decision_publication_rpc_required'
          using errcode = '42501',
                hint = 'Une publication s''écrit par save_publication et s''envoie par submit_publication.';
      end if;
      new.status := 'open';
      if new.deadline is not null and new.deadline <= pg_catalog.now() then
        raise exception 'decision_deadline_in_past'
          using errcode = '22023', hint = 'L''échéance doit être dans le futur.';
      end if;
    end if;
    return new;
  end if;

  if old.status = 'closed' and new.status <> 'closed' then
    raise exception 'decision_closed_final'
      using errcode = '42501', hint = 'Une décision close ne peut pas être rouverte : son résultat est figé.';
  end if;

  if new.privacy = 'anonymous' and old.privacy <> 'anonymous' then
    raise exception 'decision_privacy_unavailable'
      using errcode = '22023', hint = 'Le vote anonyme n''est pas encore disponible.';
  end if;

  if not api then
    return new;
  end if;

  if old.status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La décision est close : elle ne peut plus être modifiée.';
  end if;

  if new.status is distinct from old.status then
    raise exception 'decision_status_via_rpc'
      using errcode = '42501', hint = 'La clôture passe par close_decision.';
  end if;

  if new.client_request_id is distinct from old.client_request_id then
    raise exception 'decision_client_request_id_immutable'
      using errcode = '42501', hint = 'La clé de création ne peut pas être modifiée.';
  end if;

  if new.vote_system is distinct from old.vote_system then
    raise exception 'decision_vote_system_locked'
      using errcode = '42501',
            hint = 'Le système de vote est fixé à la création : créez une nouvelle décision pour en changer.';
  end if;

  if (new.subject, new.template_type, new.vote_system, new.privacy, new.auto_close_when_all_voted, new.allow_multiple)
     is distinct from
     (old.subject, old.template_type, old.vote_system, old.privacy, old.auto_close_when_all_voted, old.allow_multiple)
     and public.decision_has_votes(old.id) then
    raise exception 'decision_settings_locked'
      using errcode = '42501',
            hint = 'La décision a reçu des votes : sujet, système, plusieurs réponses, confidentialité et clôture automatique ne changent plus.';
  end if;

  if new.deadline is distinct from old.deadline then
    -- Publication : l'échéance passée se décale (parcours BAR-209, règle 6).
    if old.deadline is not null and pg_catalog.now() >= old.deadline
       and old.vote_system <> 'element_review' then
      raise exception 'decision_deadline_passed'
        using errcode = 'P0001', hint = 'L''échéance est passée : elle ne peut plus être modifiée.';
    end if;
    if new.deadline is not null and new.deadline <= pg_catalog.now() then
      raise exception 'decision_deadline_in_past'
        using errcode = '22023', hint = 'L''échéance doit être dans le futur.';
    end if;
  end if;

  return new;
end;
$$;

-- decision_has_votes : 20261212200100_decisions_lot4_publication.sql
create or replace function public.decision_has_votes(p_decision_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.is_active_user())
     and (exists (select 1 from public.decision_votes vo where vo.decision_id = p_decision_id)
          or exists (select 1 from public.decision_element_votes ev where ev.decision_id = p_decision_id));
$$;

-- decision_version_verrouillee : 20261212200100_decisions_lot4_publication.sql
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
        or exists (select 1 from public.decision_element_votes ev where ev.version_id = p_version_id)
        or exists (
             select 1
               from public.decision_versions v
               join public.decisions d on d.id = v.decision_id
              where v.id = p_version_id
                and d.status = 'closed'
           )
         );
$$;

-- decision_all_voted : 20261212120000_decisions_bulletin_par_membre.sql
create or replace function public.decision_all_voted(p_version_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_version_id is not null
     and exists (select 1 from public.app_users u where u.is_active)
     and not exists (
           select 1
             from public.app_users u
            where u.is_active
              and not exists (
                    select 1
                      from public.decision_votes vo
                      join public.decisions d on d.id = vo.decision_id
                     where vo.voter_email = u.email
                       and vo.version_id = p_version_id
                       and public.decision_ballot_complete(vo.version_id, d.vote_system, vo.vote, vo.choice)
                  )
         );
$$;

-- decision_votes_ouverts : 20261212120000_decisions_bulletin_par_membre.sql
create or replace function public.decision_votes_ouverts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_decision_id uuid := case when tg_op = 'DELETE' then old.decision_id else new.decision_id end;
  v_version_id uuid := case when tg_op = 'DELETE' then old.version_id else new.version_id end;
  v_status public.decision_status;
  v_deadline timestamptz;
  v_system public.decision_vote_system;
  v_multiple boolean;
  v_err text;
begin
  -- BAR-181 : user_id peut changer (bulletin repris par un autre compte de la
  -- même personne) ; ce contrôle est fait par decision_votes_votant.
  if tg_op = 'UPDATE'
     and (new.decision_id, new.version_id)
         is distinct from (old.decision_id, old.version_id) then
    raise exception 'decision_vote_immutable'
      using errcode = '42501',
            hint = 'Un vote ne change ni de décision, ni de version, ni d''auteur.';
  end if;

  if current_user in ('anon', 'authenticated') and not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;

  perform public.decision_lock(v_decision_id);

  select d.status, d.deadline, d.vote_system, d.allow_multiple
    into v_status, v_deadline, v_system, v_multiple
    from public.decisions d
   where d.id = v_decision_id;

  if not found then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE'
     and not exists (select 1 from public.decision_versions v where v.id = old.version_id) then
    return old;
  end if;

  if v_status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La décision est close : les votes sont fermés.';
  end if;

  if v_deadline is not null and pg_catalog.now() >= v_deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001', hint = 'L''échéance de la décision est passée : les votes sont fermés.';
  end if;

  if v_version_id is null then
    raise exception 'decision_version_required'
      using errcode = '22023', hint = 'Un vote porte sur une version précise.';
  end if;

  if not exists (select 1 from public.decision_versions v
                  where v.id = v_version_id and v.decision_id = v_decision_id) then
    raise exception 'decision_version_not_found'
      using errcode = 'P0002', hint = 'Cette version n''appartient pas à la décision.';
  end if;

  if v_version_id is distinct from public.decision_latest_version_id(v_decision_id) then
    raise exception 'decision_version_outdated'
      using errcode = 'P0001',
            hint = 'Une nouvelle version a été publiée : les votes ont été remis à zéro, votez sur la dernière version.';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if v_system = 'approve_reject' then
    if new.choice is not null or new.vote is null then
      raise exception 'decision_choice_invalid'
        using errcode = '22023', hint = 'Ce système de vote n''utilise que Approuver / S''abstenir / Refuser.';
    end if;
    return new;
  end if;

  if new.vote is not null then
    raise exception 'decision_choice_invalid'
      using errcode = '22023', hint = 'Ce système de vote n''utilise pas Approuver / Refuser : envoyez un bulletin (cast_decision_ballot).';
  end if;

  v_err := public.decision_choice_error(v_version_id, v_system, v_multiple, new.choice);
  if v_err is not null then
    raise exception '%', v_err
      using errcode = '22023',
            hint = case v_err
                     when 'decision_choice_required' then 'Le bulletin est vide : pour retirer son vote, utiliser cast_decision_ballot ou retract_decision_vote.'
                     when 'decision_options_missing' then 'Cette version ne propose aucune option.'
                     when 'decision_options_invalid' then 'Les options de cette version ne correspondent pas au système de vote.'
                     when 'decision_choice_unknown_option' then 'Le bulletin vise une option qui n''existe pas dans cette version.'
                     when 'decision_choice_invalid_value' then 'Réponse attendue pour chaque date : yes, maybe ou no.'
                     when 'decision_choice_single_only' then 'Une seule option peut être choisie.'
                     when 'decision_rating_out_of_range' then 'Chaque note est un entier de 1 à 5.'
                     else 'Ce choix ne correspond pas au système de vote de la décision.'
                   end;
  end if;

  return new;
end;
$$;

-- retract_decision_vote : 20261212160000_decisions_votant_par_email.sql
create or replace function public.retract_decision_vote(
  p_decision_id uuid,
  p_version_id uuid default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
  d public.decisions;
begin
  if not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;
  select * into d from public.decisions where id = p_decision_id;
  if not found then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette décision n''existe plus.';
  end if;
  if d.status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La décision est close : les votes sont fermés.';
  end if;
  if d.deadline is not null and pg_catalog.now() >= d.deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001', hint = 'L''échéance de la décision est passée : les votes sont fermés.';
  end if;
  if p_version_id is null then
    raise exception 'decision_version_required'
      using errcode = '22023', hint = 'Un vote porte sur une version précise.';
  end if;
  if not exists (select 1 from public.decision_versions v
                  where v.id = p_version_id and v.decision_id = p_decision_id) then
    raise exception 'decision_version_not_found'
      using errcode = 'P0002', hint = 'Cette version n''appartient pas à la décision.';
  end if;
  if p_version_id is distinct from public.decision_latest_version_id(p_decision_id) then
    raise exception 'decision_version_outdated'
      using errcode = 'P0001',
            hint = 'Une nouvelle version a été publiée : les votes ont été remis à zéro, votez sur la dernière version.';
  end if;

  delete from public.decision_votes
   where decision_id = p_decision_id
     and version_id = p_version_id
     and voter_email = public.get_user_email();
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- 3. Résultats, participations, compteurs, contrainte de confidentialité
alter table public.decision_results drop constraint if exists decision_results_anonymat;
alter table public.decision_results drop column if exists privacy;
drop table if exists public.decision_participations;
drop schema if exists private cascade;
alter table public.decisions drop constraint if exists decisions_anonymous_systems;
alter table public.decisions
  add constraint decisions_privacy_lot5 check (privacy = 'nominative');

commit;

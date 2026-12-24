-- Décisions lot 5 (BAR-410) : vote anonyme.
--
-- Une décision anonyme enregistre qui a participé, jamais ce que chacun a
-- choisi. Le résultat est publié à la clôture seulement, et seulement à partir
-- de 3 participants.
--
-- 1. Schéma private (aucun droit pour public, anon, authenticated, service_role)
--    et compteurs private.decision_anonymous_tallies : un compteur par
--    (décision, position, réponse), créés à zéro quand la décision devient
--    anonyme, supprimés à la clôture.
-- 2. public.decision_participations : une ligne par membre et par décision,
--    lisible par les membres actifs, écrite par cast_anonymous_ballot seule,
--    journalisée.
-- 3. public.cast_anonymous_ballot(p_decision_id, p_version_id, p_ballot) :
--    bulletin entier en un appel, renvoie void.
-- 4. decision_results : colonne privacy, verdict withheld sous 3 participants,
--    contrainte decision_results_anonymat, résultat anonyme écrit après la
--    clôture seulement.
-- 5. Règles de mode : systèmes autorisés (Pour/Contre, Disponibilités, Choisir
--    une option, Noter), anonyme → nominatif refusé, nominatif → anonyme avant
--    tout vote, un seul tour (versions et options figées dès la 1re
--    participation), écritures nominatives refusées sur une décision anonyme.
-- 6. Clôture : decision_freeze_result → private.decision_freeze_anonymous pour
--    les trois déclencheurs (manuelle, échéance, tous les membres ont voté, ce
--    dernier par decisions_close_due).
--
-- Les décisions nominatives ne changent pas ; les signatures des fonctions
-- existantes sont conservées. Retour arrière :
-- supabase/rollback/20261217120100_decisions_lot5_vote_anonyme_rollback.sql.

-- ---------------------------------------------------------------------------
-- 1. Schéma private et compteurs
-- ---------------------------------------------------------------------------
create schema private;
revoke all on schema private from public, anon, authenticated, service_role;

create table private.decision_anonymous_tallies (
  decision_id uuid not null references public.decisions (id) on delete cascade,
  slot smallint not null,
  answer text not null,
  n integer not null default 0,
  constraint decision_anonymous_tallies_pkey primary key (decision_id, slot, answer),
  constraint decision_anonymous_tallies_slot_check check (slot between 0 and 30),
  constraint decision_anonymous_tallies_answer_check check (answer in (
    'approve', 'reject', 'abstain', 'yes', 'maybe', 'no', 'selected', '1', '2', '3', '4', '5')),
  constraint decision_anonymous_tallies_n_check check (n >= 0)
);

comment on table private.decision_anonymous_tallies is
  'BAR-410 : compteurs d''une décision anonyme ouverte. slot 0 : Pour/Contre ; '
  'slot 1 à 30 : position de l''option dans la version. Créés à zéro quand la décision '
  'devient anonyme, incrémentés par public.cast_anonymous_ballot, supprimés à la clôture.';

alter table private.decision_anonymous_tallies enable row level security;
revoke all on table private.decision_anonymous_tallies from public, anon, authenticated, service_role;

-- Création des compteurs (AFTER INSERT / AFTER UPDATE OF privacy sur decisions).
create function private.decision_anonymous_open()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.privacy <> 'anonymous' or (tg_op = 'UPDATE' and old.privacy = 'anonymous') then
    return null;
  end if;

  if exists (select 1 from private.decision_anonymous_tallies k where k.decision_id = new.id) then
    raise exception 'decision_anonymous_tallies_exist'
      using errcode = 'P0001', hint = 'Les compteurs de cette décision existent déjà.';
  end if;

  insert into private.decision_anonymous_tallies (decision_id, slot, answer)
  select new.id, s.slot, a.answer
    from (
      select 0::smallint as slot where new.vote_system = 'approve_reject'
      union all
      select g::smallint from generate_series(1, 30) g where new.vote_system <> 'approve_reject'
    ) s
    cross join lateral (
      select x.answer
        from unnest(case new.vote_system
                      when 'approve_reject' then array['approve', 'reject', 'abstain']
                      when 'availability' then array['yes', 'maybe', 'no']
                      when 'choice' then array['selected']
                      when 'rating' then array['1', '2', '3', '4', '5']
                    end) as x(answer)
    ) a
   order by s.slot, a.answer;

  if not found then
    raise exception 'decision_privacy_system_unavailable'
      using errcode = '22023',
            hint = 'Le vote anonyme existe pour Pour / Contre, Disponibilités, Choisir une option et Noter.';
  end if;

  return null;
end;
$$;
revoke all on function private.decision_anonymous_open() from public, anon, authenticated, service_role;

create trigger decisions_anonymous_open
  after insert or update of privacy on public.decisions
  for each row execute function private.decision_anonymous_open();

-- ---------------------------------------------------------------------------
-- 2. Participations
-- ---------------------------------------------------------------------------
create table public.decision_participations (
  decision_id uuid not null references public.decisions (id) on delete cascade,
  voter_email text not null,
  created_at timestamptz not null default now(),
  constraint decision_participations_pkey primary key (decision_id, voter_email)
);

comment on table public.decision_participations is
  'BAR-410 : participation à une décision anonyme (qui a voté, une fois par décision). '
  'Écrite par public.cast_anonymous_ballot seule ; ni modification ni suppression, hors '
  'suppression de la décision.';

alter table public.decision_participations enable row level security;

create policy "Members can read decision_participations" on public.decision_participations
  as permissive for select to authenticated
  using ((select public.is_active_user()));

revoke all on table public.decision_participations from public, anon, authenticated, service_role;
grant select on table public.decision_participations to authenticated, service_role;

create function private.decision_participations_garde()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE'
     and not exists (select 1 from public.decisions d where d.id = old.decision_id) then
    return old; -- suppression de la décision (cascade)
  end if;
  raise exception 'decision_participation_immutable'
    using errcode = '42501', hint = 'Une participation ne se modifie pas et ne se supprime pas.';
end;
$$;
revoke all on function private.decision_participations_garde() from public, anon, authenticated, service_role;

create trigger decision_participations_garde
  before update or delete on public.decision_participations
  for each row execute function private.decision_participations_garde();

create trigger activity_log_capture_ins
  after insert on public.decision_participations
  for each row execute function public.activity_log_capture('decisions', 'decision_id');

-- ---------------------------------------------------------------------------
-- 3. Règles de mode sur decisions
-- ---------------------------------------------------------------------------
alter table public.decisions drop constraint decisions_privacy_lot5;
alter table public.decisions
  add constraint decisions_anonymous_systems
  check (privacy = 'nominative' or vote_system in ('approve_reject', 'availability', 'choice', 'rating'));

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
    if new.privacy = 'anonymous'
       and new.vote_system not in ('approve_reject', 'availability', 'choice', 'rating') then
      raise exception 'decision_privacy_system_unavailable'
        using errcode = '22023',
              hint = 'Le vote anonyme existe pour Pour / Contre, Disponibilités, Choisir une option et Noter.';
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

  -- Vote anonyme : règles valables pour tous les rôles.
  if old.privacy = 'anonymous' and new.privacy <> 'anonymous' then
    raise exception 'decision_privacy_locked'
      using errcode = '42501',
            hint = 'Une décision anonyme le reste : créez une nouvelle décision pour un vote nominatif.';
  end if;

  if old.privacy = 'anonymous' and new.vote_system is distinct from old.vote_system then
    raise exception 'decision_vote_system_locked'
      using errcode = '42501',
            hint = 'Le système de vote est fixé à la création : créez une nouvelle décision pour en changer.';
  end if;

  if new.privacy = 'anonymous' and old.privacy <> 'anonymous' then
    if new.vote_system not in ('approve_reject', 'availability', 'choice', 'rating') then
      raise exception 'decision_privacy_system_unavailable'
        using errcode = '22023',
              hint = 'Le vote anonyme existe pour Pour / Contre, Disponibilités, Choisir une option et Noter.';
    end if;
    if old.status <> 'open' then
      raise exception 'decision_closed'
        using errcode = 'P0001', hint = 'La décision est close : elle ne peut plus être modifiée.';
    end if;
    -- Même clé que public.decision_lock, sans attente : la ligne est déjà
    -- verrouillée par cet UPDATE.
    if not pg_catalog.pg_try_advisory_xact_lock(
             pg_catalog.hashtextextended('decision_versions:' || old.id::text, 0)) then
      raise exception 'decision_privacy_busy'
        using errcode = '55P03', hint = 'Un vote est en cours sur cette décision : réessayez.';
    end if;
    if exists (select 1 from public.decision_votes vo where vo.decision_id = old.id) then
      raise exception 'decision_settings_locked'
        using errcode = '42501',
              hint = 'La décision a reçu des votes : sujet, système, plusieurs réponses, confidentialité et clôture automatique ne changent plus.';
    end if;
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

-- Votes et versions : les participations comptent comme des votes.
create or replace function public.decision_has_votes(p_decision_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.is_active_user())
     and (exists (select 1 from public.decision_votes vo where vo.decision_id = p_decision_id)
          or exists (select 1 from public.decision_element_votes ev where ev.decision_id = p_decision_id)
          or exists (select 1 from public.decision_participations p where p.decision_id = p_decision_id));
$$;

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
        or exists (
             select 1
               from public.decision_versions v
               join public.decision_participations p on p.decision_id = v.decision_id
              where v.id = p_version_id
           )
         );
$$;

create or replace function public.decision_all_voted(p_version_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_version_id is not null
     and exists (select 1 from public.app_users u where u.is_active)
     and case
           when exists (select 1
                          from public.decision_versions v
                          join public.decisions d on d.id = v.decision_id
                         where v.id = p_version_id and d.privacy = 'anonymous') then
             not exists (
               select 1
                 from public.app_users u
                where u.is_active
                  and not exists (
                        select 1
                          from public.decision_participations p
                          join public.decision_versions v on v.decision_id = p.decision_id
                         where v.id = p_version_id
                           and p.voter_email = u.email
                      )
             )
           else
             not exists (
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
             )
         end;
$$;

-- Un seul tour : versions et options figées dès la 1re participation, tous rôles.
create function public.decision_anonyme_tour_unique()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_decision_id uuid := case when tg_op = 'DELETE' then old.decision_id else new.decision_id end;
  v_privacy public.decision_privacy;
begin
  if not exists (select 1 from public.decisions d where d.id = v_decision_id) then
    -- Suppression de la décision (cascade), ou clé étrangère qui refusera.
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  perform public.decision_lock(v_decision_id);

  select d.privacy into v_privacy from public.decisions d where d.id = v_decision_id;
  if v_privacy is distinct from 'anonymous' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if exists (select 1 from public.decision_participations p where p.decision_id = v_decision_id) then
    if tg_table_name = 'decision_versions' then
      raise exception 'decision_anonymous_version_locked'
        using errcode = '42501',
              hint = 'Le vote anonyme a commencé : la décision ne change plus. Clôturez-la, puis créez-en une nouvelle.';
    end if;
    raise exception 'decision_version_locked'
      using errcode = '42501',
            hint = 'Cette version a reçu des votes ou sa décision est close : ses options ne changent plus.';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.decision_anonyme_tour_unique() from public, anon, authenticated;

create trigger decision_versions_garde_anonyme
  before insert or delete on public.decision_versions
  for each row execute function public.decision_anonyme_tour_unique();

create trigger decision_options_garde_anonyme
  before insert or update or delete on public.decision_options
  for each row execute function public.decision_anonyme_tour_unique();

-- ---------------------------------------------------------------------------
-- 4. Écritures nominatives refusées sur une décision anonyme
-- ---------------------------------------------------------------------------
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
  v_privacy public.decision_privacy;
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

  select d.status, d.deadline, d.vote_system, d.allow_multiple, d.privacy
    into v_status, v_deadline, v_system, v_multiple, v_privacy
    from public.decisions d
   where d.id = v_decision_id;

  if not found then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE'
     and not exists (select 1 from public.decision_versions v where v.id = old.version_id) then
    return old;
  end if;

  -- BAR-410 : une décision anonyme ne reçoit aucun vote nominatif.
  if v_privacy = 'anonymous' then
    raise exception 'decision_anonymous_ballot_required'
      using errcode = '42501', hint = 'Une décision anonyme se vote par cast_anonymous_ballot.';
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
  if d.privacy = 'anonymous' then
    raise exception 'decision_anonymous_ballot_required'
      using errcode = '42501', hint = 'Une décision anonyme se vote par cast_anonymous_ballot.';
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

-- ---------------------------------------------------------------------------
-- 5. Vote anonyme
-- ---------------------------------------------------------------------------
create function public.cast_anonymous_ballot(
  p_decision_id uuid,
  p_version_id uuid,
  p_ballot jsonb
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  d public.decisions;
  v_email text;
  v_version_id uuid;
  v_key text;
  v_inner jsonb;
  v_slots smallint[];
  v_answers text[];
  v_valid boolean := false;
  v_n integer;
begin
  if not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;
  v_email := public.get_user_email();
  if v_email is null then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;

  perform public.decision_lock(p_decision_id);

  select * into d from public.decisions where id = p_decision_id for share;
  if not found or d.status = 'draft' then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Décision introuvable.';
  end if;
  if d.privacy <> 'anonymous' then
    raise exception 'decision_not_anonymous'
      using errcode = '22023', hint = 'Cette décision n''est pas en vote anonyme.';
  end if;
  if d.status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La décision est close : les votes sont fermés.';
  end if;
  if d.deadline is not null and pg_catalog.now() >= d.deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001', hint = 'L''échéance de la décision est passée : les votes sont fermés.';
  end if;

  v_version_id := public.decision_latest_version_id(d.id);
  if p_version_id is null or p_version_id is distinct from v_version_id then
    raise exception 'decision_version_outdated'
      using errcode = 'P0001', hint = 'La décision a changé : rechargez-la avant de voter.';
  end if;

  -- Bulletin : une seule clé, selon le système. Les clés sont comparées en
  -- texte aux identifiants des options de la version ; les valeurs à un
  -- ensemble fixe. Aucune conversion du contenu envoyé.
  v_key := case d.vote_system
             when 'approve_reject' then 'vote'
             when 'availability' then 'availability'
             when 'choice' then 'options'
             when 'rating' then 'ratings'
           end;

  if v_key is not null
     and jsonb_typeof(p_ballot) = 'object'
     and array(select k from jsonb_object_keys(p_ballot) k) = array[v_key] then
    v_inner := p_ballot -> v_key;

    if d.vote_system = 'approve_reject' then
      if jsonb_typeof(v_inner) = 'string' and v_inner::text in ('"approve"', '"reject"', '"abstain"') then
        v_slots := array[0]::smallint[];
        v_answers := array[v_inner #>> '{}'];
        v_valid := true;
      end if;

    elsif d.vote_system = 'availability' then
      if jsonb_typeof(v_inner) = 'object' and v_inner <> '{}'::jsonb
         and not exists (
               select 1 from jsonb_each(v_inner) e
                where e.value::text not in ('"yes"', '"maybe"', '"no"')
                   or not exists (select 1 from public.decision_options o
                                   where o.version_id = v_version_id and o.id::text = e.key)) then
        select array_agg(o.position::smallint order by o.position),
               array_agg(e.value #>> '{}' order by o.position)
          into v_slots, v_answers
          from jsonb_each(v_inner) e
          join public.decision_options o on o.version_id = v_version_id and o.id::text = e.key;
        v_valid := true;
      end if;

    elsif d.vote_system = 'choice' then
      if jsonb_typeof(v_inner) = 'array' and jsonb_array_length(v_inner) > 0
         and not exists (select 1 from jsonb_array_elements(v_inner) e where jsonb_typeof(e) <> 'string')
         and (select count(distinct e) from jsonb_array_elements_text(v_inner) e) = jsonb_array_length(v_inner)
         and (d.allow_multiple or jsonb_array_length(v_inner) = 1)
         and not exists (
               select 1 from jsonb_array_elements_text(v_inner) e
                where not exists (select 1 from public.decision_options o
                                   where o.version_id = v_version_id and o.id::text = e)) then
        select array_agg(o.position::smallint order by o.position),
               array_agg('selected'::text order by o.position)
          into v_slots, v_answers
          from public.decision_options o
         where o.version_id = v_version_id
           and o.id::text in (select e from jsonb_array_elements_text(v_inner) e);
        v_valid := true;
      end if;

    elsif d.vote_system = 'rating' then
      if jsonb_typeof(v_inner) = 'object'
         and not exists (
               select 1 from jsonb_each(v_inner) e
                where jsonb_typeof(e.value) <> 'number'
                   or e.value::text not in ('1', '2', '3', '4', '5')
                   or not exists (select 1 from public.decision_options o
                                   where o.version_id = v_version_id and o.id::text = e.key))
         and exists (select 1 from public.decision_options o where o.version_id = v_version_id)
         and not exists (select 1 from public.decision_options o
                          where o.version_id = v_version_id and not (v_inner ? o.id::text)) then
        select array_agg(o.position::smallint order by o.position),
               array_agg(e.value::text order by o.position)
          into v_slots, v_answers
          from jsonb_each(v_inner) e
          join public.decision_options o on o.version_id = v_version_id and o.id::text = e.key;
        v_valid := true;
      end if;
    end if;
  end if;

  if not v_valid or coalesce(cardinality(v_slots), 0) = 0 then
    raise exception 'decision_ballot_invalid'
      using errcode = '22023', hint = 'Bulletin invalide.';
  end if;

  insert into public.decision_participations (decision_id, voter_email)
  values (d.id, v_email)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'decision_already_voted'
      using errcode = 'P0001', hint = 'Participation déjà enregistrée.';
  end if;

  update private.decision_anonymous_tallies k
     set n = k.n + 1
    from unnest(v_slots, v_answers) as t(slot, answer)
   where k.decision_id = d.id
     and k.slot = t.slot
     and k.answer = t.answer;
  get diagnostics v_n = row_count;
  if v_n <> cardinality(v_slots) then
    raise exception 'decision_ballot_invalid'
      using errcode = '22023', hint = 'Bulletin invalide.';
  end if;
end;
$$;
revoke all on function public.cast_anonymous_ballot(uuid, uuid, jsonb) from public, anon;
grant execute on function public.cast_anonymous_ballot(uuid, uuid, jsonb) to authenticated;

comment on function public.cast_anonymous_ballot(uuid, uuid, jsonb) is
  'BAR-410 : vote sur une décision anonyme, bulletin entier en un appel. '
  'Pour/Contre {"vote": "approve"|"reject"|"abstain"} ; Disponibilités {"availability": {option_id: "yes"|"maybe"|"no"}} ; '
  'Choisir {"options": [option_id, …]} ; Noter {"ratings": {option_id: 1..5}} (toutes les options). '
  'Erreurs : decision_vote_not_member, decision_not_found, decision_not_anonymous, decision_closed, '
  'decision_deadline_passed, decision_version_outdated, decision_ballot_invalid, decision_already_voted.';

-- ---------------------------------------------------------------------------
-- 6. Résultat
-- ---------------------------------------------------------------------------
alter table public.decision_results
  add column privacy public.decision_privacy not null default 'nominative';

comment on column public.decision_results.privacy is
  'BAR-410 : confidentialité de la décision, recopiée à l''écriture. verdict withheld : '
  'décision anonyme close avec moins de 3 participants, tally = {system, voters}.';

create function public.decision_results_confidentialite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_privacy public.decision_privacy;
  v_status public.decision_status;
begin
  select d.privacy, d.status into v_privacy, v_status from public.decisions d where d.id = new.decision_id;
  new.privacy := coalesce(v_privacy, 'nominative');
  if v_privacy = 'anonymous' and v_status is distinct from 'closed' then
    raise exception 'decision_result_before_close'
      using errcode = '42501', hint = 'Le résultat d''un vote anonyme s''écrit à la clôture.';
  end if;
  return new;
end;
$$;
revoke all on function public.decision_results_confidentialite() from public, anon, authenticated;

create trigger decision_results_confidentialite
  before insert on public.decision_results
  for each row execute function public.decision_results_confidentialite();

alter table public.decision_results
  add constraint decision_results_anonymat check (
    (privacy = 'nominative' and verdict <> 'withheld')
    or (privacy = 'anonymous' and voters_count >= 3 and verdict <> 'withheld')
    or (privacy = 'anonymous' and voters_count < 3 and verdict = 'withheld'
        and (tally - 'system' - 'voters') = '{}'::jsonb
        and tally ->> 'voters' = voters_count::text
        and tally ->> 'system' = vote_system::text)
  );

-- ---------------------------------------------------------------------------
-- 7. Clôture
-- ---------------------------------------------------------------------------
create function private.decision_freeze_anonymous(
  d public.decisions,
  p_reason public.decision_close_reason,
  p_closed_by uuid,
  p_closed_at timestamptz
)
returns public.decision_results
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result public.decision_results;
  v_version public.decision_versions;
  v_voters integer;
  v_non_voters integer;
  v_verdict public.decision_verdict;
  v_tally jsonb;
  v_rows jsonb;
  v_top jsonb;
  v_ok boolean;
  v_approve integer;
  v_reject integer;
  v_abstain integer;
begin
  select * into v_version
    from public.decision_versions v
   where v.decision_id = d.id and not v.is_draft
   order by v.version_number desc
   limit 1;

  select count(*)::integer into v_voters
    from public.decision_participations p where p.decision_id = d.id;

  select count(*)::integer into v_non_voters
    from public.app_users u
   where u.is_active
     and not exists (select 1 from public.decision_participations p
                      where p.decision_id = d.id and p.voter_email = u.email);

  if v_voters < 3 then
    v_verdict := 'withheld';
    v_tally := jsonb_build_object('system', d.vote_system, 'voters', v_voters);

  elsif d.vote_system = 'approve_reject' then
    select coalesce(sum(k.n) filter (where k.answer = 'approve'), 0)::integer,
           coalesce(sum(k.n) filter (where k.answer = 'reject'), 0)::integer,
           coalesce(sum(k.n) filter (where k.answer = 'abstain'), 0)::integer,
           coalesce(bool_and(k.slot = 0 and k.n <= v_voters), true)
      into v_approve, v_reject, v_abstain, v_ok
      from private.decision_anonymous_tallies k
     where k.decision_id = d.id;
    if not v_ok or v_approve + v_reject + v_abstain <> v_voters then
      raise exception 'decision_anonymous_tally_inconsistent'
        using errcode = 'P0001', hint = 'Le décompte est incohérent : rien n''est publié.';
    end if;
    -- Lot 2 : adopté si Pour > Contre ; égalité = rejet.
    v_verdict := case when v_approve > v_reject then 'adopted' else 'rejected' end;
    v_tally := jsonb_build_object('approve', v_approve, 'reject', v_reject, 'abstain', v_abstain);

  else
    -- Cohérence : compteurs hors des positions de la version à zéro, aucun
    -- compteur au-dessus du nombre de participants.
    select coalesce(bool_and(
             k.n <= v_voters
             and (k.n = 0 or exists (select 1 from public.decision_options o
                                      where o.version_id = v_version.id and o.position = k.slot))), true)
      into v_ok
      from private.decision_anonymous_tallies k
     where k.decision_id = d.id;

    with o as (
      select op.id, op.position, op.label, op.date_at
        from public.decision_options op
       where op.version_id = v_version.id
    ),
    c as (
      select o.id, o.position, o.label, o.date_at,
             coalesce(sum(k.n) filter (where k.answer = 'yes'), 0)::integer as yes,
             coalesce(sum(k.n) filter (where k.answer = 'maybe'), 0)::integer as maybe,
             coalesce(sum(k.n) filter (where k.answer = 'no'), 0)::integer as no,
             coalesce(sum(k.n) filter (where k.answer = 'selected'), 0)::integer as votes,
             coalesce(sum(k.n) filter (where k.answer in ('1', '2', '3', '4', '5')), 0)::integer as ratings,
             coalesce(sum(k.n * (case k.answer when '1' then 1 when '2' then 2 when '3' then 3
                                                when '4' then 4 when '5' then 5 else 0 end)), 0)::integer as rsum,
             coalesce(sum(k.n) filter (where k.answer = '5'), 0)::integer as fives
        from o
        left join private.decision_anonymous_tallies k
          on k.decision_id = d.id and k.slot = o.position
       group by o.id, o.position, o.label, o.date_at
    ),
    chk as (
      select case d.vote_system
               when 'availability' then bool_and(c.yes + c.maybe + c.no <= v_voters)
               when 'choice' then
                 case when d.allow_multiple then sum(c.votes) >= v_voters
                      else sum(c.votes) = v_voters end
               when 'rating' then bool_and(c.ratings = v_voters)
             end as ok
        from c
    ),
    r as (
      select c.*,
             case d.vote_system
               when 'availability' then
                 case when c.yes + c.maybe > 0 then jsonb_build_array(c.yes + c.maybe, c.yes) end
               when 'choice' then
                 case when c.votes > 0 then jsonb_build_array(c.votes) end
               when 'rating' then
                 case when c.ratings > 0 then jsonb_build_array(c.rsum::numeric / c.ratings, c.fives) end
             end as rank_key,
             case d.vote_system
               when 'availability' then jsonb_build_object('available', c.yes + c.maybe)
               when 'choice' then jsonb_build_object('votes', c.votes)
               when 'rating' then jsonb_build_object(
                 'ratings', c.ratings,
                 'average', case when c.ratings > 0 then round(c.rsum::numeric / c.ratings, 2) end)
             end as score
        from c
    ),
    top as (
      select r.id, r.position from r
       where r.rank_key is not null
         and r.rank_key = (select r2.rank_key from r r2
                            where r2.rank_key is not null
                            order by r2.rank_key desc, r2.position
                            limit 1)
    )
    select v_ok and coalesce((select chk.ok from chk), false),
           coalesce((select jsonb_agg(
                       jsonb_build_object('option_id', r.id, 'position', r.position,
                                          'label', r.label, 'date_at', r.date_at) || r.score
                       order by r.position, r.id) from r), '[]'::jsonb),
           coalesce((select jsonb_agg(t.id order by t.position, t.id) from top t), '[]'::jsonb)
      into v_ok, v_rows, v_top;

    if not v_ok then
      raise exception 'decision_anonymous_tally_inconsistent'
        using errcode = 'P0001', hint = 'Le décompte est incohérent : rien n''est publié.';
    end if;

    if jsonb_array_length(v_top) = 0 then
      v_verdict := 'no_result';
    elsif jsonb_array_length(v_top) = 1 then
      v_verdict := 'selected';
    else
      v_verdict := 'tie';
    end if;

    v_tally := jsonb_build_object(
      'system', d.vote_system,
      'voters', v_voters,
      'top_option_ids', v_top,
      'options', v_rows
    );
    if d.vote_system = 'choice' then
      v_tally := v_tally || jsonb_build_object('allow_multiple', coalesce(d.allow_multiple, false));
    end if;
  end if;

  delete from private.decision_anonymous_tallies where decision_id = d.id;

  update public.decisions set status = 'closed' where id = d.id and status <> 'closed';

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
    false
  )
  returning * into v_result;

  return v_result;
end;
$$;
revoke all on function private.decision_freeze_anonymous(public.decisions, public.decision_close_reason, uuid, timestamptz)
  from public, anon, authenticated, service_role;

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

  if d.privacy = 'anonymous' then
    return private.decision_freeze_anonymous(d, p_reason, p_closed_by, p_closed_at);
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

-- Clôture automatique : pour une décision anonyme en échec, le journal ne
-- reçoit que l'identifiant, le code SQL et un code fixe.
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
    select d.id, d.deadline, d.privacy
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
      if rec.privacy = 'anonymous' then
        raise warning 'decisions_close_due : décision % non close (échéance) : % decision_anonymous_close_failed',
          rec.id, sqlstate;
      else
        raise warning 'BAR-140 decisions_close_due : décision % non close (échéance) : %', rec.id, sqlerrm;
      end if;
    end;
  end loop;

  for rec in
    select d.id, d.privacy
      from public.decisions d
     where d.status = 'open'
       and d.auto_close_when_all_voted
  loop
    begin
      if public.decision_close_if_all_voted(rec.id) then
        n := n + 1;
      end if;
    exception when others then
      if rec.privacy = 'anonymous' then
        raise warning 'decisions_close_due : décision % non close (tous votants) : % decision_anonymous_close_failed',
          rec.id, sqlstate;
      else
        raise warning 'BAR-140 decisions_close_due : décision % non close (tous votants) : %', rec.id, sqlerrm;
      end if;
    end;
  end loop;

  return n;
end;
$$;

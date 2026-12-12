-- Retour arrière de 20261211180100_decisions_lot3_systemes.sql (BAR-168).
-- Revient au moteur du lot 2 (20261211120000) : Pour / Contre seul.
--
-- Préalables :
--   1. si 20261211180200 (reprise « date ») a été appliquée, appliquer d'abord
--      supabase/rollback/20261211180200_decisions_lot3_reprise_dates_rollback.sql ;
--   2. aucune décision ne doit utiliser un nouveau système (availability, choice,
--      rating) : sinon ce script s'arrête sans rien changer (ces décisions, leurs
--      options, bulletins et résultats figés seraient perdus ; les supprimer ou
--      les traiter d'abord, avec le feu vert de Tom).
-- Pertes : aucune si le préalable 2 est respecté.
-- Les valeurs d'énumération restent (voir 20261211180000_..._rollback.sql).

begin;

do $$
declare
  n integer;
begin
  select count(*) into n from public.decisions where vote_system <> 'approve_reject';
  if n > 0 then
    raise exception 'BAR-168 retour arrière : % décision(s) utilisent un système du lot 3 : arrêt, rien n''est modifié', n;
  end if;
  select count(*) into n from public.decision_results where vote_system <> 'approve_reject';
  if n > 0 then
    raise exception 'BAR-168 retour arrière : % résultat(s) figé(s) d''un système du lot 3 : arrêt, rien n''est modifié', n;
  end if;
  select count(*) into n from public.decision_votes where vote is null;
  if n > 0 then
    raise exception 'BAR-168 retour arrière : % vote(s) sans valeur Pour / Contre : arrêt, rien n''est modifié', n;
  end if;
end;
$$;

-- 1. RPC et fonctions du lot 3
drop function if exists public.cast_decision_ballot(uuid, uuid, jsonb);
drop function if exists public.decision_compute_result(uuid, public.decision_vote_system, boolean);
drop function if exists public.create_decision(
  text, public.decision_template_type, text, timestamptz, jsonb,
  public.decision_subject, public.decision_vote_system, public.decision_privacy, boolean, uuid, boolean
);

-- 2. Options
drop table if exists public.decision_options;
drop function if exists public.decision_options_garde();

-- 3. Fonctions du lot 2 (corps recopiés de 20261211120000 et 20261209143000)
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
begin
  if tg_op = 'UPDATE'
     and (new.decision_id, new.version_id, new.user_id)
         is distinct from (old.decision_id, old.version_id, old.user_id) then
    raise exception 'decision_vote_immutable'
      using errcode = '42501',
            hint = 'Un vote ne change ni de décision, ni de version, ni d''auteur.';
  end if;

  -- Non-membre (ou ancien membre) : refus explicite, avant toute lecture de la
  -- décision (qui lui est invisible). La RLS refuserait aussi, mais sans code.
  if current_user in ('anon', 'authenticated') and not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;

  perform public.decision_lock(v_decision_id);

  select d.status, d.deadline, d.vote_system
    into v_status, v_deadline, v_system
    from public.decisions d
   where d.id = v_decision_id;

  if not found then
    -- Décision invisible ou inexistante : cascade de sa suppression, ou appel
    -- que la RLS / la clé étrangère refuseront d'elles-mêmes.
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE'
     and not exists (select 1 from public.decision_versions v where v.id = old.version_id) then
    -- Cascade de la suppression de la version (maintenance) : pas un retrait.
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

  if tg_op <> 'DELETE' and v_system = 'approve_reject' and new.choice is not null then
    raise exception 'decision_choice_invalid'
      using errcode = '22023', hint = 'Ce système de vote n''utilise que Approuver / S''abstenir / Refuser.';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.decision_votes_ouverts() from public, anon, authenticated;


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

  select * into v_version
    from public.decision_versions v
   where v.decision_id = p_decision_id
   order by v.version_number desc
   limit 1;

  if v_version.id is not null then
    select count(*) filter (where vo.vote = 'approve'),
           count(*) filter (where vo.vote = 'reject'),
           count(*) filter (where vo.vote = 'abstain'),
           count(distinct vo.user_id)
      into v_approve, v_reject, v_abstain, v_voters
      from public.decision_votes vo
     where vo.version_id = v_version.id;
  end if;

  -- Membres actifs sans vote sur la version, par aucune de leurs identités.
  select count(*)::integer into v_non_voters
    from public.app_users u
   where u.is_active
     and not exists (
           select 1
             from public.app_user_identities i
             join public.decision_votes vo on vo.user_id = i.auth_uid
            where i.email = u.email
              and vo.version_id = v_version.id
         );

  insert into public.decision_results (
    decision_id, version_id, version_number, vote_system, verdict, tally,
    voters_count, active_members_count, non_voters_count, closed_at, close_reason, closed_by, migrated
  ) values (
    d.id,
    v_version.id,
    v_version.version_number,
    d.vote_system,
    -- approve_reject : adopté si Pour > Contre ; égalité (dont 0 - 0) = rejet.
    case when v_approve > v_reject then 'adopted' else 'rejected' end::public.decision_verdict,
    jsonb_build_object('approve', v_approve, 'reject', v_reject, 'abstain', v_abstain),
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

revoke all on function public.decision_freeze_result(uuid, public.decision_close_reason, uuid, timestamptz, boolean)
  from public, anon, authenticated;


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
      new.status := 'open';
      if new.deadline is not null and new.deadline <= pg_catalog.now() then
        raise exception 'decision_deadline_in_past'
          using errcode = '22023', hint = 'L''échéance doit être dans le futur.';
      end if;
    end if;
    return new;
  end if;

  -- UPDATE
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

  if (new.subject, new.template_type, new.vote_system, new.privacy, new.auto_close_when_all_voted)
     is distinct from
     (old.subject, old.template_type, old.vote_system, old.privacy, old.auto_close_when_all_voted)
     and public.decision_has_votes(old.id) then
    raise exception 'decision_settings_locked'
      using errcode = '42501',
            hint = 'La décision a reçu des votes : sujet, système, confidentialité et clôture automatique ne changent plus.';
  end if;

  if new.deadline is distinct from old.deadline then
    if old.deadline is not null and pg_catalog.now() >= old.deadline then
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

revoke all on function public.decisions_garde_moteur() from public, anon, authenticated;


create or replace function public.add_decision_version(
  p_decision_id uuid,
  p_version jsonb default '{}'::jsonb
)
returns public.decision_versions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v public.decision_versions;
  j jsonb := coalesce(p_version, '{}'::jsonb);
begin
  if jsonb_typeof(j) <> 'object' then
    raise exception 'decision_version_invalid'
      using errcode = '22023', hint = 'Une version doit être un objet JSON.';
  end if;

  insert into public.decision_versions (
    decision_id, title, description, media_url, google_drive_url, date_option,
    drive_file_id, drive_file_name, drive_mime_type, publication_date,
    content_urls, content_text, music, tags, is_active
  ) values (
    p_decision_id,
    nullif(btrim(j->>'title'), ''),
    nullif(btrim(j->>'description'), ''),
    nullif(btrim(j->>'media_url'), ''),
    nullif(btrim(j->>'google_drive_url'), ''),
    nullif(j->>'date_option', '')::timestamptz,
    nullif(j->>'drive_file_id', ''),
    nullif(j->>'drive_file_name', ''),
    nullif(j->>'drive_mime_type', ''),
    nullif(j->>'publication_date', '')::timestamptz,
    case when jsonb_typeof(j->'content_urls') = 'array'
              and jsonb_array_length(j->'content_urls') > 0
         then j->'content_urls' end,
    nullif(btrim(j->>'content_text'), ''),
    nullif(btrim(j->>'music'), ''),
    case when jsonb_typeof(j->'tags') = 'array' and jsonb_array_length(j->'tags') > 0
         then array(select jsonb_array_elements_text(j->'tags')) end,
    coalesce((j->>'is_active')::boolean, false)
  )
  returning * into v;

  return v;
end;
$$;

revoke all on function public.add_decision_version(uuid, jsonb) from public, anon;
grant execute on function public.add_decision_version(uuid, jsonb) to authenticated;


create or replace function public.create_decision(
  p_title text,
  p_template_type public.decision_template_type default null,
  p_description text default null,
  p_deadline timestamptz default null,
  p_versions jsonb default '[]'::jsonb,
  p_subject public.decision_subject default null,
  p_vote_system public.decision_vote_system default 'approve_reject',
  p_privacy public.decision_privacy default 'nominative',
  p_auto_close_when_all_voted boolean default true,
  p_client_request_id uuid default null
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
  if p_client_request_id is not null then
    select * into d from public.decisions
     where created_by = auth.uid() and client_request_id = p_client_request_id;
    if found then
      return d; -- double toucher / renvoi après coupure : déjà créée.
    end if;
  end if;

  if nullif(btrim(p_title), '') is null then
    raise exception 'decision_title_required'
      using errcode = '22023', hint = 'Le titre de la décision est obligatoire.';
  end if;
  if p_subject is null and p_template_type is null then
    raise exception 'decision_subject_required'
      using errcode = '22023', hint = 'Le sujet de la décision est obligatoire.';
  end if;
  if jsonb_typeof(p_versions) is distinct from 'array'
     or jsonb_array_length(p_versions) = 0 then
    raise exception 'decision_requires_version'
      using errcode = '22023', hint = 'Une décision doit avoir au moins une version.';
  end if;

  begin
    insert into public.decisions (
      title, description, template_type, subject, vote_system, privacy,
      auto_close_when_all_voted, status, created_by, deadline, client_request_id
    ) values (
      btrim(p_title), nullif(btrim(p_description), ''), p_template_type,
      coalesce(p_subject, public.decision_subject_from_template(p_template_type)),
      coalesce(p_vote_system, 'approve_reject'), coalesce(p_privacy, 'nominative'),
      coalesce(p_auto_close_when_all_voted, true), 'open', auth.uid(), p_deadline,
      p_client_request_id
    )
    returning * into d;
  exception when unique_violation then
    -- Création concurrente avec la même clé : renvoie celle qui a gagné.
    select * into d from public.decisions
     where created_by = auth.uid() and client_request_id = p_client_request_id;
    if found then
      return d;
    end if;
    raise;
  end;

  for v in select e.value from jsonb_array_elements(p_versions) with ordinality e
            order by e.ordinality loop
    perform public.add_decision_version(d.id, v);
  end loop;

  return d;
end;
$$;

revoke all on function public.create_decision(
  text, public.decision_template_type, text, timestamptz, jsonb,
  public.decision_subject, public.decision_vote_system, public.decision_privacy, boolean, uuid
) from public, anon;
grant execute on function public.create_decision(
  text, public.decision_template_type, text, timestamptz, jsonb,
  public.decision_subject, public.decision_vote_system, public.decision_privacy, boolean, uuid
) to authenticated;

-- decision_all_voted : corps de 20261211120000 (toute ligne de vote compte).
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
                      from public.app_user_identities i
                      join public.decision_votes vo on vo.user_id = i.auth_uid
                     where i.email = u.email
                       and vo.version_id = p_version_id
                  )
         );
$$;

revoke all on function public.decision_all_voted(uuid) from public, anon, authenticated;

drop function if exists public.decision_ballot_complete(uuid, public.decision_vote_system, public.decision_vote_value, jsonb);
drop function if exists public.decision_ballot_nonempty(jsonb);
drop function if exists public.decision_choice_error(uuid, public.decision_vote_system, boolean, jsonb);

-- 4. Colonnes
alter table public.decisions drop constraint if exists decisions_allow_multiple_choice;
alter table public.decisions drop column if exists allow_multiple;
alter table public.decision_votes alter column vote set not null;

comment on column public.decision_votes.vote is null;
comment on column public.decisions.vote_system is
  'BAR-140 : système de vote. approve_reject = Approuver / S''abstenir / Refuser. Verrouillé dès le premier vote.';
comment on column public.decision_votes.choice is
  'BAR-140 : choix pour les systèmes autres que approve_reject (objet JSON, null pour approve_reject où seul vote compte). '
  'Formes prévues (lot 3) : dates {"dates": ["<timestamptz>", ...]}, options {"options": ["<id>", ...]}, '
  'note {"score": <entier>}, classement {"ranking": ["<id>", ...]}.';
comment on table public.decision_results is
  'BAR-140 : résultat figé d''une décision close, écrit uniquement par public.decision_freeze_result. '
  'tally approve_reject : {"approve": n, "reject": n, "abstain": n}. voters_count : votants sur la version '
  '(anciens membres compris) ; non_voters_count : membres actifs sans vote sur la version. '
  'close_reason : manual | auto_deadline | auto_all_voted. closed_by : auth.uid() de l''auteur d''une clôture manuelle '
  '(null pour une clôture automatique ou une reprise). migrated : décision close avant le lot 2.';

commit;

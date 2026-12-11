-- BAR-181 (Décisions ; audit BAR-5 « sécurité RLS ») : un
-- bulletin par membre, et non par compte de connexion.
--
-- Jusqu'ici, un bulletin appartenait à un compte auth (decision_votes.user_id,
-- unique par version). La personne, elle, est l'e-mail membre (app_users.email,
-- relié au compte par app_user_identities). Désormais :
--
-- 1. decision_votes.voter_email : e-mail membre du votant, renseigné par la base
--    à l'écriture (trigger decision_votes_votant, à partir de l'identité du
--    compte user_id), jamais par le client, et figé ensuite. Reprise : bulletins
--    existants remplis via app_user_identities. Un bulletin dont le compte n'a
--    plus d'identité reste à null (ancien membre) : il compte comme un votant à
--    part (règle « anciens membres compris », doc BAR-163) ; aucun compte sans
--    identité ne peut plus voter, donc aucun nouveau bulletin à null par l'API.
-- 2. Unicité (version_id, voter_email) : une personne n'a qu'un bulletin par
--    version, quel que soit le compte. Un vote d'un autre compte de la même
--    personne REMPLACE le bulletin existant (cast_decision_vote,
--    cast_decision_ballot : on conflict sur (version_id, voter_email)), qui
--    passe sur ce compte (user_id). L'unicité (version_id, user_id) reste.
-- 3. RLS : modifier ou retirer un bulletin = membre actif auteur du bulletin
--    (user_id = soi) ou même personne (voter_email = son e-mail membre) ; après
--    modification, le bulletin est au nom du compte connecté (with check).
--    Le trigger refuse tout autre changement d'auteur (decision_vote_immutable).
-- 4. Décompte figé (decision_freeze_result) : votants comptés par personne ;
--    « tous ont voté » et non-votants : bulletin rattaché au membre par
--    voter_email (et non plus par l'identité actuelle du compte).
--
-- Retour arrière : supabase/rollback/20261212120000_decisions_bulletin_par_membre_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Colonne voter_email + reprise
-- ---------------------------------------------------------------------------
alter table public.decision_votes add column voter_email text;

comment on column public.decision_votes.voter_email is
  'BAR-181 : e-mail membre (app_users.email) du votant, fixé par la base à l''écriture '
  '(trigger decision_votes_votant), jamais fourni par le client. Unique par version : '
  'un bulletin par personne. Null : bulletin d''un compte sans identité (ancien membre).';

-- Reprise sans déclencher les triggers (décisions closes refusées par
-- decision_votes_ouverts, clôture auto, journal, updated_at).
alter table public.decision_votes disable trigger decision_votes_ouverts;
alter table public.decision_votes disable trigger decision_votes_cloture_auto;
alter table public.decision_votes disable trigger decision_votes_updated_at;
alter table public.decision_votes disable trigger zz_activity_log_capture_mod;

update public.decision_votes vo
   set voter_email = i.email
  from public.app_user_identities i
 where i.auth_uid = vo.user_id;

alter table public.decision_votes enable trigger decision_votes_ouverts;
alter table public.decision_votes enable trigger decision_votes_cloture_auto;
alter table public.decision_votes enable trigger decision_votes_updated_at;
alter table public.decision_votes enable trigger zz_activity_log_capture_mod;

-- app_user_identities.email est unique : la reprise ne peut pas créer de doublon.
create unique index decision_votes_version_id_voter_email_key
  on public.decision_votes (version_id, voter_email);

-- ---------------------------------------------------------------------------
-- 2. Trigger : voter_email fixé par la base, auteur modifiable seulement au
--    sein de la même personne
-- ---------------------------------------------------------------------------
-- security definer : lit app_user_identities sans dépendre de sa RLS. S'exécute
-- après decision_votes_ouverts (ordre alphabétique) et avant le journal
-- (zz_activity_log_capture_mod).
create or replace function public.decision_votes_votant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  select i.email into v_email
    from public.app_user_identities i
   where i.auth_uid = new.user_id;

  if tg_op = 'INSERT' then
    new.voter_email := v_email;
    return new;
  end if;

  -- UPDATE : la personne d'un bulletin ne change jamais.
  if new.user_id is distinct from old.user_id
     and (old.voter_email is null or v_email is distinct from old.voter_email) then
    raise exception 'decision_vote_immutable'
      using errcode = '42501',
            hint = 'Un vote ne change ni de décision, ni de version, ni d''auteur.';
  end if;
  new.voter_email := coalesce(old.voter_email, v_email);
  return new;
end;
$$;

revoke all on function public.decision_votes_votant() from public, anon, authenticated;

create trigger decision_votes_votant
  before insert or update on public.decision_votes
  for each row execute function public.decision_votes_votant();

-- ---------------------------------------------------------------------------
-- 3. RLS : bulletin modifiable / retirable par la même personne
-- ---------------------------------------------------------------------------
drop policy "Members can update own decision_votes" on public.decision_votes;
create policy "Members can update own decision_votes" on public.decision_votes
  for update to authenticated
  using (
    (select public.is_active_user())
    and (user_id = (select auth.uid()) or voter_email = (select public.get_user_email()))
  )
  with check (
    (select public.is_active_user()) and user_id = (select auth.uid())
  );

drop policy "Members can delete own decision_votes" on public.decision_votes;
create policy "Members can delete own decision_votes" on public.decision_votes
  for delete to authenticated
  using (
    (select public.is_active_user())
    and (user_id = (select auth.uid()) or voter_email = (select public.get_user_email()))
  );

-- ---------------------------------------------------------------------------
-- 4. Trigger de vote : user_id n'est plus figé ici (voir decision_votes_votant)
-- ---------------------------------------------------------------------------
-- Remplace la fonction de 20261211180100 (même trigger) ; seul le premier
-- contrôle change.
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

revoke all on function public.decision_votes_ouverts() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. « Tous ont voté » et décompte figé : par personne
-- ---------------------------------------------------------------------------
-- Remplace la fonction de 20261211180100 : bulletin rattaché au membre par
-- voter_email.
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

revoke all on function public.decision_all_voted(uuid) from public, anon, authenticated;

-- Remplace la fonction de 20261211180100 : votants comptés par personne
-- (voter_email, ou le compte pour un bulletin sans identité) ; non-votants
-- rattachés par voter_email.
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

  select * into v_version
    from public.decision_versions v
   where v.decision_id = p_decision_id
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

revoke all on function public.decision_freeze_result(uuid, public.decision_close_reason, uuid, timestamptz, boolean)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. RPC de vote : un bulletin par personne
-- ---------------------------------------------------------------------------
-- Remplace la fonction de 20261211120000 : conflit sur la personne
-- (voter_email, fixé par decision_votes_votant avant l'insertion) ; le
-- bulletin d'un autre compte de la même personne est remplacé et passe sur
-- le compte connecté.
create or replace function public.cast_decision_vote(
  p_decision_id uuid,
  p_vote public.decision_vote_value,
  p_version_id uuid default null,
  p_choice jsonb default null
)
returns public.decision_votes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.decision_votes;
begin
  insert into public.decision_votes (decision_id, version_id, user_id, vote, choice)
  values (p_decision_id, p_version_id, auth.uid(), p_vote, p_choice)
  on conflict (version_id, voter_email) do update
    set user_id = excluded.user_id, vote = excluded.vote, choice = excluded.choice
  returning * into r;
  return r;
end;
$$;

revoke all on function public.cast_decision_vote(uuid, public.decision_vote_value, uuid, jsonb) from public, anon;
grant execute on function public.cast_decision_vote(uuid, public.decision_vote_value, uuid, jsonb) to authenticated;

-- Remplace la fonction de 20261211120000 : retire le bulletin de la personne
-- connectée (quel que soit le compte qui l'a déposé).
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
     and (user_id = auth.uid() or voter_email = public.get_user_email());
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

revoke all on function public.retract_decision_vote(uuid, uuid) from public, anon;
grant execute on function public.retract_decision_vote(uuid, uuid) to authenticated;

-- Remplace la fonction de 20261211180100 : même règle que cast_decision_vote.
create or replace function public.cast_decision_ballot(
  p_decision_id uuid,
  p_version_id uuid,
  p_choice jsonb
)
returns public.decision_votes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.decision_votes;
  v_key text;
begin
  select case d.vote_system when 'availability' then 'availability'
                            when 'choice' then 'options'
                            when 'rating' then 'ratings' end
    into v_key
    from public.decisions d where d.id = p_decision_id;

  if v_key is not null
     and jsonb_typeof(p_choice) = 'object'
     and array(select jsonb_object_keys(p_choice)) = array[v_key]
     and p_choice -> v_key in ('{}'::jsonb, '[]'::jsonb) then
    perform public.retract_decision_vote(p_decision_id, p_version_id);
    return null;
  end if;

  insert into public.decision_votes (decision_id, version_id, user_id, vote, choice)
  values (p_decision_id, p_version_id, auth.uid(), null, p_choice)
  on conflict (version_id, voter_email) do update
    set user_id = excluded.user_id, vote = null, choice = excluded.choice
  returning * into r;
  return r;
end;
$$;

revoke all on function public.cast_decision_ballot(uuid, uuid, jsonb) from public, anon;
grant execute on function public.cast_decision_ballot(uuid, uuid, jsonb) to authenticated;

commit;

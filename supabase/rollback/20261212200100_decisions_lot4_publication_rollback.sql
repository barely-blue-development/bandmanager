-- Retour arrière de 20261212200100_decisions_lot4_publication.sql (BAR-213).
-- Revient au moteur des lots 2 et 3 (état après 20261212160000).
--
-- Préalables :
--   1. si 20261212200200 (reprise des publications) a été appliquée, appliquer
--      d'abord supabase/rollback/20261212200200_decisions_lot4_reprise_publications_rollback.sql ;
--   1 bis. puis, si 20261212200150 a été appliquée,
--      supabase/rollback/20261212200150_decisions_lot4_brouillons_durcissement_rollback.sql ;
--   2. aucune décision ne doit utiliser le système element_review ni être en
--      brouillon : sinon ce script s'arrête sans rien changer (ces publications,
--      leurs éléments, votes et résultats figés seraient perdus ; les supprimer
--      ou les traiter d'abord, avec le feu vert de Tom).
-- Pertes : aucune si le préalable 2 est respecté (les commentaires gardent leur
-- texte ; seule leur colonne element_id, alors vide, disparaît).
-- Les valeurs d'énumération restent (voir 20261212200000_..._rollback.sql).

begin;

do $$
declare
  n integer;
begin
  select count(*) into n from public.decisions
   where vote_system::text = 'element_review' or status::text = 'draft';
  if n > 0 then
    raise exception 'BAR-213 retour arrière : % publication(s) du lot 4 (element_review ou brouillon) : arrêt, rien n''est modifié', n;
  end if;
  select count(*) into n from public.decision_results
   where vote_system::text = 'element_review' or verdict::text in ('published', 'withdrawn');
  if n > 0 then
    raise exception 'BAR-213 retour arrière : % résultat(s) figé(s) du lot 4 : arrêt, rien n''est modifié', n;
  end if;
  select count(*) into n from public.decision_versions where is_draft;
  if n > 0 then
    raise exception 'BAR-213 retour arrière : % version(s) brouillon : arrêt, rien n''est modifié', n;
  end if;
end;
$$;

-- 1. Vues et RPC du lot 4
drop view if exists public.decision_publication_states;
drop view if exists public.decision_element_states;
drop function if exists public.mark_publication_published(uuid, text, timestamptz);
drop function if exists public.approve_remaining_elements(uuid, uuid);
drop function if exists public.cast_element_vote(uuid, uuid, uuid, public.decision_element_vote_value, text);
drop function if exists public.submit_publication(uuid, uuid, timestamptz);
drop function if exists public.save_publication(uuid, text, jsonb, uuid);
drop function if exists public.publication_diff(uuid);
drop function if exists public.publication_version_error(uuid);
drop function if exists public.publication_content_error(jsonb);
drop function if exists public.decision_freeze_publication(
  uuid, public.decision_verdict, public.decision_close_reason, uuid, timestamptz, boolean, jsonb);
drop function if exists public.publication_default_deadline(timestamptz);
drop function if exists public.decision_element_review_tally(uuid);
drop function if exists public.decision_element_review_counts(uuid);
drop function if exists public.decision_expected_voters(uuid);

-- 2. Fonctions des lots 2 et 3 (corps relevés après 20261212160000)
create or replace function public.decision_latest_version_id(p_decision_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select v.id
    from public.decision_versions v
   where v.decision_id = p_decision_id
   order by v.version_number desc
   limit 1;
$function$;

create or replace function public.decision_has_votes(p_decision_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select public.is_active_user())
     and exists (select 1 from public.decision_votes vo where vo.decision_id = p_decision_id);
$function$;

create or replace function public.decision_version_verrouillee(p_version_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

create or replace function public.decision_options_garde()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  o public.decision_options := case when tg_op = 'DELETE' then old else new end;
  v_system public.decision_vote_system;
  v_deadline timestamptz;
begin
  if current_user not in ('anon', 'authenticated') then
    return o;
  end if;

  perform public.decision_lock(o.decision_id);

  select d.vote_system, d.deadline into v_system, v_deadline
    from public.decisions d where d.id = o.decision_id;
  if not found then
    return o; -- la RLS / la clé étrangère refuseront.
  end if;

  if o.version_id is distinct from public.decision_latest_version_id(o.decision_id) then
    raise exception 'decision_version_outdated'
      using errcode = 'P0001',
            hint = 'Seules les options de la dernière version peuvent changer : publiez une nouvelle version.';
  end if;

  if public.decision_version_verrouillee(o.version_id) then
    raise exception 'decision_version_locked'
      using errcode = '42501',
            hint = 'Cette version a reçu des votes ou sa décision est close : ses options ne changent plus.';
  end if;

  if v_deadline is not null and pg_catalog.now() >= v_deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001', hint = 'L''échéance est passée : les options ne changent plus.';
  end if;

  if tg_op = 'INSERT' then
    if v_system = 'approve_reject'
       or (v_system = 'availability' and o.date_at is null)
       or (v_system in ('choice', 'rating') and o.label is null) then
      raise exception 'decision_options_invalid'
        using errcode = '22023',
              hint = 'Les options ne correspondent pas au système de vote (une date par option pour Disponibilités, un libellé sinon).';
    end if;
  elsif v_system <> 'approve_reject'
        and (select count(*) from public.decision_options x
              where x.version_id = o.version_id and x.id <> o.id)
            < (case when v_system = 'choice' then 2 else 1 end) then
    -- DELETE : une décision doit rester votable. Les lignes déjà retirées par
    -- la même commande sont visibles ici (fonction volatile).
    raise exception 'decision_options_required'
      using errcode = '22023',
            hint = case when v_system = 'choice' then 'Gardez au moins 2 options.'
                        when v_system = 'availability' then 'Gardez au moins une date.'
                        else 'Gardez au moins une option à noter.' end;
  end if;

  return o;
end;
$function$;

create or replace function public.decisions_garde_moteur()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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

  -- Le système fixe la forme des options et des bulletins : il ne change pas
  -- après la création (sinon la décision devient impossible à voter).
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
$function$;

create or replace function public.decision_freeze_result(p_decision_id uuid, p_reason decision_close_reason, p_closed_by uuid DEFAULT NULL::uuid, p_closed_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_migrated boolean DEFAULT false)
 RETURNS decision_results
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

create or replace function public.close_decision(p_decision_id uuid)
 RETURNS decision_results
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_created_by uuid;
  r public.decision_results;
begin
  if not (select public.is_active_user()) then
    raise exception 'decision_close_forbidden'
      using errcode = '42501', hint = 'Seul le créateur de la décision ou un administrateur peut la clôturer.';
  end if;

  select d.created_by into v_created_by from public.decisions d where d.id = p_decision_id;
  if not found then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette décision n''existe plus.';
  end if;

  if v_created_by is distinct from auth.uid() and not (select public.is_admin_user()) then
    raise exception 'decision_close_forbidden'
      using errcode = '42501', hint = 'Seul le créateur de la décision ou un administrateur peut la clôturer.';
  end if;

  select * into r from public.decision_results where decision_id = p_decision_id;
  if found then
    return r;
  end if;

  return public.decision_freeze_result(p_decision_id, 'manual', auth.uid());
end;
$function$;

create or replace function public.decisions_close_due()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rec record;
  n integer := 0;
begin
  for rec in
    select d.id, d.deadline
      from public.decisions d
     where d.status = 'open'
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
$function$;

create or replace view public.decision_current_votes
with (security_invoker = true) as
select vo.*
  from public.decision_votes vo
 where vo.version_id = (
         select v.id from public.decision_versions v
          where v.decision_id = vo.decision_id
          order by v.version_number desc
          limit 1
       );

-- 3. Gardes et politiques
drop trigger if exists decision_versions_garde_publication on public.decision_versions;
drop function if exists public.decision_versions_garde_publication();

drop policy if exists "Members can read decisions" on public.decisions;
create policy "Members can read decisions" on public.decisions
  as permissive for select to authenticated
  using ((select public.is_active_user()));

drop policy if exists "Members can read decision_versions" on public.decision_versions;
create policy "Members can read decision_versions" on public.decision_versions
  as permissive for select to authenticated
  using ((select public.is_active_user()));

drop policy if exists "Active users can read decision_comments" on public.decision_comments;
create policy "Active users can read decision_comments" on public.decision_comments
  as permissive for select to public
  using (public.is_active_user());

drop policy if exists "Members can insert own decision_comments" on public.decision_comments;
create policy "Members can insert own decision_comments" on public.decision_comments
  as permissive for insert to authenticated
  with check ((select public.is_active_user()) and user_id = (select auth.uid()));

-- 4. Commentaires, bulletins, éléments
alter table public.decision_comments drop constraint if exists decision_comments_element_version;
alter table public.decision_comments drop constraint if exists decision_comments_element_fkey;
drop index if exists public.decision_comments_element_fkey_idx;
alter table public.decision_comments drop column if exists element_id;

drop table if exists public.decision_element_votes;
drop function if exists public.decision_element_votes_garde();
drop function if exists public.decision_is_author(uuid);
drop function if exists public.decision_element_fingerprint(public.decision_elements);
drop table if exists public.decision_elements;
drop function if exists public.decision_elements_garde();

-- 5. decisions, decision_versions, types
drop index if exists public.decision_versions_un_brouillon;
alter table public.decision_versions drop column if exists is_draft;
alter table public.decisions drop constraint if exists decisions_draft_element_review;
alter table public.decisions drop constraint if exists decisions_element_review_settings;

drop type if exists public.publication_format;
drop type if exists public.decision_element_vote_value;
drop type if exists public.decision_element_kind;

commit;

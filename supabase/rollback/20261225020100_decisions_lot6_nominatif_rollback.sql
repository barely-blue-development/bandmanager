-- Retour arrière de 20261225020100_decisions_lot6_nominatif.sql (BAR-877).
-- Revient au moteur du lot 5 (état de dev après 20261224120000).
--
-- Préalable : aucune décision Mentions, Classer ou Élimination ne doit exister.
-- Sinon ce script s'arrête sans rien changer : les fonctions du lot 5 ne savent
-- ni valider ni calculer ces systèmes, et supprimer ces décisions ferait perdre
-- leurs bulletins et leur résultat. Les traiter d'abord (suppression, sur
-- décision écrite de Hugo).
-- Si 20261225020200_decisions_lot6_anonyme.sql est appliqué, lancer d'abord son
-- propre retour arrière.
-- Pertes : aucune si le préalable est respecté.
-- Puis : 20261225020000_decisions_lot6_types_rollback.sql.
-- Mise en œuvre (BAR-1153) : ce script ne s'exécute pas tel quel et aucune ligne
-- d'historique n'est supprimée. Pour revenir en arrière, recopier dans une seule
-- nouvelle migration
--   supabase/migrations/<version postérieure à toutes les autres>_decisions_lot6_retour_arriere.sql
-- les scripts 20261225020200_decisions_lot6_anonyme_rollback.sql,
-- 20261225020100_decisions_lot6_nominatif_rollback.sql puis
-- 20261225020000_decisions_lot6_types_rollback.sql, dans cet ordre et sans leurs
-- lignes begin; / commit; (db push exécute déjà chaque migration dans une
-- transaction), puis lancer `supabase db push --linked --dry-run` (seule cette
-- migration doit être listée) et `supabase db push --linked`. Empreinte de schéma
-- attendue après : 6bcd64d341455e522a2e4f88003added (1132 objets), c'est-à-dire
-- l'empreinte prod d'avant le lot 6 (7f914bf0…) sauf la composante « types ».

begin;

do $$
declare
  n integer;
begin
  select count(*) into n from public.decisions
   where vote_system::text in ('majority_judgment', 'ranking', 'elimination');
  if n > 0 then
    raise exception 'BAR-877 retour arrière : % décision(s) du lot 6 : arrêt, rien n''est modifié', n;
  end if;
end;
$$;

-- 1. Objets ajoutés par le lot 6
drop function if exists public.decision_voters(uuid);
drop policy if exists "Members can read decision_votes" on public.decision_votes;
create policy "Active users can read decision_votes" on public.decision_votes
  as permissive for select to public using (is_active_user());
drop function if exists public.decision_ballots_hidden(uuid);
comment on function public.cast_decision_ballot(uuid, uuid, jsonb) is null;
drop function if exists private.decision_mj_result(jsonb, integer[], integer);
drop function if exists private.decision_ranking_result(jsonb, integer[], integer, boolean);
drop function if exists private.decision_elimination_result(jsonb, integer[], integer);

-- 2. Fonctions du lot 5 (corps identiques à leur état sur dev avant le lot 6,
--    lus dans le catalogue après rejeu des migrations : pg_get_functiondef)

-- public.add_decision_version
CREATE OR REPLACE FUNCTION public.add_decision_version(p_decision_id uuid, p_version jsonb DEFAULT '{}'::jsonb)
 RETURNS decision_versions
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v public.decision_versions;
  j jsonb := coalesce(p_version, '{}'::jsonb);
  v_system public.decision_vote_system;
  v_n integer;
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

  if j ? 'options' and j->'options' <> 'null'::jsonb then
    if jsonb_typeof(j->'options') <> 'array'
       or exists (select 1 from jsonb_array_elements(j->'options') e where jsonb_typeof(e) <> 'object') then
      raise exception 'decision_options_invalid'
        using errcode = '22023', hint = 'Les options doivent être une liste d''objets {label, date_at}.';
    end if;
    if jsonb_array_length(j->'options') > 30 then
      raise exception 'decision_options_too_many'
        using errcode = '22023', hint = 'Une version propose 30 options au plus.';
    end if;
    begin
      insert into public.decision_options (decision_id, version_id, position, label, date_at)
      select p_decision_id, v.id, e.ord::integer,
             nullif(btrim(e.value->>'label'), ''),
             nullif(e.value->>'date_at', '')::timestamptz
        from jsonb_array_elements(j->'options') with ordinality e(value, ord);
    exception
      when unique_violation then
        raise exception 'decision_options_duplicate'
          using errcode = '22023', hint = 'Deux options identiques (même date ou même libellé) dans la même version.';
      when invalid_datetime_format or datetime_field_overflow then
        raise exception 'decision_options_invalid'
          using errcode = '22023', hint = 'Une date proposée n''est pas une date valide (format ISO 8601 attendu).';
    end;
  end if;

  select d.vote_system into v_system from public.decisions d where d.id = p_decision_id;
  if v_system is not null and v_system <> 'approve_reject' then
    select count(*)::integer into v_n from public.decision_options o where o.version_id = v.id;
    if v_n < (case when v_system = 'choice' then 2 else 1 end) then
      raise exception 'decision_options_required'
        using errcode = '22023',
              hint = case when v_system = 'choice' then 'Proposez au moins 2 options.'
                          when v_system = 'availability' then 'Proposez au moins une date.'
                          else 'Proposez au moins une option à noter.' end;
    end if;
  end if;

  return v;
end;
$function$
;

-- public.decision_options_garde
CREATE OR REPLACE FUNCTION public.decision_options_garde()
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
    if v_system in ('approve_reject', 'element_review')
       or (v_system = 'availability' and o.date_at is null)
       or (v_system in ('choice', 'rating') and o.label is null) then
      raise exception 'decision_options_invalid'
        using errcode = '22023',
              hint = 'Les options ne correspondent pas au système de vote (une date par option pour Disponibilités, un libellé sinon).';
    end if;
  elsif v_system not in ('approve_reject', 'element_review')
        and (select count(*) from public.decision_options x
              where x.version_id = o.version_id and x.id <> o.id)
            < (case when v_system = 'choice' then 2 else 1 end) then
    raise exception 'decision_options_required'
      using errcode = '22023',
            hint = case when v_system = 'choice' then 'Gardez au moins 2 options.'
                        when v_system = 'availability' then 'Gardez au moins une date.'
                        else 'Gardez au moins une option à noter.' end;
  end if;

  return o;
end;
$function$
;

-- public.decision_choice_error
CREATE OR REPLACE FUNCTION public.decision_choice_error(p_version_id uuid, p_system decision_vote_system, p_allow_multiple boolean, p_choice jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_ids text[];
  v_sel jsonb;
  v_n integer;
begin
  if p_system = 'approve_reject' then
    return case when p_choice is null then null else 'decision_choice_invalid' end;
  end if;

  if p_choice is null or jsonb_typeof(p_choice) <> 'object' then
    return 'decision_choice_required';
  end if;

  select coalesce(array_agg(o.id::text), '{}') into v_ids
    from public.decision_options o where o.version_id = p_version_id;
  if pg_catalog.cardinality(v_ids) = 0 then
    return 'decision_options_missing';
  end if;

  if p_system = 'availability' then
    if exists (select 1 from public.decision_options o where o.version_id = p_version_id and o.date_at is null) then
      return 'decision_options_invalid';
    end if;
    v_sel := p_choice -> 'availability';
    if array(select jsonb_object_keys(p_choice)) <> array['availability'] or jsonb_typeof(v_sel) <> 'object' then
      return 'decision_choice_invalid';
    end if;
    if exists (select 1 from jsonb_each(v_sel) e where not (e.key = any (v_ids))) then
      return 'decision_choice_unknown_option';
    end if;
    if exists (select 1 from jsonb_each(v_sel) e
                where jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') not in ('yes', 'maybe', 'no')) then
      return 'decision_choice_invalid_value';
    end if;
    if v_sel = '{}'::jsonb then
      return 'decision_choice_required';
    end if;
    return null; -- bulletin partiel accepté (rév. 2)
  end if;

  if p_system = 'choice' then
    if exists (select 1 from public.decision_options o where o.version_id = p_version_id and o.label is null) then
      return 'decision_options_invalid';
    end if;
    v_sel := p_choice -> 'options';
    if array(select jsonb_object_keys(p_choice)) <> array['options'] or jsonb_typeof(v_sel) <> 'array' then
      return 'decision_choice_invalid';
    end if;
    if exists (select 1 from jsonb_array_elements(v_sel) e where jsonb_typeof(e) <> 'string') then
      return 'decision_choice_invalid';
    end if;
    if exists (select 1 from jsonb_array_elements_text(v_sel) e where not (e = any (v_ids))) then
      return 'decision_choice_unknown_option';
    end if;
    v_n := jsonb_array_length(v_sel);
    if v_n <> (select count(distinct e) from jsonb_array_elements_text(v_sel) e) then
      return 'decision_choice_invalid'; -- doublon
    end if;
    if v_n = 0 then
      return 'decision_choice_required';
    end if;
    if v_n > 1 and not coalesce(p_allow_multiple, false) then
      return 'decision_choice_single_only';
    end if;
    return null;
  end if;

  if p_system = 'rating' then
    if exists (select 1 from public.decision_options o where o.version_id = p_version_id and o.label is null) then
      return 'decision_options_invalid';
    end if;
    v_sel := p_choice -> 'ratings';
    if array(select jsonb_object_keys(p_choice)) <> array['ratings'] or jsonb_typeof(v_sel) <> 'object' then
      return 'decision_choice_invalid';
    end if;
    if exists (select 1 from jsonb_each(v_sel) e where not (e.key = any (v_ids))) then
      return 'decision_choice_unknown_option';
    end if;
    -- Entier de 1 à 5 : 4.5, "4", 0 ou 6 sont refusés.
    if exists (select 1 from jsonb_each(v_sel) e
                where jsonb_typeof(e.value) <> 'number' or (e.value::text) !~ '^[1-5]$') then
      return 'decision_rating_out_of_range';
    end if;
    if v_sel = '{}'::jsonb then
      return 'decision_choice_required';
    end if;
    return null; -- bulletin partiel accepté (rév. 2)
  end if;

  return 'decision_choice_invalid';
end;
$function$
;

-- public.decision_ballot_complete
CREATE OR REPLACE FUNCTION public.decision_ballot_complete(p_version_id uuid, p_system decision_vote_system, p_vote decision_vote_value, p_choice jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case p_system
    when 'approve_reject' then p_vote is not null
    when 'choice' then coalesce(jsonb_typeof(p_choice -> 'options') = 'array'
                                and jsonb_array_length(p_choice -> 'options') > 0, false)
    else coalesce(jsonb_typeof(p_choice -> (case p_system when 'availability' then 'availability' else 'ratings' end)) = 'object', false)
         and exists (select 1 from public.decision_options o where o.version_id = p_version_id)
         and not exists (
               select 1 from public.decision_options o
                where o.version_id = p_version_id
                  and not ((p_choice -> (case p_system when 'availability' then 'availability' else 'ratings' end)) ? o.id::text))
  end;
$function$
;

-- public.decision_votes_ouverts
CREATE OR REPLACE FUNCTION public.decision_votes_ouverts()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$
;

-- public.decision_compute_result
CREATE OR REPLACE FUNCTION public.decision_compute_result(p_version_id uuid, p_system decision_vote_system, p_allow_multiple boolean DEFAULT false, OUT verdict decision_verdict, OUT tally jsonb)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_voters integer;
  v_rows jsonb;
  v_top jsonb;
begin
  if p_system = 'approve_reject' then
    raise exception 'decision_compute_result : approve_reject est calculé par decision_freeze_result';
  end if;

  -- Votants : bulletins non vides (rév. 2). Un bulletin repris sans réponse
  -- (20261211180200) ne compte pas.
  select count(distinct vo.user_id)::integer into v_voters
    from public.decision_votes vo
   where vo.version_id = p_version_id and public.decision_ballot_nonempty(vo.choice);

  with o as (
    select op.id, op.position, op.label, op.date_at
      from public.decision_options op
     where op.version_id = p_version_id
  ),
  b as (
    select vo.choice from public.decision_votes vo
     where vo.version_id = p_version_id and public.decision_ballot_nonempty(vo.choice)
  ),
  c as (
    select o.*, x.*
      from o
      cross join lateral (
        select
          count(*) filter (where b.choice -> 'availability' ->> o.id::text = 'yes')::integer   as yes,
          count(*) filter (where b.choice -> 'availability' ->> o.id::text = 'maybe')::integer as maybe,
          count(*) filter (where b.choice -> 'availability' ->> o.id::text = 'no')::integer    as no,
          count(*) filter (where b.choice -> 'options' ? o.id::text)::integer                 as votes,
          count(*) filter (where b.choice -> 'ratings' ? o.id::text)::integer                 as ratings,
          coalesce(sum((b.choice -> 'ratings' ->> o.id::text)::integer), 0)::integer          as rsum,
          count(*) filter (where (b.choice -> 'ratings' ->> o.id::text) = '5')::integer       as fives
          from b
      ) x
  ),
  r as (
    select c.*,
           case p_system
             when 'availability' then
               case when c.yes + c.maybe > 0 then jsonb_build_array(c.yes + c.maybe, c.yes) end
             when 'choice' then
               case when c.votes > 0 then jsonb_build_array(c.votes) end
             when 'rating' then
               case when c.ratings > 0 then jsonb_build_array(c.rsum::numeric / c.ratings, c.fives) end
           end as rank_key,
           case p_system
             when 'availability' then jsonb_build_object(
               'yes', c.yes, 'maybe', c.maybe, 'no', c.no,
               'no_answer', v_voters - c.yes - c.maybe - c.no,
               'available', c.yes + c.maybe)
             when 'choice' then jsonb_build_object('votes', c.votes)
             when 'rating' then jsonb_build_object(
               'ratings', c.ratings, 'sum', c.rsum,
               'average', case when c.ratings > 0 then round(c.rsum::numeric / c.ratings, 2) end,
               'fives', c.fives)
           end as counts
      from c
  ),
  top as (
    select r.id from r
     where r.rank_key is not null
       and r.rank_key = (select r2.rank_key from r r2
                          where r2.rank_key is not null
                          order by r2.rank_key desc limit 1)
  )
  select coalesce(jsonb_agg(
           jsonb_build_object('option_id', r.id, 'position', r.position, 'label', r.label, 'date_at', r.date_at)
           || r.counts
           order by r.position), '[]'::jsonb),
         coalesce((select jsonb_agg(t.id order by r2.position)
                     from top t join r r2 on r2.id = t.id), '[]'::jsonb)
    into v_rows, v_top
    from r;

  if v_voters = 0 or jsonb_array_length(v_top) = 0 then
    verdict := 'no_result';
    v_top := '[]'::jsonb;
  elsif jsonb_array_length(v_top) = 1 then
    verdict := 'selected';
  else
    verdict := 'tie';
  end if;

  tally := jsonb_build_object(
    'system', p_system,
    'voters', v_voters,
    'top_option_ids', v_top,
    'options', v_rows
  );
  if p_system = 'choice' then
    tally := tally || jsonb_build_object('allow_multiple', coalesce(p_allow_multiple, false));
  end if;
end;
$function$
;

commit;

-- Retour arrière de 20261230120000_multi_groupe_base, de
-- 20261230140000_multi_groupe_conditions_t, de
-- 20261230160000_multi_groupe_lot6 (BAR-1168) et de
-- 20261230180000_multi_groupe_drive_racines (BAR-1172).
--
-- Remet le schéma d'avant le multi-groupe (empreinte identique), que la deuxième
-- et la troisième migration aient été appliquées ou non : fonctions dans leur
-- dernière définition antérieure (lot 6, BAR-877, pour les trois fonctions du
-- vote anonyme, decision_voters et decision_ballots_hidden), clés étrangères et
-- unicités d'origine ; politiques band_isolation, déclencheurs d'immuabilité
-- (aa_band_id_immutable, ou band_id_immuable de la première migration seule),
-- current_band_id(), band_public_name(), colonnes band_id et table bands retirés.
-- Les fonctions de support de la bêta (20261230200000, BAR-1193 : creer_groupe,
-- releve_beta, supprimer_groupe) sont retirées aussi, si elles existent.
--
-- Refus si un autre groupe que Barely Blue existe : ses lignes ne peuvent pas
-- revenir dans un schéma à groupe unique. Supprimer d'abord ce groupe et ses
-- données (support SQL), après décision écrite de Hugo.
--
-- En prod, ce script s'exécute sous forme d'une NOUVELLE migration (BAR-1153) :
-- l'historique garde 20261230120000 et gagne la version du retour arrière.

begin;

do $$
begin
  if exists (select 1 from public.bands where slug <> 'barely-blue') then
    raise exception 'BAR-1168 retour arrière : un autre groupe que Barely Blue existe ; rien n''a été modifié';
  end if;
end;
$$;

-- 0. BAR-1172 : dossiers racine Drive par groupe (20261230180000), s'ils existent.
--    drive-media (version BAR-1172) doit être redéployé dans sa version d'avant.
drop function if exists public.drive_media_root_owners(uuid, text[]);
drop table if exists public.band_drive_roots;
drop function if exists private.band_drive_roots_un_seul_groupe();

-- 1. Fonctions : dernière définition d'avant la migration.
create or replace function public.decision_expected_voters(p_decision_id uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email
    from public.app_users u
   where u.is_active
     and not exists (
           select 1
             from public.decisions d
             join public.app_user_identities i on i.auth_uid = d.created_by
            where d.id = p_decision_id
              and i.email = u.email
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

create or replace function public.decision_element_review_tally(p_version_id uuid)
returns table (
  element_id uuid,
  kind public.decision_element_kind,
  "position" integer,
  ok integer,
  change integer,
  veto integer,
  voters_expected integer,
  pending integer,
  status text,
  my_vote public.decision_element_vote_value
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.element_id, c.kind, c.position, c.ok, c.change, c.veto, c.voters_expected, c.pending, c.status,
         (select vo.value from public.decision_element_votes vo
           where vo.element_id = c.element_id and vo.voter_email = public.get_user_email())
    from public.decision_element_review_counts(p_version_id) c
   where (select public.is_active_user())
     and exists (select 1 from public.decision_versions v
                  join public.decisions d on d.id = v.decision_id
                 where v.id = p_version_id
                   and ((not v.is_draft and d.status <> 'draft') or v.created_by = auth.uid()));
$$;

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

create or replace function public.decision_is_author(p_decision_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select d.created_by = auth.uid()
        or exists (select 1
                     from public.app_user_identities i
                    where i.auth_uid = d.created_by
                      and i.email = public.get_user_email())
      from public.decisions d
     where d.id = p_decision_id), false);
$$;

create or replace function private.decision_freeze_anonymous(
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
  v_opts jsonb;
  v_n integer;
  v_pos integer[];
  v_counts integer[];
  i integer;
  j integer;
  v_r integer;
  v_sum integer;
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

  elsif d.vote_system in ('majority_judgment', 'ranking', 'elimination') then
    -- Lot 6 (L6-4) : cohérence vérifiée avant tout calcul ; sinon rien n'est publié.
    select coalesce(jsonb_agg(jsonb_build_object('option_id', o.id, 'position', o.position,
                                                 'label', o.label, 'date_at', o.date_at)
                              order by o.position), '[]'::jsonb),
           count(*)::integer,
           coalesce(array_agg(o.position::integer order by o.position), '{}')
      into v_opts, v_n, v_pos
      from public.decision_options o
     where o.version_id = v_version.id;

    -- (a) Version de 3 à 10 options aux positions 1 à 10 ; lignes exactement
    --     celles de l'ouverture (nombre et réponses du système).
    v_ok := v_n between 3 and 10
            and v_pos[v_n] <= 10
            and (select count(*) from private.decision_anonymous_tallies k where k.decision_id = d.id)
                = (select count(*) from private.decision_anonymous_lot6_cells(d.vote_system))
            and not exists (
                  select c.slot, c.answer from private.decision_anonymous_lot6_cells(d.vote_system) c
                  except
                  select k.slot, k.answer from private.decision_anonymous_tallies k where k.decision_id = d.id);

    -- (b) Tout compteur hors des positions de la version, ou de rang supérieur
    --     à N, vaut 0 ; aucun ne dépasse V.
    if v_ok then
      select coalesce(bool_and(
               k.n <= v_voters
               and (k.n = 0
                    or (k.slot = any (v_pos)
                        and case split_part(k.answer, '_', 1)
                              when 'rank' then split_part(k.answer, '_', 2)::integer <= v_n
                              when 'before' then split_part(k.answer, '_', 2)::integer = any (v_pos)
                              else true
                            end))), true)
        into v_ok
        from private.decision_anonymous_tallies k
       where k.decision_id = d.id;
    end if;

    if v_ok then
      if d.vote_system = 'majority_judgment' then
        -- c[option][mention], 6 par option.
        select array_agg(coalesce(k.n, 0) order by p.ord, m.m)
          into v_counts
          from unnest(v_pos) with ordinality p(pos, ord)
          cross join generate_series(0, 5) m(m)
          left join private.decision_anonymous_tallies k
            on k.decision_id = d.id and k.slot = p.pos and k.answer = 'mention_' || m.m;
        -- (c) Pour chaque option, Σ des 6 compteurs = V.
        for i in 1 .. v_n loop
          select sum(x)::integer into v_sum from unnest(v_counts[(i - 1) * 6 + 1 : i * 6]) x;
          v_ok := v_ok and v_sum = v_voters;
        end loop;

      elsif d.vote_system = 'ranking' then
        -- c[option][rang], N par option.
        select array_agg(coalesce(k.n, 0) order by p.ord, g.rank_no)
          into v_counts
          from unnest(v_pos) with ordinality p(pos, ord)
          cross join generate_series(1, v_n) g(rank_no)
          left join private.decision_anonymous_tallies k
            on k.decision_id = d.id and k.slot = p.pos and k.answer = 'rank_' || g.rank_no;
        -- (c) Pour chaque option, Σ sur les rangs = V ; pour chaque rang, Σ sur les options = V.
        for i in 1 .. v_n loop
          select sum(x)::integer into v_sum from unnest(v_counts[(i - 1) * v_n + 1 : i * v_n]) x;
          v_ok := v_ok and v_sum = v_voters;
        end loop;
        for v_r in 1 .. v_n loop
          v_sum := 0;
          for i in 1 .. v_n loop
            v_sum := v_sum + v_counts[(i - 1) * v_n + v_r];
          end loop;
          v_ok := v_ok and v_sum = v_voters;
        end loop;

      else
        -- d[A][B] = nombre de votants qui placent A avant B (0 si A = B).
        select array_agg(case when a.ord = b.ord then 0 else coalesce(k.n, 0) end order by a.ord, b.ord)
          into v_counts
          from unnest(v_pos) with ordinality a(pos, ord)
          cross join unnest(v_pos) with ordinality b(pos, ord)
          left join private.decision_anonymous_tallies k
            on k.decision_id = d.id and k.slot = a.pos and k.answer = 'before_' || b.pos;
        -- (c) Pour chaque paire d'options, d(A, B) + d(B, A) = V.
        for i in 1 .. v_n loop
          for j in i + 1 .. v_n loop
            v_ok := v_ok and v_counts[(i - 1) * v_n + j] + v_counts[(j - 1) * v_n + i] = v_voters;
          end loop;
        end loop;
      end if;
    end if;

    if not coalesce(v_ok, false) then
      raise exception 'decision_anonymous_tally_inconsistent'
        using errcode = 'P0001', hint = 'Le décompte est incohérent : rien n''est publié.';
    end if;

    -- Calcul commun du lot 6 (mêmes clés qu'en nominatif, L6-5) ; Classer :
    -- 1res places publiées selon L6-10 seulement.
    if d.vote_system = 'majority_judgment' then
      select c.verdict, c.tally into v_verdict, v_tally
        from private.decision_mj_result(v_opts, v_counts, v_voters) c;
    elsif d.vote_system = 'ranking' then
      select c.verdict, c.tally into v_verdict, v_tally
        from private.decision_ranking_result(v_opts, v_counts, v_voters, true) c;
    else
      select c.verdict, c.tally into v_verdict, v_tally
        from private.decision_elimination_result(v_opts, v_counts, v_voters) c;
    end if;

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

  -- K3 : compteurs supprimés à toute clôture (withheld et V = 0 compris).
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

create or replace function public.decision_freeze_publication(
  p_decision_id uuid,
  p_verdict public.decision_verdict,
  p_reason public.decision_close_reason,
  p_closed_by uuid default null,
  p_closed_at timestamptz default null,
  p_migrated boolean default false,
  p_extra jsonb default '{}'::jsonb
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
  v_elements jsonb;
  v_expected integer;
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
   where v.decision_id = p_decision_id and not v.is_draft
   order by v.version_number desc
   limit 1;

  select count(*)::integer into v_expected from public.decision_expected_voters(p_decision_id);

  select coalesce(jsonb_agg(jsonb_build_object(
           'element_id', c.element_id, 'kind', c.kind, 'position', c.position, 'status', c.status,
           'ok', c.ok, 'change', c.change, 'veto', c.veto, 'pending', c.pending)
           order by c.kind, c.position), '[]'::jsonb)
    into v_elements
    from public.decision_element_review_counts(v_version.id) c;

  select count(distinct vo.voter_email)::integer into v_voters
    from public.decision_element_votes vo where vo.version_id = v_version.id;

  select count(*)::integer into v_non_voters
    from public.decision_expected_voters(p_decision_id) ev(email)
   where not exists (select 1 from public.decision_element_votes vo
                      where vo.version_id = v_version.id and vo.voter_email = ev.email);

  insert into public.decision_results (
    decision_id, version_id, version_number, vote_system, verdict, tally,
    voters_count, active_members_count, non_voters_count, closed_at, close_reason, closed_by, migrated
  ) values (
    d.id, v_version.id, v_version.version_number, d.vote_system, p_verdict,
    jsonb_build_object('system', 'element_review', 'voters_expected', v_expected, 'elements', v_elements)
      || coalesce(p_extra, '{}'::jsonb),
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

create or replace function public.close_decision(p_decision_id uuid)
returns public.decision_results
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_created_by uuid;
  v_status public.decision_status;
  r public.decision_results;
begin
  if not (select public.is_active_user()) then
    raise exception 'decision_close_forbidden'
      using errcode = '42501', hint = 'Seul le créateur de la décision ou un administrateur peut la clôturer.';
  end if;

  select d.created_by, d.status into v_created_by, v_status from public.decisions d where d.id = p_decision_id;
  if not found or (v_status = 'draft' and v_created_by is distinct from auth.uid()) then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette décision n''existe plus.';
  end if;

  if v_created_by is distinct from auth.uid() and not (select public.is_admin_user()) then
    raise exception 'decision_close_forbidden'
      using errcode = '42501', hint = 'Seul le créateur de la décision ou un administrateur peut la clôturer.';
  end if;

  if v_status = 'draft' then
    raise exception 'decision_draft'
      using errcode = 'P0001', hint = 'Un brouillon ne se clôture pas : supprimez-le.';
  end if;

  select * into r from public.decision_results where decision_id = p_decision_id;
  if found then
    return r;
  end if;

  return public.decision_freeze_result(p_decision_id, 'manual', auth.uid());
end;
$$;

create or replace function public.cast_anonymous_ballot(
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
  v_lot6 boolean;
  v_options integer;
  v_options_ok boolean;
  v_rows_expected integer;
  v_incs_expected integer;
  v_rows integer;
  v_incs integer;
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

  -- Bulletin : une seule clé, celle du système (K1 : un bulletin d'un autre
  -- système, du lot 5 compris, est refusé). Les clés sont comparées en texte aux
  -- identifiants des options de la version ; les valeurs à un ensemble fixe.
  -- Aucune conversion du contenu envoyé.
  v_lot6 := d.vote_system in ('majority_judgment', 'ranking', 'elimination');
  v_key := case d.vote_system
             when 'approve_reject' then 'vote'
             when 'availability' then 'availability'
             when 'choice' then 'options'
             when 'rating' then 'ratings'
             when 'majority_judgment' then 'mentions'
             when 'ranking' then 'ranking'
             when 'elimination' then 'ranking'
           end;

  if v_lot6 then
    -- B4 : version de 3 à 10 options à libellé, aux positions 1 à 10.
    select count(*)::integer, coalesce(bool_and(o.position between 1 and 10 and o.label is not null), false)
      into v_options, v_options_ok
      from public.decision_options o
     where o.version_id = v_version_id;
    v_options_ok := v_options_ok and v_options between 3 and 10;
  end if;

  if v_key is not null
     and (not v_lot6 or v_options_ok)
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

    elsif d.vote_system = 'majority_judgment' then
      -- Une mention par option, pour toutes les options : exactement N clés,
      -- chacune égale au texte d'un option.id de la version ; valeur dont le
      -- texte JSON est 0 à 5 (1.0, "1", true et null refusés).
      if jsonb_typeof(v_inner) = 'object'
         and (select count(*) from jsonb_object_keys(v_inner)) = v_options
         and not exists (
               select 1 from jsonb_each(v_inner) e
                where jsonb_typeof(e.value) <> 'number'
                   or e.value::text not in ('0', '1', '2', '3', '4', '5')
                   or not exists (select 1 from public.decision_options o
                                   where o.version_id = v_version_id and o.id::text = e.key)) then
        select array_agg(o.position::smallint order by o.position),
               array_agg('mention_' || e.value::text order by o.position)
          into v_slots, v_answers
          from jsonb_each(v_inner) e
          join public.decision_options o on o.version_id = v_version_id and o.id::text = e.key;
        v_rows_expected := 60;
        v_incs_expected := v_options;
        v_valid := true;
      end if;

    else
      -- Classer et Élimination : permutation de toutes les options (N chaînes
      -- distinctes, chacune égale au texte d'un option.id de la version).
      if jsonb_typeof(v_inner) = 'array'
         and jsonb_array_length(v_inner) = v_options
         and not exists (select 1 from jsonb_array_elements(v_inner) e where jsonb_typeof(e) <> 'string')
         and (select count(distinct e) from jsonb_array_elements_text(v_inner) e) = v_options
         and not exists (
               select 1 from jsonb_array_elements_text(v_inner) e
                where not exists (select 1 from public.decision_options o
                                   where o.version_id = v_version_id and o.id::text = e)) then
        if d.vote_system = 'ranking' then
          -- (position, rang)
          select array_agg(o.position::smallint order by e.ord),
                 array_agg('rank_' || e.ord::text order by e.ord)
            into v_slots, v_answers
            from jsonb_array_elements_text(v_inner) with ordinality e(id, ord)
            join public.decision_options o on o.version_id = v_version_id and o.id::text = e.id;
          v_rows_expected := 100;
          v_incs_expected := v_options;
        else
          -- (position A, before_<position B>) pour chaque A placée avant B.
          select array_agg(a.position::smallint order by x.ord, y.ord),
                 array_agg('before_' || b.position::text order by x.ord, y.ord)
            into v_slots, v_answers
            from jsonb_array_elements_text(v_inner) with ordinality x(id, ord)
            join jsonb_array_elements_text(v_inner) with ordinality y(id, ord) on y.ord > x.ord
            join public.decision_options a on a.version_id = v_version_id and a.id::text = x.id
            join public.decision_options b on b.version_id = v_version_id and b.id::text = y.id;
          v_rows_expected := 90;
          v_incs_expected := v_options * (v_options - 1) / 2;
        end if;
        v_valid := true;
      end if;
    end if;
  end if;

  if not v_valid or coalesce(cardinality(v_slots), 0) = 0
     or (v_lot6 and cardinality(v_slots) <> v_incs_expected) then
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

  if v_lot6 then
    -- R1 : une seule requête met à jour TOUTES les lignes de la décision
    -- (n + 1 pour une case du bulletin, n + 0 sinon) : après un bulletin, toutes
    -- portent le même xmin. K2 : lignes et incréments comptés sur le RETURNING
    -- de cette requête ; un écart annule tout (participation comprise).
    with t as (
      select u.slot, u.answer from unnest(v_slots, v_answers) as u(slot, answer)
    ),
    upd as (
      update private.decision_anonymous_tallies k
         set n = k.n + x.inc
        from (
          select k2.slot, k2.answer,
                 case when exists (select 1 from t where t.slot = k2.slot and t.answer = k2.answer)
                      then 1 else 0 end as inc
            from private.decision_anonymous_tallies k2
           where k2.decision_id = d.id
        ) x
       where k.decision_id = d.id
         and k.slot = x.slot
         and k.answer = x.answer
      returning x.inc
    )
    select count(*)::integer, coalesce(sum(upd.inc), 0)::integer
      into v_rows, v_incs
      from upd;
    if v_rows <> v_rows_expected or v_incs <> v_incs_expected then
      raise exception 'decision_ballot_invalid'
        using errcode = '22023', hint = 'Bulletin invalide.';
    end if;
  else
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
  end if;
end;
$$;

create or replace function public.save_publication(
  p_decision_id uuid default null,
  p_title text default null,
  p_content jsonb default '{}'::jsonb,
  p_client_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.decisions;
  v public.decision_versions;
  c jsonb := coalesce(p_content, '{}'::jsonb);
  v_err text;
  m record;
  v_legacy public.decision_elements;
  v_tags text[];
  v_title text;
begin
  if auth.uid() is null or not (select public.is_active_user()) then
    raise exception 'decision_publication_forbidden'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe proposent une publication.';
  end if;

  v_err := public.publication_content_error(c);
  if v_err is not null then
    raise exception '%', v_err
      using errcode = '22023',
            hint = case v_err
                     when 'publication_media_too_many' then 'Une publication contient 10 médias au plus.'
                     when 'publication_media_url_forbidden' then 'Un média se désigne par son id Drive, jamais par un lien.'
                     when 'publication_media_invalid' then 'Média invalide : id Drive, type (photo ou vidéo) et format (Post, Story, Reel) attendus.'
                     when 'publication_caption_too_long' then 'La légende fait 2 200 caractères au plus.'
                     when 'publication_tags_invalid' then 'Chaque tag est un mot sans espace (100 caractères au plus).'
                     when 'publication_tags_too_many' then '30 hashtags et 60 tags au plus.'
                     when 'publication_music_invalid' then 'Musique : un titre est obligatoire ; le lien commence par https://.'
                     when 'publication_date_invalid' then 'La date de publication n''est pas une date valide (ISO 8601).'
                     else 'Le contenu de la publication n''a pas la forme attendue.'
                   end;
  end if;

  if p_decision_id is null and p_client_request_id is not null then
    select x.id into p_decision_id from public.decisions x
     where x.created_by = auth.uid() and x.client_request_id = p_client_request_id;
  end if;

  if p_decision_id is null then
    if nullif(btrim(p_title), '') is null then
      raise exception 'decision_title_required'
        using errcode = '22023', hint = 'Le titre de la publication est obligatoire.';
    end if;
    begin
      insert into public.decisions (
        title, subject, vote_system, privacy, auto_close_when_all_voted, status, created_by, client_request_id
      ) values (
        btrim(p_title), 'social_post', 'element_review', 'nominative', false, 'draft', auth.uid(), p_client_request_id
      )
      returning * into d;
    exception when unique_violation then
      select * into d from public.decisions x
       where x.created_by = auth.uid() and x.client_request_id = p_client_request_id;
      if not found then
        raise;
      end if;
    end;
  end if;

  perform public.decision_lock(coalesce(d.id, p_decision_id));

  select * into d from public.decisions x where x.id = coalesce(d.id, p_decision_id) for update;
  if not found or (d.status = 'draft' and d.created_by is distinct from auth.uid()) then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette publication n''existe plus.';
  end if;
  if d.vote_system <> 'element_review' then
    raise exception 'decision_publication_invalid'
      using errcode = '22023', hint = 'Cette décision n''est pas une publication.';
  end if;
  if not public.decision_is_author(d.id) then
    raise exception 'decision_publication_forbidden'
      using errcode = '42501', hint = 'Seul l''auteur modifie sa publication.';
  end if;
  if d.status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La publication est close : elle ne change plus.';
  end if;

  -- Titre : celui d'une publication jamais envoyée change tout de suite ;
  -- celui d'une nouvelle version reste dans la version brouillon et ne passe
  -- sur la décision qu'à l'envoi (submit_publication).
  v_title := nullif(btrim(p_title), '');
  if d.status = 'draft' and v_title is not null and v_title is distinct from d.title then
    update public.decisions set title = v_title where id = d.id returning * into d;
  end if;

  select * into v from public.decision_versions x where x.decision_id = d.id and x.is_draft;
  if not found then
    insert into public.decision_versions (decision_id, title, is_draft, created_by)
    values (d.id, coalesce(v_title, d.title), true, auth.uid())
    returning * into v;
  else
    if v_title is not null and v_title is distinct from v.title then
      update public.decision_versions set title = v_title where id = v.id returning * into v;
    end if;
    delete from public.decision_elements e where e.version_id = v.id;
  end if;

  -- Médias, dans l'ordre reçu.
  for m in
    select e.value as j, e.ord::integer as pos
      from jsonb_array_elements(coalesce(nullif(c -> 'media', 'null'::jsonb), '[]'::jsonb)) with ordinality e(value, ord)
  loop
    if m.j ? 'legacy_element_id' then
      select e.* into v_legacy
        from public.decision_elements e
       where e.id = (m.j ->> 'legacy_element_id')::uuid
         and e.decision_id = d.id
         and e.kind = 'media'
         and e.legacy_url is not null;
      if not found then
        raise exception 'publication_media_invalid'
          using errcode = '22023', hint = 'Un ancien lien ne peut être que repris d''une version précédente de cette publication.';
      end if;
      insert into public.decision_elements (decision_id, version_id, kind, position, file_name, mime_type,
                                            media_type, format, legacy_url, fingerprint)
      values (d.id, v.id, 'media', m.pos, v_legacy.file_name, v_legacy.mime_type, v_legacy.media_type,
              coalesce((m.j ->> 'format')::public.publication_format, v_legacy.format), v_legacy.legacy_url, '');
    else
      begin
        insert into public.decision_elements (decision_id, version_id, kind, position, drive_file_id, file_name,
                                              mime_type, media_type, format, fingerprint)
        values (d.id, v.id, 'media', m.pos, m.j ->> 'drive_file_id', nullif(btrim(m.j ->> 'name'), ''),
                nullif(btrim(m.j ->> 'mime_type'), ''), (m.j ->> 'media_type')::public.media_type,
                (m.j ->> 'format')::public.publication_format, '');
      exception when unique_violation then
        raise exception 'publication_media_duplicate'
          using errcode = '22023', hint = 'Ce fichier est déjà dans la publication.';
      end;
    end if;
  end loop;

  if nullif(btrim(c ->> 'caption'), '') is not null then
    insert into public.decision_elements (decision_id, version_id, kind, position, caption, fingerprint)
    values (d.id, v.id, 'caption', 1, c ->> 'caption', '');
  end if;

  if jsonb_typeof(c -> 'tags') = 'array' then
    -- Ordre gardé, doublons retirés (sans tenir compte de la casse).
    select array_agg(t.tag order by t.first) into v_tags
      from (select distinct on (lower(btrim(x.e))) btrim(x.e) as tag, x.o as first
              from jsonb_array_elements_text(c -> 'tags') with ordinality x(e, o)
             where btrim(x.e) <> ''
             order by lower(btrim(x.e)), x.o) t;
    if cardinality(v_tags) > 0 then
      insert into public.decision_elements (decision_id, version_id, kind, position, tags, fingerprint)
      values (d.id, v.id, 'tags', 1, v_tags, '');
    end if;
  end if;

  if jsonb_typeof(c -> 'music') = 'object' and nullif(btrim(c -> 'music' ->> 'title'), '') is not null then
    insert into public.decision_elements (decision_id, version_id, kind, position, music_title, music_artist, music_url, fingerprint)
    values (d.id, v.id, 'music', 1, btrim(c -> 'music' ->> 'title'),
            nullif(btrim(c -> 'music' ->> 'artist'), ''), nullif(btrim(c -> 'music' ->> 'url'), ''), '');
  end if;

  if jsonb_typeof(c -> 'publication_date') = 'string' then
    insert into public.decision_elements (decision_id, version_id, kind, position, publication_date, fingerprint)
    values (d.id, v.id, 'publication_date', 1, (c ->> 'publication_date')::timestamptz, '');
  end if;

  return jsonb_build_object(
    'decision_id', d.id,
    'version_id', v.id,
    'version_number', v.version_number,
    'status', d.status,
    'title', v.title,
    'diff', public.publication_diff(d.id)
  );
end;
$$;

create or replace function public.identite_visible_par_membre(p_email text)
  returns boolean
  language sql
  stable
  security definer
  set search_path to 'public'
  set row_security to 'off'
as $function$
  select public.is_active_user()
    and exists (
      select 1
      from public.app_users u
      where u.email = p_email
        and u.is_active = true
    );
$function$;

create or replace function public._activity_log_filtered(
  p_event_types    text[],
  p_modules        text[],
  p_actor_emails   text[],
  p_entity_type    text,
  p_entity_id      text,
  p_from           timestamptz,
  p_to             timestamptz,
  p_search         text,
  p_sensitive_only boolean
)
returns setof public.activity_log
language sql
stable
set search_path = ''
as $$
  select l.*
  from public.activity_log l
  where (p_event_types is null or l.event_type = any (p_event_types))
    and (p_modules is null or l.module = any (p_modules))
    and (p_actor_emails is null or l.actor_uid in (
          select i.auth_uid from public.app_user_identities i
          where lower(i.email) = any (select lower(e) from unnest(p_actor_emails) as e)))
    and (p_entity_type is null or l.entity_type = p_entity_type)
    and (p_entity_id is null or l.entity_id = p_entity_id)
    and (p_from is null or l.occurred_at >= p_from)
    and (p_to is null or l.occurred_at < p_to)
    and (coalesce(p_search, '') = ''
         or l.label ilike '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    and (not coalesce(p_sensitive_only, false) or l.is_sensitive)
$$;

create or replace function public.activity_log_capture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor   uuid := auth.uid();
  v_row     jsonb;
  v_old     jsonb;
  v_event   text := case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'delete' end;
  v_changed text[];
  v_label   text;
  v_len     int;
  v_ret     record;
begin
  v_ret := case when tg_op = 'DELETE' then old else new end;
  -- Seules les actions d'un membre connecté sont journalisées : les écritures
  -- du service_role (fonctions edge, tâches planifiées) n'ont pas d'auteur.
  if v_actor is null then
    return v_ret;
  end if;
  -- Effets en cascade (FK on delete cascade, triggers de synchronisation) :
  -- seule l'action directe du membre est journalisée.
  if pg_trigger_depth() > 1 then
    return v_ret;
  end if;

  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
  else
    v_row := to_jsonb(new);
  end if;

  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    select array_agg(k order by k) into v_changed
    from jsonb_object_keys(v_row) as k
    where k not in ('updated_at', 'created_at')
      and (v_row -> k) is distinct from (v_old -> k);
    if v_changed is null then
      return v_ret; -- rien de significatif n'a changé
    end if;
  end if;

  if tg_nargs >= 3 then
    v_len := case when tg_nargs >= 4 then tg_argv[3]::int else 80 end;
    v_label := nullif(left(v_row ->> tg_argv[2], least(v_len, 80)), '');
  end if;

  insert into public.activity_log
    (event_type, module, entity_type, entity_id, label, changed_fields, is_sensitive, actor_uid)
  values (
    v_event,
    tg_argv[0],
    tg_table_name,
    left(v_row ->> tg_argv[1], 320),
    v_label,
    v_changed,
    coalesce(v_event = 'delete'
      or (tg_table_name = 'app_users'
          and (v_event = 'create' or v_changed && array['role', 'is_active', 'email'])), false),
    v_actor
  );
  return v_ret; -- ignoré pour le trigger AFTER INSERT
end;
$$;

create or replace function public.activity_log_capture_sign_in()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Non-membre, membre désactivé ou e-mail non confirmé : rien à journaliser.
  if new.email is null
     or new.email_confirmed_at is null
     or not exists (
       select 1 from public.app_users u
        where u.email = new.email
          and u.is_active
     ) then
    return null;
  end if;

  -- Le journal ne doit jamais bloquer une connexion (inchangé, cf. BAR-51).
  begin
    insert into public.activity_log (event_type, module, entity_type, entity_id, actor_uid)
    values ('login', 'auth', null, null, new.id);
  exception when others then
    raise warning 'activity_log: connexion non journalisée (%)', sqlstate;
  end;
  return null;
end;
$$;

create or replace function public.log_sign_out()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;

  -- Non-membre ou membre désactivé : rien à journaliser, et surtout pas d'erreur.
  if not exists (
    select 1
    from public.app_user_identities i
    join public.app_users u on u.email = i.email
    where i.auth_uid = v_uid
      and u.is_active
  ) then
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('log_sign_out:' || v_uid::text, 0)
  );

  if exists (
    select 1
    from public.activity_log l
    where l.actor_uid = v_uid
      and l.occurred_at > pg_catalog.now() - interval '10 seconds'
      and l.event_type = 'logout'
  ) then
    return;
  end if;

  insert into public.activity_log (event_type, module, actor_uid)
  values ('logout', 'auth', v_uid);
end;
$$;

-- Déclencheurs et RPC repris au §9e de la migration (définitions d'avant).
CREATE OR REPLACE FUNCTION public.app_users_protect_sensitive_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin_user() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active
       or new.email is distinct from old.email
       or new.color is distinct from old.color then
      raise exception 'Seul un administrateur peut modifier le rôle, le statut, la couleur ou l''e-mail d''un membre'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.approve_remaining_elements(p_decision_id uuid, p_version_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n integer;
  v_email text := public.get_user_email();
begin
  insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, value)
  select e.decision_id, e.version_id, e.id, auth.uid(), 'ok'
    from public.decision_elements e
   where e.decision_id = p_decision_id
     and e.version_id = p_version_id
     and not exists (select 1 from public.decision_element_votes vo
                      where vo.element_id = e.id and vo.voter_email = v_email)
   order by e.kind, e.position
  on conflict (element_id, voter_email) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cast_decision_ballot(p_decision_id uuid, p_version_id uuid, p_choice jsonb)
 RETURNS decision_votes
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.cast_decision_vote(p_decision_id uuid, p_vote decision_vote_value, p_version_id uuid DEFAULT NULL::uuid, p_choice jsonb DEFAULT NULL::jsonb)
 RETURNS decision_votes
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.cast_element_vote(p_decision_id uuid, p_version_id uuid, p_element_id uuid, p_value decision_element_vote_value, p_comment text DEFAULT NULL::text)
 RETURNS decision_element_votes
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  r public.decision_element_votes;
begin
  insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, value, comment)
  values (p_decision_id, p_version_id, p_element_id, auth.uid(), p_value, p_comment)
  on conflict (element_id, voter_email) do update
    set user_id = excluded.user_id, value = excluded.value, comment = excluded.comment
  returning * into r;
  return r;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.decision_anonyme_tour_unique()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$
;

create or replace function private.decision_anonymous_open()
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

  if new.vote_system in ('majority_judgment', 'ranking', 'elimination') then
    -- Lot 6 : les 10 positions, indépendamment des options (L6-2).
    insert into private.decision_anonymous_tallies (decision_id, slot, answer)
    select new.id, c.slot, c.answer
      from private.decision_anonymous_lot6_cells(new.vote_system) c;
  else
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
  end if;

  if not found then
    raise exception 'decision_privacy_system_unavailable'
      using errcode = '22023',
            hint = 'Le vote anonyme n''existe pas pour Valider un contenu.';
  end if;

  return null;
end;
$$;

-- 20261230160000_multi_groupe_lot6 : les deux fonctions exposées du lot 6
-- reprennent leur version du lot 6 (20261225020100).
create or replace function public.decision_ballots_hidden(p_decision_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.decisions d
     where d.id = p_decision_id
       and (select public.is_active_user())
       and (d.status <> 'draft' or d.created_by = (select auth.uid()))
       and not (d.vote_system in ('majority_judgment', 'ranking', 'elimination')
                and d.status <> 'closed'));
$$;

create or replace function public.decision_voters(p_decision_id uuid)
returns table (voter_email text)
language sql
stable
security definer
set search_path = ''
as $$
  select vo.voter_email
    from public.decisions d
    join public.decision_votes vo
      on vo.decision_id = d.id
     and vo.version_id = public.decision_latest_version_id(d.id)
   where d.id = p_decision_id
     and (select public.is_active_user())
     and (d.status <> 'draft' or d.created_by = (select auth.uid()))
     and vo.voter_email is not null
     and (d.vote_system = 'approve_reject' or public.decision_ballot_nonempty(vo.choice))
   order by vo.voter_email;
$$;

-- Anciennes signatures (sans groupe) recréées, nouvelles retirées.
create or replace function public.decision_element_content_changed(
  p_drive_file_id text,
  p_drive_revision text,
  p_created_at timestamptz
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_drive_file_id is not null and exists (
    select 1 from public.drive_file_revisions r
     where r.drive_file_id = p_drive_file_id
       and ((p_drive_revision is not null and r.revision is not null and r.revision <> p_drive_revision)
            or (p_drive_revision is null and r.changed_at is not null and r.changed_at > p_created_at)));
$$;

create or replace function public.decision_element_media_type_invalid(
  p_drive_file_id text,
  p_media_type public.media_type
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_drive_file_id is not null and exists (
    select 1 from public.drive_file_revisions r
     where r.drive_file_id = p_drive_file_id
       and r.mime_type is not null
       and not ((p_media_type = 'photo' and r.mime_type like 'image/%')
                or (p_media_type = 'video' and r.mime_type like 'video/%')));
$$;

create or replace function public.drive_media_record_revisions(p_items jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 25 then
    raise exception 'drive_revisions_invalid' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) i(j)
     where jsonb_typeof(i.j) <> 'object'
        or jsonb_typeof(i.j -> 'id') is distinct from 'string'
        or (i.j ->> 'id') !~ '^[A-Za-z0-9_-]{10,128}$'
        or coalesce(jsonb_typeof(i.j -> 'revision'), 'null') not in ('string', 'null')
        or (jsonb_typeof(i.j -> 'revision') = 'string'
            and (i.j ->> 'revision') !~ '^[hm]:[A-Za-z0-9._+/=-]{1,200}$')
        or coalesce(jsonb_typeof(i.j -> 'mime_type'), 'null') not in ('string', 'null')
        or (jsonb_typeof(i.j -> 'mime_type') = 'string'
            and pg_catalog.lower(i.j ->> 'mime_type')
                !~ '^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$')
  ) then
    raise exception 'drive_revisions_invalid' using errcode = '22023';
  end if;

  insert into public.drive_file_revisions as r (drive_file_id, revision, mime_type, observed_at)
  select distinct on (i.j ->> 'id') i.j ->> 'id', i.j ->> 'revision', pg_catalog.lower(i.j ->> 'mime_type'),
         pg_catalog.now()
    from jsonb_array_elements(p_items) i(j)
   order by i.j ->> 'id', (i.j ->> 'revision') is null, (i.j ->> 'mime_type') is null
  on conflict (drive_file_id) do update
     set revision = coalesce(excluded.revision, r.revision),
         mime_type = coalesce(excluded.mime_type, r.mime_type),
         changed_at = case
                        when excluded.revision is not null and r.revision is not null
                             and excluded.revision <> r.revision then pg_catalog.now()
                        else r.changed_at
                      end,
         observed_at = excluded.observed_at;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.decision_element_content_changed(text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.decision_element_media_type_invalid(text, public.media_type)
  from public, anon, authenticated;
revoke all on function public.drive_media_record_revisions(jsonb) from public, anon, authenticated;
grant execute on function public.drive_media_record_revisions(jsonb) to service_role;

-- Appelants recréés après les anciennes signatures (corps SQL vérifiés à la création).
create or replace function public.decision_elements_garde()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'decision_element_immutable'
      using errcode = '42501',
            hint = 'Un élément ne change pas : une correction passe par une nouvelle version.';
  end if;
  if new.id is null then
    new.id := gen_random_uuid();
  end if;
  -- Jamais la valeur de l'appelant : seulement celle observée par drive-media.
  new.drive_revision := null;
  if new.kind = 'media' and new.drive_file_id is not null then
    if public.decision_element_media_type_invalid(new.drive_file_id, new.media_type) then
      raise exception 'publication_media_type_invalid'
        using errcode = '22023',
              hint = 'Seules les photos et les vidéos du Drive se publient : retire ce fichier ou choisis-le à nouveau.';
    end if;
    select r.revision into new.drive_revision
      from public.drive_file_revisions r
     where r.drive_file_id = new.drive_file_id;
  end if;
  new.fingerprint := public.decision_element_fingerprint(new);
  return new;
end;
$$;

create or replace function public.decision_element_review_counts(p_version_id uuid)
returns table (
  element_id uuid,
  kind public.decision_element_kind,
  "position" integer,
  ok integer,
  change integer,
  veto integer,
  voters_expected integer,
  pending integer,
  status text
)
language sql
stable
security definer
set search_path = ''
as $$
  with v as (
    select x.id, x.decision_id from public.decision_versions x where x.id = p_version_id
  ),
  attendus as (
    select ev.email from v cross join lateral public.decision_expected_voters(v.decision_id) ev(email)
  ),
  n as (select count(*)::integer as n from attendus),
  c as (
    select e.id, e.kind, e.position,
           public.decision_element_content_changed(e.drive_file_id, e.drive_revision, e.created_at) as changed,
           count(*) filter (where vo.value = 'ok')::integer as ok,
           count(*) filter (where vo.value = 'change')::integer as change,
           count(*) filter (where vo.value = 'veto')::integer as veto,
           count(vo.id)::integer as votes
      from public.decision_elements e
      left join public.decision_element_votes vo
        on vo.element_id = e.id
       and vo.voter_email in (select a.email from attendus a)
     where e.version_id = p_version_id
     group by e.id, e.kind, e.position
  )
  select c.id, c.kind, c.position, c.ok, c.change, c.veto, n.n, greatest(n.n - c.votes, 0),
         case when c.veto > 0 then 'blocked'
              when c.changed then 'content_changed'
              when c.change > 0 then 'changes_requested'
              when n.n > 0 and c.ok >= n.n then 'validated'
              else 'pending' end
    from c cross join n
   order by c.kind, c.position;
$$;

create or replace function public.mark_publication_published(
  p_decision_id uuid,
  p_published_url text default null,
  p_published_at timestamptz default null
)
returns public.decision_results
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.decisions;
  r public.decision_results;
  v_version uuid;
  v_total integer;
  v_validated integer;
  v_changed integer;
  v_url text := nullif(btrim(p_published_url), '');
begin
  if not (select public.is_active_user()) then
    raise exception 'decision_publish_forbidden'
      using errcode = '42501', hint = 'Seul l''auteur ou un administrateur marque une publication comme publiée.';
  end if;

  perform public.decision_lock(p_decision_id);

  select * into d from public.decisions x where x.id = p_decision_id;
  if not found or (d.status = 'draft' and d.created_by is distinct from auth.uid()) then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette publication n''existe plus.';
  end if;
  if d.vote_system <> 'element_review' then
    raise exception 'decision_publication_invalid'
      using errcode = '22023', hint = 'Cette décision n''est pas une publication.';
  end if;
  if not public.decision_is_author(d.id) and not (select public.is_admin_user()) then
    raise exception 'decision_publish_forbidden'
      using errcode = '42501', hint = 'Seul l''auteur ou un administrateur marque une publication comme publiée.';
  end if;

  select * into r from public.decision_results x where x.decision_id = d.id;
  if found then
    if r.verdict = 'published' then
      return r;
    end if;
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La publication est close : elle ne peut plus être marquée comme publiée.';
  end if;
  if d.status = 'draft' then
    raise exception 'decision_draft'
      using errcode = 'P0001', hint = 'Un brouillon n''a pas été validé par le groupe.';
  end if;

  -- BAR-212 §8 D9 : https uniquement, comme le lien de la musique.
  if v_url is not null and (v_url !~ '^https://[^[:space:]]+$' or char_length(v_url) > 2000) then
    raise exception 'publication_url_invalid'
      using errcode = '22023', hint = 'Le lien de la publication commence par https://.';
  end if;

  v_version := public.decision_latest_version_id(d.id);
  -- BAR-466 (5) : un fichier lu dans Drive comme n'étant ni une photo ni une
  -- vidéo (Google Docs natif…) ne se publie pas, même validé : la base ne
  -- verrait jamais une modification de son contenu (pas de révision).
  if exists (select 1 from public.decision_elements e
              where e.version_id = v_version and e.kind = 'media'
                and public.decision_element_media_type_invalid(e.drive_file_id, e.media_type)) then
    raise exception 'publication_media_type_invalid'
      using errcode = 'P0001',
            hint = 'Un média n''est ni une photo ni une vidéo dans Drive : envoie une nouvelle version sans ce fichier.';
  end if;
  select count(*)::integer,
         count(*) filter (where c.status = 'validated')::integer,
         count(*) filter (where c.status = 'content_changed')::integer
    into v_total, v_validated, v_changed
    from public.decision_element_review_counts(v_version) c;
  if v_changed > 0 then
    raise exception 'publication_media_changed'
      using errcode = 'P0001',
            hint = 'Un média a changé dans Drive depuis son envoi au vote : envoie une nouvelle version.';
  end if;
  if v_total = 0 or v_validated < v_total then
    raise exception 'publication_not_ready'
      using errcode = 'P0001',
            hint = 'La publication n''est pas prête : chaque élément doit être validé par tous les votants (aucun veto, aucune modification demandée).';
  end if;
  -- BAR-490 : chaque média Drive doit avoir été lu par drive-media (type
  -- connu), sinon ni son type ni un changement de son contenu n'ont pu être
  -- contrôlés. Révision connue ou non : seul le type compte. Dernier refus :
  -- les précédents ne se règlent pas en rouvrant l'aperçu.
  if exists (select 1
               from public.decision_elements e
               left join public.drive_file_revisions o on o.drive_file_id = e.drive_file_id
              where e.version_id = v_version and e.kind = 'media'
                and e.drive_file_id is not null
                and o.mime_type is null) then
    raise exception 'publication_media_unverified'
      using errcode = 'P0001',
            hint = 'Ouvre l''aperçu de chaque média pour qu''il soit vérifié, puis réessaie.';
  end if;

  return public.decision_freeze_publication(
    d.id, 'published', 'manual', auth.uid(), null, false,
    jsonb_build_object('published_url', v_url,
                       'published_at', coalesce(p_published_at, pg_catalog.now())));
end;
$$;

create or replace function public.submit_publication(
  p_decision_id uuid,
  p_version_id uuid,
  p_deadline timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.decisions;
  v public.decision_versions;
  v_prev uuid;
  v_err text;
  v_date timestamptz;
  v_deadline timestamptz;
  v_diff jsonb;
  m public.decision_elements;
begin
  if auth.uid() is null or not (select public.is_active_user()) then
    raise exception 'decision_publication_forbidden'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe proposent une publication.';
  end if;

  perform public.decision_lock(p_decision_id);

  select * into d from public.decisions x where x.id = p_decision_id for update;
  if not found or (d.status = 'draft' and d.created_by is distinct from auth.uid()) then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette publication n''existe plus.';
  end if;
  if d.vote_system <> 'element_review' then
    raise exception 'decision_publication_invalid'
      using errcode = '22023', hint = 'Cette décision n''est pas une publication.';
  end if;
  if not public.decision_is_author(d.id) then
    raise exception 'decision_publication_forbidden'
      using errcode = '42501', hint = 'Seul l''auteur envoie sa publication.';
  end if;
  if d.status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La publication est close : elle ne change plus.';
  end if;

  select * into v from public.decision_versions x where x.id = p_version_id and x.decision_id = d.id;
  if not found then
    raise exception 'decision_version_not_found'
      using errcode = 'P0002', hint = 'Cette version n''appartient pas à la publication.';
  end if;
  if not v.is_draft then
    if v.id = public.decision_latest_version_id(d.id) then
      return jsonb_build_object('decision_id', d.id, 'version_id', v.id, 'version_number', v.version_number,
                                'deadline', d.deadline, 'diff', null);
    end if;
    raise exception 'decision_version_outdated'
      using errcode = 'P0001', hint = 'Cette version a déjà été remplacée.';
  end if;

  v_err := public.publication_version_error(v.id);
  if v_err is not null then
    raise exception '%', v_err
      using errcode = '22023',
            hint = case v_err
                     when 'publication_media_required' then 'Ajoutez au moins un média.'
                     when 'publication_format_mixed' then 'Tous les médias d''une publication ont le même format.'
                     when 'publication_reel_single_video' then 'Un Reel contient une seule vidéo.'
                     when 'publication_date_required' then 'La date de publication est obligatoire.'
                     when 'publication_date_in_past' then 'La date de publication doit être dans le futur.'
                     else 'Cette version ne peut pas être envoyée.'
                   end;
  end if;

  select e.publication_date into v_date
    from public.decision_elements e where e.version_id = v.id and e.kind = 'publication_date';
  v_deadline := coalesce(p_deadline, public.publication_default_deadline(v_date));
  if v_deadline <= pg_catalog.now() then
    raise exception 'decision_deadline_in_past'
      using errcode = '22023', hint = 'L''échéance de validation doit être dans le futur : choisissez-la à la main.';
  end if;
  if v_deadline > v_date then
    raise exception 'publication_deadline_after_date'
      using errcode = '22023', hint = 'L''échéance de validation doit précéder la date de publication.';
  end if;

  -- BAR-466 (2) : révision et type observés figés jusqu'à la fin de l'envoi.
  perform 1
     from public.drive_file_revisions r
    where r.drive_file_id in (select e.drive_file_id from public.decision_elements e
                               where e.version_id = v.id and e.kind = 'media' and e.drive_file_id is not null)
    order by r.drive_file_id
      for share;

  -- BAR-466 (5) : type observé dans Drive (jamais celui annoncé par le client).
  if exists (select 1 from public.decision_elements e
              where e.version_id = v.id and e.kind = 'media'
                and public.decision_element_media_type_invalid(e.drive_file_id, e.media_type)) then
    raise exception 'publication_media_type_invalid'
      using errcode = '22023',
            hint = 'Seules les photos et les vidéos du Drive se publient : retire ce fichier ou choisis-le à nouveau.';
  end if;

  -- BAR-466 (3) : médias du brouillon recalés sur la dernière révision connue.
  for m in
    select e.*
      from public.decision_elements e
      join public.drive_file_revisions r on r.drive_file_id = e.drive_file_id
     where e.version_id = v.id
       and e.kind = 'media'
       and r.revision is not null
       and r.revision is distinct from e.drive_revision
     order by e.position
  loop
    delete from public.decision_elements x where x.id = m.id;
    insert into public.decision_elements (id, decision_id, version_id, kind, position, drive_file_id, file_name,
                                          mime_type, media_type, format, fingerprint)
    values (m.id, m.decision_id, m.version_id, m.kind, m.position, m.drive_file_id, m.file_name,
            m.mime_type, m.media_type, m.format, '');
  end loop;

  v_prev := public.decision_latest_version_id(d.id);
  v_diff := public.publication_diff(d.id);

  update public.decision_versions set is_draft = false where id = v.id;

  -- Report des votes : éléments de même empreinte que dans la version
  -- précédente, dont le contenu n'a pas changé depuis leur création (BAR-466 (4)).
  if v_prev is not null then
    insert into public.decision_element_votes (
      decision_id, version_id, element_id, user_id, voter_email, value, comment, carried_from
    )
    select d.id, v.id, ne.id, vo.user_id, vo.voter_email, vo.value, vo.comment, vo.id
      from public.decision_elements ne
      join public.decision_elements pe on pe.version_id = v_prev and pe.fingerprint = ne.fingerprint
      join public.decision_element_votes vo on vo.element_id = pe.id
     where ne.version_id = v.id
       and not public.decision_element_content_changed(ne.drive_file_id, ne.drive_revision, ne.created_at);
  end if;

  update public.decisions
     set status = 'open', deadline = v_deadline, title = v.title
   where id = d.id;

  return jsonb_build_object('decision_id', d.id, 'version_id', v.id, 'version_number', v.version_number,
                            'deadline', v_deadline, 'diff', v_diff);
end;
$$;

drop function if exists public.decision_element_content_changed(uuid, text, text, timestamptz);
drop function if exists public.decision_element_media_type_invalid(uuid, text, public.media_type);
drop function if exists public.drive_media_record_revisions(uuid, jsonb);
drop function if exists public.band_public_name(text);
drop function if exists public.band_by_slug(text);
-- BAR-1193 : fonctions de support de la bêta (20261230200000), s'il y a lieu.
drop function if exists public.creer_groupe(text, text, text, text);
drop function if exists public.releve_beta(text);
drop function if exists public.supprimer_groupe(text);

-- 2. Déclencheurs band_id_immuable, et trigger d'identité d'une version de travail.
do $$
declare
  r record;
begin
  for r in select g.tgrelid::regclass as tbl, g.tgname from pg_catalog.pg_trigger g
            where g.tgname in ('band_id_immuable', 'aa_band_id_immutable') loop
    execute format('drop trigger if exists %I on %s', r.tgname, r.tbl);
  end loop;
end;
$$;
drop function if exists private.band_id_immuable();
drop function if exists private.band_id_immutable();
drop trigger if exists app_user_identities_set_band_id on public.app_user_identities;
drop function if exists public.app_user_identities_set_band_id();

-- 3. Politiques « même groupe ».
drop policy if exists bands_select_own on public.bands;
do $$
declare
  r record;
begin
  for r in select p.polrelid::regclass as tbl from pg_catalog.pg_policy p where p.polname = 'band_isolation' loop
    execute format('drop policy if exists band_isolation on %s', r.tbl);
  end loop;
end;
$$;

-- 4. Clés étrangères d'origine (sans groupe) ; clés sur voter_email retirées.
alter table private.decision_anonymous_tallies drop constraint if exists decision_anonymous_tallies_decision_id_fkey;
alter table public.decision_element_votes drop constraint if exists decision_element_votes_voter_email_fkey;
alter table public.decision_participations drop constraint if exists decision_participations_voter_email_fkey;
alter table public.concert_captation drop constraint if exists concert_captation_concert_id_fkey;
alter table public.concert_captation drop constraint if exists concert_captation_contact_id_fkey;
alter table public.concert_captation drop constraint if exists concert_captation_created_by_fkey;
alter table public.concert_captation drop constraint if exists concert_captation_transaction_id_fkey;
alter table public.concert_contacts drop constraint if exists concert_contacts_concert_id_fkey;
alter table public.concert_contacts drop constraint if exists concert_contacts_contact_id_fkey;
alter table public.concert_equipment drop constraint if exists concert_equipment_checked_by_fkey;
alter table public.concert_equipment drop constraint if exists concert_equipment_concert_id_fkey;
alter table public.concert_equipment drop constraint if exists concert_equipment_equipment_id_fkey;
alter table public.concert_incomes drop constraint if exists concert_incomes_collected_by_fkey;
alter table public.concert_incomes drop constraint if exists concert_incomes_concert_id_fkey;
alter table public.concert_lineup drop constraint if exists concert_lineup_concert_id_fkey;
alter table public.concert_lineup drop constraint if exists concert_lineup_created_by_fkey;
alter table public.concert_parking drop constraint if exists concert_parking_concert_id_fkey;
alter table public.concert_parking drop constraint if exists concert_parking_created_by_fkey;
alter table public.concert_parking drop constraint if exists concert_parking_transaction_id_fkey;
alter table public.concert_preparation drop constraint if exists concert_preparation_concert_id_fkey;
alter table public.concert_preparation_member_statuses drop constraint if exists concert_preparation_member_statuses_concert_id_fkey;
alter table public.concert_preparation_member_statuses drop constraint if exists concert_preparation_member_statuses_member_email_fkey;
alter table public.concert_transactions drop constraint if exists concert_transactions_concert_id_fkey;
alter table public.concerts drop constraint if exists concerts_contact_id_fkey;
alter table public.concerts drop constraint if exists concerts_created_by_fkey;
alter table public.concerts drop constraint if exists concerts_setlist_id_fkey;
alter table public.concerts drop constraint if exists concerts_venue_id_fkey;
alter table public.contacts drop constraint if exists contacts_created_by_fkey;
alter table public.custom_dictionary drop constraint if exists custom_dictionary_user_id_fkey;
alter table public.decision_comments drop constraint if exists decision_comments_decision_id_fkey;
alter table public.decision_comments drop constraint if exists decision_comments_element_fkey;
alter table public.decision_comments drop constraint if exists decision_comments_version_id_fkey;
alter table public.decision_element_votes drop constraint if exists decision_element_votes_carried_from_fkey;
alter table public.decision_element_votes drop constraint if exists decision_element_votes_element_fkey;
alter table public.decision_elements drop constraint if exists decision_elements_version_fkey;
alter table public.decision_options drop constraint if exists decision_options_version_fkey;
alter table public.decision_participations drop constraint if exists decision_participations_decision_id_fkey;
alter table public.decision_reprise_dates_lot3 drop constraint if exists decision_reprise_dates_lot3_decision_id_fkey;
alter table public.decision_reprise_publications_lot4 drop constraint if exists decision_reprise_publications_lot4_decision_id_fkey;
alter table public.decision_results drop constraint if exists decision_results_decision_id_fkey;
alter table public.decision_results drop constraint if exists decision_results_version_fkey;
alter table public.decision_versions drop constraint if exists decision_versions_decision_id_fkey;
alter table public.decision_votes drop constraint if exists decision_votes_decision_id_fkey;
alter table public.decision_votes drop constraint if exists decision_votes_version_id_decision_id_fkey;
alter table public.equipment drop constraint if exists equipment_created_by_fkey;
alter table public.equipment drop constraint if exists equipment_owner_id_fkey;
alter table public.equipment drop constraint if exists equipment_stored_at_user_id_fkey;
alter table public.publication_comments drop constraint if exists publication_comments_parent_comment_id_fkey;
alter table public.publication_comments drop constraint if exists publication_comments_user_id_fkey;
alter table public.publication_comments drop constraint if exists publication_comments_version_id_fkey;
alter table public.publication_media drop constraint if exists publication_media_version_id_fkey;
alter table public.publication_versions drop constraint if exists publication_versions_created_by_fkey;
alter table public.publication_versions drop constraint if exists publication_versions_previous_version_id_fkey;
alter table public.publication_versions drop constraint if exists publication_versions_publication_id_fkey;
alter table public.publication_votes drop constraint if exists publication_votes_user_id_fkey;
alter table public.publications drop constraint if exists publications_author_id_fkey;
alter table public.push_subscriptions drop constraint if exists push_subscriptions_app_user_email_fkey;
alter table public.setlist_songs drop constraint if exists setlist_songs_setlist_id_fkey;
alter table public.setlist_songs drop constraint if exists setlist_songs_song_id_fkey;
alter table public.setlists drop constraint if exists setlists_created_by_fkey;
alter table public.venue_contacts drop constraint if exists venue_contacts_contact_id_fkey;
alter table public.venue_contacts drop constraint if exists venue_contacts_venue_id_fkey;
alter table public.venues drop constraint if exists venues_created_by_fkey;
alter table private.decision_anonymous_tallies add constraint decision_anonymous_tallies_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.decisions(id) ON DELETE CASCADE;
alter table public.concert_captation add constraint concert_captation_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concert_captation add constraint concert_captation_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;
alter table public.concert_captation add constraint concert_captation_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);
alter table public.concert_captation add constraint concert_captation_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.concert_transactions(id) ON DELETE SET NULL;
alter table public.concert_contacts add constraint concert_contacts_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concert_contacts add constraint concert_contacts_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;
alter table public.concert_equipment add constraint concert_equipment_checked_by_fkey FOREIGN KEY (checked_by) REFERENCES public.app_users(email);
alter table public.concert_equipment add constraint concert_equipment_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concert_equipment add constraint concert_equipment_equipment_id_fkey FOREIGN KEY (equipment_id) REFERENCES public.equipment(id) ON DELETE CASCADE;
alter table public.concert_incomes add constraint concert_incomes_collected_by_fkey FOREIGN KEY (collected_by) REFERENCES public.app_users(email) ON DELETE SET NULL;
alter table public.concert_incomes add constraint concert_incomes_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concert_lineup add constraint concert_lineup_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concert_lineup add constraint concert_lineup_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);
alter table public.concert_parking add constraint concert_parking_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concert_parking add constraint concert_parking_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);
alter table public.concert_parking add constraint concert_parking_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.concert_transactions(id) ON DELETE SET NULL;
alter table public.concert_preparation add constraint concert_preparation_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concert_preparation_member_statuses add constraint concert_preparation_member_statuses_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concert_preparation_member_statuses add constraint concert_preparation_member_statuses_member_email_fkey FOREIGN KEY (member_email) REFERENCES public.app_users(email) ON DELETE CASCADE;
alter table public.concert_transactions add constraint concert_transactions_concert_id_fkey FOREIGN KEY (concert_id) REFERENCES public.concerts(id) ON DELETE CASCADE;
alter table public.concerts add constraint concerts_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;
alter table public.concerts add constraint concerts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);
alter table public.concerts add constraint concerts_setlist_id_fkey FOREIGN KEY (setlist_id) REFERENCES public.setlists(id) ON DELETE SET NULL;
alter table public.concerts add constraint concerts_venue_id_fkey FOREIGN KEY (venue_id) REFERENCES public.venues(id) ON DELETE SET NULL;
alter table public.contacts add constraint contacts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);
alter table public.custom_dictionary add constraint custom_dictionary_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_users(email) ON DELETE CASCADE;
alter table public.decision_comments add constraint decision_comments_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.decisions(id) ON DELETE CASCADE;
alter table public.decision_comments add constraint decision_comments_element_fkey FOREIGN KEY (element_id, version_id, decision_id) REFERENCES public.decision_elements(id, version_id, decision_id) ON DELETE CASCADE;
alter table public.decision_comments add constraint decision_comments_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.decision_versions(id) ON DELETE SET NULL;
alter table public.decision_element_votes add constraint decision_element_votes_carried_from_fkey FOREIGN KEY (carried_from) REFERENCES public.decision_element_votes(id) ON DELETE SET NULL;
alter table public.decision_element_votes add constraint decision_element_votes_element_fkey FOREIGN KEY (element_id, version_id, decision_id) REFERENCES public.decision_elements(id, version_id, decision_id) ON DELETE CASCADE;
alter table public.decision_elements add constraint decision_elements_version_fkey FOREIGN KEY (version_id, decision_id) REFERENCES public.decision_versions(id, decision_id) ON DELETE CASCADE;
alter table public.decision_options add constraint decision_options_version_fkey FOREIGN KEY (version_id, decision_id) REFERENCES public.decision_versions(id, decision_id) ON DELETE CASCADE;
alter table public.decision_participations add constraint decision_participations_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.decisions(id) ON DELETE CASCADE;
alter table public.decision_reprise_dates_lot3 add constraint decision_reprise_dates_lot3_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.decisions(id) ON DELETE CASCADE;
alter table public.decision_reprise_publications_lot4 add constraint decision_reprise_publications_lot4_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.decisions(id) ON DELETE CASCADE;
alter table public.decision_results add constraint decision_results_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.decisions(id) ON DELETE CASCADE;
alter table public.decision_results add constraint decision_results_version_fkey FOREIGN KEY (version_id, decision_id) REFERENCES public.decision_versions(id, decision_id) ON DELETE CASCADE;
alter table public.decision_versions add constraint decision_versions_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.decisions(id) ON DELETE CASCADE;
alter table public.decision_votes add constraint decision_votes_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.decisions(id) ON DELETE CASCADE;
alter table public.decision_votes add constraint decision_votes_version_id_decision_id_fkey FOREIGN KEY (version_id, decision_id) REFERENCES public.decision_versions(id, decision_id) ON DELETE CASCADE;
alter table public.equipment add constraint equipment_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);
alter table public.equipment add constraint equipment_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.app_users(email);
alter table public.equipment add constraint equipment_stored_at_user_id_fkey FOREIGN KEY (stored_at_user_id) REFERENCES public.app_users(email);
alter table public.publication_comments add constraint publication_comments_parent_comment_id_fkey FOREIGN KEY (parent_comment_id) REFERENCES public.publication_comments(id) ON DELETE CASCADE;
alter table public.publication_comments add constraint publication_comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_users(email);
alter table public.publication_comments add constraint publication_comments_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.publication_versions(id) ON DELETE CASCADE;
alter table public.publication_media add constraint publication_media_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.publication_versions(id) ON DELETE CASCADE;
alter table public.publication_versions add constraint publication_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);
alter table public.publication_versions add constraint publication_versions_previous_version_id_fkey FOREIGN KEY (previous_version_id) REFERENCES public.publication_versions(id);
alter table public.publication_versions add constraint publication_versions_publication_id_fkey FOREIGN KEY (publication_id) REFERENCES public.publications(id) ON DELETE CASCADE;
alter table public.publication_votes add constraint publication_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.app_users(email);
alter table public.publications add constraint publications_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.app_users(email);
alter table public.push_subscriptions add constraint push_subscriptions_app_user_email_fkey FOREIGN KEY (app_user_email) REFERENCES public.app_users(email) ON DELETE CASCADE;
alter table public.setlist_songs add constraint setlist_songs_setlist_id_fkey FOREIGN KEY (setlist_id) REFERENCES public.setlists(id) ON DELETE CASCADE;
alter table public.setlist_songs add constraint setlist_songs_song_id_fkey FOREIGN KEY (song_id) REFERENCES public.songs(id) ON DELETE CASCADE;
alter table public.setlists add constraint setlists_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);
alter table public.venue_contacts add constraint venue_contacts_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;
alter table public.venue_contacts add constraint venue_contacts_venue_id_fkey FOREIGN KEY (venue_id) REFERENCES public.venues(id) ON DELETE CASCADE;
alter table public.venues add constraint venues_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.app_users(email);

-- 5. Unicités d'origine (mêmes noms).
alter table public.app_settings drop constraint app_settings_pkey, add constraint app_settings_pkey primary key (key);
alter table public.integration_tokens drop constraint integration_tokens_pkey,
  add constraint integration_tokens_pkey primary key (service);
alter table public.contact_roles drop constraint contact_roles_band_id_label_key,
  add constraint contact_roles_label_key unique (label);
alter table public.gmail_threads drop constraint gmail_threads_band_id_thread_id_key,
  add constraint gmail_threads_thread_id_key unique (thread_id);
alter table public.drive_file_revisions drop constraint drive_file_revisions_pkey,
  add constraint drive_file_revisions_pkey primary key (drive_file_id);
alter table private.decision_anonymous_tallies drop constraint decision_anonymous_tallies_pkey,
  add constraint decision_anonymous_tallies_pkey primary key (decision_id, slot, answer);
alter table public.concert_contacts drop constraint concert_contacts_concert_id_contact_id_key,
  add constraint concert_contacts_concert_id_contact_id_key unique (concert_id, contact_id);
alter table public.concert_equipment drop constraint concert_equipment_concert_id_equipment_id_key,
  add constraint concert_equipment_concert_id_equipment_id_key unique (concert_id, equipment_id);
alter table public.concert_parking drop constraint concert_parking_concert_id_key,
  add constraint concert_parking_concert_id_key unique (concert_id);
alter table public.concert_preparation drop constraint concert_preparation_concert_id_key,
  add constraint concert_preparation_concert_id_key unique (concert_id);
alter table public.concert_preparation_member_statuses drop constraint concert_preparation_member_statuses_concert_member_key,
  add constraint concert_preparation_member_statuses_concert_member_key unique (concert_id, member_email);
drop index public.concert_transactions_source_unique;
create unique index concert_transactions_source_unique
  on public.concert_transactions (concert_id, source_table, source_id)
  where source_table is not null and source_id is not null;
alter table public.custom_dictionary drop constraint custom_dictionary_pkey,
  add constraint custom_dictionary_pkey primary key (user_id, word);
drop index public.decision_element_votes_element_voter_key;
create unique index decision_element_votes_element_voter_key
  on public.decision_element_votes (element_id, voter_email);
alter table public.decision_elements drop constraint decision_elements_fingerprint_key,
  add constraint decision_elements_fingerprint_key unique (version_id, fingerprint);
alter table public.decision_elements drop constraint decision_elements_position_key,
  add constraint decision_elements_position_key unique (version_id, kind, position);
drop index public.decision_elements_un_fichier;
create unique index decision_elements_un_fichier
  on public.decision_elements (version_id, coalesce(drive_file_id, legacy_url))
  where kind = 'media'::public.decision_element_kind;
drop index public.decision_options_version_date_key;
create unique index decision_options_version_date_key
  on public.decision_options (version_id, date_at)
  where date_at is not null;
drop index public.decision_options_version_label_key;
create unique index decision_options_version_label_key
  on public.decision_options (version_id, lower(label))
  where label is not null;
alter table public.decision_options drop constraint decision_options_version_position_key,
  add constraint decision_options_version_position_key unique (version_id, position);
alter table public.decision_participations drop constraint decision_participations_pkey,
  add constraint decision_participations_pkey primary key (decision_id, voter_email);
alter table public.decision_reprise_dates_lot3 drop constraint decision_reprise_dates_lot3_pkey,
  add constraint decision_reprise_dates_lot3_pkey primary key (decision_id);
alter table public.decision_reprise_publications_lot4 drop constraint decision_reprise_publications_lot4_pkey,
  add constraint decision_reprise_publications_lot4_pkey primary key (decision_id);
alter table public.decision_results drop constraint decision_results_pkey,
  add constraint decision_results_pkey primary key (decision_id);
alter table public.decision_versions drop constraint decision_versions_decision_id_version_number_key,
  add constraint decision_versions_decision_id_version_number_key unique (decision_id, version_number);
drop index public.decision_versions_un_brouillon;
create unique index decision_versions_un_brouillon
  on public.decision_versions (decision_id)
  where is_draft;
alter table public.decision_votes drop constraint decision_votes_version_id_user_id_key,
  add constraint decision_votes_version_id_user_id_key unique (version_id, user_id);
drop index public.decision_votes_version_id_voter_email_key;
create unique index decision_votes_version_id_voter_email_key
  on public.decision_votes (version_id, voter_email);
drop index public.decisions_created_by_client_request_id_key;
create unique index decisions_created_by_client_request_id_key
  on public.decisions (created_by, client_request_id)
  where client_request_id is not null;
alter table public.publication_votes drop constraint publication_votes_pkey,
  add constraint publication_votes_pkey primary key (card_id, item_id, user_id);
alter table public.push_subscriptions drop constraint push_subscriptions_user_endpoint_key,
  add constraint push_subscriptions_user_endpoint_key unique (app_user_email, endpoint);
alter table public.venue_contacts drop constraint venue_contacts_venue_id_contact_id_key,
  add constraint venue_contacts_venue_id_contact_id_key unique (venue_id, contact_id);

-- 6. Colonnes band_id (leurs index, clés uniques (…, band_id) et clés vers bands
--    partent avec elles), puis current_band_id() et bands.
do $$
declare
  r record;
begin
  for r in
    select a.attrelid::regclass as tbl
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where a.attname = 'band_id' and not a.attisdropped and c.relkind = 'r'
       and n.nspname in ('public', 'private') and c.relname <> 'bands'
  loop
    execute format('alter table %s drop column band_id', r.tbl);
  end loop;
end;
$$;
drop function if exists public.current_band_id();
drop table if exists public.bands;

commit;

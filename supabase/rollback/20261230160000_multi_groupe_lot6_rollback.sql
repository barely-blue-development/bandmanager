-- Retour arrière de 20261230160000_multi_groupe_lot6 SEULE (BAR-1168).
--
-- Remet les cinq fonctions dans leur état d'avant cette migration :
--   - les trois fonctions du vote anonyme telles que 20261230120000_multi_groupe_base
--     les a définies (versions du lot 5 bornées au groupe). Attention : sur une
--     base qui porte le lot 6 (BAR-877), le vote anonyme Mentions, Classer et
--     Élimination ne marche plus après ce script ;
--   - decision_voters et decision_ballots_hidden dans leur version du lot 6
--     (20261225020100), sans borne de groupe.
-- Il n'a de sens que pour revenir exactement à l'état d'avant cette migration.
--
-- Pour annuler tout le multi-groupe, ne PAS passer par ce script :
-- supabase/rollback/20261230120000_multi_groupe_base_rollback.sql suffit (il
-- remet les versions du lot 6, que cette migration ait été appliquée ou non).
--
-- En prod, ce script s'exécute sous forme d'une NOUVELLE migration (BAR-1153).

begin;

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

  if exists (select 1 from private.decision_anonymous_tallies k
              where k.decision_id = new.id and k.band_id = new.band_id) then
    raise exception 'decision_anonymous_tallies_exist'
      using errcode = 'P0001', hint = 'Les compteurs de cette décision existent déjà.';
  end if;

  insert into private.decision_anonymous_tallies (band_id, decision_id, slot, answer)
  select new.band_id, new.id, s.slot, a.answer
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
     and u.band_id = d.band_id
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
     where k.decision_id = d.id and k.band_id = d.band_id;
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
     where k.decision_id = d.id and k.band_id = d.band_id;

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
          on k.decision_id = d.id and k.band_id = d.band_id and k.slot = o.position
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

  delete from private.decision_anonymous_tallies where decision_id = d.id and band_id = d.band_id;

  update public.decisions set status = 'closed' where id = d.id and status <> 'closed';

  insert into public.decision_results (
    band_id, decision_id, version_id, version_number, vote_system, verdict, tally,
    voters_count, active_members_count, non_voters_count, closed_at, close_reason, closed_by, migrated
  ) values (
    d.band_id,
    d.id,
    v_version.id,
    v_version.version_number,
    d.vote_system,
    v_verdict,
    v_tally,
    v_voters,
    (select count(*)::integer from public.app_users u where u.is_active and u.band_id = d.band_id),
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

  select * into d from public.decisions
   where id = p_decision_id and band_id = (select public.current_band_id())
     for share;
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

  insert into public.decision_participations (band_id, decision_id, voter_email)
  values (d.band_id, d.id, v_email)
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'decision_already_voted'
      using errcode = 'P0001', hint = 'Participation déjà enregistrée.';
  end if;

  update private.decision_anonymous_tallies k
     set n = k.n + 1
    from unnest(v_slots, v_answers) as t(slot, answer)
   where k.decision_id = d.id and k.band_id = d.band_id
     and k.slot = t.slot
     and k.answer = t.answer;
  get diagnostics v_n = row_count;
  if v_n <> cardinality(v_slots) then
    raise exception 'decision_ballot_invalid'
      using errcode = '22023', hint = 'Bulletin invalide.';
  end if;
end;
$$;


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


commit;

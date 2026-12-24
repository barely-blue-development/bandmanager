-- Décisions lot 6 (BAR-877 ; cadrage BAR-874 rév. 4 ; note de conception
-- BAR-877 « conception » §6 ; avis sécurité BAR-878 §4 : L6-1 à L6-10, R1,
-- K1 à K5) : Mentions, Classer et Élimination en vote anonyme, sur le moteur du
-- lot 5 (compteurs additifs, participation sans contenu, résultat à la clôture
-- seulement et à partir de 3 participants).
--
-- 1. Compteurs (L6-1, L6-2) : même table private.decision_anonymous_tallies,
--    une ligne = une information élémentaire, positions 1 à 10 (B4) :
--      Mentions      (position, mention_0 … mention_5)                     60 lignes
--      Classer       (position, rank_1 … rank_10)                         100 lignes
--      Élimination   (position A, before_k : A placée avant la position k) 90 lignes
--    Aucun compteur par permutation ni par combinaison. Lignes créées à zéro
--    par private.decision_anonymous_open, jamais par un vote, supprimées à toute
--    clôture (K3). CHECK fermés.
-- 2. Systèmes autorisés en anonyme (L6-6) : les 4 du lot 5 et les 3 du lot 6
--    (decisions_anonymous_systems, decisions_garde_moteur,
--    decision_anonymous_open). « Valider un contenu » reste refusé.
-- 3. cast_anonymous_ballot (L6-3, R1, K1, K2) : bulletin de même forme qu'en
--    nominatif, validé en entier avant toute écriture ; une seule requête met
--    à jour TOUTES les lignes de la décision (n + 1 ou n + 0) ; nombre de lignes
--    et somme des incréments comptés sur le RETURNING, sinon tout est annulé.
--    Erreur unique decision_ballot_invalid.
-- 4. Clôture (L6-4, L6-5, L6-10) : cohérence des compteurs vérifiée avant tout
--    calcul (sinon decision_anonymous_tally_inconsistent, rien n'est publié),
--    puis calcul commun du lot 6 (private.decision_*_result).
--
-- Les décisions nominatives et les systèmes du lot 5 ne changent pas.
-- Retour arrière : supabase/rollback/20261224200200_decisions_lot6_anonyme_rollback.sql.

-- ---------------------------------------------------------------------------
-- 1. Compteurs
-- ---------------------------------------------------------------------------

-- Cases d'un système du lot 6 : la liste exacte des lignes créées à
-- l'ouverture, et attendues à la clôture (une seule définition).
create function private.decision_anonymous_lot6_cells(p_system public.decision_vote_system)
returns table (slot smallint, answer text)
language sql
immutable
set search_path = ''
as $$
  select s::smallint, a.answer
    from generate_series(1, 10) s
    cross join lateral unnest(
      case p_system
        when 'majority_judgment' then
          array['mention_0', 'mention_1', 'mention_2', 'mention_3', 'mention_4', 'mention_5']
        when 'ranking' then
          array['rank_1', 'rank_2', 'rank_3', 'rank_4', 'rank_5',
                'rank_6', 'rank_7', 'rank_8', 'rank_9', 'rank_10']
        when 'elimination' then
          array(select 'before_' || k from generate_series(1, 10) k where k <> s order by k)
      end) as a(answer)
   order by 1, 2;
$$;
revoke all on function private.decision_anonymous_lot6_cells(public.decision_vote_system)
  from public, anon, authenticated, service_role;

-- CHECK fermés : 38 réponses (12 du lot 5, 26 du lot 6) ; pour le lot 6,
-- position 1 à 10 et « avant soi-même » impossible.
alter table private.decision_anonymous_tallies drop constraint decision_anonymous_tallies_answer_check;
alter table private.decision_anonymous_tallies
  add constraint decision_anonymous_tallies_answer_check check (answer in (
    'approve', 'reject', 'abstain', 'yes', 'maybe', 'no', 'selected', '1', '2', '3', '4', '5',
    'mention_0', 'mention_1', 'mention_2', 'mention_3', 'mention_4', 'mention_5',
    'rank_1', 'rank_2', 'rank_3', 'rank_4', 'rank_5', 'rank_6', 'rank_7', 'rank_8', 'rank_9', 'rank_10',
    'before_1', 'before_2', 'before_3', 'before_4', 'before_5',
    'before_6', 'before_7', 'before_8', 'before_9', 'before_10'));
alter table private.decision_anonymous_tallies
  add constraint decision_anonymous_tallies_lot6_check check (
    answer in ('approve', 'reject', 'abstain', 'yes', 'maybe', 'no', 'selected', '1', '2', '3', '4', '5')
    or (slot between 1 and 10 and answer <> 'before_' || slot::text));

comment on table private.decision_anonymous_tallies is
  'BAR-410 / BAR-877 : compteurs d''une décision anonyme ouverte. slot 0 : Pour/Contre ; '
  'slot 1 à 30 : position de l''option dans la version (1 à 10 pour Mentions, Classer, Élimination). '
  'Créés à zéro quand la décision devient anonyme, incrémentés par public.cast_anonymous_ballot, '
  'supprimés à la clôture.';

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
revoke all on function private.decision_anonymous_open() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Systèmes autorisés en anonyme (L6-6)
-- ---------------------------------------------------------------------------
alter table public.decisions drop constraint decisions_anonymous_systems;
alter table public.decisions
  add constraint decisions_anonymous_systems
  check (privacy = 'nominative'
         or vote_system in ('approve_reject', 'availability', 'choice', 'rating',
                            'majority_judgment', 'ranking', 'elimination'));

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
       and new.vote_system not in ('approve_reject', 'availability', 'choice', 'rating',
                                   'majority_judgment', 'ranking', 'elimination') then
      raise exception 'decision_privacy_system_unavailable'
        using errcode = '22023',
              hint = 'Le vote anonyme n''existe pas pour Valider un contenu.';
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
    if new.vote_system not in ('approve_reject', 'availability', 'choice', 'rating',
                               'majority_judgment', 'ranking', 'elimination') then
      raise exception 'decision_privacy_system_unavailable'
        using errcode = '22023',
              hint = 'Le vote anonyme n''existe pas pour Valider un contenu.';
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

-- ---------------------------------------------------------------------------
-- 3. Vote anonyme
-- ---------------------------------------------------------------------------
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
revoke all on function public.cast_anonymous_ballot(uuid, uuid, jsonb) from public, anon;
grant execute on function public.cast_anonymous_ballot(uuid, uuid, jsonb) to authenticated;

comment on function public.cast_anonymous_ballot(uuid, uuid, jsonb) is
  'BAR-410 / BAR-877 : vote sur une décision anonyme, bulletin entier en un appel. '
  'Pour/Contre {"vote": "approve"|"reject"|"abstain"} ; Disponibilités {"availability": {option_id: "yes"|"maybe"|"no"}} ; '
  'Choisir {"options": [option_id, …]} ; Noter {"ratings": {option_id: 1..5}} (toutes les options) ; '
  'Mentions {"mentions": {option_id: 0..5}} (toutes les options, entier JSON) ; '
  'Classer et Élimination {"ranking": [option_id, …]} (toutes les options, chacune une fois). '
  'Clés en double dans un objet JSON : jsonb les fusionne avant l''appel et la dernière valeur l''emporte, '
  'une option garde donc une seule réponse (accepté, avis sécurité BAR-878 §4). '
  'Erreurs : decision_vote_not_member, decision_not_found, decision_not_anonymous, decision_closed, '
  'decision_deadline_passed, decision_version_outdated, decision_ballot_invalid, decision_already_voted.';

-- ---------------------------------------------------------------------------
-- 4. Clôture
-- ---------------------------------------------------------------------------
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
revoke all on function private.decision_freeze_anonymous(public.decisions, public.decision_close_reason, uuid, timestamptz)
  from public, anon, authenticated, service_role;

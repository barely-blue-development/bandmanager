-- Décisions lot 6 (BAR-877 ; cadrage BAR-874 rév. 3 ; note de conception
-- BAR-877 « conception » ; avis sécurité BAR-878, L6-9) : systèmes Mentions
-- (majority_judgment), Classer (ranking) et Élimination (elimination), mode
-- nominatif, sur le moteur des lots 2 à 4.
--
-- 1. Bornes B4 : de 3 à 10 options, chacune avec un libellé, pour les trois
--    systèmes. Imposées par add_decision_version (donc create_decision), par
--    decision_options_garde (écriture directe : 11e option, position > 10,
--    suppression sous 3) et au vote (version hors bornes : aucun bulletin).
--    Code : decision_options_bounds.
-- 2. Bulletin complet obligatoire (B3), validé par le trigger
--    decision_votes_ouverts (decision_choice_error), donc aussi en écriture
--    directe dans la table :
--      majority_judgment  {"mentions": {"<option_id>": 0..5, ...}}  une mention
--                         (entier 0 = À rejeter … 5 = Très bien) pour CHAQUE option ;
--      ranking / elimination  {"ranking": ["<option_id>", ...]}  permutation de
--                         TOUTES les options, de la préférée à la moins aimée.
--    Bulletin vide refusé (decision_choice_required) : ce n'est pas un retrait
--    pour ces systèmes ; le retrait passe par retract_decision_vote.
-- 3. Calcul écrit une seule fois, sur des compteurs additifs (schéma private,
--    fonctions IMMUTABLE sans aucun droit pour les rôles de l'API) :
--    private.decision_mj_result, private.decision_ranking_result,
--    private.decision_elimination_result. En nominatif, decision_compute_result
--    construit les compteurs à partir des bulletins ; le mode anonyme
--    (20261225020200) les lira dans ses compteurs privés.
-- 4. B7 / L6-9 : pendant le vote, un membre ne lit que SON bulletin pour ces
--    trois systèmes (policy de lecture de decision_votes, qui appelle
--    decision_ballots_hidden, écrite pour échouer fermée) ; la participation
--    (x/N, « A voté ») vient de decision_voters, sans contenu. Après la clôture,
--    les bulletins redeviennent lisibles. Les autres systèmes gardent leur
--    résultat provisoire.
--
-- Compatibilité : additive pour les systèmes existants (mêmes contrôles, mêmes
-- codes, même lecture). Retour arrière :
-- supabase/rollback/20261225020100_decisions_lot6_nominatif_rollback.sql.

-- ---------------------------------------------------------------------------
-- 1. Bornes B4
-- ---------------------------------------------------------------------------

create or replace function public.add_decision_version(p_decision_id uuid, p_version jsonb default '{}'::jsonb)
returns public.decision_versions
language plpgsql
set search_path = ''
as $$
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

  select d.vote_system into v_system from public.decisions d where d.id = p_decision_id;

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
    -- Lot 6 (B4) : 10 options au plus, contrôlé avant toute écriture.
    if v_system in ('majority_judgment', 'ranking', 'elimination')
       and jsonb_array_length(j->'options') > 10 then
      raise exception 'decision_options_bounds'
        using errcode = '22023', hint = 'Ce système de vote demande de 3 à 10 options.';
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

  if v_system is not null and v_system <> 'approve_reject' then
    select count(*)::integer into v_n from public.decision_options o where o.version_id = v.id;
    if v_system in ('majority_judgment', 'ranking', 'elimination') then
      if v_n < 3 or v_n > 10 then
        raise exception 'decision_options_bounds'
          using errcode = '22023', hint = 'Ce système de vote demande de 3 à 10 options.';
      end if;
    elsif v_n < (case when v_system = 'choice' then 2 else 1 end) then
      raise exception 'decision_options_required'
        using errcode = '22023',
              hint = case when v_system = 'choice' then 'Proposez au moins 2 options.'
                          when v_system = 'availability' then 'Proposez au moins une date.'
                          else 'Proposez au moins une option à noter.' end;
    end if;
  end if;

  return v;
end;
$$;

create or replace function public.decision_options_garde()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  o public.decision_options := case when tg_op = 'DELETE' then old else new end;
  v_system public.decision_vote_system;
  v_deadline timestamptz;
  v_others integer;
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

  select count(*)::integer into v_others
    from public.decision_options x
   where x.version_id = o.version_id and x.id <> o.id;

  if tg_op = 'INSERT' then
    if v_system in ('approve_reject', 'element_review')
       or (v_system = 'availability' and o.date_at is null)
       or (v_system in ('choice', 'rating', 'majority_judgment', 'ranking', 'elimination') and o.label is null) then
      raise exception 'decision_options_invalid'
        using errcode = '22023',
              hint = 'Les options ne correspondent pas au système de vote (une date par option pour Disponibilités, un libellé sinon).';
    end if;
    -- Lot 6 (B4) : 10 options au plus, aux positions 1 à 10 (cases des compteurs anonymes).
    if v_system in ('majority_judgment', 'ranking', 'elimination')
       and (o.position > 10 or v_others >= 10) then
      raise exception 'decision_options_bounds'
        using errcode = '22023', hint = 'Ce système de vote demande de 3 à 10 options.';
    end if;
  elsif v_system in ('majority_judgment', 'ranking', 'elimination') then
    if v_others < 3 then
      raise exception 'decision_options_bounds'
        using errcode = '22023', hint = 'Ce système de vote demande de 3 à 10 options.';
    end if;
  elsif v_system not in ('approve_reject', 'element_review')
        and v_others < (case when v_system = 'choice' then 2 else 1 end) then
    raise exception 'decision_options_required'
      using errcode = '22023',
            hint = case when v_system = 'choice' then 'Gardez au moins 2 options.'
                        when v_system = 'availability' then 'Gardez au moins une date.'
                        else 'Gardez au moins une option à noter.' end;
  end if;

  return o;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Bulletin complet obligatoire (B3)
-- ---------------------------------------------------------------------------

create or replace function public.decision_choice_error(
  p_version_id uuid,
  p_system public.decision_vote_system,
  p_allow_multiple boolean,
  p_choice jsonb
)
returns text
language plpgsql
stable
set search_path = ''
as $$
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

  -- Lot 6 : bulletin COMPLET (B3). Version de 3 à 10 options à libellé, aux
  -- positions 1 à 10 (B4) ; sinon aucun bulletin n'est accepté.
  if p_system in ('majority_judgment', 'ranking', 'elimination') then
    if pg_catalog.cardinality(v_ids) not between 3 and 10
       or exists (select 1 from public.decision_options o
                   where o.version_id = p_version_id and (o.label is null or o.position > 10)) then
      return 'decision_options_invalid';
    end if;

    if p_system = 'majority_judgment' then
      v_sel := p_choice -> 'mentions';
      if array(select jsonb_object_keys(p_choice)) <> array['mentions'] or jsonb_typeof(v_sel) <> 'object' then
        return 'decision_choice_invalid';
      end if;
      -- Identifiants comparés en texte à la forme canonique : une autre écriture
      -- du même UUID est une option inconnue.
      if exists (select 1 from jsonb_each(v_sel) e where not (e.key = any (v_ids))) then
        return 'decision_choice_unknown_option';
      end if;
      -- Entier de 0 (À rejeter) à 5 (Très bien) : -1, 6, 1.0, "4", true et null sont refusés.
      if exists (select 1 from jsonb_each(v_sel) e
                  where jsonb_typeof(e.value) <> 'number' or (e.value::text) !~ '^[0-5]$') then
        return 'decision_mention_out_of_range';
      end if;
      if v_sel = '{}'::jsonb then
        return 'decision_choice_required';
      end if;
      if (select count(*) from jsonb_object_keys(v_sel)) <> pg_catalog.cardinality(v_ids) then
        return 'decision_choice_incomplete';
      end if;
      return null;
    end if;

    -- Classer et Élimination : même bulletin (B2).
    v_sel := p_choice -> 'ranking';
    if array(select jsonb_object_keys(p_choice)) <> array['ranking'] or jsonb_typeof(v_sel) <> 'array' then
      return 'decision_choice_invalid';
    end if;
    if exists (select 1 from jsonb_array_elements(v_sel) e where jsonb_typeof(e) <> 'string') then
      return 'decision_choice_invalid';
    end if;
    if exists (select 1 from jsonb_array_elements_text(v_sel) e where not (e = any (v_ids))) then
      return 'decision_choice_unknown_option';
    end if;
    v_n := jsonb_array_length(v_sel);
    if v_n = 0 then
      return 'decision_choice_required';
    end if;
    if v_n <> (select count(distinct e) from jsonb_array_elements_text(v_sel) e) then
      return 'decision_ranking_duplicate';
    end if;
    if v_n <> pg_catalog.cardinality(v_ids) then
      return 'decision_choice_incomplete';
    end if;
    return null;
  end if;

  return 'decision_choice_invalid';
end;
$$;

create or replace function public.decision_ballot_complete(
  p_version_id uuid,
  p_system public.decision_vote_system,
  p_vote public.decision_vote_value,
  p_choice jsonb
)
returns boolean
language sql
stable
set search_path = ''
as $$
  select case
    when p_system = 'approve_reject' then p_vote is not null
    when p_system = 'choice' then coalesce(jsonb_typeof(p_choice -> 'options') = 'array'
                                           and jsonb_array_length(p_choice -> 'options') > 0, false)
    when p_system in ('majority_judgment', 'ranking', 'elimination') then
      public.decision_choice_error(p_version_id, p_system, false, p_choice) is null
    else coalesce(jsonb_typeof(p_choice -> (case p_system when 'availability' then 'availability' else 'ratings' end)) = 'object', false)
         and exists (select 1 from public.decision_options o where o.version_id = p_version_id)
         and not exists (
               select 1 from public.decision_options o
                where o.version_id = p_version_id
                  and not ((p_choice -> (case p_system when 'availability' then 'availability' else 'ratings' end)) ? o.id::text))
  end;
$$;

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
                     when 'decision_choice_required' then
                       case when v_system in ('majority_judgment', 'ranking', 'elimination')
                            then 'Le bulletin est vide : pour retirer son vote, utiliser retract_decision_vote.'
                            else 'Le bulletin est vide : pour retirer son vote, utiliser cast_decision_ballot ou retract_decision_vote.' end
                     when 'decision_options_missing' then 'Cette version ne propose aucune option.'
                     when 'decision_options_invalid' then 'Les options de cette version ne correspondent pas au système de vote.'
                     when 'decision_choice_unknown_option' then 'Le bulletin vise une option qui n''existe pas dans cette version.'
                     when 'decision_choice_invalid_value' then 'Réponse attendue pour chaque date : yes, maybe ou no.'
                     when 'decision_choice_single_only' then 'Une seule option peut être choisie.'
                     when 'decision_rating_out_of_range' then 'Chaque note est un entier de 1 à 5.'
                     when 'decision_mention_out_of_range' then 'Chaque mention est un entier de 0 (À rejeter) à 5 (Très bien).'
                     when 'decision_ranking_duplicate' then 'Chaque option est classée une seule fois.'
                     when 'decision_choice_incomplete' then 'Le bulletin doit porter sur toutes les options de la version.'
                     else 'Ce choix ne correspond pas au système de vote de la décision.'
                   end;
  end if;

  return new;
end;
$$;

comment on function public.cast_decision_ballot(uuid, uuid, jsonb) is
  'Bulletin nominatif complet, remplace le précédent. Lot 6 (BAR-877) : Mentions {"mentions": {option_id: 0..5}} '
  '(toutes les options, entier JSON), Classer et Élimination {"ranking": [option_id, …]} (toutes les options, '
  'chacune une fois). Clés en double dans un objet JSON : jsonb les fusionne avant l''appel et la dernière '
  'valeur l''emporte, une option garde donc une seule mention (accepté, avis sécurité BAR-878 §4).';

-- ---------------------------------------------------------------------------
-- 3. Calcul, à partir de compteurs additifs (cadrage §2 à §4)
-- ---------------------------------------------------------------------------
-- Entrées communes : p_options = options de la version, dans l'ordre des
-- positions, [{option_id, position, label, date_at}] ; p_voters = V.

-- Mentions (§2). p_counts[(i - 1) * 6 + m + 1] = nombre de votants qui donnent
-- la mention m (0 = À rejeter … 5 = Très bien) à la i-ème option.
create or replace function private.decision_mj_result(
  p_options jsonb,
  p_counts integer[],
  p_voters integer,
  out verdict public.decision_verdict,
  out tally jsonb
)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_n integer := jsonb_array_length(p_options);
  v_keys text[] := '{}';
  v_cnt integer[];
  v_key text;
  v_need integer;
  v_acc integer;
  v_found integer;
  v_rows jsonb;
  v_best jsonb;
  v_best_mention integer;
  v_support integer;
  v_head integer;
  i integer;
  k integer;
  m integer;
begin
  if pg_catalog.cardinality(p_counts) is distinct from v_n * 6 then
    raise exception 'decision_compute_counts_invalid' using errcode = 'XX000';
  end if;

  if p_voters = 0 then
    verdict := 'no_result';
    tally := jsonb_build_object(
      'system', 'majority_judgment', 'voters', 0,
      'top_option_ids', '[]'::jsonb, 'best_option_ids', '[]'::jsonb,
      'best_mention', null, 'winner_support', null,
      'options', coalesce((
        select jsonb_agg(e.value || jsonb_build_object(
                 'rank', null, 'majority_mention', null,
                 'profile', to_jsonb(p_counts[(e.ord::integer - 1) * 6 + 1 : (e.ord::integer - 1) * 6 + 6]))
                 order by e.ord)
          from jsonb_array_elements(p_options) with ordinality e(value, ord)), '[]'::jsonb));
    return;
  end if;

  -- Suite des mentions majoritaires de chaque option : avec k mentions
  -- restantes, la (k / 2 + 1)-ième meilleure (médiane basse) ; on la retire et
  -- on recommence. Le départage compare ces suites dans l'ordre lexicographique.
  -- Une suite est codée par un chiffre (0 à 5) par retrait, toutes de longueur V.
  for i in 1 .. v_n loop
    v_cnt := p_counts[(i - 1) * 6 + 1 : (i - 1) * 6 + 6];
    if (select sum(x) from unnest(v_cnt) x) is distinct from p_voters::bigint
       or exists (select 1 from unnest(v_cnt) x where x < 0) then
      raise exception 'decision_compute_counts_invalid' using errcode = 'XX000';
    end if;
    v_key := '';
    for k in reverse p_voters .. 1 loop
      v_need := k / 2 + 1;
      v_acc := 0;
      v_found := null;
      for m in reverse 5 .. 0 loop
        v_acc := v_acc + v_cnt[m + 1];
        if v_acc >= v_need then
          v_found := m;
          exit;
        end if;
      end loop;
      v_key := v_key || v_found::text;
      v_cnt[v_found + 1] := v_cnt[v_found + 1] - 1;
    end loop;
    v_keys := v_keys || v_key;
  end loop;

  with o as (
    select e.value as opt, e.ord::integer as i, v_keys[e.ord::integer] as k
      from jsonb_array_elements(p_options) with ordinality e(value, ord)
  ),
  r as (
    select o.*,
           rank() over (order by o.k collate "C" desc) as rnk,
           row_number() over (order by o.k collate "C" desc, (o.opt ->> 'position')::integer) as ord
      from o
  )
  select jsonb_agg(r.opt || jsonb_build_object(
                     'rank', r.rnk,
                     'majority_mention', substr(r.k, 1, 1)::integer,
                     'profile', to_jsonb(p_counts[(r.i - 1) * 6 + 1 : (r.i - 1) * 6 + 6]))
                   order by r.ord),
         jsonb_agg(r.opt -> 'option_id' order by r.ord) filter (where r.rnk = 1),
         min(substr(r.k, 1, 1)::integer) filter (where r.ord = 1),
         min(r.i) filter (where r.ord = 1)
    into v_rows, v_best, v_best_mention, v_head
    from r;

  -- B5 (rév. 3) : vérifié sur la meilleure mention majoritaire, avant le
  -- départage (qui ne peut pas la faire monter). Égalité comprise.
  if v_best_mention < 2 then
    verdict := 'rejected';
  elsif jsonb_array_length(v_best) > 1 then
    verdict := 'tie';
  else
    verdict := 'selected';
    select sum(p_counts[(v_head - 1) * 6 + x + 1])::integer into v_support
      from generate_series(v_best_mention, 5) x;
  end if;

  tally := jsonb_build_object(
    'system', 'majority_judgment',
    'voters', p_voters,
    'top_option_ids', case when verdict = 'rejected' then '[]'::jsonb else v_best end,
    'best_option_ids', v_best,
    'best_mention', v_best_mention,
    'winner_support', v_support,
    'options', v_rows
  );
end;
$$;

-- Classer (§3). p_counts[(i - 1) * N + r] = nombre de votants qui placent la
-- i-ème option au rang r (1 = préférée). p_anonymous : nombre de 1res places
-- publié seulement pour les options à égalité de points en tête (P), et
-- seulement si les 1res places ont servi au départage, c'est-à-dire si elles
-- diffèrent entre ces options (first_places_tiebreak, L6-10, note de conception
-- §5). Le départage peut n'être que partiel : A et B à 2 1res places, C à 1,
-- donne le verdict tie [A, B] et publie les 1res places de A, B et C, qui
-- expliquent le rang 3 de C. Égalité persistante sur toute P : rien de publié.
-- En nominatif : pour toutes les options.
create or replace function private.decision_ranking_result(
  p_options jsonb,
  p_counts integer[],
  p_voters integer,
  p_anonymous boolean,
  out verdict public.decision_verdict,
  out tally jsonb
)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_n integer := jsonb_array_length(p_options);
  v_rows jsonb;
  v_top jsonb;
  v_tiebreak boolean;
begin
  if pg_catalog.cardinality(p_counts) is distinct from v_n * v_n
     or exists (select 1 from unnest(p_counts) x where x < 0) then
    raise exception 'decision_compute_counts_invalid' using errcode = 'XX000';
  end if;

  if p_voters = 0 then
    verdict := 'no_result';
    tally := jsonb_build_object(
      'system', 'ranking', 'voters', 0, 'max_points', 0,
      'top_option_ids', '[]'::jsonb, 'first_places_tiebreak', false,
      'options', coalesce((
        select jsonb_agg(e.value || jsonb_build_object(
                 'rank', null, 'points', 0,
                 'first_places', case when p_anonymous then null else 0 end)
                 order by e.ord)
          from jsonb_array_elements(p_options) with ordinality e(value, ord)), '[]'::jsonb));
    return;
  end if;

  with o as (
    select e.value as opt, e.ord::integer as i, (e.value ->> 'position')::integer as pos
      from jsonb_array_elements(p_options) with ordinality e(value, ord)
  ),
  s as (
    select o.*,
           (select coalesce(sum(p_counts[(o.i - 1) * v_n + r] * (v_n - r)), 0)
              from generate_series(1, v_n) r)::integer as pts,
           p_counts[(o.i - 1) * v_n + 1] as firsts
      from o
  ),
  p as (select s.* from s where s.pts = (select max(s2.pts) from s s2)),
  t as (select p.* from p where p.firsts = (select max(p2.firsts) from p p2)),
  flags as (
    select (select count(*) from p) >= 2
           and (select count(distinct p.firsts) from p) > 1 as tiebreak
  ),
  r as (
    select s.*,
           exists (select 1 from t where t.i = s.i) as in_t,
           exists (select 1 from p where p.i = s.i) as in_p
      from s
  ),
  ranked as (
    select r.*,
           case when r.in_t then 1
                else (select count(*) from t)::integer
                     + (select count(*) from r r2 where not r2.in_t and r2.pts > r.pts)::integer + 1
           end as rnk
      from r
  )
  select jsonb_agg(ranked.opt || jsonb_build_object(
                     'rank', ranked.rnk,
                     'points', ranked.pts,
                     'first_places', case when not p_anonymous then ranked.firsts
                                          when (select f.tiebreak from flags f) and ranked.in_p then ranked.firsts
                                     end)
                   order by ranked.in_t desc, ranked.pts desc, ranked.pos),
         jsonb_agg(ranked.opt -> 'option_id' order by ranked.pos) filter (where ranked.in_t),
         (select f.tiebreak from flags f)
    into v_rows, v_top, v_tiebreak
    from ranked;

  verdict := case when jsonb_array_length(v_top) = 1 then 'selected' else 'tie' end;
  tally := jsonb_build_object(
    'system', 'ranking',
    'voters', p_voters,
    'max_points', (v_n - 1) * p_voters,
    'top_option_ids', v_top,
    'first_places_tiebreak', v_tiebreak,
    'options', v_rows
  );
end;
$$;

-- Élimination (§4, méthode de Baldwin). p_pairs[(i - 1) * N + j] = nombre de
-- votants qui placent la i-ème option avant la j-ième (0 si i = j). Les points
-- d'une option à un tour = somme de ses duels contre les options restantes.
create or replace function private.decision_elimination_result(
  p_options jsonb,
  p_pairs integer[],
  p_voters integer,
  out verdict public.decision_verdict,
  out tally jsonb
)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_n integer := jsonb_array_length(p_options);
  v_ids jsonb[];
  v_rem integer[];
  v_pts integer[];
  v_min integer;
  v_losers integer[];
  v_reason text;
  v_duel jsonb;
  v_rounds jsonb := '[]'::jsonb;
  v_round integer := 0;
  v_final jsonb;
  v_top jsonb;
  v_opts jsonb;
  i integer;
  j integer;
  x integer;
  y integer;
begin
  if pg_catalog.cardinality(p_pairs) is distinct from v_n * v_n
     or exists (select 1 from unnest(p_pairs) z where z < 0) then
    raise exception 'decision_compute_counts_invalid' using errcode = 'XX000';
  end if;

  select array_agg(e.value -> 'option_id' order by e.ord),
         jsonb_agg(e.value order by e.ord)
    into v_ids, v_opts
    from jsonb_array_elements(p_options) with ordinality e(value, ord);

  if p_voters = 0 then
    verdict := 'no_result';
    tally := jsonb_build_object(
      'system', 'elimination', 'voters', 0, 'top_option_ids', '[]'::jsonb,
      'final_round', null, 'final_duel', null, 'rounds', '[]'::jsonb,
      'options', coalesce(v_opts, '[]'::jsonb));
    return;
  end if;

  v_rem := array(select generate_series(1, v_n));
  loop
    v_round := v_round + 1;
    v_pts := array_fill(0, array[v_n]);
    foreach i in array v_rem loop
      foreach j in array v_rem loop
        if i <> j then
          v_pts[i] := v_pts[i] + p_pairs[(i - 1) * v_n + j];
        end if;
      end loop;
    end loop;

    select min(v_pts[r]) into v_min from unnest(v_rem) r;
    v_losers := array(select r from unnest(v_rem) r where v_pts[r] = v_min order by r);
    v_duel := null;

    if pg_catalog.cardinality(v_losers) = pg_catalog.cardinality(v_rem) then
      -- Toutes les restantes à égalité (dont un duel final nul) : égalité, aucune
      -- option retenue (B6) ; les éliminer toutes est interdit.
      v_reason := 'tie';
      v_losers := '{}';
    elsif pg_catalog.cardinality(v_losers) = 2 then
      x := v_losers[1];
      y := v_losers[2];
      v_duel := jsonb_build_array(
        jsonb_build_object('option_id', v_ids[x], 'votes', p_pairs[(x - 1) * v_n + y]),
        jsonb_build_object('option_id', v_ids[y], 'votes', p_pairs[(y - 1) * v_n + x]));
      if p_pairs[(x - 1) * v_n + y] > p_pairs[(y - 1) * v_n + x] then
        v_losers := array[y];
        v_reason := 'lost_duel';
      elsif p_pairs[(y - 1) * v_n + x] > p_pairs[(x - 1) * v_n + y] then
        v_losers := array[x];
        v_reason := 'lost_duel';
      else
        v_reason := 'tied_duel'; -- duel nul : éliminées ensemble
      end if;
    elsif pg_catalog.cardinality(v_losers) >= 3 then
      v_reason := 'tied_several';
    elsif pg_catalog.cardinality(v_rem) = 2 then
      v_reason := 'final_duel';
    else
      v_reason := 'fewest_points';
    end if;

    v_rounds := v_rounds || jsonb_build_array(jsonb_build_object(
      'round', v_round,
      'points', (select jsonb_agg(jsonb_build_object('option_id', v_ids[r], 'points', v_pts[r]) order by r)
                   from unnest(v_rem) r),
      'eliminated_option_ids', coalesce((select jsonb_agg(v_ids[r] order by r) from unnest(v_losers) r), '[]'::jsonb),
      'reason', v_reason,
      'duel', v_duel));

    if v_reason = 'tie' then
      verdict := 'tie';
      select jsonb_agg(v_ids[r] order by r) into v_top from unnest(v_rem) r;
      exit;
    end if;

    if v_reason = 'final_duel' then
      j := v_losers[1];
      i := (select r from unnest(v_rem) r where r <> j);
      v_final := jsonb_build_object(
        'option_id', v_ids[i], 'opponent_option_id', v_ids[j],
        'for', p_pairs[(i - 1) * v_n + j], 'against', p_pairs[(j - 1) * v_n + i]);
    end if;

    v_rem := array(select r from unnest(v_rem) r where r <> all (v_losers) order by r);
    if pg_catalog.cardinality(v_rem) = 1 then
      verdict := 'selected';
      v_top := jsonb_build_array(v_ids[v_rem[1]]);
      exit;
    end if;
  end loop;

  tally := jsonb_build_object(
    'system', 'elimination',
    'voters', p_voters,
    'top_option_ids', v_top,
    'final_round', v_round,
    'final_duel', v_final,
    'rounds', v_rounds,
    'options', v_opts
  );
end;
$$;

revoke all on function private.decision_mj_result(jsonb, integer[], integer)
  from public, anon, authenticated, service_role;
revoke all on function private.decision_ranking_result(jsonb, integer[], integer, boolean)
  from public, anon, authenticated, service_role;
revoke all on function private.decision_elimination_result(jsonb, integer[], integer)
  from public, anon, authenticated, service_role;

-- decision_compute_result : branche lot 6 (bulletins complets de la version,
-- convertis en compteurs). Systèmes des lots 3 : corps inchangé.
create or replace function public.decision_compute_result(
  p_version_id uuid,
  p_system public.decision_vote_system,
  p_allow_multiple boolean default false,
  out verdict public.decision_verdict,
  out tally jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_voters integer;
  v_rows jsonb;
  v_top jsonb;
  v_opts jsonb;
  v_n integer;
  v_counts integer[];
  v_ballots jsonb[];
begin
  if p_system = 'approve_reject' then
    raise exception 'decision_compute_result : approve_reject est calculé par decision_freeze_result';
  end if;

  if p_system in ('majority_judgment', 'ranking', 'elimination') then
    select coalesce(jsonb_agg(jsonb_build_object('option_id', o.id, 'position', o.position,
                                                 'label', o.label, 'date_at', o.date_at)
                              order by o.position), '[]'::jsonb),
           count(*)::integer
      into v_opts, v_n
      from public.decision_options o where o.version_id = p_version_id;

    -- Votant = bulletin complet sur la version (cadrage §1) ; la base n'en
    -- stocke pas d'autre, le filtre reste une garantie.
    v_ballots := array(
      select vo.choice from public.decision_votes vo
       where vo.version_id = p_version_id
         and public.decision_choice_error(p_version_id, p_system, false, vo.choice) is null);
    v_voters := coalesce(pg_catalog.cardinality(v_ballots), 0);

    if p_system = 'majority_judgment' then
      select coalesce(array_agg(
               (select count(*) from unnest(v_ballots) b(choice)
                 where (b.choice -> 'mentions' ->> o.id::text) = m::text)::integer
               order by o.position, m), '{}')
        into v_counts
        from public.decision_options o cross join generate_series(0, 5) m
       where o.version_id = p_version_id;
      select c.verdict, c.tally into verdict, tally
        from private.decision_mj_result(v_opts, v_counts, v_voters) c;

    elsif p_system = 'ranking' then
      select coalesce(array_agg(
               (select count(*) from unnest(v_ballots) b(choice)
                 where (b.choice -> 'ranking' ->> (r - 1)) = o.id::text)::integer
               order by o.position, r), '{}')
        into v_counts
        from public.decision_options o cross join generate_series(1, v_n) r
       where o.version_id = p_version_id;
      select c.verdict, c.tally into verdict, tally
        from private.decision_ranking_result(v_opts, v_counts, v_voters, false) c;

    else
      select coalesce(array_agg(
               case when a.id = b.id then 0
                    else (select count(*) from unnest(v_ballots) x(choice)
                           where (select e.ord from jsonb_array_elements_text(x.choice -> 'ranking')
                                                    with ordinality e(id, ord) where e.id = a.id::text)
                               < (select e.ord from jsonb_array_elements_text(x.choice -> 'ranking')
                                                    with ordinality e(id, ord) where e.id = b.id::text))::integer
               end
               order by a.position, b.position), '{}')
        into v_counts
        from public.decision_options a
        join public.decision_options b on b.version_id = a.version_id
       where a.version_id = p_version_id;
      select c.verdict, c.tally into verdict, tally
        from private.decision_elimination_result(v_opts, v_counts, v_voters) c;
    end if;

    return;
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
$$;

-- ---------------------------------------------------------------------------
-- 4. B7 / L6-9 : bulletins masqués pendant le vote, participation sans contenu
-- ---------------------------------------------------------------------------

-- Vrai quand les bulletins d'une décision ne sont lisibles que par leur auteur :
-- décision Mentions, Classer ou Élimination encore ouverte.
-- Écrite pour échouer fermée (avis Charles, BAR-877 19:11) : elle vaut aussi
-- vrai pour un appelant qui n'est pas membre actif, pour une décision absente et
-- pour le brouillon d'un autre (mêmes filtres que decision_voters). Appelée par
-- l'API sur un identifiant quelconque, elle n'apprend donc rien que la lecture
-- de decisions ne donne déjà. Elle reste dans public : la policy l'évalue avec
-- les droits de l'appelant, et aucune fonction de private n'est exécutable par
-- un rôle de l'API (C2 du lot 5). SECURITY DEFINER : la décision est lue sans
-- la RLS de decisions.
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

revoke all on function public.decision_ballots_hidden(uuid) from public, anon, authenticated, service_role;
grant execute on function public.decision_ballots_hidden(uuid) to authenticated;

drop policy if exists "Active users can read decision_votes" on public.decision_votes;
create policy "Members can read decision_votes"
  on public.decision_votes
  for select
  to authenticated
  using (
    (select public.is_active_user())
    and (
      voter_email = (select public.get_user_email())
      or not public.decision_ballots_hidden(decision_id)
    )
  );

-- Participation : qui a voté sur la dernière version, sans aucun contenu de
-- bulletin ni date. Tous les systèmes nominatifs ; en anonyme, la participation
-- reste decision_participations.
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

revoke all on function public.decision_voters(uuid) from public, anon;
grant execute on function public.decision_voters(uuid) to authenticated, service_role;

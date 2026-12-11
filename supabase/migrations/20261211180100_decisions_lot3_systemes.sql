-- BAR-168 (Décisions, lot 3 ; plan BAR-6 §2.2, §3 ; audit BAR-5) : systèmes
-- Disponibilités, Choisir une option (unique ou plusieurs réponses) et Noter,
-- sur le moteur du lot 2 (20261211120000_decisions_moteur_vote.sql).
-- Règles de calcul : document « regles-verdict » de BAR-163.
--
-- 1. decisions.allow_multiple : « plusieurs réponses possibles » (système choice
--    seulement). Réglage verrouillé dès le premier vote, comme les autres.
-- 2. Table decision_options : dates ou options proposées, rattachées à une
--    version (une nouvelle version a ses propres options : les votes repartent
--    de zéro, comme au lot 2). Lecture : membres actifs. Ajout / retrait :
--    créateur de la décision ou admin, sur la dernière version seulement, tant
--    qu'elle n'est pas verrouillée (votée, ou décision close), avant l'échéance
--    et sans descendre sous le minimum du système. Aucune modification
--    (UPDATE) : on retire puis on ajoute, ou on publie une nouvelle version.
--    Le système de vote d'une décision est fixé à la création (les options en
--    dépendent) : decision_vote_system_locked.
-- 3. Bulletin dans decision_votes.choice (une ligne par membre et par version ;
--    règles « regles-verdict » rév. 2 : bulletin PARTIEL accepté, bulletin vide
--    = vote retiré) ; decision_votes.vote devient nullable : renseigné pour
--    approve_reject, null pour les nouveaux systèmes. Formes :
--      availability  {"availability": {"<option_id>": "yes" | "maybe" | "no", ...}}
--                    au moins une date, pas forcément toutes ;
--      choice        {"options": ["<option_id>", ...]} au moins une option,
--                    une seule si allow_multiple = false, sans doublon ;
--      rating        {"ratings": {"<option_id>": 1..5, ...}} au moins une note
--                    entière, pas forcément toutes.
--    Validation par la base (trigger decision_votes_ouverts, donc aussi pour une
--    écriture directe dans la table), codes lisibles par decision-errors.ts.
--    Votant = ligne au bulletin non vide (dénominateur, verdict). Clôture
--    automatique « tous ont voté » : chaque membre actif a un bulletin COMPLET
--    (chaque date / chaque option renseignée ; au moins une option en choice),
--    sinon un bulletin partiel enregistré au premier tap, ou repris d'une
--    ancienne version, clôturerait la décision trop tôt.
-- 4. RPC cast_decision_ballot (bulletin des nouveaux systèmes ; bulletin vide =
--    retrait) ; cast_decision_vote et retract_decision_vote inchangées.
-- 5. Calcul isolé dans decision_compute_result, appelé par
--    decision_freeze_result à la clôture (manuelle, tous votants, échéance) ;
--    approve_reject calculé exactement comme au lot 2.
--
-- Compatibilité avec l'écran du lot 2 en production : aucune donnée existante
-- ne change ; approve_reject garde ses règles, ses codes et ses RPC
-- (create_decision accepte les mêmes paramètres nommés, plus p_allow_multiple
-- facultatif). La reprise des décisions « date » est dans une migration à part
-- (20261211180200_decisions_lot3_reprise_dates.sql), à appliquer après la mise
-- en ligne du nouvel écran (voir son en-tête).
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261211180100_decisions_lot3_systemes_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. decisions.allow_multiple
-- ---------------------------------------------------------------------------
alter table public.decisions
  add column allow_multiple boolean not null default false;

alter table public.decisions
  add constraint decisions_allow_multiple_choice
  check (not allow_multiple or vote_system = 'choice');

comment on column public.decisions.allow_multiple is
  'BAR-168 : système choice seulement. true = plusieurs réponses possibles (approbation), false = choix unique. Verrouillé dès le premier vote.';

comment on column public.decisions.vote_system is
  'BAR-140 / BAR-168 : système de vote. approve_reject = Approuver / S''abstenir / Refuser ; availability = Oui / Si besoin / Non par date ; '
  'choice = choisir une ou plusieurs options (allow_multiple) ; rating = note de 1 à 5 par option. Verrouillé dès le premier vote.';

-- ---------------------------------------------------------------------------
-- 2. decision_options
-- ---------------------------------------------------------------------------
create table public.decision_options (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null,
  version_id uuid not null,
  position integer not null,
  label text,
  date_at timestamptz,
  created_at timestamptz not null default now(),
  constraint decision_options_version_fkey
    foreign key (version_id, decision_id) references public.decision_versions (id, decision_id)
    on delete cascade,
  constraint decision_options_version_position_key unique (version_id, position),
  constraint decision_options_position_check check (position between 1 and 30),
  constraint decision_options_label_check
    check (label is null or (char_length(label) between 1 and 200 and label = btrim(label))),
  constraint decision_options_label_or_date check (label is not null or date_at is not null)
);

create unique index decision_options_version_date_key
  on public.decision_options (version_id, date_at) where date_at is not null;
create unique index decision_options_version_label_key
  on public.decision_options (version_id, lower(label)) where label is not null;
create index decision_options_version_id_decision_id_idx
  on public.decision_options (version_id, decision_id);

comment on table public.decision_options is
  'BAR-168 : dates (availability, date_at obligatoire) ou options (choice, rating : label obligatoire) proposées par une version. '
  'position 1..30 = ordre d''affichage. Écriture : créateur ou admin, version non verrouillée, avant l''échéance ; jamais modifiées.';

alter table public.decision_options enable row level security;

create policy "Members can read decision_options" on public.decision_options
  as permissive for select to authenticated
  using ((select public.is_active_user()));

create policy "Creator or admin can insert decision_options" on public.decision_options
  as permissive for insert to authenticated
  with check (
    (select public.is_active_user())
    and exists (
      select 1 from public.decisions d
       where d.id = decision_id
         and (d.created_by = (select auth.uid()) or (select public.is_admin_user()))
    )
  );

create policy "Creator or admin can delete decision_options" on public.decision_options
  as permissive for delete to authenticated
  using (
    (select public.is_active_user())
    and exists (
      select 1 from public.decisions d
       where d.id = decision_id
         and (d.created_by = (select auth.uid()) or (select public.is_admin_user()))
    )
  );

revoke all on table public.decision_options from anon, authenticated;
grant select, insert, delete on table public.decision_options to authenticated;

-- Garde : options figées dès que la version est verrouillée, cohérentes avec le
-- système de la décision. Rôles de l'API seulement (les cascades et la reprise
-- tournent sous le propriétaire).
create or replace function public.decision_options_garde()
returns trigger
language plpgsql
set search_path = ''
as $$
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
$$;

revoke all on function public.decision_options_garde() from public, anon, authenticated;

create trigger decision_options_garde
  before insert or delete on public.decision_options
  for each row execute function public.decision_options_garde();

-- ---------------------------------------------------------------------------
-- 3. decision_votes : vote nullable (nouveaux systèmes)
-- ---------------------------------------------------------------------------
alter table public.decision_votes alter column vote drop not null;

comment on column public.decision_votes.vote is
  'Approuver / Refuser / S''abstenir : obligatoire pour approve_reject, null pour les autres systèmes '
  '(sauf bulletins repris des décisions « date », qui gardent leur vote d''origine : BAR-168).';
comment on column public.decision_votes.choice is
  'BAR-168 : bulletin des systèmes autres que approve_reject (null pour approve_reject), partiel accepté. '
  'availability {"availability": {"<option_id>": "yes"|"maybe"|"no"}} (au moins une date) ; '
  'choice {"options": ["<option_id>", ...]} (au moins une, une seule si allow_multiple = false) ; '
  'rating {"ratings": {"<option_id>": 1..5}} (au moins une note). Validé par decision_choice_error. '
  'Un bulletin vide n''est pas stocké (cast_decision_ballot retire le vote), sauf bulletins repris sans réponse (BAR-168).';

-- Code d'erreur (ou null si valide) d'un bulletin pour une version. security
-- invoker : lit les options sous la RLS de l'appelant (membre actif). Sert au
-- trigger de vote ; l'écran peut l'appeler pour valider avant l'envoi.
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

  return 'decision_choice_invalid';
end;
$$;

revoke all on function public.decision_choice_error(uuid, public.decision_vote_system, boolean, jsonb) from public, anon;
grant execute on function public.decision_choice_error(uuid, public.decision_vote_system, boolean, jsonb) to authenticated;

-- Vrai si le bulletin porte au moins une réponse (date, option ou note). Un
-- membre dont le bulletin est vide n'est pas votant (rév. 2).
create or replace function public.decision_ballot_nonempty(p_choice jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(p_choice) = 'object' and exists (
           select 1 from jsonb_each(p_choice) e
            where (jsonb_typeof(e.value) = 'object' and e.value <> '{}'::jsonb)
               or (jsonb_typeof(e.value) = 'array' and jsonb_array_length(e.value) > 0)), false);
$$;

revoke all on function public.decision_ballot_nonempty(jsonb) from public, anon;
grant execute on function public.decision_ballot_nonempty(jsonb) to authenticated;

-- Vrai si le bulletin est complet pour la clôture automatique « tous ont
-- voté » : approve_reject, un vote ; availability, une réponse pour chaque
-- date ; rating, une note pour chaque option ; choice, au moins une option.
-- Interne (appelée par decision_all_voted, security definer).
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
$$;

revoke all on function public.decision_ballot_complete(uuid, public.decision_vote_system, public.decision_vote_value, jsonb)
  from public, anon, authenticated;

-- Remplace la fonction de 20261211120000. Vrai si chaque membre actif a, sur la
-- version, un bulletin complet (decision_ballot_complete) par l'une de ses
-- identités. approve_reject : inchangé (toute ligne a un vote).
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
                      join public.decisions d on d.id = vo.decision_id
                     where i.email = u.email
                       and vo.version_id = p_version_id
                       and public.decision_ballot_complete(vo.version_id, d.vote_system, vo.vote, vo.choice)
                  )
         );
$$;

revoke all on function public.decision_all_voted(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Trigger de vote : codes du lot 2 + validation du bulletin
-- ---------------------------------------------------------------------------
-- Remplace la fonction de 20261211120000 (même trigger). Ordre des refus :
-- decision_vote_immutable, decision_vote_not_member, decision_closed,
-- decision_deadline_passed, decision_version_required,
-- decision_version_not_found, decision_version_outdated, puis le bulletin :
-- decision_choice_invalid (approve_reject : vote obligatoire, pas de choice ;
-- autres systèmes : vote interdit), puis le code de decision_choice_error.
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
  if tg_op = 'UPDATE'
     and (new.decision_id, new.version_id, new.user_id)
         is distinct from (old.decision_id, old.version_id, old.user_id) then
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
-- 5. Calcul du résultat (isolé : seules les clés de départage sont à changer
--    si Tom tranche autrement les points 1 et 2 de « regles-verdict »)
-- ---------------------------------------------------------------------------
-- Pour chaque option, une clé de rang (tableau jsonb comparé élément par
-- élément, du plus au moins important ; null = option non éligible) :
--   availability  [dispo (oui + si besoin), oui]   éligible si dispo > 0
--   choice        [voix]                           éligible si voix > 0
--   rating        [moyenne, nombre de 5]           éligible si au moins une note
-- Les options de clé maximale sont en tête : une seule = selected, plusieurs =
-- tie (aucune retenue), aucune ou aucun votant = no_result.
-- tally : {"system", "allow_multiple" (choice), "voters", "top_option_ids",
--          "options": [{option_id, position, label, date_at, + décompte}]}
--   availability : yes, maybe, no, no_answer, available
--   choice       : votes
--   rating       : ratings (nombre de notes), sum, average (arrondie à 2), fives
-- Interne (security definer, réservée au propriétaire).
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
$$;

revoke all on function public.decision_compute_result(uuid, public.decision_vote_system, boolean)
  from public, anon, authenticated;

-- Remplace la fonction de 20261211120000 : approve_reject inchangé, les autres
-- systèmes passent par decision_compute_result.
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
           count(distinct vo.user_id)
      into v_approve, v_reject, v_abstain, v_voters
      from public.decision_votes vo
     where vo.version_id = v_version.id;
  end if;

  if d.vote_system <> 'approve_reject' then
    select count(distinct vo.user_id)::integer into v_voters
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
             from public.app_user_identities i
             join public.decision_votes vo on vo.user_id = i.auth_uid
            where i.email = u.email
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

comment on table public.decision_results is
  'BAR-140 / BAR-168 : résultat figé d''une décision close, écrit uniquement par public.decision_freeze_result. '
  'approve_reject : verdict adopted | rejected, tally {"approve": n, "reject": n, "abstain": n}. '
  'availability, choice, rating : verdict selected | tie | no_result, tally {"system", "voters", "top_option_ids", '
  '"options": [{option_id, position, label, date_at, ...décompte}], "allow_multiple" (choice)} (voir decision_compute_result). '
  'voters_count : votants sur la version (anciens membres compris ; bulletin non vide hors approve_reject) ; '
  'non_voters_count : membres actifs sans vote (ou au bulletin vide) sur la version. '
  'close_reason : manual | auto_deadline | auto_all_voted. closed_by : auteur d''une clôture manuelle. migrated : décision close avant le lot 2.';

-- ---------------------------------------------------------------------------
-- 6. decisions : allow_multiple verrouillé avec les autres réglages
-- ---------------------------------------------------------------------------
-- Remplace la fonction de 20261211120000 (même trigger). Ajouts :
-- allow_multiple dans la liste des réglages verrouillés ; vote_system fixé dès
-- la création pour l'API (decision_vote_system_locked).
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
$$;

revoke all on function public.decisions_garde_moteur() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. RPC
-- ---------------------------------------------------------------------------
-- add_decision_version : remplace la version de 20261209143000 (même
-- signature). Nouveau champ facultatif de p_version : "options", tableau
-- d'objets {"label": text, "date_at": timestamptz} dans l'ordre d'affichage
-- (30 au plus). Pour un système autre que approve_reject, la version doit en
-- avoir au moins 1 (availability, rating) ou 2 (choice).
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
$$;

revoke all on function public.add_decision_version(uuid, jsonb) from public, anon;
grant execute on function public.add_decision_version(uuid, jsonb) to authenticated;

-- create_decision : + p_allow_multiple (facultatif). Les appels du lot 2 (mêmes
-- paramètres nommés) restent valables.
drop function public.create_decision(
  text, public.decision_template_type, text, timestamptz, jsonb,
  public.decision_subject, public.decision_vote_system, public.decision_privacy, boolean, uuid
);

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
  p_client_request_id uuid default null,
  p_allow_multiple boolean default false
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
      return d;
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
  if coalesce(p_allow_multiple, false) and coalesce(p_vote_system, 'approve_reject') <> 'choice' then
    raise exception 'decision_allow_multiple_invalid'
      using errcode = '22023', hint = '« Plusieurs réponses possibles » ne s''applique qu''au système « Choisir une option ».';
  end if;

  begin
    insert into public.decisions (
      title, description, template_type, subject, vote_system, privacy,
      auto_close_when_all_voted, status, created_by, deadline, client_request_id, allow_multiple
    ) values (
      btrim(p_title), nullif(btrim(p_description), ''), p_template_type,
      coalesce(p_subject, public.decision_subject_from_template(p_template_type)),
      coalesce(p_vote_system, 'approve_reject'), coalesce(p_privacy, 'nominative'),
      coalesce(p_auto_close_when_all_voted, true), 'open', auth.uid(), p_deadline,
      p_client_request_id, coalesce(p_allow_multiple, false)
    )
    returning * into d;
  exception when unique_violation then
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
  public.decision_subject, public.decision_vote_system, public.decision_privacy, boolean, uuid, boolean
) from public, anon;
grant execute on function public.create_decision(
  text, public.decision_template_type, text, timestamptz, jsonb,
  public.decision_subject, public.decision_vote_system, public.decision_privacy, boolean, uuid, boolean
) to authenticated;

-- Bulletin (ou changement de bulletin) du membre connecté sur la version
-- p_version_id, pour les systèmes availability, choice et rating. Remplace tout
-- le bulletin d'un coup. security invoker : RLS et trigger de vote (droits,
-- version à jour, validation) s'appliquent. Bulletin vide de la bonne forme
-- ({"availability": {}}, {"options": []}, {"ratings": {}}) = vote retiré
-- (retract_decision_vote, mêmes droits) : renvoie null.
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
  on conflict (version_id, user_id) do update
    set vote = null, choice = excluded.choice
  returning * into r;
  return r;
end;
$$;

revoke all on function public.cast_decision_ballot(uuid, uuid, jsonb) from public, anon;
grant execute on function public.cast_decision_ballot(uuid, uuid, jsonb) to authenticated;

commit;

-- BAR-168 (Décisions, lot 3 ; plan BAR-6 §3 ; audit BAR-5) : reprise des
-- décisions « date » vers le système Disponibilités (availability).
--
-- ORDRE DE MISE EN PRODUCTION : cette migration n'est PAS compatible avec
-- l'écran du lot 2 (il ne sait voter que Pour / Contre). Elle s'applique
-- juste APRÈS la mise en ligne de l'écran du lot 3 (BAR-169), lui-même déployé
-- après 20261211180000 et 20261211180100 (compatibles). Plan : BAR-166.
--
-- Constat : une décision « date » stocke une date par version
-- (decision_versions.date_option) ; depuis le lot 2, chaque vote est rattaché à
-- une version et seuls ceux de la dernière comptent.
--
-- Règles de la reprise (décision par décision, subject = 'date' et
-- vote_system = 'approve_reject') :
--   a. Décision close : inchangée. Elle garde son système et son résultat figé
--      d'origine (parcours de Zoé : « une décision close garde son verdict »).
--   b. Décision ouverte dont l'échéance est passée : close d'abord avec la règle
--      Pour / Contre sous laquelle on a voté (auto_deadline, closed_at =
--      l'échéance), comme l'aurait fait la tâche planifiée. Puis cas a.
--   c. Décision ouverte sans aucune date (date_option nulle partout) : inchangée,
--      signalée par un NOTICE (rien à proposer en Disponibilités).
--   d. Décision ouverte avec au moins une date :
--      - chaque date distincte de toutes ses versions devient une option
--        (date_at) de la DERNIÈRE version, dans l'ordre chronologique ;
--      - chaque membre ayant voté sur l'une des versions reçoit, sur la
--        dernière version, un bulletin {"availability": {...}} : pour chaque
--        date, la réponse tirée de son vote sur la version la plus récente qui
--        portait cette date. Correspondance : approve -> yes, reject -> no,
--        abstain -> maybe (« Si besoin » : ni accord ni refus, il peut venir ;
--        proposition de la tâche, retenue faute d'équivalent plus proche).
--        Un bulletin repris peut être partiel (dates proposées dans une
--        version que le membre n'a pas votée) : accepté (règles rév. 2), ses
--        dates sans réponse sont en « no_answer » au calcul, et il ne compte
--        PAS pour la clôture automatique « tous ont voté », qui exige un
--        bulletin complet (decision_all_voted, 20261211180100). Le membre
--        complète son bulletin à l'écran (« à compléter ») ;
--      - sur la dernière version, la ligne de vote existante garde son vote
--        d'origine (colonne vote) et reçoit le bulletin ; sinon une ligne est
--        ajoutée (vote null). Les votes des anciennes versions ne bougent pas
--        (historique) ;
--      - vote_system passe à 'availability'.
--   Enfin, les décisions converties où tous les membres actifs ont désormais
--   un bulletin COMPLET sont closes selon le réglage auto_close_when_all_voted
--   (même règle que le trigger de vote et que la tâche planifiée). Un bulletin
--   repris qui ne répond qu'à une partie des dates ne déclenche jamais cette
--   clôture.
--
-- Rien n'est supprimé. Chaque décision traitée est consignée dans
-- decision_reprise_dates_lot3 (état avant, bulletins posés), qui sert au
-- relevé de recette et au retour arrière.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261211180200_decisions_lot3_reprise_dates_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Journal de reprise (lecture : admins ; aucune écriture par l'API)
-- ---------------------------------------------------------------------------
create table public.decision_reprise_dates_lot3 (
  decision_id uuid primary key references public.decisions (id) on delete cascade,
  action text not null check (action in ('converted', 'closed_legacy', 'skipped_no_date')),
  latest_version_id uuid,
  options_created integer not null default 0,
  ballots_updated uuid[] not null default '{}',   -- lignes existantes : choice posé, vote conservé
  ballots_inserted uuid[] not null default '{}',  -- lignes ajoutées sur la dernière version
  migrated_at timestamptz not null default now()
);

comment on table public.decision_reprise_dates_lot3 is
  'BAR-168 : journal de la reprise des décisions « date » vers Disponibilités (20261211180200). Lecture admin ; sert au retour arrière.';

alter table public.decision_reprise_dates_lot3 enable row level security;
revoke all on table public.decision_reprise_dates_lot3 from anon, authenticated;
grant select on table public.decision_reprise_dates_lot3 to authenticated;

create policy "Admins can read decision_reprise_dates_lot3" on public.decision_reprise_dates_lot3
  as permissive for select to authenticated
  using ((select public.is_admin_user()));

-- ---------------------------------------------------------------------------
-- 2. Reprise
-- ---------------------------------------------------------------------------
-- Les triggers de vote refuseraient les bulletins repris (vote non nul,
-- bulletin vide) et clôtureraient en cours de route : suspendus le temps
-- de la reprise (même transaction), comme aux lots 0 et 2.
alter table public.decision_votes disable trigger decision_votes_ouverts;
alter table public.decision_votes disable trigger decision_votes_cloture_auto;

do $$
declare
  rec record;
  v_latest uuid;
  v_opts integer;
  v_upd uuid[];
  v_ins uuid[];
  n_conv integer := 0;
  n_closed integer := 0;
  n_skip integer := 0;
begin
  -- b. Ouvertes et échues : clôture selon la règle Pour / Contre.
  for rec in
    select d.id, d.deadline
      from public.decisions d
     where d.subject = 'date'
       and d.vote_system = 'approve_reject'
       and d.status = 'open'
       and d.deadline is not null
       and d.deadline <= pg_catalog.now()
     order by d.deadline
  loop
    perform public.decision_freeze_result(rec.id, 'auto_deadline', null, rec.deadline);
    insert into public.decision_reprise_dates_lot3 (decision_id, action) values (rec.id, 'closed_legacy');
    n_closed := n_closed + 1;
  end loop;

  -- c. et d. Ouvertes, échéance à venir.
  for rec in
    select d.id
      from public.decisions d
     where d.subject = 'date'
       and d.vote_system = 'approve_reject'
       and d.status = 'open'
     order by d.created_at, d.id
  loop
    perform public.decision_lock(rec.id);

    select v.id into v_latest
      from public.decision_versions v
     where v.decision_id = rec.id
     order by v.version_number desc
     limit 1;

    if v_latest is null or not exists (
         select 1 from public.decision_versions v
          where v.decision_id = rec.id and v.date_option is not null) then
      insert into public.decision_reprise_dates_lot3 (decision_id, action, latest_version_id)
      values (rec.id, 'skipped_no_date', v_latest);
      n_skip := n_skip + 1;
      continue;
    end if;

    -- Options : dates distinctes de toutes les versions, ordre chronologique.
    insert into public.decision_options (decision_id, version_id, position, label, date_at)
    select rec.id, v_latest, row_number() over (order by x.date_option)::integer, null, x.date_option
      from (select distinct v.date_option
              from public.decision_versions v
             where v.decision_id = rec.id and v.date_option is not null) x;
    get diagnostics v_opts = row_count;

    -- Bulletins : pour chaque membre et chaque date, son vote sur la version la
    -- plus récente portant cette date.
    with reponses as (
      select distinct on (vo.user_id, v.date_option)
             vo.user_id,
             o.id as option_id,
             case vo.vote
               when 'approve' then 'yes'
               when 'reject' then 'no'
               when 'abstain' then 'maybe'
             end as reponse
        from public.decision_votes vo
        join public.decision_versions v on v.id = vo.version_id
        join public.decision_options o on o.version_id = v_latest and o.date_at = v.date_option
       where vo.decision_id = rec.id
         and vo.vote is not null
         and v.date_option is not null
       order by vo.user_id, v.date_option, v.version_number desc
    ),
    bulletins as (
      select r.user_id,
             jsonb_build_object('availability', jsonb_object_agg(r.option_id::text, r.reponse)) as choice
        from reponses r
       group by r.user_id
    ),
    maj as (
      update public.decision_votes vo
         set choice = b.choice
        from bulletins b
       where vo.version_id = v_latest
         and vo.user_id = b.user_id
      returning vo.id, vo.user_id
    ),
    ajout as (
      insert into public.decision_votes (decision_id, version_id, user_id, vote, choice)
      select rec.id, v_latest, b.user_id, null, b.choice
        from bulletins b
       where not exists (select 1 from public.decision_votes vo
                          where vo.version_id = v_latest and vo.user_id = b.user_id)
      returning id
    )
    select coalesce((select array_agg(id) from maj), '{}'),
           coalesce((select array_agg(id) from ajout), '{}')
      into v_upd, v_ins;

    -- Un vote de la dernière version sans date correspondante (cette version
    -- n'avait pas de date) n'a pas de réponse à reprendre : il garde son vote
    -- d'origine et reçoit un bulletin sans réponse (dates en « no_answer »).
    with vide as (
      update public.decision_votes vo
         set choice = jsonb_build_object('availability', '{}'::jsonb)
       where vo.version_id = v_latest
         and vo.choice is null
      returning vo.id
    )
    select v_upd || coalesce(array_agg(vide.id), '{}') into v_upd from vide;

    update public.decisions set vote_system = 'availability' where id = rec.id;

    insert into public.decision_reprise_dates_lot3
      (decision_id, action, latest_version_id, options_created, ballots_updated, ballots_inserted)
    values (rec.id, 'converted', v_latest, v_opts, v_upd, v_ins);
    n_conv := n_conv + 1;
  end loop;

  raise notice 'BAR-168 : % décision(s) « date » convertie(s) en Disponibilités, % close(s) selon Pour / Contre (échéance passée), % sans date laissée(s) en Pour / Contre',
    n_conv, n_closed, n_skip;
end;
$$;

alter table public.decision_votes enable trigger decision_votes_ouverts;
alter table public.decision_votes enable trigger decision_votes_cloture_auto;

-- Clôture « tous votants » des décisions converties (le trigger était suspendu) :
-- seulement si chaque membre actif a un bulletin complet.
do $$
declare
  rec record;
  n integer := 0;
begin
  for rec in select r.decision_id from public.decision_reprise_dates_lot3 r where r.action = 'converted' loop
    if public.decision_close_if_all_voted(rec.decision_id) then
      n := n + 1;
    end if;
  end loop;
  if n > 0 then
    raise notice 'BAR-168 : % décision(s) convertie(s) close(s) : tous les membres actifs avaient un bulletin complet', n;
  end if;
end;
$$;

commit;

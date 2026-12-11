-- BAR-140 (Décisions, lot 2 ; plan BAR-6 §2.1, §2.5, §3 ; audit BAR-5) :
-- moteur de vote côté base. Prolonge le lot 0 (20261209143000, 20261210100000,
-- 20261210140000).
--
-- 1. Trois réglages indépendants sur decisions :
--      subject      question | date | options | social_post | document
--      vote_system  approve_reject (Approuver / S'abstenir / Refuser), seul système
--      privacy      nominative | anonymous ; anonymous refusé tant que le lot 5
--                   n'est pas livré (trigger + contrainte decisions_privacy_lot5).
--    + auto_close_when_all_voted (vrai par défaut). Ces quatre réglages et
--    template_type sont verrouillés dès le premier vote (decision_settings_locked).
--    template_type reste en lecture pendant la transition ; subject en est déduit
--    quand il n'est pas fourni.
-- 2. Votes rattachés à une version : version_id obligatoire, unique
--    (version_id, user_id). Seuls les votes de la dernière version (plus grand
--    version_number) comptent ; publier une version remet donc les votes à zéro,
--    les anciens restent en historique, figés (decision_version_outdated).
--    Colonne choice (jsonb) pour les systèmes futurs, nulle pour approve_reject
--    (forme documentée sur decision_votes.choice).
-- 3. Résultat calculé par le serveur et figé à la clôture : table
--    decision_results, sans aucun droit d'écriture pour les rôles de l'API,
--    UPDATE refusé à tous (admin et maintenance compris), DELETE seulement par la
--    cascade de la suppression de la décision. Verdict approve_reject : adopted
--    si approve > reject, sinon rejected (égalité et zéro vote = rejet).
-- 4. Clôture : close_decision (créateur ou admin) ; automatique quand tous les
--    membres actifs ont voté sur la dernière version (trigger après vote) et à
--    l'échéance (decisions_close_due, appelée par pg_cron chaque minute :
--    supabase/ops/decisions_cloture_auto_cron.sql, hors migration). Clôture
--    définitive : aucune réouverture, statut modifiable par les RPC seulement.
-- 5. Création idempotente (client_request_id), vote / retrait par RPC
--    (cast_decision_vote, retract_decision_vote), vue decision_current_votes.
-- 6. Reprise : subject déduit de template_type, système approve_reject,
--    confidentialité nominative ; une version 1 créée pour les décisions qui
--    n'en ont pas ; tous les votes rattachés à la dernière version de leur
--    décision ; résultat calculé et figé pour les décisions déjà closes
--    (close_reason manual, closed_by inconnu, closed_at = updated_at,
--    migrated = true).
--
-- Concurrence : vote, ajout de version et clôture prennent le même verrou
-- consultatif par décision que decision_versions_numerote ; un vote ne peut
-- donc ni viser une version dépassée ni passer après le calcul du résultat.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261211120000_decisions_moteur_vote_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Types
-- ---------------------------------------------------------------------------
create type public.decision_subject as enum ('question', 'date', 'options', 'social_post', 'document');
create type public.decision_vote_system as enum ('approve_reject');
create type public.decision_privacy as enum ('nominative', 'anonymous');
create type public.decision_close_reason as enum ('manual', 'auto_deadline', 'auto_all_voted');
create type public.decision_verdict as enum ('adopted', 'rejected');

-- Sujet correspondant à un ancien template_type (reprise et transition).
create or replace function public.decision_subject_from_template(p_template public.decision_template_type)
returns public.decision_subject
language sql
immutable
set search_path = ''
as $$
  select case p_template::text
           when 'story' then 'social_post'
           when 'post' then 'social_post'
           when 'reel' then 'social_post'
           when 'date' then 'date'
           when 'binary' then 'question'
           when 'google_drive' then 'document'
         end::public.decision_subject;
$$;

revoke all on function public.decision_subject_from_template(public.decision_template_type) from public, anon;
grant execute on function public.decision_subject_from_template(public.decision_template_type) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. decisions : réglages + reprise
-- ---------------------------------------------------------------------------
alter table public.decisions
  add column subject public.decision_subject,
  add column vote_system public.decision_vote_system not null default 'approve_reject',
  add column privacy public.decision_privacy not null default 'nominative',
  add column auto_close_when_all_voted boolean not null default true,
  add column client_request_id uuid;

-- updated_at conservé : il sert de date de clôture approchée (reprise, §12).
alter table public.decisions disable trigger decisions_updated_at;
update public.decisions
   set subject = public.decision_subject_from_template(template_type)
 where subject is null;
alter table public.decisions enable trigger decisions_updated_at;

alter table public.decisions alter column subject set not null;
-- Les nouvelles décisions peuvent n'avoir qu'un sujet (sujet « options » sans équivalent).
alter table public.decisions alter column template_type drop not null;

alter table public.decisions
  add constraint decisions_template_subject_check
  check (template_type is null or subject = public.decision_subject_from_template(template_type));

-- Lot 5 : supprimer cette contrainte quand l'anonymat effectif sera livré.
alter table public.decisions
  add constraint decisions_privacy_lot5 check (privacy = 'nominative');

create unique index decisions_created_by_client_request_id_key
  on public.decisions (created_by, client_request_id)
  where client_request_id is not null;

comment on column public.decisions.subject is
  'BAR-140 : sujet de la décision (question, date, options, social_post, document). Verrouillé dès le premier vote.';
comment on column public.decisions.vote_system is
  'BAR-140 : système de vote. approve_reject = Approuver / S''abstenir / Refuser. Verrouillé dès le premier vote.';
comment on column public.decisions.privacy is
  'BAR-140 : nominative | anonymous. anonymous refusé jusqu''au lot 5. Verrouillé dès le premier vote.';
comment on column public.decisions.auto_close_when_all_voted is
  'BAR-140 : clôture automatique quand tous les membres actifs ont voté sur la dernière version. Verrouillé dès le premier vote.';
comment on column public.decisions.client_request_id is
  'BAR-140 : clé d''idempotence de create_decision, fournie par le client (unique par créateur).';

-- ---------------------------------------------------------------------------
-- 3. Reprise : une version pour chaque décision, votes sur la dernière version
-- ---------------------------------------------------------------------------
do $$
declare
  n integer;
begin
  insert into public.decision_versions (decision_id, version_number, title, is_active, created_by, created_at)
  select d.id, 1, d.title, true, d.created_by, d.created_at
    from public.decisions d
   where not exists (select 1 from public.decision_versions v where v.decision_id = d.id);
  get diagnostics n = row_count;
  if n > 0 then
    raise notice 'BAR-140 : % décision(s) sans version : version 1 créée', n;
  end if;
end;
$$;

-- Le trigger de vote refuserait la mise à jour sur une décision close : suspendu
-- le temps de la reprise (même transaction).
alter table public.decision_votes disable trigger decision_votes_ouverts;

do $$
declare
  n integer;
begin
  update public.decision_votes vo
     set version_id = latest.id
    from (
      select distinct on (v.decision_id) v.decision_id, v.id
        from public.decision_versions v
       order by v.decision_id, v.version_number desc, v.created_at desc, v.id desc
    ) latest
   where latest.decision_id = vo.decision_id
     and vo.version_id is distinct from latest.id;
  get diagnostics n = row_count;
  raise notice 'BAR-140 : % vote(s) rattaché(s) à la dernière version de leur décision', n;
end;
$$;

alter table public.decision_votes enable trigger decision_votes_ouverts;

-- ---------------------------------------------------------------------------
-- 4. decision_votes : un vote par membre et par version, choix extensible
-- ---------------------------------------------------------------------------
alter table public.decision_votes drop constraint decision_votes_decision_id_user_id_key;
alter table public.decision_votes
  add constraint decision_votes_version_id_user_id_key unique (version_id, user_id);

alter table public.decision_votes drop constraint decision_votes_version_id_decision_id_fkey;
alter table public.decision_votes alter column version_id set not null;
-- Une version votée n'est supprimable que par la cascade de sa décision (verrou
-- BAR-124) : CASCADE ne retire donc rien d'autre en pratique.
alter table public.decision_votes
  add constraint decision_votes_version_id_decision_id_fkey
  foreign key (version_id, decision_id)
  references public.decision_versions (id, decision_id)
  on delete cascade;

alter table public.decision_votes add column choice jsonb;
alter table public.decision_votes
  add constraint decision_votes_choice_object check (choice is null or jsonb_typeof(choice) = 'object');

-- Retrait / historique d'un membre sur une décision.
create index if not exists decision_votes_decision_id_user_id_idx
  on public.decision_votes (decision_id, user_id);

comment on column public.decision_votes.version_id is
  'BAR-140 : version votée. Seuls les votes de la dernière version (plus grand version_number) comptent ; les autres sont l''historique, figé.';
comment on column public.decision_votes.choice is
  'BAR-140 : choix pour les systèmes autres que approve_reject (objet JSON, null pour approve_reject où seul vote compte). '
  'Formes prévues (lot 3) : dates {"dates": ["<timestamptz>", ...]}, options {"options": ["<id>", ...]}, '
  'note {"score": <entier>}, classement {"ranking": ["<id>", ...]}.';

-- ---------------------------------------------------------------------------
-- 5. decision_results : résultat figé
-- ---------------------------------------------------------------------------
create table public.decision_results (
  decision_id uuid primary key references public.decisions (id) on delete cascade,
  version_id uuid,
  version_number integer,
  vote_system public.decision_vote_system not null,
  verdict public.decision_verdict not null,
  tally jsonb not null,
  voters_count integer not null,
  active_members_count integer not null,
  non_voters_count integer not null,
  closed_at timestamptz not null,
  close_reason public.decision_close_reason not null,
  closed_by uuid,
  migrated boolean not null default false,
  created_at timestamptz not null default now(),
  constraint decision_results_version_fkey
    -- CASCADE : seule la suppression de la décision y mène (une version close est
    -- verrouillée) ; supprimer la version seule est refusé par decision_results_figes.
    foreign key (version_id, decision_id) references public.decision_versions (id, decision_id)
    on delete cascade,
  constraint decision_results_closed_by_check check (close_reason = 'manual' or closed_by is null)
);

create index decision_results_version_id_decision_id_idx
  on public.decision_results (version_id, decision_id);

comment on table public.decision_results is
  'BAR-140 : résultat figé d''une décision close, écrit uniquement par public.decision_freeze_result. '
  'tally approve_reject : {"approve": n, "reject": n, "abstain": n}. voters_count : votants sur la version '
  '(anciens membres compris) ; non_voters_count : membres actifs sans vote sur la version. '
  'close_reason : manual | auto_deadline | auto_all_voted. closed_by : auth.uid() de l''auteur d''une clôture manuelle '
  '(null pour une clôture automatique ou une reprise). migrated : décision close avant le lot 2.';

alter table public.decision_results enable row level security;

create policy "Members can read decision_results" on public.decision_results
  as permissive for select to authenticated
  using ((select public.is_active_user()));

revoke all on table public.decision_results from anon, authenticated;
grant select on table public.decision_results to authenticated;

create or replace function public.decision_results_figes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE'
     and not exists (select 1 from public.decisions d where d.id = old.decision_id) then
    -- Cascade de la suppression de la décision.
    return old;
  end if;
  raise exception 'decision_result_frozen'
    using errcode = '42501',
          hint = 'Le résultat d''une décision close est figé : il ne peut être ni modifié ni supprimé.';
end;
$$;

revoke all on function public.decision_results_figes() from public, anon, authenticated;

create trigger decision_results_figes
  before update or delete on public.decision_results
  for each row execute function public.decision_results_figes();

-- ---------------------------------------------------------------------------
-- 6. Fonctions de calcul (internes, security definer)
-- ---------------------------------------------------------------------------
-- Verrou par décision partagé avec decision_versions_numerote.
create or replace function public.decision_lock(p_decision_id uuid)
returns void
language sql
set search_path = ''
as $$
  select pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('decision_versions:' || p_decision_id::text, 0));
$$;

revoke all on function public.decision_lock(uuid) from public, anon;
grant execute on function public.decision_lock(uuid) to authenticated;

-- Dernière version (plus grand version_number). security invoker : sous la RLS
-- de l'appelant, appelée par les triggers et par les fonctions ci-dessous.
create or replace function public.decision_latest_version_id(p_decision_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select v.id
    from public.decision_versions v
   where v.decision_id = p_decision_id
   order by v.version_number desc
   limit 1;
$$;

revoke all on function public.decision_latest_version_id(uuid) from public, anon;
grant execute on function public.decision_latest_version_id(uuid) to authenticated;

-- Vrai si la décision a au moins un vote (toutes versions). security definer :
-- doit rester juste quand le lot 5 masquera les votes ; ne répond qu'aux membres
-- actifs (même garde que decision_version_verrouillee, revue BAR-33).
create or replace function public.decision_has_votes(p_decision_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.is_active_user())
     and exists (select 1 from public.decision_votes vo where vo.decision_id = p_decision_id);
$$;

revoke all on function public.decision_has_votes(uuid) from public, anon;
grant execute on function public.decision_has_votes(uuid) to authenticated;

-- Vrai si chaque membre actif (app_users.is_active) a voté sur la version, par
-- l'une de ses identités. Un membre jamais connecté (sans identité) n'a pas voté.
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

-- Calcule et fige le résultat. Idempotente : si un résultat existe, il est
-- renvoyé tel quel. Seul chemin d'écriture de decision_results et du passage à
-- closed. Réservée au propriétaire (appelée par close_decision, la clôture
-- automatique et la reprise).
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

-- Clôture automatique « tout le monde a voté » d'une décision ouverte.
create or replace function public.decision_close_if_all_voted(p_decision_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.decisions;
begin
  select * into d from public.decisions where id = p_decision_id;
  if not found or d.status = 'closed' or not d.auto_close_when_all_voted then
    return false;
  end if;
  if d.deadline is not null and pg_catalog.now() >= d.deadline then
    return false; -- l'échéance l'emporte : decisions_close_due s'en charge.
  end if;
  if not public.decision_all_voted(public.decision_latest_version_id(p_decision_id)) then
    return false;
  end if;
  perform public.decision_freeze_result(p_decision_id, 'auto_all_voted');
  return true;
end;
$$;

revoke all on function public.decision_close_if_all_voted(uuid) from public, anon, authenticated;

-- Appelée par pg_cron (toutes les minutes). Idempotente. Clôt les décisions
-- ouvertes dont l'échéance est passée (closed_at = l'échéance), puis celles où
-- tous les membres actifs ont voté. Une erreur sur une décision n'empêche pas
-- les autres (WARNING dans les journaux). Renvoie le nombre de décisions closes.
create or replace function public.decisions_close_due()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.decisions_close_due() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. decisions : gardes (statut, réglages verrouillés, clôture définitive)
-- ---------------------------------------------------------------------------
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

create trigger decisions_garde_moteur
  before insert or update on public.decisions
  for each row execute function public.decisions_garde_moteur();

-- ---------------------------------------------------------------------------
-- 8. decision_versions : pas de nouvelle version sur une décision close ou échue
-- ---------------------------------------------------------------------------
create or replace function public.decision_versions_garde_ouverte()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.decision_status;
  v_deadline timestamptz;
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  select d.status, d.deadline into v_status, v_deadline
    from public.decisions d where d.id = new.decision_id;
  if not found then
    return new; -- la RLS / la clé étrangère refuseront.
  end if;
  if v_status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La décision est close : aucune nouvelle version.';
  end if;
  if v_deadline is not null and pg_catalog.now() >= v_deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001', hint = 'L''échéance est passée : aucune nouvelle version.';
  end if;
  return new;
end;
$$;

revoke all on function public.decision_versions_garde_ouverte() from public, anon, authenticated;

create trigger decision_versions_garde_ouverte
  before insert on public.decision_versions
  for each row execute function public.decision_versions_garde_ouverte();

-- ---------------------------------------------------------------------------
-- 9. decision_votes : seule la dernière version d'une décision ouverte se vote
-- ---------------------------------------------------------------------------
-- Remplace la fonction de 20261209143000 (même trigger, même nom). Ajouts :
-- verrou par décision, version obligatoire et à jour, historique figé, choix
-- conforme au système. Chaque refus a son code (message de l'exception), testé
-- dans cet ordre : decision_vote_not_member, decision_closed,
-- decision_deadline_passed (dès l'échéance, sans attendre la tâche planifiée),
-- decision_version_required, decision_version_not_found,
-- decision_version_outdated.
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

-- Après un vote : clôture si tous les membres actifs ont voté. security definer
-- (la clôture écrit decision_results et le statut) ; aucun droit EXECUTE requis
-- pour le déclenchement.
create or replace function public.decision_votes_cloture_auto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.decision_close_if_all_voted(new.decision_id);
  return null;
end;
$$;

revoke all on function public.decision_votes_cloture_auto() from public, anon, authenticated;

create trigger decision_votes_cloture_auto
  after insert or update on public.decision_votes
  for each row execute function public.decision_votes_cloture_auto();

-- ---------------------------------------------------------------------------
-- 10. Vue : votes qui comptent (dernière version)
-- ---------------------------------------------------------------------------
create view public.decision_current_votes
with (security_invoker = true) as
select vo.*
  from public.decision_votes vo
 where vo.version_id = (
         select v.id from public.decision_versions v
          where v.decision_id = vo.decision_id
          order by v.version_number desc
          limit 1
       );

revoke all on table public.decision_current_votes from anon, authenticated;
grant select on table public.decision_current_votes to authenticated;

comment on view public.decision_current_votes is
  'BAR-140 : votes de la dernière version de chaque décision (ceux qui comptent). Sous la RLS de decision_votes.';

-- ---------------------------------------------------------------------------
-- 11. RPC
-- ---------------------------------------------------------------------------
-- Clôture manuelle par le créateur ou un admin (membre actif). Idempotente :
-- sur une décision déjà close, renvoie le résultat figé existant.
create or replace function public.close_decision(p_decision_id uuid)
returns public.decision_results
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.close_decision(uuid) from public, anon;
grant execute on function public.close_decision(uuid) to authenticated;

-- Vote (ou changement de vote) du membre connecté sur la version p_version_id,
-- obligatoire (la version affichée à l'écran) : si elle n'est plus la dernière,
-- le vote est refusé (decision_version_outdated). security invoker :
-- RLS et triggers de decision_votes s'appliquent. Renvoie la ligne de vote ;
-- si ce vote clôt la décision (tous votants), decision_results en a la trace.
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
  on conflict (version_id, user_id) do update
    set vote = excluded.vote, choice = excluded.choice
  returning * into r;
  return r;
end;
$$;

revoke all on function public.cast_decision_vote(uuid, public.decision_vote_value, uuid, jsonb) from public, anon;
grant execute on function public.cast_decision_vote(uuid, public.decision_vote_value, uuid, jsonb) to authenticated;

-- Retrait du vote du membre connecté sur la version p_version_id (obligatoire,
-- refusée si elle n'est plus la dernière). Renvoie vrai si un vote a été retiré.
-- Mêmes codes de refus que le vote (vérifiés ici aussi : sans ligne à retirer,
-- le trigger ne se déclencherait pas).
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
     and user_id = auth.uid()
     and version_id = p_version_id;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

revoke all on function public.retract_decision_vote(uuid, uuid) from public, anon;
grant execute on function public.retract_decision_vote(uuid, uuid) to authenticated;

-- create_decision : nouveaux réglages + idempotence. Remplace la version de
-- 20261209143000 ; les appels existants (p_title, p_template_type,
-- p_description, p_deadline, p_versions) restent valables.
drop function public.create_decision(text, public.decision_template_type, text, timestamptz, jsonb);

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

-- ---------------------------------------------------------------------------
-- 12. Reprise : résultats figés des décisions déjà closes
-- ---------------------------------------------------------------------------
do $$
declare
  rec record;
  n integer := 0;
begin
  for rec in
    select d.id, d.updated_at
      from public.decisions d
     where d.status = 'closed'
       and not exists (select 1 from public.decision_results r where r.decision_id = d.id)
  loop
    perform public.decision_freeze_result(rec.id, 'manual', null, rec.updated_at, true);
    n := n + 1;
  end loop;
  raise notice 'BAR-140 : % résultat(s) figé(s) pour les décisions déjà closes', n;
end;
$$;

commit;

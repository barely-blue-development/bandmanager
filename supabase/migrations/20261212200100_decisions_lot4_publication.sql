-- BAR-213 (Décisions, lot 4 ; plan BAR-6 §2.4 et §2.5 ; parcours BAR-209 ;
-- audit BAR-5) : publication réseaux sociaux validée élément par élément, sur le
-- moteur des lots 2 et 3.
--
-- 1. Système element_review (sujet social_post) :
--      - une version porte des ÉLÉMENTS (decision_elements) : chaque média (id
--        Drive, nom, type, format post / story / reel, ordre), la légende, les
--        tags, la musique (titre, artiste, lien) et la date de publication ;
--      - chaque élément a une EMPREINTE calculée par la base (fingerprint) :
--        média = fichier + format (l'ordre et le nom n'en font pas partie),
--        légende / tags / musique / date = contenu exact ;
--      - AUCUNE URL de média n'est stockée : un média nouveau est un id Drive.
--        legacy_url ne sert qu'aux anciens liens repris (20261212200200), en
--        lecture seule : une nouvelle version peut les garder
--        (legacy_element_id), jamais en saisir.
-- 2. Brouillon : decisions.status = 'draft' (publication jamais envoyée) et
--    decision_versions.is_draft (version en préparation, y compris une v2
--    pendant que la v1 est en validation). Un brouillon n'est visible que par
--    son auteur (RLS) et ne reçoit ni vote ni commentaire d'un autre membre.
--    Une version brouillon n'est jamais « la dernière version » :
--    decision_latest_version_id, decision_current_votes et
--    decision_freeze_result l'ignorent.
-- 3. Bulletin par élément (decision_element_votes) : OK · À modifier (change) ·
--    Veto. Commentaire obligatoire pour change et veto (contrainte + code
--    d'erreur). Un bulletin par personne (voter_email, comme BAR-181) et par
--    élément. Votants attendus : membres actifs HORS AUTEUR (parcours BAR-209,
--    règle 1) ; l'auteur ne vote pas (decision_vote_author).
--    « Tout est OK » : approve_remaining_elements, une seule instruction.
-- 4. État calculé par le serveur (decision_element_review_tally, vues
--    decision_element_states et decision_publication_states) :
--      élément : blocked (≥ 1 veto) > changes_requested (≥ 1 À modifier) >
--                validated (tous les votants attendus OK) > pending ;
--      publication : draft, in_review, blocked (un veto sur un seul élément),
--                changes_requested, ready (tous les éléments validés),
--                deadline_passed, puis published / withdrawn (figés).
-- 5. Échéance : proposée la veille de la date de publication à 18:00 (heure de
--    Paris), 2 h avant si la publication a lieu dans moins de 24 h
--    (publication_default_deadline) ; modifiable. À l'échéance, pas de clôture
--    automatique ni d'accord tacite : les votes se ferment (refus
--    decision_deadline_passed) et l'auteur ou un admin peut décaler l'échéance
--    (exception à la règle du lot 2, pour ce système seulement) ou envoyer une
--    nouvelle version.
-- 6. Verdict figé : mark_publication_published (auteur ou admin, publication
--    prête) écrit decision_results avec verdict 'published' et clôt la
--    décision ; close_decision avant publication fige 'withdrawn'. tally garde
--    l'état de chaque élément, le lien et la date de publication.
-- 7. Nouvelle version : save_publication prépare une version brouillon,
--    submit_publication l'envoie. Les éléments inchangés (même empreinte)
--    reçoivent une copie des votes de la version précédente (carried_from),
--    quelle que soit leur valeur ; les éléments modifiés, ajoutés ou retirés
--    repartent à zéro. publication_diff donne le récapitulatif avant envoi.
--
-- Compatible avec l'écran en ligne : aucune décision existante ne change de
-- système ici (la reprise est dans 20261212200200, à appliquer après le nouvel
-- écran). Pour / Contre, Disponibilités, Choisir et Noter sont inchangés.
-- Concurrence : RPC et votes prennent le verrou par décision des lots 0 et 2.
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261212200100_decisions_lot4_publication_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Types
-- ---------------------------------------------------------------------------
create type public.decision_element_kind as enum ('media', 'caption', 'tags', 'music', 'publication_date');
create type public.decision_element_vote_value as enum ('ok', 'change', 'veto');
create type public.publication_format as enum ('post', 'story', 'reel');

-- ---------------------------------------------------------------------------
-- 2. decisions et decision_versions
-- ---------------------------------------------------------------------------
alter table public.decisions
  add constraint decisions_element_review_settings
  check (vote_system <> 'element_review'
         or (subject = 'social_post' and not auto_close_when_all_voted and not allow_multiple));

alter table public.decisions
  add constraint decisions_draft_element_review
  check (status <> 'draft' or vote_system = 'element_review');

-- Valeur constante : pas de réécriture de la table, aucune ligne touchée.
alter table public.decision_versions
  add column is_draft boolean not null default false;

comment on column public.decision_versions.is_draft is
  'BAR-213 : version en préparation (publication, système element_review), visible par son auteur seul, '
  'jamais votée ni prise pour la dernière version. Passe à false par submit_publication.';

-- Une seule version en préparation par décision.
create unique index decision_versions_un_brouillon
  on public.decision_versions (decision_id)
  where is_draft;

-- ---------------------------------------------------------------------------
-- 3. Éléments d'une version
-- ---------------------------------------------------------------------------
create table public.decision_elements (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null,
  version_id uuid not null,
  kind public.decision_element_kind not null,
  position integer not null,
  drive_file_id text,
  file_name text,
  mime_type text,
  media_type public.media_type,
  format public.publication_format,
  legacy_url text,
  caption text,
  tags text[],
  music_title text,
  music_artist text,
  music_url text,
  publication_date timestamptz,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  constraint decision_elements_version_fkey
    foreign key (version_id, decision_id) references public.decision_versions (id, decision_id)
    on delete cascade,
  constraint decision_elements_id_version_decision_key unique (id, version_id, decision_id),
  constraint decision_elements_position_key unique (version_id, kind, position),
  constraint decision_elements_fingerprint_key unique (version_id, fingerprint),
  constraint decision_elements_position_check check (position between 1 and 50),
  constraint decision_elements_shape check (
    case kind
      when 'media' then
        num_nonnulls(drive_file_id, legacy_url) = 1
        and media_type in ('photo', 'video') and format is not null
        and num_nonnulls(caption, tags, music_title, music_artist, music_url, publication_date) = 0
      when 'caption' then
        position = 1 and caption is not null and char_length(caption) between 1 and 10000
        and num_nonnulls(drive_file_id, file_name, mime_type, media_type, format, legacy_url,
                         tags, music_title, music_artist, music_url, publication_date) = 0
      when 'tags' then
        position = 1 and tags is not null and cardinality(tags) between 1 and 60
        and num_nonnulls(drive_file_id, file_name, mime_type, media_type, format, legacy_url,
                         caption, music_title, music_artist, music_url, publication_date) = 0
      when 'music' then
        position = 1 and music_title is not null
        and num_nonnulls(drive_file_id, file_name, mime_type, media_type, format, legacy_url,
                         caption, tags, publication_date) = 0
      when 'publication_date' then
        position = 1 and publication_date is not null
        and num_nonnulls(drive_file_id, file_name, mime_type, media_type, format, legacy_url,
                         caption, tags, music_title, music_artist, music_url) = 0
    end
  ),
  constraint decision_elements_drive_file_id_check
    check (drive_file_id is null or drive_file_id ~ '^[A-Za-z0-9_-]{10,128}$'),
  -- Seule URL libre du lot (BAR-212 §8 D9) : https uniquement, longueur bornée.
  constraint decision_elements_music_url_check
    check (music_url is null or (music_url ~ '^https://[^[:space:]]+$' and char_length(music_url) <= 2000)),
  -- Ancien lien repris (jamais saisi) : http(s) uniquement, jamais javascript: ni data:.
  constraint decision_elements_legacy_url_check
    check (legacy_url is null or (legacy_url ~* '^https?://[^[:space:]]+$' and char_length(legacy_url) <= 2000))
);

-- Un même fichier une seule fois par version.
create unique index decision_elements_un_fichier
  on public.decision_elements (version_id, (coalesce(drive_file_id, legacy_url)))
  where kind = 'media';
create index decision_elements_version_id_decision_id_idx
  on public.decision_elements (version_id, decision_id);
create index decision_elements_decision_id_idx on public.decision_elements (decision_id);

comment on table public.decision_elements is
  'BAR-213 : éléments d''une version de publication (media, caption, tags, music, publication_date). '
  'Écrits seulement par save_publication et par la reprise ; jamais modifiés (une correction = une nouvelle version). '
  'fingerprint : empreinte calculée par la base, égale d''une version à l''autre si l''élément n''a pas changé. '
  'Aucune URL de média : drive_file_id ; legacy_url = ancien lien repris, lecture seule.';
comment on column public.decision_elements.position is
  'BAR-213 : ordre des médias (1 = premier) ; 1 pour les autres éléments. Affichage : kind (ordre de l''enum) puis position.';
comment on column public.decision_elements.legacy_url is
  'BAR-213 : lien d''image externe repris d''une ancienne décision (lecture seule, jamais saisi).';

-- Empreinte : immuable, indépendante du fuseau de la session.
create or replace function public.decision_element_fingerprint(e public.decision_elements)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.md5(pg_catalog.jsonb_build_array(
    e.kind::text,
    case e.kind
      when 'media' then pg_catalog.jsonb_build_array(
        coalesce(e.drive_file_id, 'legacy:' || e.legacy_url), e.format::text)
      when 'caption' then pg_catalog.to_jsonb(e.caption)
      when 'tags' then pg_catalog.to_jsonb(e.tags)
      when 'music' then pg_catalog.jsonb_build_array(e.music_title, e.music_artist, e.music_url)
      when 'publication_date' then pg_catalog.to_jsonb(
        pg_catalog.to_char(e.publication_date at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
    end)::text);
$$;

revoke all on function public.decision_element_fingerprint(public.decision_elements) from public, anon;
grant execute on function public.decision_element_fingerprint(public.decision_elements) to authenticated;

create or replace function public.decision_elements_garde()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'decision_element_immutable'
      using errcode = '42501',
            hint = 'Un élément ne change pas : une correction passe par une nouvelle version.';
  end if;
  new.fingerprint := public.decision_element_fingerprint(new);
  return new;
end;
$$;

revoke all on function public.decision_elements_garde() from public, anon, authenticated;

create trigger decision_elements_garde
  before insert or update on public.decision_elements
  for each row execute function public.decision_elements_garde();

alter table public.decision_elements enable row level security;

-- Visible si sa version l'est (RLS de decision_versions : brouillon = auteur seul).
create policy "Members can read decision_elements" on public.decision_elements
  as permissive for select to authenticated
  using (
    (select public.is_active_user())
    and exists (select 1 from public.decision_versions v where v.id = decision_elements.version_id)
  );

revoke all on table public.decision_elements from anon, authenticated;
grant select on table public.decision_elements to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Bulletins par élément
-- ---------------------------------------------------------------------------
create table public.decision_element_votes (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null,
  version_id uuid not null,
  element_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  voter_email text not null,
  value public.decision_element_vote_value not null,
  comment text,
  carried_from uuid references public.decision_element_votes (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint decision_element_votes_element_fkey
    foreign key (element_id, version_id, decision_id)
    references public.decision_elements (id, version_id, decision_id)
    on delete cascade,
  constraint decision_element_votes_comment_required
    check (value = 'ok' or (comment is not null and char_length(btrim(comment)) >= 1)),
  constraint decision_element_votes_comment_length
    check (comment is null or char_length(comment) <= 2000)
);

create unique index decision_element_votes_element_voter_key
  on public.decision_element_votes (element_id, voter_email);
create index decision_element_votes_version_id_idx on public.decision_element_votes (version_id);
create index decision_element_votes_decision_id_idx on public.decision_element_votes (decision_id);
create index decision_element_votes_user_id_idx on public.decision_element_votes (user_id);
create index decision_element_votes_carried_from_idx on public.decision_element_votes (carried_from);
create index decision_element_votes_element_fkey_idx
  on public.decision_element_votes (element_id, version_id, decision_id);

comment on table public.decision_element_votes is
  'BAR-213 : bulletin d''un membre sur un élément de publication : ok | change (À modifier) | veto. '
  'comment obligatoire pour change et veto. Un bulletin par personne (voter_email, rempli par la base) et par élément. '
  'carried_from : bulletin de la version précédente reporté sur cet élément inchangé (null = vote direct).';

-- Vrai si le membre connecté est l'auteur de la décision (par l'une de ses
-- identités). security definer : lit app_user_identities ; ne renvoie qu'un booléen.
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

revoke all on function public.decision_is_author(uuid) from public, anon;
grant execute on function public.decision_is_author(uuid) to authenticated;

create or replace function public.decision_element_votes_garde()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  api boolean := current_user in ('anon', 'authenticated');
  v_decision_id uuid := case when tg_op = 'DELETE' then old.decision_id else new.decision_id end;
  v_version_id uuid := case when tg_op = 'DELETE' then old.version_id else new.version_id end;
  d record;
  v_draft boolean;
  v_email text;
begin
  if not api then
    if tg_op = 'UPDATE' then
      new.voter_email := old.voter_email;
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    -- Cascade de la suppression de la décision (ou de l'élément) : pas un retrait.
    if not exists (select 1 from public.decision_elements e where e.id = old.element_id)
       or not exists (select 1 from public.decisions x where x.id = old.decision_id) then
      return old;
    end if;
    raise exception 'decision_element_vote_delete_forbidden'
      using errcode = '42501', hint = 'Un vote se change, il ne se retire pas.';
  end if;

  if tg_op = 'UPDATE'
     and (new.decision_id, new.version_id, new.element_id)
         is distinct from (old.decision_id, old.version_id, old.element_id) then
    raise exception 'decision_vote_immutable'
      using errcode = '42501', hint = 'Un vote ne change ni de décision, ni de version, ni d''élément, ni d''auteur.';
  end if;

  if not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;

  perform public.decision_lock(v_decision_id);

  select x.status, x.deadline, x.vote_system into d
    from public.decisions x where x.id = v_decision_id;
  if not found then
    -- Décision invisible (brouillon d'un autre) ou inexistante.
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette décision n''existe plus.';
  end if;

  if d.vote_system <> 'element_review' then
    raise exception 'decision_choice_invalid'
      using errcode = '22023', hint = 'Ce système de vote n''utilise pas le vote par élément.';
  end if;

  if d.status = 'draft' then
    raise exception 'decision_draft'
      using errcode = 'P0001', hint = 'Cette publication est un brouillon : elle ne se vote pas encore.';
  end if;

  if d.status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La décision est close : les votes sont fermés.';
  end if;

  if d.deadline is not null and pg_catalog.now() >= d.deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001', hint = 'L''échéance de validation est passée : les votes sont fermés.';
  end if;

  select v.is_draft into v_draft
    from public.decision_versions v
   where v.id = v_version_id and v.decision_id = v_decision_id;
  if not found then
    raise exception 'decision_version_not_found'
      using errcode = 'P0002', hint = 'Cette version n''appartient pas à la décision.';
  end if;
  if v_draft then
    raise exception 'decision_draft'
      using errcode = 'P0001', hint = 'Cette version est un brouillon : elle ne se vote pas encore.';
  end if;

  if v_version_id is distinct from public.decision_latest_version_id(v_decision_id) then
    raise exception 'decision_version_outdated'
      using errcode = 'P0001',
            hint = 'Une nouvelle version a été envoyée : votez sur la dernière version.';
  end if;

  if not exists (select 1 from public.decision_elements e
                  where e.id = new.element_id and e.version_id = v_version_id) then
    raise exception 'decision_element_not_found'
      using errcode = 'P0002', hint = 'Cet élément n''appartient pas à cette version.';
  end if;

  if public.decision_is_author(v_decision_id) then
    raise exception 'decision_vote_author'
      using errcode = '42501', hint = 'L''auteur d''une publication ne vote pas sur son propre contenu.';
  end if;

  if new.value in ('change', 'veto') and coalesce(char_length(btrim(new.comment)), 0) = 0 then
    raise exception 'decision_element_comment_required'
      using errcode = '22023',
            hint = 'Un commentaire est obligatoire pour « À modifier » et « Veto ».';
  end if;

  v_email := public.get_user_email();
  if tg_op = 'INSERT' then
    new.voter_email := v_email;
  else
    -- La personne d'un bulletin ne change jamais (BAR-181).
    if new.user_id is distinct from old.user_id and v_email is distinct from old.voter_email then
      raise exception 'decision_vote_immutable'
        using errcode = '42501', hint = 'Un vote ne change ni de décision, ni de version, ni d''élément, ni d''auteur.';
    end if;
    new.voter_email := old.voter_email;
  end if;
  new.carried_from := null; -- un vote direct n'est plus un report
  new.comment := nullif(btrim(new.comment), '');
  return new;
end;
$$;

revoke all on function public.decision_element_votes_garde() from public, anon, authenticated;

create trigger decision_element_votes_garde
  before insert or update or delete on public.decision_element_votes
  for each row execute function public.decision_element_votes_garde();

create trigger decision_element_votes_updated_at
  before update on public.decision_element_votes
  for each row execute function public.set_updated_at();

create trigger activity_log_capture_ins
  after insert on public.decision_element_votes
  for each row execute function public.activity_log_capture('decisions', 'id');

create trigger zz_activity_log_capture_mod
  before delete or update on public.decision_element_votes
  for each row execute function public.activity_log_capture('decisions', 'id');

alter table public.decision_element_votes enable row level security;

create policy "Members can read decision_element_votes" on public.decision_element_votes
  as permissive for select to authenticated
  using ((select public.is_active_user()));

create policy "Members can insert own decision_element_votes" on public.decision_element_votes
  as permissive for insert to authenticated
  with check ((select public.is_active_user()) and user_id = (select auth.uid()));

create policy "Members can update own decision_element_votes" on public.decision_element_votes
  as permissive for update to authenticated
  using ((select public.is_active_user()) and voter_email = (select public.get_user_email()))
  with check ((select public.is_active_user()) and user_id = (select auth.uid()));

revoke all on table public.decision_element_votes from anon, authenticated;
grant select on table public.decision_element_votes to authenticated;
grant insert (decision_id, version_id, element_id, user_id, value, comment)
  on table public.decision_element_votes to authenticated;
grant update (user_id, value, comment, carried_from)
  on table public.decision_element_votes to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Commentaires rattachés à un élément
-- ---------------------------------------------------------------------------
alter table public.decision_comments add column element_id uuid;
alter table public.decision_comments
  add constraint decision_comments_element_fkey
  foreign key (element_id, version_id, decision_id)
  references public.decision_elements (id, version_id, decision_id)
  on delete cascade;
create index decision_comments_element_fkey_idx
  on public.decision_comments (element_id, version_id, decision_id);

comment on column public.decision_comments.element_id is
  'BAR-213 : élément de publication commenté (réponse dans le fil de l''élément). version_id obligatoire avec lui.';

alter table public.decision_comments
  add constraint decision_comments_element_version
  check (element_id is null or version_id is not null);

-- Pas de commentaire sur le brouillon d'un autre, ni de lecture des
-- commentaires d'un brouillon : la décision doit être visible (RLS de decisions).
drop policy "Active users can read decision_comments" on public.decision_comments;
create policy "Active users can read decision_comments" on public.decision_comments
  as permissive for select to public
  using (
    public.is_active_user()
    and exists (select 1 from public.decisions d where d.id = decision_comments.decision_id)
  );

drop policy "Members can insert own decision_comments" on public.decision_comments;
create policy "Members can insert own decision_comments" on public.decision_comments
  as permissive for insert to authenticated
  with check (
    (select public.is_active_user())
    and user_id = (select auth.uid())
    and exists (select 1 from public.decisions d where d.id = decision_comments.decision_id)
  );

-- ---------------------------------------------------------------------------
-- 6. Visibilité des brouillons
-- ---------------------------------------------------------------------------
drop policy "Members can read decisions" on public.decisions;
create policy "Members can read decisions" on public.decisions
  as permissive for select to authenticated
  using ((select public.is_active_user())
         and (status <> 'draft' or created_by = (select auth.uid())));

drop policy "Members can read decision_versions" on public.decision_versions;
create policy "Members can read decision_versions" on public.decision_versions
  as permissive for select to authenticated
  using ((select public.is_active_user())
         and (not is_draft or created_by = (select auth.uid())));

-- ---------------------------------------------------------------------------
-- 7. Moteur : dernière version, votes, verrous (versions brouillon exclues)
-- ---------------------------------------------------------------------------
create or replace function public.decision_latest_version_id(p_decision_id uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select v.id
    from public.decision_versions v
   where v.decision_id = p_decision_id
     and not v.is_draft
   order by v.version_number desc
   limit 1;
$$;

create or replace view public.decision_current_votes
with (security_invoker = true) as
select vo.*
  from public.decision_votes vo
 where vo.version_id = (
         select v.id from public.decision_versions v
          where v.decision_id = vo.decision_id
            and not v.is_draft
          order by v.version_number desc
          limit 1
       );

create or replace function public.decision_has_votes(p_decision_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.is_active_user())
     and (exists (select 1 from public.decision_votes vo where vo.decision_id = p_decision_id)
          or exists (select 1 from public.decision_element_votes ev where ev.decision_id = p_decision_id));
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
         );
$$;

-- Versions d'une publication : écrites par les RPC seulement ; un brouillon ne
-- se crée pas à la main ; seule une version brouillon se supprime.
create or replace function public.decision_versions_garde_publication()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_decision_id uuid := case when tg_op = 'DELETE' then old.decision_id else new.decision_id end;
  v_system public.decision_vote_system;
begin
  if current_user not in ('anon', 'authenticated') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  select d.vote_system into v_system from public.decisions d where d.id = v_decision_id;

  if tg_op = 'DELETE' then
    if v_system = 'element_review' and not old.is_draft then
      raise exception 'decision_version_locked'
        using errcode = '42501', hint = 'Une version envoyée au groupe ne se supprime pas.';
    end if;
    return old;
  end if;

  if (tg_op = 'INSERT' and new.is_draft)
     or (tg_op = 'UPDATE' and new.is_draft is distinct from old.is_draft)
     or v_system = 'element_review' then
    raise exception 'decision_publication_rpc_required'
      using errcode = '42501',
            hint = 'Une publication s''écrit par save_publication et s''envoie par submit_publication.';
  end if;
  return new;
end;
$$;

revoke all on function public.decision_versions_garde_publication() from public, anon, authenticated;

create trigger decision_versions_garde_publication
  before insert or update or delete on public.decision_versions
  for each row execute function public.decision_versions_garde_publication();

-- Remplace la version de 20261211180100 : refuse aussi les options sur une
-- publication (element_review n'a pas d'options).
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
$$;

-- Remplace la version de 20261211180100 : une publication ne se crée pas à la
-- main (save_publication) ; son échéance reste modifiable une fois passée.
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
-- 8. Calcul de l'état (serveur)
-- ---------------------------------------------------------------------------
-- Votants attendus d'une publication : membres actifs, hors auteur (par
-- l'e-mail de son identité). Interne.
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

revoke all on function public.decision_expected_voters(uuid) from public, anon, authenticated;

-- État de chaque élément d'une version. Seuls les bulletins des votants
-- attendus comptent. Interne (sans contrôle d'appelant) : utilisé par le gel
-- du résultat, la tâche planifiée et l'enveloppe ci-dessous.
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
              when c.change > 0 then 'changes_requested'
              when n.n > 0 and c.ok >= n.n then 'validated'
              else 'pending' end
    from c cross join n
   order by c.kind, c.position;
$$;

revoke all on function public.decision_element_review_counts(uuid) from public, anon, authenticated;

-- Enveloppe pour l'API : membre actif, version visible (pas le brouillon d'un
-- autre) ; my_vote = vote du membre connecté.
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

revoke all on function public.decision_element_review_tally(uuid) from public, anon;
grant execute on function public.decision_element_review_tally(uuid) to authenticated;

-- Échéance proposée : la veille de la publication à 18:00 (Paris), ou 2 h avant
-- si la publication a lieu dans moins de 24 h.
create or replace function public.publication_default_deadline(p_publication_date timestamptz)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case
           when p_publication_date is null then null
           when p_publication_date - pg_catalog.now() < interval '24 hours'
             then p_publication_date - interval '2 hours'
           else (((p_publication_date at time zone 'Europe/Paris')::date - 1) + time '18:00')
                  at time zone 'Europe/Paris'
         end;
$$;

revoke all on function public.publication_default_deadline(timestamptz) from public, anon;
grant execute on function public.publication_default_deadline(timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Résultat figé
-- ---------------------------------------------------------------------------
-- Gèle le résultat d'une publication (verdict published ou withdrawn). Interne,
-- appelée sous le verrou par mark_publication_published et
-- decision_freeze_result. Idempotente.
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

revoke all on function public.decision_freeze_publication(
  uuid, public.decision_verdict, public.decision_close_reason, uuid, timestamptz, boolean, jsonb
) from public, anon, authenticated;

-- Remplace la version de 20261211180100 : versions brouillon ignorées ;
-- publication déléguée à decision_freeze_publication (withdrawn).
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

-- Remplace la version de 20261211120000 : pas de clôture d'un brouillon.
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

-- Remplace la version de 20261211120000 : une publication ne se clôt pas à
-- l'échéance (pas d'accord tacite ni de rejet automatique ; parcours BAR-209).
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
       and d.vote_system <> 'element_review'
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

-- ---------------------------------------------------------------------------
-- 10. Contenu d'une publication : validation et différences
-- ---------------------------------------------------------------------------
-- Code d'erreur du contenu envoyé par l'assistant (null = valide). Contrôles de
-- forme et de limites ; les règles d'envoi sont dans publication_version_error.
--   {"media": [{"drive_file_id", "name", "mime_type", "media_type": photo|video,
--               "format": post|story|reel} | {"legacy_element_id", "format"?}],
--    "caption": text, "tags": [text], "music": {"title", "artist", "url"},
--    "publication_date": "<ISO 8601>"}
create or replace function public.publication_content_error(p_content jsonb)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  m jsonb;
  k text;
  v_tags text[];
begin
  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    return 'publication_content_invalid';
  end if;
  for k in select jsonb_object_keys(p_content) loop
    if k not in ('media', 'caption', 'tags', 'music', 'publication_date') then
      return 'publication_content_invalid';
    end if;
  end loop;

  if coalesce(p_content -> 'media', 'null'::jsonb) <> 'null'::jsonb then
    if jsonb_typeof(p_content -> 'media') <> 'array' then
      return 'publication_content_invalid';
    end if;
    if jsonb_array_length(p_content -> 'media') > 10 then
      return 'publication_media_too_many';
    end if;
    for m in select e from jsonb_array_elements(p_content -> 'media') e loop
      if jsonb_typeof(m) <> 'object' then
        return 'publication_media_invalid';
      end if;
      for k in select jsonb_object_keys(m) loop
        if k ilike '%url%' or k ilike '%link%' or k ilike '%thumbnail%' then
          return 'publication_media_url_forbidden';
        end if;
        if k not in ('drive_file_id', 'name', 'mime_type', 'media_type', 'format', 'legacy_element_id') then
          return 'publication_media_invalid';
        end if;
      end loop;
      if (m ? 'drive_file_id') = (m ? 'legacy_element_id') then
        return 'publication_media_invalid';
      end if;
      if m ? 'drive_file_id' then
        if jsonb_typeof(m -> 'drive_file_id') <> 'string'
           or (m ->> 'drive_file_id') !~ '^[A-Za-z0-9_-]{10,128}$'
           or coalesce(m ->> 'media_type', '') not in ('photo', 'video')
           or coalesce(m ->> 'format', '') not in ('post', 'story', 'reel') then
          return 'publication_media_invalid';
        end if;
      else
        if jsonb_typeof(m -> 'legacy_element_id') <> 'string'
           or (m ->> 'legacy_element_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           or (m ? 'format' and coalesce(m ->> 'format', '') not in ('post', 'story', 'reel')) then
          return 'publication_media_invalid';
        end if;
      end if;
      if (m ? 'name' and m -> 'name' <> 'null'::jsonb
            and (jsonb_typeof(m -> 'name') <> 'string' or char_length(m ->> 'name') > 500))
         or (m ? 'mime_type' and m -> 'mime_type' <> 'null'::jsonb
            and (jsonb_typeof(m -> 'mime_type') <> 'string' or char_length(m ->> 'mime_type') > 200)) then
        return 'publication_media_invalid';
      end if;
    end loop;
  end if;

  if coalesce(p_content -> 'caption', 'null'::jsonb) <> 'null'::jsonb then
    if jsonb_typeof(p_content -> 'caption') <> 'string' then
      return 'publication_content_invalid';
    end if;
    if char_length(p_content ->> 'caption') > 2200 then
      return 'publication_caption_too_long';
    end if;
  end if;

  if coalesce(p_content -> 'tags', 'null'::jsonb) <> 'null'::jsonb then
    if jsonb_typeof(p_content -> 'tags') <> 'array'
       or exists (select 1 from jsonb_array_elements(p_content -> 'tags') e where jsonb_typeof(e) <> 'string') then
      return 'publication_tags_invalid';
    end if;
    select coalesce(array_agg(btrim(e)), '{}') into v_tags
      from jsonb_array_elements_text(p_content -> 'tags') e
     where btrim(e) <> '';
    if exists (select 1 from unnest(v_tags) t where t !~ '^\S{1,100}$') then
      return 'publication_tags_invalid';
    end if;
    if cardinality(v_tags) > 60
       or (select count(*) from unnest(v_tags) t where t like '#%') > 30 then
      return 'publication_tags_too_many';
    end if;
  end if;

  if coalesce(p_content -> 'music', 'null'::jsonb) <> 'null'::jsonb then
    m := p_content -> 'music';
    if jsonb_typeof(m) <> 'object' then
      return 'publication_music_invalid';
    end if;
    for k in select jsonb_object_keys(m) loop
      if k not in ('title', 'artist', 'url')
         or (m -> k <> 'null'::jsonb and jsonb_typeof(m -> k) <> 'string') then
        return 'publication_music_invalid';
      end if;
    end loop;
    if (nullif(btrim(m ->> 'artist'), '') is not null or nullif(btrim(m ->> 'url'), '') is not null)
       and nullif(btrim(m ->> 'title'), '') is null then
      return 'publication_music_invalid';
    end if;
    if char_length(coalesce(m ->> 'title', '')) > 200 or char_length(coalesce(m ->> 'artist', '')) > 200
       or (nullif(btrim(m ->> 'url'), '') is not null
           and (btrim(m ->> 'url') !~ '^https://[^[:space:]]+$' or char_length(btrim(m ->> 'url')) > 2000)) then
      return 'publication_music_invalid';
    end if;
  end if;

  if coalesce(p_content -> 'publication_date', 'null'::jsonb) <> 'null'::jsonb then
    if jsonb_typeof(p_content -> 'publication_date') <> 'string' then
      return 'publication_date_invalid';
    end if;
    begin
      perform (p_content ->> 'publication_date')::timestamptz;
    exception when others then
      return 'publication_date_invalid';
    end;
  end if;

  return null;
end;
$$;

revoke all on function public.publication_content_error(jsonb) from public, anon;
grant execute on function public.publication_content_error(jsonb) to authenticated;

-- Règles d'envoi d'une version (null = envoyable).
create or replace function public.publication_version_error(p_version_id uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when not exists (select 1 from public.decision_elements e
                      where e.version_id = p_version_id and e.kind = 'media')
      then 'publication_media_required'
    when (select count(distinct e.format) from public.decision_elements e
           where e.version_id = p_version_id and e.kind = 'media') > 1
      then 'publication_format_mixed'
    when exists (select 1 from public.decision_elements e
                  where e.version_id = p_version_id and e.kind = 'media' and e.format = 'reel')
         and ((select count(*) from public.decision_elements e
                where e.version_id = p_version_id and e.kind = 'media') <> 1
              or exists (select 1 from public.decision_elements e
                          where e.version_id = p_version_id and e.kind = 'media' and e.media_type <> 'video'))
      then 'publication_reel_single_video'
    when not exists (select 1 from public.decision_elements e
                      where e.version_id = p_version_id and e.kind = 'publication_date')
      then 'publication_date_required'
    when exists (select 1 from public.decision_elements e
                  where e.version_id = p_version_id and e.kind = 'publication_date'
                    and e.publication_date <= pg_catalog.now())
      then 'publication_date_in_past'
  end;
$$;

revoke all on function public.publication_version_error(uuid) from public, anon;
grant execute on function public.publication_version_error(uuid) to authenticated;

-- Récapitulatif avant envoi : éléments de la version brouillon comparés à la
-- dernière version envoyée. security invoker : le brouillon n'est visible que
-- par son auteur. null s'il n'y a pas de brouillon.
--   unchanged : même empreinte, garde ses votes ;
--   changed   : même fichier (média) ou même type d'élément, contenu différent ;
--   added / removed ; order_changed : ordre des médias communs différent.
create or replace function public.publication_diff(p_decision_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_base uuid := public.decision_latest_version_id(p_decision_id);
  v_draft uuid;
  res jsonb;
begin
  select v.id into v_draft from public.decision_versions v
   where v.decision_id = p_decision_id and v.is_draft;
  if v_draft is null then
    return null;
  end if;

  with n as (
    select e.*, case when e.kind = 'media' then 'media:' || coalesce(e.drive_file_id, 'legacy:' || e.legacy_url)
                     else e.kind::text end as ident
      from public.decision_elements e where e.version_id = v_draft
  ),
  o as (
    select e.*, case when e.kind = 'media' then 'media:' || coalesce(e.drive_file_id, 'legacy:' || e.legacy_url)
                     else e.kind::text end as ident
      from public.decision_elements e where e.version_id = v_base
  ),
  communs as (select n.ident from n join o using (ident) where n.kind = 'media')
  select jsonb_build_object(
    'base_version_id', v_base,
    'draft_version_id', v_draft,
    'unchanged', coalesce((select jsonb_agg(jsonb_build_object('element_id', n.id, 'previous_element_id', o.id,
                                   'kind', n.kind, 'position', n.position) order by n.kind, n.position)
                             from n join o on o.fingerprint = n.fingerprint), '[]'::jsonb),
    'changed', coalesce((select jsonb_agg(jsonb_build_object('element_id', n.id, 'previous_element_id', o.id,
                                 'kind', n.kind, 'position', n.position) order by n.kind, n.position)
                           from n join o on o.ident = n.ident and o.fingerprint <> n.fingerprint), '[]'::jsonb),
    'added', coalesce((select jsonb_agg(jsonb_build_object('element_id', n.id, 'kind', n.kind, 'position', n.position)
                                order by n.kind, n.position)
                         from n where not exists (select 1 from o where o.ident = n.ident)), '[]'::jsonb),
    'removed', coalesce((select jsonb_agg(jsonb_build_object('previous_element_id', o.id, 'kind', o.kind, 'position', o.position)
                                  order by o.kind, o.position)
                           from o where not exists (select 1 from n where n.ident = o.ident)), '[]'::jsonb),
    'order_changed', (select array_agg(o.ident order by o.position) from o where o.ident in (select ident from communs))
                     is distinct from
                     (select array_agg(n.ident order by n.position) from n where n.ident in (select ident from communs))
  ) into res;
  return res;
end;
$$;

revoke all on function public.publication_diff(uuid) from public, anon;
grant execute on function public.publication_diff(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. RPC
-- ---------------------------------------------------------------------------
-- Enregistre le brouillon (à chaque étape de l'assistant). Sans p_decision_id :
-- crée la publication en brouillon (idempotent par p_client_request_id). Avec :
-- remplace le contenu de la version brouillon, ou en ouvre une (nouvelle
-- version) si la dernière est déjà envoyée. Auteur seul. Le contenu remplace
-- entièrement le précédent. Renvoie {decision_id, version_id, version_number,
-- status, diff}.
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

  if nullif(btrim(p_title), '') is not null and btrim(p_title) is distinct from d.title then
    update public.decisions set title = btrim(p_title) where id = d.id returning * into d;
  end if;

  select * into v from public.decision_versions x where x.decision_id = d.id and x.is_draft;
  if not found then
    insert into public.decision_versions (decision_id, title, is_draft, created_by)
    values (d.id, d.title, true, auth.uid())
    returning * into v;
  else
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
    'diff', public.publication_diff(d.id)
  );
end;
$$;

revoke all on function public.save_publication(uuid, text, jsonb, uuid) from public, anon;
grant execute on function public.save_publication(uuid, text, jsonb, uuid) to authenticated;

-- Envoie la version brouillon au groupe (première version ou nouvelle version).
-- p_deadline : échéance de validation ; par défaut publication_default_deadline
-- de la date de publication. Reporte les votes des éléments inchangés. Idempotent :
-- renvoyer une version déjà envoyée (et toujours la dernière) ne fait rien.
-- Renvoie {decision_id, version_id, version_number, deadline, diff}.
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

  v_prev := public.decision_latest_version_id(d.id);
  v_diff := public.publication_diff(d.id);

  update public.decision_versions set is_draft = false where id = v.id;

  -- Report des votes : éléments de même empreinte que dans la version précédente.
  if v_prev is not null then
    insert into public.decision_element_votes (
      decision_id, version_id, element_id, user_id, voter_email, value, comment, carried_from
    )
    select d.id, v.id, ne.id, vo.user_id, vo.voter_email, vo.value, vo.comment, vo.id
      from public.decision_elements ne
      join public.decision_elements pe on pe.version_id = v_prev and pe.fingerprint = ne.fingerprint
      join public.decision_element_votes vo on vo.element_id = pe.id
     where ne.version_id = v.id;
  end if;

  update public.decisions
     set status = 'open', deadline = v_deadline
   where id = d.id;

  return jsonb_build_object('decision_id', d.id, 'version_id', v.id, 'version_number', v.version_number,
                            'deadline', v_deadline, 'diff', v_diff);
end;
$$;

revoke all on function public.submit_publication(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.submit_publication(uuid, uuid, timestamptz) to authenticated;

-- Vote (ou changement de vote) du membre connecté sur un élément de la version
-- affichée. security invoker : RLS et trigger s'appliquent.
create or replace function public.cast_element_vote(
  p_decision_id uuid,
  p_version_id uuid,
  p_element_id uuid,
  p_value public.decision_element_vote_value,
  p_comment text default null
)
returns public.decision_element_votes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.decision_element_votes;
begin
  insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, value, comment)
  values (p_decision_id, p_version_id, p_element_id, auth.uid(), p_value, p_comment)
  on conflict (element_id, voter_email) do update
    set user_id = excluded.user_id, value = excluded.value, comment = excluded.comment, carried_from = null
  returning * into r;
  return r;
end;
$$;

revoke all on function public.cast_element_vote(uuid, uuid, uuid, public.decision_element_vote_value, text) from public, anon;
grant execute on function public.cast_element_vote(uuid, uuid, uuid, public.decision_element_vote_value, text) to authenticated;

-- « Tout est OK » : OK sur chaque élément de la version encore sans vote du
-- membre connecté, en une seule instruction (tout ou rien). Ne touche jamais un
-- vote existant. Renvoie le nombre d'éléments validés.
create or replace function public.approve_remaining_elements(p_decision_id uuid, p_version_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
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
$$;

revoke all on function public.approve_remaining_elements(uuid, uuid) from public, anon;
grant execute on function public.approve_remaining_elements(uuid, uuid) to authenticated;

-- « Marquer comme publié » : auteur ou admin, publication prête (tous les
-- éléments validés). Fige le résultat (verdict published) et clôt la décision.
-- Idempotent sur une publication déjà publiée.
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
  select count(*)::integer, count(*) filter (where c.status = 'validated')::integer
    into v_total, v_validated
    from public.decision_element_review_counts(v_version) c;
  if v_total = 0 or v_validated < v_total then
    raise exception 'publication_not_ready'
      using errcode = 'P0001',
            hint = 'La publication n''est pas prête : chaque élément doit être validé par tous les votants (aucun veto, aucune modification demandée).';
  end if;

  return public.decision_freeze_publication(
    d.id, 'published', 'manual', auth.uid(), null, false,
    jsonb_build_object('published_url', v_url,
                       'published_at', coalesce(p_published_at, pg_catalog.now())));
end;
$$;

revoke all on function public.mark_publication_published(uuid, text, timestamptz) from public, anon;
grant execute on function public.mark_publication_published(uuid, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Vues pour l'écran (security_invoker : RLS de l'appelant)
-- ---------------------------------------------------------------------------
create view public.decision_element_states
with (security_invoker = true) as
select v.decision_id, v.id as version_id, v.version_number,
       t.element_id, t.kind, t.position, t.ok, t.change, t.veto, t.voters_expected, t.pending, t.status, t.my_vote
  from public.decision_versions v
  join public.decisions d on d.id = v.decision_id and d.vote_system = 'element_review'
  cross join lateral public.decision_element_review_tally(v.id) t
 where not v.is_draft;

comment on view public.decision_element_states is
  'BAR-213 : état de chaque élément des versions envoyées d''une publication (toutes versions ; filtrer sur version_id). '
  'status : blocked | changes_requested | validated | pending. my_vote : vote du membre connecté.';

revoke all on table public.decision_element_states from anon, authenticated;
grant select on table public.decision_element_states to authenticated;

create view public.decision_publication_states
with (security_invoker = true) as
select d.id as decision_id,
       d.created_by,
       d.status as decision_status,
       lv.id as version_id,
       lv.version_number,
       case
         when r.verdict is not null then r.verdict::text
         when d.status = 'draft' then 'draft'
         when s.blocked > 0 then 'blocked'
         when s.changes > 0 then 'changes_requested'
         when s.total > 0 and s.validated = s.total then 'ready'
         when d.deadline is not null and pg_catalog.now() >= d.deadline then 'deadline_passed'
         else 'in_review'
       end as state,
       coalesce(s.total, 0) as elements_count,
       coalesce(s.validated, 0) as validated_count,
       coalesce(s.changes, 0) as changes_count,
       coalesce(s.blocked, 0) as blocked_count,
       coalesce(s.pending_elements, 0) as pending_count,
       s.expected as voters_expected,
       case when public.decision_is_author(d.id) then null else coalesce(s.mine, 0) end as my_remaining_count,
       d.deadline,
       (d.deadline is not null and pg_catalog.now() >= d.deadline) as deadline_passed,
       dv.id as draft_version_id,
       r.verdict,
       r.closed_at,
       r.tally ->> 'published_url' as published_url,
       (r.tally ->> 'published_at')::timestamptz as published_at
  from public.decisions d
  left join lateral (
    select v.id, v.version_number from public.decision_versions v
     where v.decision_id = d.id and not v.is_draft
     order by v.version_number desc limit 1
  ) lv on true
  left join lateral (
    select v.id from public.decision_versions v where v.decision_id = d.id and v.is_draft
  ) dv on true
  left join public.decision_results r on r.decision_id = d.id
  left join lateral (
    select count(*)::integer as total,
           count(*) filter (where t.status = 'validated')::integer as validated,
           count(*) filter (where t.status = 'changes_requested')::integer as changes,
           count(*) filter (where t.status = 'blocked')::integer as blocked,
           count(*) filter (where t.status = 'pending')::integer as pending_elements,
           max(t.voters_expected) as expected,
           count(*) filter (where t.my_vote is null)::integer as mine
      from public.decision_element_review_tally(lv.id) t
  ) s on true
 where d.vote_system = 'element_review';

comment on view public.decision_publication_states is
  'BAR-213 : état d''une publication calculé par le serveur : draft | in_review | blocked | changes_requested | ready | '
  'deadline_passed, puis published | withdrawn (verdict figé). Compteurs sur la dernière version envoyée. '
  'draft_version_id : version en préparation (visible de l''auteur seul). my_remaining_count : éléments sans vote du '
  'membre connecté (null pour l''auteur). Une publication close se lit dans decision_results.tally.';

revoke all on table public.decision_publication_states from anon, authenticated;
grant select on table public.decision_publication_states to authenticated;

commit;

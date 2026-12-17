-- BAR-224 (point 4 de BAR-222 ; suite du lot 4, BAR-213 ; fonction edge
-- drive-media, BAR-211) : la révision du fichier Drive entre dans l'empreinte
-- d'un média. Un média validé, ou dont les votes ont été reportés, ne peut plus
-- changer de contenu (nouvelle révision, même id Drive) sans que la base le voie.
--
-- 1. drive_file_revisions : dernière révision OBSERVÉE PAR LE SERVEUR pour un id
--    Drive. Écrite uniquement par drive-media (rôle service_role, après le
--    contrôle du membre) via drive_media_record_revisions ; aucun droit pour
--    anon ni authenticated : le client ne fournit jamais la révision et ne peut
--    pas l'imposer. Révision = 'h:' || headRevisionId, à défaut 'm:' || md5Checksum.
--    Une observation sans révision n'efface jamais une révision connue.
--    changed_at : dernière fois qu'une révision connue a été remplacée par une
--    autre (null = jamais vue changer).
-- 2. decision_elements.drive_revision : copie, faite par le déclencheur à la
--    création de l'élément, de la révision observée pour ce fichier. Toute
--    valeur fournie par l'appelant est écrasée. Null = révision inconnue.
-- 3. Empreinte d'un média Drive = fichier + format + révision. Révision
--    inconnue : l'empreinte inclut l'id de l'élément, elle ne correspond donc
--    à aucune autre (votes jamais reportés, élément affiché « modifié » dans
--    publication_diff). Anciens liens (legacy_url) : empreinte inchangée.
--    Les éléments existants gardent leur empreinte stockée (révision inconnue) :
--    à la première nouvelle version, leurs votes ne sont pas reportés.
-- 4. Contenu modifié depuis la création de l'élément (decision_element_content_changed) :
--      - révision connue : la dernière révision observée est différente ;
--      - révision inconnue : une révision connue a été remplacée après la
--        création de l'élément.
--    L'élément prend l'état 'content_changed' (après blocked, avant
--    changes_requested) : il n'est plus « validé », la publication n'est plus
--    prête (état 'content_changed') et mark_publication_published refuse avec
--    publication_media_changed. Seule issue : une nouvelle version.
--
-- Limite connue : la base voit un changement dès que drive-media lit le
-- fichier (vérification du partage, miniature affichée à n'importe quel
-- membre). Un fichier modifié que personne n'affiche n'est pas encore vu.
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261216120000_decisions_revision_drive_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Révisions observées par le serveur
-- ---------------------------------------------------------------------------
create table public.drive_file_revisions (
  drive_file_id text primary key,
  revision text,
  observed_at timestamptz not null default now(),
  changed_at timestamptz,
  constraint drive_file_revisions_id_check check (drive_file_id ~ '^[A-Za-z0-9_-]{10,128}$'),
  constraint drive_file_revisions_revision_check
    check (revision is null or revision ~ '^[hm]:[A-Za-z0-9._+/=-]{1,200}$')
);

comment on table public.drive_file_revisions is
  'BAR-224 : dernière révision d''un fichier Drive lue par drive-media (service_role). '
  'revision : h:<headRevisionId> ou m:<md5Checksum>, null si Google n''en donne pas. '
  'changed_at : dernier remplacement d''une révision connue par une autre. Jamais écrite par le client.';

alter table public.drive_file_revisions enable row level security;
-- Aucune politique : ni anon ni authenticated n'y accèdent (service_role passe outre la RLS).
revoke all on table public.drive_file_revisions from public, anon, authenticated;
grant select, insert, update on table public.drive_file_revisions to service_role;

-- Enregistre les révisions lues par drive-media. p_items : [{"id": "...", "revision": "h:..." | null}, …]
-- (25 au plus, comme /check). Rend le nombre de fichiers enregistrés.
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
  ) then
    raise exception 'drive_revisions_invalid' using errcode = '22023';
  end if;

  insert into public.drive_file_revisions as r (drive_file_id, revision, observed_at)
  select distinct on (i.j ->> 'id') i.j ->> 'id', i.j ->> 'revision', pg_catalog.now()
    from jsonb_array_elements(p_items) i(j)
   order by i.j ->> 'id', (i.j ->> 'revision') is null
  on conflict (drive_file_id) do update
     set revision = coalesce(excluded.revision, r.revision),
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

revoke all on function public.drive_media_record_revisions(jsonb) from public, anon, authenticated;
grant execute on function public.drive_media_record_revisions(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Révision copiée dans l'élément
-- ---------------------------------------------------------------------------
-- Colonne nullable sans défaut : pas de réécriture, aucune ligne touchée.
alter table public.decision_elements
  add column drive_revision text;

alter table public.decision_elements
  add constraint decision_elements_drive_revision_check
  check (drive_revision is null
         or (kind = 'media' and drive_file_id is not null
             and drive_revision ~ '^[hm]:[A-Za-z0-9._+/=-]{1,200}$'));

comment on column public.decision_elements.drive_revision is
  'BAR-224 : révision du fichier Drive (h:headRevisionId ou m:md5Checksum) observée par drive-media '
  'à la création de l''élément, copiée par la base (jamais par le client). Null = inconnue.';

-- ---------------------------------------------------------------------------
-- 3. Empreinte
-- ---------------------------------------------------------------------------
-- Formules de 20261212200100 inchangées pour tout sauf un média Drive.
create or replace function public.decision_element_fingerprint(e public.decision_elements)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.md5(pg_catalog.jsonb_build_array(
    e.kind::text,
    case e.kind
      when 'media' then
        case when e.drive_file_id is null
          then pg_catalog.jsonb_build_array('legacy:' || e.legacy_url, e.format::text)
          else pg_catalog.jsonb_build_array(e.drive_file_id, e.format::text,
                 coalesce(e.drive_revision, 'revision-inconnue:' || e.id::text))
        end
      when 'caption' then pg_catalog.to_jsonb(e.caption)
      when 'tags' then pg_catalog.to_jsonb(e.tags)
      when 'music' then pg_catalog.jsonb_build_array(e.music_title, e.music_artist, e.music_url)
      when 'publication_date' then pg_catalog.to_jsonb(
        pg_catalog.to_char(e.publication_date at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
    end)::text);
$$;

-- security definer : lit drive_file_revisions, interdite à authenticated.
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
    select r.revision into new.drive_revision
      from public.drive_file_revisions r
     where r.drive_file_id = new.drive_file_id;
  end if;
  new.fingerprint := public.decision_element_fingerprint(new);
  return new;
end;
$$;

revoke all on function public.decision_elements_garde() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Contenu modifié depuis la création de l'élément
-- ---------------------------------------------------------------------------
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

revoke all on function public.decision_element_content_changed(text, text, timestamptz) from public, anon, authenticated;

-- Remplace la version de 20261212200100 : état 'content_changed'.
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

revoke all on function public.decision_element_review_counts(uuid) from public, anon, authenticated;

-- Remplace la version de 20261212200100 : refus explicite si un média a changé.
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

  return public.decision_freeze_publication(
    d.id, 'published', 'manual', auth.uid(), null, false,
    jsonb_build_object('published_url', v_url,
                       'published_at', coalesce(p_published_at, pg_catalog.now())));
end;
$$;

revoke all on function public.mark_publication_published(uuid, text, timestamptz) from public, anon;
grant execute on function public.mark_publication_published(uuid, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Vues : état 'content_changed' (colonne ajoutée à la fin)
-- ---------------------------------------------------------------------------
comment on view public.decision_element_states is
  'BAR-213 : état de chaque élément des versions envoyées d''une publication (toutes versions ; filtrer sur version_id). '
  'status : blocked | content_changed (BAR-224 : média modifié dans Drive) | changes_requested | validated | pending. '
  'my_vote : vote du membre connecté.';

create or replace view public.decision_publication_states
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
         when s.content_changed > 0 then 'content_changed'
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
       (r.tally ->> 'published_at')::timestamptz as published_at,
       coalesce(s.content_changed, 0) as content_changed_count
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
           count(*) filter (where t.my_vote is null)::integer as mine,
           count(*) filter (where t.status = 'content_changed')::integer as content_changed
      from public.decision_element_review_tally(lv.id) t
  ) s on true
 where d.vote_system = 'element_review';

comment on view public.decision_publication_states is
  'BAR-213 : état d''une publication calculé par le serveur : draft | in_review | blocked | content_changed (BAR-224) | '
  'changes_requested | ready | deadline_passed, puis published | withdrawn (verdict figé). Compteurs sur la dernière '
  'version envoyée. draft_version_id : version en préparation (visible de l''auteur seul). my_remaining_count : éléments '
  'sans vote du membre connecté (null pour l''auteur). content_changed_count : médias modifiés dans Drive depuis leur '
  'envoi. Une publication close se lit dans decision_results.tally.';

revoke all on table public.decision_publication_states from anon, authenticated;
grant select on table public.decision_publication_states to authenticated;

commit;

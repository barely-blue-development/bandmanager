-- BAR-466 (suite de BAR-224) : contrôles côté serveur des médias Drive d'une
-- publication.
--   A. Objectif de la tâche (revue de Victor sur la PR #111, point 1) :
--      submit_publication tient compte de la dernière révision Drive observée
--      AU MOMENT DE L'ENVOI, plus seulement de celle copiée à l'enregistrement
--      du brouillon.
--   B. Revue sécurité de Charles sur BAR-224, point 1 : un fichier que Drive
--      décrit comme n'étant ni une image ni une vidéo (Google Docs, Sheets…,
--      sans révision lisible) ne peut pas entrer dans une publication ; le
--      contrôle se fait en base, sur le type lu par drive-media, jamais sur
--      celui annoncé par le client.
--
-- Cas A fermé : brouillon v2 enregistré quand le fichier était en révision R1
-- (celle de la v1 validée), fichier modifié dans Drive (R2, observée par
-- drive-media), envoi SANS réenregistrer. Avant : l'élément du brouillon
-- gardait R1, son empreinte égalait celle de la v1 et les votes étaient
-- reportés sur un média dont le contenu avait changé.
--
-- 1. drive_file_revisions.mime_type : type MIME lu par drive-media (minuscules),
--    null = jamais lu. Comme la révision : écrit seulement par
--    drive_media_record_revisions (service_role) ; une observation sans type
--    n'efface pas un type connu. Clé facultative « mime_type » dans p_items :
--    l'ancienne version de drive-media (sans la clé) reste acceptée.
--    decision_element_media_type_invalid(id Drive, media_type) : vrai si le
--    type observé est connu et n'est pas image/* pour une photo, video/* pour
--    une vidéo. Type inconnu : pas de refus (comme une révision inconnue).
-- 2. À l'envoi, sous le verrou de la décision, les révisions observées des
--    fichiers du brouillon sont verrouillées en partage (ordre des id, comme
--    drive_media_record_revisions) : drive-media attend la fin de l'envoi pour
--    les remplacer ; la recopie (3) et le report (4) voient la même révision.
-- 3. Chaque média Drive du brouillon dont la dernière révision connue diffère
--    de celle qu'il porte est recréé à l'identique (même id, mêmes champs) :
--    le déclencheur decision_elements_garde recopie la révision observée et
--    recalcule l'empreinte. Le client ne fournit toujours aucune révision ;
--    les éléments restent non modifiables (pas d'UPDATE). save_publication
--    remplace déjà tous les éléments du brouillon à chaque enregistrement : un
--    commentaire éventuel sur un média de brouillon recréé disparaît de même.
-- 4. Report des votes : même empreinte que l'élément de la version précédente
--    ET contenu non modifié depuis la création de l'élément
--    (decision_element_content_changed). Révision inconnue : l'empreinte
--    contient l'id de l'élément, jamais de report (inchangé depuis BAR-224).
--    Le diff renvoyé est calculé après la recopie (média « modifié »).
-- 5. Refus publication_media_type_invalid, dès que le type observé est connu :
--    à la création de l'élément (déclencheur, donc save_publication), à l'envoi
--    (submit_publication) et au marquage « publiée » (fichier lu seulement
--    après l'envoi).
--
-- Ne change ni les droits ni les signatures. Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261217160000_decisions_media_drive_envoi_rollback.sql
-- (à lancer AVANT celui de BAR-224, 20261216120000).

begin;

-- ---------------------------------------------------------------------------
-- 1. Type MIME observé par drive-media
-- ---------------------------------------------------------------------------
-- Colonne nullable sans défaut : pas de réécriture.
alter table public.drive_file_revisions
  add column mime_type text;

alter table public.drive_file_revisions
  add constraint drive_file_revisions_mime_type_check
  check (mime_type is null
         or mime_type ~ '^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$');

comment on column public.drive_file_revisions.mime_type is
  'BAR-466 : type MIME du fichier lu par drive-media (minuscules), null si jamais lu. '
  'Une observation sans type n''efface pas un type connu. Jamais écrit par le client.';

-- p_items : [{"id": "...", "revision": "h:..." | null, "mime_type": "image/jpeg" | null (facultatif)}, …]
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

revoke all on function public.drive_media_record_revisions(jsonb) from public, anon, authenticated;
grant execute on function public.drive_media_record_revisions(jsonb) to service_role;

-- Vrai si le type lu dans Drive est connu et ne correspond pas au média :
-- image/* pour une photo, video/* pour une vidéo. security definer : lit
-- drive_file_revisions, interdite à authenticated.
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

revoke all on function public.decision_element_media_type_invalid(text, public.media_type)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Déclencheur des éléments : refus d'un fichier qui n'est ni photo ni vidéo (5)
-- ---------------------------------------------------------------------------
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

revoke all on function public.decision_elements_garde() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Envoi d'une version (2, 3, 4, 5)
-- ---------------------------------------------------------------------------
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

revoke all on function public.submit_publication(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.submit_publication(uuid, uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Marquage « publiée » (5) : remplace la version de 20261216120000
-- ---------------------------------------------------------------------------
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

  return public.decision_freeze_publication(
    d.id, 'published', 'manual', auth.uid(), null, false,
    jsonb_build_object('published_url', v_url,
                       'published_at', coalesce(p_published_at, pg_catalog.now())));
end;
$$;

revoke all on function public.mark_publication_published(uuid, text, timestamptz) from public, anon;
grant execute on function public.mark_publication_published(uuid, text, timestamptz) to authenticated;

commit;

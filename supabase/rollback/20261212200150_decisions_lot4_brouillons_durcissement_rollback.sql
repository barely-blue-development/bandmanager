-- Retour arrière de 20261212200150_decisions_lot4_brouillons_durcissement.sql
-- (BAR-222) : remet les politiques de decision_comments, save_publication,
-- submit_publication, cast_element_vote et le droit sur carried_from dans
-- l'état de 20261212200100. À lancer avant le retour arrière de 20261212200100
-- (et après celui de 20261212200200 s'il est appliqué). Les titres déjà rangés
-- dans une version brouillon y restent (aucune perte).
-- Puis : delete from supabase_migrations.schema_migrations where version = '20261212200150';

begin;

grant update (carried_from) on table public.decision_element_votes to authenticated;

drop policy if exists "Active users can read decision_comments" on public.decision_comments;
create policy "Active users can read decision_comments" on public.decision_comments
  as permissive for select to public
  using (
    public.is_active_user()
    and exists (select 1 from public.decisions d where d.id = decision_comments.decision_id)
  );

drop policy if exists "Members can insert own decision_comments" on public.decision_comments;
create policy "Members can insert own decision_comments" on public.decision_comments
  as permissive for insert to authenticated
  with check (
    (select public.is_active_user())
    and user_id = (select auth.uid())
    and exists (select 1 from public.decisions d where d.id = decision_comments.decision_id)
  );

drop policy if exists "Members can update own decision_comments" on public.decision_comments;
create policy "Members can update own decision_comments" on public.decision_comments
  as permissive for update to authenticated
  using ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid))))
  with check ((( SELECT is_active_user() AS is_active_user) AND (user_id = ( SELECT auth.uid() AS uid))));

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

commit;

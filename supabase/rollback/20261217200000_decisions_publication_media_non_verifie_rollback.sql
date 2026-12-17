-- Retour arrière de 20261217200000_decisions_publication_media_non_verifie.sql
-- (BAR-490) : remet mark_publication_published dans l'état de 20261217160000
-- (BAR-466), copie à l'identique. Effet : plus de refus au marquage « publiée »
-- d'un média Drive dont le type n'a jamais été lu. Aucune donnée touchée.
-- À lancer AVANT le retour arrière de 20261217160000 (BAR-466).
-- Puis : delete from supabase_migrations.schema_migrations where version = '20261217200000';

begin;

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

-- Retour arrière de 20261216120000_decisions_revision_drive.sql (BAR-224) :
-- remet l'empreinte, le déclencheur des éléments, l'état des éléments,
-- mark_publication_published et la vue decision_publication_states dans l'état
-- de 20261212200100, puis supprime la révision des éléments et la table des
-- révisions observées. À lancer AVANT de redéployer une version de drive-media
-- qui n'enregistre plus les révisions (sinon l'appel RPC échoue, sans effet sur
-- les miniatures : l'enregistrement est au mieux).
-- Les éléments créés entre-temps gardent leur empreinte stockée (avec
-- révision) : à la version suivante, leurs votes de média ne sont pas reportés
-- une fois. Aucun vote, aucun élément n'est supprimé.
-- Puis : delete from supabase_migrations.schema_migrations where version = '20261216120000';

begin;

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

comment on view public.decision_element_states is
  'BAR-213 : état de chaque élément des versions envoyées d''une publication (toutes versions ; filtrer sur version_id). '
  'status : blocked | changes_requested | validated | pending. my_vote : vote du membre connecté.';

drop view public.decision_publication_states;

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

drop function public.decision_element_content_changed(text, text, timestamptz);
alter table public.decision_elements drop constraint decision_elements_drive_revision_check;
alter table public.decision_elements drop column drive_revision;
drop function public.drive_media_record_revisions(jsonb);
drop table public.drive_file_revisions;

commit;

-- BAR-213 (Décisions, lot 4 ; plan BAR-6 §2.4 ; audit BAR-5) : reprise des
-- décisions Story, Post et Reel vers la validation par élément (element_review).
--
-- ORDRE DE MISE EN PRODUCTION : cette migration n'est PAS compatible avec
-- l'écran actuel (il ne sait voter que Pour / Contre sur une publication). Elle
-- s'applique juste APRÈS la mise en ligne de l'écran du lot 4 (BAR-214),
-- lui-même déployé après 20261212200000 et 20261212200100 (compatibles).
-- Plan d'enchaînement : BAR-215.
--
-- Règles (décision par décision, subject = 'social_post' et
-- vote_system = 'approve_reject') :
--   a. Décision close : inchangée (elle garde son résultat figé Pour / Contre).
--   b. Ouverte et échue : close d'abord selon Pour / Contre (auto_deadline,
--      closed_at = l'échéance), comme l'aurait fait la tâche planifiée. Puis a.
--   c. Ouverte : convertie.
--      - Chaque version (historique compris) reçoit ses éléments, sans perte :
--          médias : content_urls dans l'ordre ({drive_file_id, drive_file_name,
--            drive_mime_type} ou ancien lien texte), puis drive_file_id, puis
--            media_url, puis google_drive_url ; un lien Drive devient un id
--            Drive ; tout autre lien est gardé en legacy_url (lecture seule) ;
--            doublons retirés ; format = template_type (post par défaut) ;
--            type vidéo si le type MIME ou l'extension l'indique, photo sinon ;
--          légende = content_text, tags = tags (vides et doublons retirés),
--          musique = music (titre), date = publication_date.
--        Les colonnes d'origine des versions ne sont pas touchées.
--      - Votes de la dernière version (les seuls qui comptaient) reportés sur
--        chacun de ses éléments : Approuver -> OK ; Refuser -> À modifier, avec
--        un commentaire automatique (obligatoire) ; S'abstenir -> aucun vote.
--        Le vote de l'auteur n'est pas repris (il ne vote plus sur son contenu).
--        Les lignes de decision_votes restent, en historique.
--      - vote_system = element_review, auto_close_when_all_voted = false
--        (pas de clôture automatique pour une publication) ; échéance gardée.
--   Une version sans aucun contenu n'a pas d'élément : la publication reste
--   « en validation » jusqu'à une nouvelle version de l'auteur.
--
-- Rien n'est supprimé. Chaque décision traitée est consignée dans
-- decision_reprise_publications_lot4 (état avant, éléments et votes créés), qui
-- sert au relevé de recette et au retour arrière.
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261212200200_decisions_lot4_reprise_publications_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Journal de reprise (lecture : admins ; aucune écriture par l'API)
-- ---------------------------------------------------------------------------
create table public.decision_reprise_publications_lot4 (
  decision_id uuid primary key references public.decisions (id) on delete cascade,
  action text not null check (action in ('converted', 'closed_legacy')),
  latest_version_id uuid,
  previous_auto_close boolean,
  elements_created uuid[] not null default '{}',
  votes_created uuid[] not null default '{}',
  migrated_at timestamptz not null default now()
);

comment on table public.decision_reprise_publications_lot4 is
  'BAR-213 : journal de la reprise des décisions Story / Post / Reel vers la validation par élément (20261212200200). '
  'Lecture admin ; sert au retour arrière.';

alter table public.decision_reprise_publications_lot4 enable row level security;
revoke all on table public.decision_reprise_publications_lot4 from anon, authenticated;
grant select on table public.decision_reprise_publications_lot4 to authenticated;

create policy "Admins can read decision_reprise_publications_lot4" on public.decision_reprise_publications_lot4
  as permissive for select to authenticated
  using ((select public.is_admin_user()));

-- ---------------------------------------------------------------------------
-- 2. Reprise
-- ---------------------------------------------------------------------------
do $$
declare
  rec record;
  ver record;
  v_latest uuid;
  v_format public.publication_format;
  v_author_email text;
  v_elems uuid[];
  v_new uuid[];
  v_votes uuid[];
  n_conv integer := 0;
  n_closed integer := 0;
  n_elems integer := 0;
  n_votes integer := 0;
  drive_re constant text := '(?:/d/|[?&]id=)([A-Za-z0-9_-]{10,128})(?![A-Za-z0-9_-])';
begin
  -- b. Ouvertes et échues : clôture selon Pour / Contre.
  for rec in
    select d.id, d.deadline
      from public.decisions d
     where d.subject = 'social_post'
       and d.vote_system = 'approve_reject'
       and d.status = 'open'
       and d.deadline is not null
       and d.deadline <= pg_catalog.now()
     order by d.deadline
  loop
    perform public.decision_freeze_result(rec.id, 'auto_deadline', null, rec.deadline);
    insert into public.decision_reprise_publications_lot4 (decision_id, action) values (rec.id, 'closed_legacy');
    n_closed := n_closed + 1;
  end loop;

  -- c. Ouvertes, échéance à venir ou sans échéance.
  for rec in
    select d.id, d.template_type, d.created_by, d.auto_close_when_all_voted
      from public.decisions d
     where d.subject = 'social_post'
       and d.vote_system = 'approve_reject'
       and d.status = 'open'
     order by d.created_at, d.id
  loop
    perform public.decision_lock(rec.id);
    v_format := coalesce(rec.template_type::text, 'post')::public.publication_format;
    v_elems := '{}';

    for ver in
      select v.* from public.decision_versions v where v.decision_id = rec.id order by v.version_number
    loop
      with src as (
        select x.ord::integer as o, x.item
          from jsonb_array_elements(case when jsonb_typeof(ver.content_urls) = 'array'
                                         then ver.content_urls else '[]'::jsonb end) with ordinality x(item, ord)
      ),
      cand as (
        select s.o,
               case jsonb_typeof(s.item)
                 when 'object' then nullif(btrim(s.item ->> 'drive_file_id'), '')
                 when 'string' then substring(s.item #>> '{}' from drive_re)
               end as fid,
               case when jsonb_typeof(s.item) = 'object' then nullif(btrim(s.item ->> 'drive_file_name'), '') end as fname,
               case when jsonb_typeof(s.item) = 'object' then nullif(btrim(s.item ->> 'drive_mime_type'), '') end as mime,
               case jsonb_typeof(s.item)
                 when 'string' then nullif(btrim(s.item #>> '{}'), '')
                 when 'object' then nullif(btrim(coalesce(s.item ->> 'url', s.item ->> 'media_url')), '')
               end as url
          from src s
        union all
        select 1001, nullif(btrim(ver.drive_file_id), ''), nullif(btrim(ver.drive_file_name), ''),
               nullif(btrim(ver.drive_mime_type), ''), null
        union all
        select 1002, substring(ver.media_url from drive_re), null, null, nullif(btrim(ver.media_url), '')
        union all
        select 1003, substring(ver.google_drive_url from drive_re), null, null, nullif(btrim(ver.google_drive_url), '')
      ),
      norm as (
        select c.o, c.fname, c.mime,
               case when c.fid ~ '^[A-Za-z0-9_-]{10,128}$' then c.fid end as fid,
               case when c.fid ~ '^[A-Za-z0-9_-]{10,128}$' then null
                    when c.fid is not null then 'https://drive.google.com/file/d/' || c.fid || '/view'
                    else c.url end as legacy
          from cand c
         where c.fid is not null or c.url is not null
      ),
      dedup as (
        -- Un ancien lien hors http(s) (ou trop long) n'est pas repris en élément :
        -- il reste dans les colonnes d'origine de la version (rien n'est perdu).
        select distinct on (coalesce(n.fid, n.legacy)) n.*
          from norm n
         where n.fid is not null
            or (n.legacy ~* '^https?://[^[:space:]]+$' and char_length(n.legacy) <= 2000)
         order by coalesce(n.fid, n.legacy), n.o
      ),
      numbered as (
        select d.*, row_number() over (order by d.o)::integer as pos from dedup d
      ),
      ins as (
        insert into public.decision_elements (decision_id, version_id, kind, position, drive_file_id, file_name,
                                              mime_type, media_type, format, legacy_url, fingerprint)
        select rec.id, ver.id, 'media', n.pos, n.fid, n.fname, n.mime,
               case when n.mime ilike 'video/%'
                      or coalesce(n.legacy, '') ~* '\.(mp4|mov|m4v|webm|avi|mkv)(\?|#|$)' then 'video'
                    else 'photo' end::public.media_type,
               v_format, n.legacy, ''
          from numbered n
         where n.pos <= 50
        returning id
      )
      select coalesce(array_agg(id), '{}') into v_new from ins;
      v_elems := v_elems || v_new;

      if nullif(btrim(ver.content_text), '') is not null then
        insert into public.decision_elements (decision_id, version_id, kind, position, caption, fingerprint)
        values (rec.id, ver.id, 'caption', 1, left(ver.content_text, 10000), '')
        returning array_append(v_elems, id) into v_elems;
      end if;

      if exists (select 1 from unnest(ver.tags) t where btrim(t) <> '') then
        insert into public.decision_elements (decision_id, version_id, kind, position, tags, fingerprint)
        select rec.id, ver.id, 'tags', 1, array_agg(x.tag order by x.o), ''
          from (select distinct on (lower(btrim(t.tag))) btrim(t.tag) as tag, t.o
                  from unnest(ver.tags) with ordinality t(tag, o)
                 where btrim(t.tag) <> ''
                 order by lower(btrim(t.tag)), t.o) x
         where x.o is not null
        having count(*) > 0
        returning array_append(v_elems, id) into v_elems;
      end if;

      if nullif(btrim(ver.music), '') is not null then
        insert into public.decision_elements (decision_id, version_id, kind, position, music_title, fingerprint)
        values (rec.id, ver.id, 'music', 1, btrim(ver.music), '')
        returning array_append(v_elems, id) into v_elems;
      end if;

      if ver.publication_date is not null then
        insert into public.decision_elements (decision_id, version_id, kind, position, publication_date, fingerprint)
        values (rec.id, ver.id, 'publication_date', 1, ver.publication_date, '')
        returning array_append(v_elems, id) into v_elems;
      end if;
    end loop;

    v_latest := public.decision_latest_version_id(rec.id);

    select i.email into v_author_email
      from public.app_user_identities i where i.auth_uid = rec.created_by;

    -- Votes de la dernière version -> chaque élément de cette version.
    with votants as (
      select vo.user_id, vo.vote,
             coalesce(vo.voter_email, (select i.email from public.app_user_identities i where i.auth_uid = vo.user_id)) as email
        from public.decision_votes vo
       where vo.version_id = v_latest
         and vo.vote in ('approve', 'reject')
    ),
    ins as (
      insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, voter_email, value, comment)
      select rec.id, v_latest, e.id, w.user_id, w.email,
             case w.vote when 'approve' then 'ok' else 'change' end::public.decision_element_vote_value,
             case when w.vote = 'reject'
                  then 'Vote « Refuser » donné avant le vote par élément (reprise du lot 4) : à préciser.' end
        from votants w
        join public.decision_elements e on e.version_id = v_latest
       where w.email is not null
         and w.email is distinct from v_author_email
         and w.user_id is distinct from rec.created_by
      on conflict (element_id, voter_email) do nothing
      returning id
    )
    select coalesce(array_agg(id), '{}') into v_votes from ins;

    update public.decisions
       set vote_system = 'element_review', auto_close_when_all_voted = false
     where id = rec.id;

    insert into public.decision_reprise_publications_lot4
      (decision_id, action, latest_version_id, previous_auto_close, elements_created, votes_created)
    values (rec.id, 'converted', v_latest, rec.auto_close_when_all_voted, v_elems, v_votes);

    n_conv := n_conv + 1;
    n_elems := n_elems + cardinality(v_elems);
    n_votes := n_votes + cardinality(v_votes);
  end loop;

  raise notice 'BAR-213 : % publication(s) convertie(s) en validation par élément (% élément(s), % vote(s) repris), % close(s) selon Pour / Contre (échéance passée)',
    n_conv, n_elems, n_votes, n_closed;
end;
$$;

commit;

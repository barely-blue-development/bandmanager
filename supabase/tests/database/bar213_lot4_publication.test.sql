-- Tests pgTAP BAR-213 : Décisions lot 4, publication validée élément par
-- élément. Critères d'acceptation : vote d'un non-votant refusé, commentaire
-- manquant refusé, vote sur brouillon ou après clôture refusé, report des votes
-- sur une nouvelle version, veto bloquant, publié réservé, verdict figé.
-- Lancement : supabase test db (ou, sans Docker, rejoué sur PGlite par
-- src/test/rls/bar213.test.ts avec le mini-pgTAP du harnais). Tout est annulé
-- (rollback). Scénarios détaillés (contenu, échéance, reprise, retours
-- arrière) : src/test/rls/bar213.test.ts.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(27);

-- ---------------------------------------------------------------------------
-- Données (en tant que postgres) : auteur + 4 votants actifs, 1 ancien membre
-- ---------------------------------------------------------------------------
update public.app_users set is_active = false where email not like '%@bar213tap.test';

insert into public.app_users (email, name, role, is_active) values
  ('c@bar213tap.test', 'Auteur', 'member', true),
  ('a@bar213tap.test', 'Admin', 'admin', true),
  ('m1@bar213tap.test', 'M1', 'member', true),
  ('m2@bar213tap.test', 'M2', 'member', true),
  ('m3@bar213tap.test', 'M3', 'member', true),
  ('x@bar213tap.test', 'Ancien', 'member', false);
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000213c01', 'c@bar213tap.test', now()),
  ('00000000-0000-0000-0000-000000213a01', 'a@bar213tap.test', now()),
  ('00000000-0000-0000-0000-000000213101', 'm1@bar213tap.test', now()),
  ('00000000-0000-0000-0000-000000213201', 'm2@bar213tap.test', now()),
  ('00000000-0000-0000-0000-000000213301', 'm3@bar213tap.test', now()),
  ('00000000-0000-0000-0000-000000213f01', 'x@bar213tap.test', now());
insert into public.app_user_identities (auth_uid, email) values
  ('00000000-0000-0000-0000-000000213c01', 'c@bar213tap.test'),
  ('00000000-0000-0000-0000-000000213a01', 'a@bar213tap.test'),
  ('00000000-0000-0000-0000-000000213101', 'm1@bar213tap.test'),
  ('00000000-0000-0000-0000-000000213201', 'm2@bar213tap.test'),
  ('00000000-0000-0000-0000-000000213301', 'm3@bar213tap.test'),
  ('00000000-0000-0000-0000-000000213f01', 'x@bar213tap.test')
on conflict (auth_uid) do nothing;
-- BAR-224 : révisions déjà lues par drive-media (sinon aucun vote de média
-- n'est reporté). Scénarios dédiés : src/test/rls/bar224.test.ts.
-- BAR-490 : type lu aussi, sans quoi « publiée » est refusé.
insert into public.drive_file_revisions (drive_file_id, revision, mime_type) values
  ('drivePhoto1_AAAAAAAA', 'h:rev1', 'image/jpeg'), ('drivePhoto2_BBBBBBBB', 'h:rev1', 'image/jpeg')
on conflict (band_id, drive_file_id) do nothing; -- BAR-1168 : clé par groupe (G6)

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  select set_config('request.jwt.claim.sub', p_uid::text, true);
$$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select case p when 'c' then '00000000-0000-0000-0000-000000213c01'
                when 'a' then '00000000-0000-0000-0000-000000213a01'
                when 'm1' then '00000000-0000-0000-0000-000000213101'
                when 'm2' then '00000000-0000-0000-0000-000000213201'
                when 'm3' then '00000000-0000-0000-0000-000000213301'
                when 'x' then '00000000-0000-0000-0000-000000213f01' end::uuid;
$$;
-- Publication k : retrouvée par sa clé de création.
create function pg_temp.d(k int) returns uuid language sql as $$
  select id from public.decisions
   where client_request_id = ('00000000-0000-0000-0213-' || lpad(k::text, 12, '0'))::uuid;
$$;
-- Dernière version envoyée, version brouillon.
create function pg_temp.v(k int) returns uuid language sql as $$
  select public.decision_latest_version_id(pg_temp.d(k));
$$;
create function pg_temp.brouillon(k int) returns uuid language sql as $$
  select id from public.decision_versions where decision_id = pg_temp.d(k) and is_draft;
$$;
create function pg_temp.e(ver uuid, kind text, pos int default 1) returns uuid language sql as $$
  select id from public.decision_elements where version_id = ver and kind::text = $2 and position = pos;
$$;
create function pg_temp.contenu(legende text, media jsonb default null) returns jsonb language sql as $$
  select jsonb_build_object(
    'media', coalesce(media, '[{"drive_file_id":"drivePhoto1_AAAAAAAA","media_type":"photo","format":"post"},
                               {"drive_file_id":"drivePhoto2_BBBBBBBB","media_type":"photo","format":"post"}]'::jsonb),
    'caption', legende,
    'tags', '["#live"]'::jsonb,
    -- BAR-653 : 1er mars de l'année suivante, toujours dans le futur (une date figée finit par
    -- passer et submit_publication la refuse : publication_date_in_past).
    'publication_date', pg_catalog.to_char(pg_catalog.now() + interval '1 year', 'YYYY') || '-03-01T18:00:00Z');
$$;
-- Enregistre (crée si besoin) la publication k de l'auteur.
create function pg_temp.enregistrer(k int, c jsonb) returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.u('c'));
  set local role authenticated;
  perform public.save_publication(pg_temp.d(k), 'Publication ' || k, c,
    ('00000000-0000-0000-0213-' || lpad(k::text, 12, '0'))::uuid);
  reset role;
end $$;
create function pg_temp.envoyer(k int) returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.u('c'));
  set local role authenticated;
  perform public.submit_publication(pg_temp.d(k), pg_temp.brouillon(k));
  reset role;
end $$;
create function pg_temp.tout_ok(p text, k int) returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.u(p));
  set local role authenticated;
  perform public.approve_remaining_elements(pg_temp.d(k), pg_temp.v(k));
  reset role;
end $$;
create function pg_temp.voter(p text, k int, kind text, val text, com text default null, pos int default 1)
returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.u(p));
  set local role authenticated;
  perform public.cast_element_vote(pg_temp.d(k), pg_temp.v(k), pg_temp.e(pg_temp.v(k), kind, pos),
                                   val::public.decision_element_vote_value, com);
  reset role;
end $$;
create function pg_temp.etat(k int) returns text language sql as $$
  select state from public.decision_publication_states where decision_id = pg_temp.d(k);
$$;
create function pg_temp.publier(p text, k int) returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.u(p));
  set local role authenticated;
  perform public.mark_publication_published(pg_temp.d(k), 'https://instagram.com/p/x');
  reset role;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Brouillon : invisible des autres, aucun vote
-- ---------------------------------------------------------------------------
select pg_temp.enregistrer(1, pg_temp.contenu('Légende'));
select is((select status::text from public.decisions where id = pg_temp.d(1)), 'draft', 'brouillon enregistré');

-- Identifiants relevés en postgres (le brouillon est invisible de M1).
select set_config('t.d', pg_temp.d(1)::text, true),
       set_config('t.v', pg_temp.brouillon(1)::text, true),
       set_config('t.e', pg_temp.e(pg_temp.brouillon(1), 'caption')::text, true);
select pg_temp.login(pg_temp.u('m1'));
set local role authenticated;
select is((select count(*)::int from public.decisions where id = current_setting('t.d')::uuid), 0,
  'un brouillon est invisible des autres membres');
select throws_ok(
  $$select public.cast_element_vote(current_setting('t.d')::uuid, current_setting('t.v')::uuid,
                                    current_setting('t.e')::uuid, 'ok')$$,
  'P0002', 'decision_not_found', 'vote sur un brouillon refusé');
reset role;

-- ---------------------------------------------------------------------------
-- 2. Envoi, non-votants, commentaire obligatoire
-- ---------------------------------------------------------------------------
select pg_temp.envoyer(1);
select is(pg_temp.etat(1), 'in_review', 'envoyée : en validation');
select is((select voters_expected from public.decision_publication_states where decision_id = pg_temp.d(1)), 4,
  'votants attendus : membres actifs hors auteur');
select throws_ok($$select pg_temp.voter('c', 1, 'caption', 'ok')$$,
  '42501', 'decision_vote_author', 'l''auteur ne vote pas sur sa publication');
select throws_ok($$select pg_temp.voter('x', 1, 'caption', 'ok')$$,
  '42501', 'decision_vote_not_member', 'un ancien membre ne vote pas');
select throws_ok($$select pg_temp.voter('m1', 1, 'caption', 'change')$$,
  '22023', 'decision_element_comment_required', 'À modifier sans commentaire refusé');
select throws_ok($$select pg_temp.voter('m1', 1, 'caption', 'veto', '  ')$$,
  '22023', 'decision_element_comment_required', 'Veto avec un commentaire vide refusé');

-- ---------------------------------------------------------------------------
-- 3. Veto bloquant, publié réservé
-- ---------------------------------------------------------------------------
select pg_temp.tout_ok('a', 1);
select pg_temp.tout_ok('m1', 1);
select pg_temp.tout_ok('m2', 1);
select pg_temp.voter('m3', 1, 'media', 'veto', 'Photo floue', 2);
select pg_temp.tout_ok('m3', 1);
select is(pg_temp.etat(1), 'blocked', 'un veto sur un seul élément bloque la publication');
select is((select validated_count from public.decision_publication_states where decision_id = pg_temp.d(1)), 4,
  'les autres éléments sont validés (tous les votants OK)');
select throws_ok($$select pg_temp.publier('c', 1)$$,
  'P0001', 'publication_not_ready', 'publication bloquée : pas de « Marquer comme publié »');

-- ---------------------------------------------------------------------------
-- 4. Nouvelle version : report des votes des éléments inchangés
-- ---------------------------------------------------------------------------
select pg_temp.enregistrer(1, pg_temp.contenu('Légende corrigée',
  '[{"drive_file_id":"drivePhoto1_AAAAAAAA","media_type":"photo","format":"post"}]'::jsonb));
select pg_temp.envoyer(1);
select is((select version_number from public.decision_publication_states where decision_id = pg_temp.d(1)), 2,
  'version 2 envoyée');
select is((select count(*)::int from public.decision_element_votes
            where version_id = pg_temp.v(1) and carried_from is not null), 12,
  'votes reportés : 4 votants x 3 éléments inchangés (photo 1, tags, date)');
select is((select count(*)::int from public.decision_element_votes
            where version_id = pg_temp.v(1) and element_id = pg_temp.e(pg_temp.v(1), 'caption')), 0,
  'la légende modifiée repart à zéro');
select is(pg_temp.etat(1), 'in_review', 'photo vetoée retirée : plus de veto');
select set_config('t.v1', (select id from public.decision_versions where decision_id = pg_temp.d(1) and version_number = 1)::text, true);
select set_config('t.e1', pg_temp.e(current_setting('t.v1')::uuid, 'caption')::text, true);
select pg_temp.login(pg_temp.u('m1'));
set local role authenticated;
select throws_ok(
  $$select public.cast_element_vote(current_setting('t.d')::uuid, current_setting('t.v1')::uuid,
                                    current_setting('t.e1')::uuid, 'ok')$$,
  'P0001', 'decision_version_outdated', 'vote sur l''ancienne version refusé');
reset role;

-- ---------------------------------------------------------------------------
-- 5. Publié réservé, verdict figé, vote après clôture refusé
-- ---------------------------------------------------------------------------
select pg_temp.tout_ok('a', 1);
select pg_temp.tout_ok('m1', 1);
select pg_temp.tout_ok('m2', 1);
select pg_temp.tout_ok('m3', 1);
select is(pg_temp.etat(1), 'ready', 'tout validé : prête à publier');
select throws_ok($$select pg_temp.publier('m1', 1)$$,
  '42501', 'decision_publish_forbidden', '« Marquer comme publié » réservé à l''auteur ou un admin');
select pg_temp.publier('c', 1);
select is((select verdict::text from public.decision_results where decision_id = pg_temp.d(1)), 'published',
  'verdict figé : publiée');
select throws_ok($$update public.decision_results set verdict = 'withdrawn' where decision_id = pg_temp.d(1)$$,
  '42501', 'decision_result_frozen', 'le verdict figé ne se modifie pas');
select throws_ok($$select pg_temp.voter('m1', 1, 'tags', 'change', 'Trop tard')$$,
  'P0001', 'decision_closed', 'vote après clôture refusé');

reset role;

-- ---------------------------------------------------------------------------
-- 6. BAR-212 §8 : empreinte calculée en base (D6), URL bornées (D9).
--    Écriture privilégiée, hors RPC : la table impose quand même ses règles.
-- ---------------------------------------------------------------------------
insert into public.decision_elements (decision_id, version_id, kind, position, media_type, format, drive_file_id, fingerprint)
values (pg_temp.d(1), pg_temp.v(1), 'media', 9, 'photo', 'post', repeat('b', 40), 'falsifiee');
select is(
  (select fingerprint from public.decision_elements where version_id = pg_temp.v(1) and drive_file_id = repeat('b', 40)),
  (select public.decision_element_fingerprint(e) from public.decision_elements e
    where e.version_id = pg_temp.v(1) and e.drive_file_id = repeat('b', 40)),
  'D6 : empreinte fournie ignorée, recalculée par la base');
select throws_ok(
  $$insert into public.decision_elements (decision_id, version_id, kind, position, media_type, format, drive_file_id, fingerprint)
    values (pg_temp.d(1), pg_temp.v(1), 'media', 8, 'photo', 'post', repeat('c', 129), '')$$,
  '23514', null, 'D9 : id Drive de plus de 128 caractères refusé');
select throws_ok(
  $$insert into public.decision_elements (decision_id, version_id, kind, position, media_type, format, legacy_url, fingerprint)
    values (pg_temp.d(1), pg_temp.v(1), 'media', 8, 'photo', 'post', 'javascript:alert(1)', '')$$,
  '23514', null, 'D9 : ancien lien hors http(s) refusé');
delete from public.decision_elements where version_id = pg_temp.v(1) and kind = 'music';
select throws_ok(
  $$insert into public.decision_elements (decision_id, version_id, kind, position, music_title, music_url, fingerprint)
    values (pg_temp.d(1), pg_temp.v(1), 'music', 1, 'T', 'http://exemple.org/son', '')$$,
  '23514', null, 'D9 : lien musique en http refusé');
select throws_ok(
  $$insert into public.decision_elements (decision_id, version_id, kind, position, music_title, music_url, fingerprint)
    values (pg_temp.d(1), pg_temp.v(1), 'music', 1, 'T', 'https://x.org/' || repeat('a', 2000), '')$$,
  '23514', null, 'D9 : lien musique trop long refusé');

select finish();
rollback;

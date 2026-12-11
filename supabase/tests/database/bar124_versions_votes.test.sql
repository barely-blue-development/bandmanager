-- État lot 0 : suite valable jusqu'à la migration 20261210180000 incluse. Le moteur de vote du
-- lot 2 (20261211120000, BAR-140) change ces règles ; voir src/test/rls/bar140.test.ts.
-- Tests pgTAP BAR-124 : durcissement des versions et des votes des décisions.
-- 1. Une version votée, ou dont la décision est close, ne change plus de
--    contenu et ne se supprime plus (créateur et admin compris).
-- 2. Un vote ne vise qu'une version de sa propre décision.
-- La suppression d'une décision entière passe toujours ; l'ajout et la
-- modification d'une version restent possibles sur une décision ouverte sans vote.
-- Lancement : supabase test db (ou, sans Docker, sur la base de test via execute_sql).
-- Rejoué aussi dans la CI sur PGlite (src/test/rls/bar124.test.ts).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(30);

-- ---------------------------------------------------------------------------
-- Données de test (en tant que postgres)
-- ---------------------------------------------------------------------------
insert into public.app_users (email, name, role, is_active) values
  ('admin@bar124.test', 'Admin', 'admin', true),
  ('createur@bar124.test', 'Créateur', 'member', true),
  ('autre@bar124.test', 'Autre', 'member', true),
  ('ancien@bar124.test', 'Ancien', 'member', false);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000124a01', 'admin@bar124.test', now()),
  ('00000000-0000-0000-0000-000000124b01', 'createur@bar124.test', now()),
  ('00000000-0000-0000-0000-000000124c01', 'autre@bar124.test', now()),
  ('00000000-0000-0000-0000-000000124f01', 'ancien@bar124.test', now());
insert into public.app_user_identities (auth_uid, email) values
  ('00000000-0000-0000-0000-000000124a01', 'admin@bar124.test'),
  ('00000000-0000-0000-0000-000000124b01', 'createur@bar124.test'),
  ('00000000-0000-0000-0000-000000124c01', 'autre@bar124.test'),
  ('00000000-0000-0000-0000-000000124f01', 'ancien@bar124.test')
on conflict (auth_uid) do nothing;

-- DA : ouverte, A1 votée, A2 sans vote. DB : ouverte, B1. DC : close, C1 sans
-- vote. DE : ouverte, sans vote.
insert into public.decisions (id, title, template_type, status, created_by) values
  ('00000000-0000-0000-0000-0000001240da', 'DA', 'binary', 'open', '00000000-0000-0000-0000-000000124b01'),
  ('00000000-0000-0000-0000-0000001240db', 'DB', 'binary', 'open', '00000000-0000-0000-0000-000000124b01'),
  ('00000000-0000-0000-0000-0000001240dc', 'DC', 'binary', 'open', '00000000-0000-0000-0000-000000124b01'),
  ('00000000-0000-0000-0000-0000001240de', 'DE', 'binary', 'open', '00000000-0000-0000-0000-000000124b01');

insert into public.decision_versions (id, decision_id, version_number, title, created_by) values
  ('00000000-0000-0000-0000-0000001240a1', '00000000-0000-0000-0000-0000001240da', 1, 'A1', '00000000-0000-0000-0000-000000124b01'),
  ('00000000-0000-0000-0000-0000001240a2', '00000000-0000-0000-0000-0000001240da', 2, 'A2', '00000000-0000-0000-0000-000000124b01'),
  ('00000000-0000-0000-0000-0000001240b1', '00000000-0000-0000-0000-0000001240db', 1, 'B1', '00000000-0000-0000-0000-000000124b01'),
  ('00000000-0000-0000-0000-0000001240c1', '00000000-0000-0000-0000-0000001240dc', 1, 'C1', '00000000-0000-0000-0000-000000124b01'),
  ('00000000-0000-0000-0000-0000001240e1', '00000000-0000-0000-0000-0000001240de', 1, 'E1', '00000000-0000-0000-0000-000000124b01');

insert into public.decision_votes (decision_id, version_id, user_id, vote) values
  ('00000000-0000-0000-0000-0000001240da', '00000000-0000-0000-0000-0000001240a1', '00000000-0000-0000-0000-000000124c01', 'approve');
update public.decisions set status = 'closed' where id = '00000000-0000-0000-0000-0000001240dc';

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  select set_config('request.jwt.claim.sub', p_uid::text, true);
$$;

-- ---------------------------------------------------------------------------
-- 1. Version votée : ni modification du contenu, ni suppression
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-000000124b01');
set local role authenticated;

select throws_ok(
  $$update public.decision_versions set title = 'Réécrite' where id = '00000000-0000-0000-0000-0000001240a1'$$,
  '42501', 'decision_version_locked', 'le créateur ne réécrit pas une version votée');
select throws_ok(
  $$update public.decision_versions set content_text = 'Autre chose' where id = '00000000-0000-0000-0000-0000001240a1'$$,
  '42501', 'decision_version_locked', 'le créateur ne change pas le contenu d''une version votée');
select throws_ok(
  $$delete from public.decision_versions where id = '00000000-0000-0000-0000-0000001240a1'$$,
  '42501', 'decision_version_locked', 'le créateur ne supprime pas une version votée');
select lives_ok(
  $$update public.decision_versions set is_active = true where id = '00000000-0000-0000-0000-0000001240a1'$$,
  'le marqueur d''affichage is_active reste modifiable sur une version votée');

-- Rouvrir puis refermer ne déverrouille rien : le verrou tient aux votes.
select lives_ok(
  $$update public.decisions set status = 'closed' where id = '00000000-0000-0000-0000-0000001240da'$$,
  'le créateur clôt DA');
select lives_ok(
  $$update public.decisions set status = 'open' where id = '00000000-0000-0000-0000-0000001240da'$$,
  'le créateur rouvre DA');
select throws_ok(
  $$update public.decision_versions set title = 'Réécrite' where id = '00000000-0000-0000-0000-0000001240a1'$$,
  '42501', 'decision_version_locked', 'une version votée reste verrouillée après réouverture');

-- Version sans vote d'une décision ouverte : modifiable.
select lives_ok(
  $$update public.decision_versions set title = 'A2 corrigée' where id = '00000000-0000-0000-0000-0000001240a2'$$,
  'une version sans vote d''une décision ouverte reste modifiable');

-- Décision close, version sans vote : verrouillée aussi.
select throws_ok(
  $$update public.decision_versions set title = 'Réécrite' where id = '00000000-0000-0000-0000-0000001240c1'$$,
  '42501', 'decision_version_locked', 'une version d''une décision close ne change pas de contenu');
select throws_ok(
  $$delete from public.decision_versions where id = '00000000-0000-0000-0000-0000001240c1'$$,
  '42501', 'decision_version_locked', 'une version d''une décision close ne se supprime pas');

-- L'admin non plus.
reset role;
select pg_temp.login('00000000-0000-0000-0000-000000124a01');
set local role authenticated;
select throws_ok(
  $$update public.decision_versions set title = 'Réécrite' where id = '00000000-0000-0000-0000-0000001240a1'$$,
  '42501', 'decision_version_locked', 'l''admin ne réécrit pas une version votée');
select throws_ok(
  $$delete from public.decision_versions where id = '00000000-0000-0000-0000-0000001240a1'$$,
  '42501', 'decision_version_locked', 'l''admin ne supprime pas une version votée');
reset role;

select is((select title from public.decision_versions where id = '00000000-0000-0000-0000-0000001240a1'), 'A1',
  'le contenu de la version votée est intact');
select is((select version_id from public.decision_votes
            where decision_id = '00000000-0000-0000-0000-0000001240da'
              and user_id = '00000000-0000-0000-0000-000000124c01'),
  '00000000-0000-0000-0000-0000001240a1'::uuid,
  'le vote reste rattaché à sa version');

-- ---------------------------------------------------------------------------
-- 2. Un vote ne vise qu'une version de sa propre décision
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-000000124c01');
set local role authenticated;
select throws_ok(
  $$insert into public.decision_votes (decision_id, version_id, user_id, vote)
    values ('00000000-0000-0000-0000-0000001240db', '00000000-0000-0000-0000-0000001240a2',
            '00000000-0000-0000-0000-000000124c01', 'approve')$$,
  '23503', null, 'vote refusé avec une version d''une autre décision');
select throws_ok(
  $$update public.decision_votes set version_id = '00000000-0000-0000-0000-0000001240b1'
     where decision_id = '00000000-0000-0000-0000-0000001240da'$$,
  '23503', null, 'un vote ne se rattache pas après coup à une version d''une autre décision');
select lives_ok(
  $$update public.decision_votes set version_id = '00000000-0000-0000-0000-0000001240a2'
     where decision_id = '00000000-0000-0000-0000-0000001240da'$$,
  'un vote change de version au sein de sa décision ouverte');
select lives_ok(
  $$insert into public.decision_votes (decision_id, version_id, user_id, vote)
    values ('00000000-0000-0000-0000-0000001240db', '00000000-0000-0000-0000-0000001240b1',
            '00000000-0000-0000-0000-000000124c01', 'approve')$$,
  'vote accepté avec une version de la même décision');
reset role;

-- ---------------------------------------------------------------------------
-- 3. Ajout et suppression d'une version sur une décision ouverte sans vote
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-000000124b01');
set local role authenticated;
select lives_ok(
  $$select public.add_decision_version('00000000-0000-0000-0000-0000001240de', '{"title":"E2"}')$$,
  'ajout d''une version sur une décision ouverte sans vote');
select lives_ok(
  $$update public.decision_versions set title = 'E2 corrigée'
     where decision_id = '00000000-0000-0000-0000-0000001240de' and title = 'E2'$$,
  'la nouvelle version, sans vote, se modifie');
select lives_ok(
  $$delete from public.decision_versions
     where decision_id = '00000000-0000-0000-0000-0000001240de' and title = 'E2 corrigée'$$,
  'la nouvelle version, sans vote, se supprime');
reset role;
select is((select count(*)::int from public.decision_versions
            where decision_id = '00000000-0000-0000-0000-0000001240de'), 1,
  'DE retrouve sa seule version E1');

-- ---------------------------------------------------------------------------
-- 4. La suppression d'une décision entière passe toujours (cascade RI)
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-000000124b01');
set local role authenticated;
select lives_ok(
  $$delete from public.decisions where id = '00000000-0000-0000-0000-0000001240db'$$,
  'le créateur supprime une décision dont une version est votée');
select lives_ok(
  $$delete from public.decisions where id = '00000000-0000-0000-0000-0000001240dc'$$,
  'le créateur supprime une décision close');
reset role;
select is((select count(*)::int from public.decision_versions
            where decision_id in ('00000000-0000-0000-0000-0000001240db', '00000000-0000-0000-0000-0000001240dc')), 0,
  'les versions des décisions supprimées sont parties avec elles');
select is((select count(*)::int from public.decision_votes
            where decision_id = '00000000-0000-0000-0000-0000001240db'), 0,
  'les votes de la décision supprimée sont partis avec elle');

-- ---------------------------------------------------------------------------
-- 5. La fonction de contrôle n'est pas exposée à anon
-- ---------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.decision_version_verrouillee(uuid)', 'execute'), false,
  'anon ne peut pas appeler decision_version_verrouillee');

-- Un compte authentifié qui n'est pas membre actif n'apprend rien (BAR-33).
select pg_temp.login('00000000-0000-0000-0000-000000124f01');
set local role authenticated;
select is(public.decision_version_verrouillee('00000000-0000-0000-0000-0000001240a2'), false,
  'non-membre : decision_version_verrouillee renvoie false sur une version votée');
reset role;
select pg_temp.login('00000000-0000-0000-0000-000000124c01');
set local role authenticated;
select is(public.decision_version_verrouillee('00000000-0000-0000-0000-0000001240a2'), true,
  'membre actif : decision_version_verrouillee renvoie true sur une version votée');
select is(public.decision_version_verrouillee('00000000-0000-0000-0000-0000001240e1'), false,
  'membre actif : decision_version_verrouillee renvoie false sur une version libre');
reset role;

select finish();
rollback;

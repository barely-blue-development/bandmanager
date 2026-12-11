-- État lot 0 : suite valable jusqu'à la migration 20261210180000 incluse. Le moteur de vote du
-- lot 2 (20261211120000, BAR-140) change ces règles ; voir src/test/rls/bar140.test.ts.
-- Tests pgTAP BAR-107 : décisions — droits imposés par la base, vote fermé après
-- clôture ou échéance, création atomique, numéros de version attribués par la base.
-- Lancement : supabase test db (ou, sans Docker, sur la base de test via execute_sql).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(50);

-- ---------------------------------------------------------------------------
-- Données de test (en tant que postgres)
-- ---------------------------------------------------------------------------
insert into public.app_users (email, name, role, is_active) values
  ('admin@bar107.test', 'Admin', 'admin', true),
  ('createur@bar107.test', 'Créateur', 'member', true),
  ('autre@bar107.test', 'Autre', 'member', true),
  ('inactif@bar107.test', 'Inactif', 'member', false);

insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000107a01', 'admin@bar107.test', now()),
  ('00000000-0000-0000-0000-000000107b01', 'createur@bar107.test', now()),
  ('00000000-0000-0000-0000-000000107c01', 'autre@bar107.test', now()),
  ('00000000-0000-0000-0000-000000107d01', 'inactif@bar107.test', now());
-- Identités normalement créées par on_auth_user_created (absent en local pur).
insert into public.app_user_identities (auth_uid, email) values
  ('00000000-0000-0000-0000-000000107a01', 'admin@bar107.test'),
  ('00000000-0000-0000-0000-000000107b01', 'createur@bar107.test'),
  ('00000000-0000-0000-0000-000000107c01', 'autre@bar107.test'),
  ('00000000-0000-0000-0000-000000107d01', 'inactif@bar107.test')
on conflict (auth_uid) do nothing;

-- D1 : ouverte, sans échéance ; DC : sera close ; DP : échéance passée ; DF : à venir.
insert into public.decisions (id, title, template_type, status, created_by, deadline) values
  ('00000000-0000-0000-0000-0000001070d1', 'D1', 'binary', 'open', '00000000-0000-0000-0000-000000107b01', null),
  ('00000000-0000-0000-0000-0000001070dc', 'DC', 'binary', 'open', '00000000-0000-0000-0000-000000107b01', null),
  ('00000000-0000-0000-0000-0000001070dd', 'DP', 'binary', 'open', '00000000-0000-0000-0000-000000107b01', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0000001070df', 'DF', 'binary', 'open', '00000000-0000-0000-0000-000000107b01', now() + interval '1 hour');

insert into public.decision_versions (id, decision_id, version_number, title, created_by) values
  ('00000000-0000-0000-0000-0000001070e1', '00000000-0000-0000-0000-0000001070d1', 1, 'V1', '00000000-0000-0000-0000-000000107b01'),
  ('00000000-0000-0000-0000-0000001070e2', '00000000-0000-0000-0000-0000001070dc', 1, 'V1', '00000000-0000-0000-0000-000000107b01'),
  ('00000000-0000-0000-0000-0000001070e3', '00000000-0000-0000-0000-0000001070dc', 1, 'V2', '00000000-0000-0000-0000-000000107b01');

-- Vote d'Autre sur DC, posé tant qu'elle était ouverte, puis clôture.
insert into public.decision_votes (decision_id, version_id, user_id, vote) values
  ('00000000-0000-0000-0000-0000001070dc', '00000000-0000-0000-0000-0000001070e3', '00000000-0000-0000-0000-000000107c01', 'approve');
update public.decisions set status = 'closed' where id = '00000000-0000-0000-0000-0000001070dc';

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  select set_config('request.jwt.claim.sub', p_uid::text, true);
$$;

-- ---------------------------------------------------------------------------
-- 1. Numéros de version attribués par la base, unicité
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(version_number order by version_number) from public.decision_versions
    where decision_id = '00000000-0000-0000-0000-0000001070dc'),
  array[1, 2],
  'le numéro fourni est ignoré : la base attribue 1 puis 2');
select throws_ok(
  $$update public.decision_versions set version_number = 1
     where id = '00000000-0000-0000-0000-0000001070e3'$$,
  '23505', null, 'deux versions d''une décision ne peuvent pas porter le même numéro');

-- ---------------------------------------------------------------------------
-- 2. Un membre non créateur est refusé
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-000000107c01');
set local role authenticated;

update public.decisions set title = 'Piratée' where id = '00000000-0000-0000-0000-0000001070d1';
update public.decisions set status = 'closed' where id = '00000000-0000-0000-0000-0000001070d1';
delete from public.decisions where id = '00000000-0000-0000-0000-0000001070d1';
update public.decision_versions set title = 'Piratée' where id = '00000000-0000-0000-0000-0000001070e1';
delete from public.decision_versions where id = '00000000-0000-0000-0000-0000001070e1';
select throws_ok(
  $$insert into public.decision_versions (decision_id, version_number)
    values ('00000000-0000-0000-0000-0000001070d1', 9)$$,
  '42501', null, 'un non-créateur ne peut pas ajouter de version (insert)');
select throws_ok(
  $$select public.add_decision_version('00000000-0000-0000-0000-0000001070d1', '{"title":"x"}')$$,
  '42501', null, 'un non-créateur ne peut pas ajouter de version (RPC)');
select throws_ok(
  $$insert into public.decisions (title, template_type, created_by)
    values ('Usurpée', 'binary', '00000000-0000-0000-0000-000000107b01')$$,
  '42501', null, 'created_by ne peut pas être usurpé à la création');

reset role;
select is((select title from public.decisions where id = '00000000-0000-0000-0000-0000001070d1'), 'D1',
  'un non-créateur ne peut pas modifier une décision');
select is((select status::text from public.decisions where id = '00000000-0000-0000-0000-0000001070d1'), 'open',
  'un non-créateur ne peut pas clôturer une décision');
select ok(exists (select 1 from public.decisions where id = '00000000-0000-0000-0000-0000001070d1'),
  'un non-créateur ne peut pas supprimer une décision');
select is((select title from public.decision_versions where id = '00000000-0000-0000-0000-0000001070e1'), 'V1',
  'un non-créateur ne peut pas modifier une version');
select is((select count(*)::int from public.decision_versions where decision_id = '00000000-0000-0000-0000-0000001070d1'), 1,
  'un non-créateur ne peut ni ajouter ni supprimer de version');

-- Un membre inactif ne crée rien.
select pg_temp.login('00000000-0000-0000-0000-000000107d01');
set local role authenticated;
select throws_ok(
  $$select public.create_decision('Inactif', 'binary', null, null, '[{"title":"v"}]')$$,
  '42501', null, 'un membre inactif ne peut pas créer de décision');
reset role;

-- ---------------------------------------------------------------------------
-- 3. Le créateur est autorisé
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-000000107b01');
set local role authenticated;

select lives_ok(
  $$update public.decisions set title = 'D1 modifiée' where id = '00000000-0000-0000-0000-0000001070d1'$$,
  'le créateur peut modifier sa décision');
select lives_ok(
  $$update public.decisions set status = 'closed' where id = '00000000-0000-0000-0000-0000001070d1'$$,
  'le créateur peut clôturer sa décision');
select is((select status::text from public.decisions where id = '00000000-0000-0000-0000-0000001070d1'), 'closed',
  'la clôture est enregistrée');
select lives_ok(
  $$update public.decisions set status = 'open' where id = '00000000-0000-0000-0000-0000001070d1'$$,
  'le créateur peut rouvrir sa décision');
select throws_ok(
  $$update public.decisions set created_by = '00000000-0000-0000-0000-000000107c01'
     where id = '00000000-0000-0000-0000-0000001070d1'$$,
  '42501', 'decision_created_by_immutable', 'created_by ne peut pas être modifié, même par le créateur');
select lives_ok(
  $$insert into public.decision_versions (decision_id, version_number, title, created_by)
    values ('00000000-0000-0000-0000-0000001070d1', 1, 'V2', '00000000-0000-0000-0000-000000107c01')$$,
  'le créateur peut ajouter une version');
select is(
  (select row(version_number, created_by)::text from public.decision_versions
    where decision_id = '00000000-0000-0000-0000-0000001070d1' and title = 'V2'),
  row(2, '00000000-0000-0000-0000-000000107b01'::uuid)::text,
  'la base attribue le numéro suivant et l''auteur réel, quoi que le client envoie');
select is(
  (select version_number from public.add_decision_version(
     '00000000-0000-0000-0000-0000001070d1', '{"title":"V3"}')),
  3, 'add_decision_version renvoie la version avec le numéro suivant');
select throws_ok(
  $$update public.decision_versions set version_number = 7
     where id = '00000000-0000-0000-0000-0000001070e1'$$,
  '42501', 'decision_version_immutable', 'le numéro d''une version ne peut pas être modifié');
select lives_ok(
  $$update public.decision_versions set title = 'V1 retouchée'
     where id = '00000000-0000-0000-0000-0000001070e1'$$,
  'le créateur peut modifier une version');

-- ---------------------------------------------------------------------------
-- 4. Un admin est autorisé
-- ---------------------------------------------------------------------------
reset role;
select pg_temp.login('00000000-0000-0000-0000-000000107a01');
set local role authenticated;

select lives_ok(
  $$update public.decisions set title = 'D1 par admin' where id = '00000000-0000-0000-0000-0000001070d1'$$,
  'un admin peut modifier la décision d''un autre');
select lives_ok(
  $$select public.add_decision_version('00000000-0000-0000-0000-0000001070d1', '{"title":"V4"}')$$,
  'un admin peut ajouter une version');
select lives_ok(
  $$delete from public.decision_versions
     where decision_id = '00000000-0000-0000-0000-0000001070d1' and title = 'V4'$$,
  'un admin peut supprimer une version');
reset role;
select is((select title from public.decisions where id = '00000000-0000-0000-0000-0000001070d1'), 'D1 par admin',
  'la modification de l''admin est enregistrée');
select is((select count(*)::int from public.decision_versions where decision_id = '00000000-0000-0000-0000-0000001070d1'), 3,
  'la suppression de l''admin est enregistrée');

-- ---------------------------------------------------------------------------
-- 5. Vote fermé après clôture ou échéance
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-000000107c01');
set local role authenticated;

select throws_ok(
  $$insert into public.decision_votes (decision_id, user_id, vote)
    values ('00000000-0000-0000-0000-0000001070dc', '00000000-0000-0000-0000-000000107c01', 'reject')
    on conflict (decision_id, user_id) do update set vote = excluded.vote$$,
  'P0001', 'decision_closed', 'vote refusé sur une décision close (upsert)');
select throws_ok(
  $$update public.decision_votes set vote = 'reject'
     where decision_id = '00000000-0000-0000-0000-0000001070dc'$$,
  'P0001', 'decision_closed', 'vote non modifiable sur une décision close');
select throws_ok(
  $$delete from public.decision_votes where decision_id = '00000000-0000-0000-0000-0000001070dc'$$,
  'P0001', 'decision_closed', 'vote non retirable sur une décision close');
select throws_ok(
  $$update public.decision_votes set version_id = null
     where decision_id = '00000000-0000-0000-0000-0000001070dc'$$,
  'P0001', 'decision_closed', 'version d''un vote non modifiable sur une décision close (hors cascade)');
select throws_ok(
  $$insert into public.decision_votes (decision_id, user_id, vote)
    values ('00000000-0000-0000-0000-0000001070dd', '00000000-0000-0000-0000-000000107c01', 'approve')$$,
  'P0001', 'decision_deadline_passed', 'vote refusé après l''échéance');
select lives_ok(
  $$insert into public.decision_votes (decision_id, user_id, vote)
    values ('00000000-0000-0000-0000-0000001070df', '00000000-0000-0000-0000-000000107c01', 'approve')$$,
  'vote accepté avant l''échéance');
select lives_ok(
  $$update public.decision_votes set vote = 'abstain'
     where decision_id = '00000000-0000-0000-0000-0000001070df' and user_id = '00000000-0000-0000-0000-000000107c01'$$,
  'vote modifiable avant l''échéance');
select lives_ok(
  $$insert into public.decision_votes (decision_id, user_id, vote)
    values ('00000000-0000-0000-0000-0000001070d1', '00000000-0000-0000-0000-000000107c01', 'approve')$$,
  'vote accepté sur une décision ouverte sans échéance');
select lives_ok(
  $$delete from public.decision_votes
     where decision_id = '00000000-0000-0000-0000-0000001070d1' and user_id = '00000000-0000-0000-0000-000000107c01'$$,
  'vote retirable sur une décision ouverte');
reset role;
select is((select vote::text from public.decision_votes
            where decision_id = '00000000-0000-0000-0000-0000001070dc'), 'approve',
  'le vote sur la décision close est intact');

-- Cascades : une version votée ne se supprime plus seule (BAR-124), mais la
-- décision close se supprime entière, votes et versions compris.
select pg_temp.login('00000000-0000-0000-0000-000000107b01');
set local role authenticated;
select throws_ok(
  $$delete from public.decision_versions where id = '00000000-0000-0000-0000-0000001070e3'$$,
  '42501', 'decision_version_locked',
  'une version votée d''une décision close ne se supprime pas seule (BAR-124)');
select lives_ok(
  $$delete from public.decisions where id = '00000000-0000-0000-0000-0000001070dc'$$,
  'le créateur peut supprimer une décision close, votes compris');
reset role;
select is((select count(*)::int from public.decision_votes
            where decision_id = '00000000-0000-0000-0000-0000001070dc'), 0,
  'les votes de la décision supprimée sont partis avec elle');

-- ---------------------------------------------------------------------------
-- 6. Création atomique
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-000000107b01');
set local role authenticated;

select lives_ok(
  $$select public.create_decision('Atomique', 'date', 'ctx', now() + interval '1 day',
      '[{"title":"A","date_option":"2027-01-10T20:00:00Z","is_active":true},
        {"title":"B","date_option":"2027-01-11T20:00:00Z","tags":["x","y"]}]')$$,
  'create_decision crée la décision et ses versions');
select throws_ok(
  $$select public.create_decision('Ratée', 'date', null, null,
      '[{"title":"A"},{"title":"B","date_option":"pas une date"}]')$$,
  '22007', null, 'une version invalide fait échouer toute la création');
select throws_ok(
  $$select public.create_decision('Vide', 'binary', null, null, '[]')$$,
  '22023', 'decision_requires_version', 'une décision sans version est refusée');
select throws_ok(
  $$select public.create_decision('   ', 'binary', null, null, '[{}]')$$,
  '22023', 'decision_title_required', 'une décision sans titre est refusée');
reset role;

select is((select created_by from public.decisions where title = 'Atomique'),
  '00000000-0000-0000-0000-000000107b01'::uuid, 'created_by = l''appelant');
select is(
  (select array_agg(v.version_number || ':' || v.title || ':' || v.is_active order by v.version_number)
     from public.decision_versions v join public.decisions d on d.id = v.decision_id
    where d.title = 'Atomique'),
  array['1:A:true', '2:B:false'], 'les versions sont créées dans l''ordre, numérotées 1 et 2');
select is((select tags from public.decision_versions where title = 'B'
            and decision_id = (select id from public.decisions where title = 'Atomique')),
  array['x', 'y'], 'les tags sont enregistrés');
select ok(not exists (select 1 from public.decisions where title in ('Ratée', 'Vide')),
  'aucune décision n''est créée quand une version échoue');

-- ---------------------------------------------------------------------------
-- 7. Exposition des fonctions
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.create_decision(text, public.decision_template_type, text, timestamptz, jsonb)', 'execute'),
  'anon ne peut pas appeler create_decision');
select ok(not has_function_privilege('anon', 'public.add_decision_version(uuid, jsonb)', 'execute'),
  'anon ne peut pas appeler add_decision_version');
select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and p.proname in ('create_decision', 'add_decision_version', 'decision_votes_ouverts',
                        'decision_versions_numerote', 'decision_versions_garde_immuables',
                        'decisions_garde_created_by')),
  null::text[], 'les nouvelles fonctions sont toutes security invoker');

select * from finish();
rollback;

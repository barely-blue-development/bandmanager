-- Tests pgTAP BAR-6 : règles RLS app_users, app_user_identities,
-- decision_votes, decision_comments, integration_tokens.
-- Lancement : supabase test db
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(28);

-- ---------------------------------------------------------------------------
-- Données de test (en tant que postgres)
-- ---------------------------------------------------------------------------
-- Fiches d'abord : en prod, on_auth_user_created crée l'identité dès
-- l'insertion dans auth.users (clé étrangère vers app_users).
insert into public.app_users (email, name, role, is_active) values
  ('admin@bar6.test', 'Admin', 'admin', true),
  ('membre@bar6.test', 'Membre', 'member', true),
  ('autre@bar6.test', 'Autre', 'member', true),
  ('inactif@bar6.test', 'Inactif', 'member', false),
  ('nouveau@bar6.test', 'Nouveau', 'member', true),
  ('preinscrit@bar6.test', 'Pré-inscrit', 'member', true);

-- Comptes confirmés (comme les comptes Google) : identités créées par le trigger.
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@bar6.test', now()),
  ('00000000-0000-0000-0000-0000000000b1', 'membre@bar6.test', now()),
  ('00000000-0000-0000-0000-0000000000c1', 'autre@bar6.test', now()),
  ('00000000-0000-0000-0000-0000000000d1', 'inactif@bar6.test', now()),
  ('00000000-0000-0000-0000-0000000000e1', 'nouveau@bar6.test', now());
-- « nouveau » : compte sans identité, pour tester l'INSERT direct.
delete from public.app_user_identities where auth_uid = '00000000-0000-0000-0000-0000000000e1';

insert into public.decisions (id, title, template_type) values
  ('00000000-0000-0000-0000-00000000de01', 'Décision test', 'binary');

insert into public.decision_votes (decision_id, user_id, vote) values
  ('00000000-0000-0000-0000-00000000de01', '00000000-0000-0000-0000-0000000000c1', 'approve');
insert into public.decision_comments (id, decision_id, user_id, content) values
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000de01',
   '00000000-0000-0000-0000-0000000000c1', 'Commentaire de Autre');

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  select set_config('request.jwt.claim.sub', p_uid::text, true);
$$;

-- ---------------------------------------------------------------------------
-- 2. app_users
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;

select throws_ok(
  $$update public.app_users set role = 'admin' where email = 'membre@bar6.test'$$,
  '42501', null, 'un membre ne peut pas se promouvoir admin');
select throws_ok(
  $$update public.app_users set is_active = true, role = 'admin', name = 'x' where email = 'membre@bar6.test'$$,
  '42501', null, 'une mise à jour mêlant nom et rôle est refusée');
select throws_ok(
  $$update public.app_users set email = 'pirate@bar6.test' where email = 'membre@bar6.test'$$,
  '42501', null, 'un membre ne peut pas changer son e-mail');
select lives_ok(
  $$update public.app_users set name = 'Membre renommé' where email = 'membre@bar6.test'$$,
  'un membre peut modifier son nom');
update public.app_users set name = 'Piraté' where email = 'autre@bar6.test';

reset role;
select is((select name from public.app_users where email = 'membre@bar6.test'), 'Membre renommé',
  'le nom du membre a bien été modifié');
select is((select role::text from public.app_users where email = 'membre@bar6.test'), 'member',
  'le rôle du membre est inchangé');
select is((select name from public.app_users where email = 'autre@bar6.test'), 'Autre',
  'un membre ne peut pas modifier la fiche d''un autre');

select pg_temp.login('00000000-0000-0000-0000-0000000000a1');
set local role authenticated;
select lives_ok(
  $$update public.app_users set role = 'admin' where email = 'nouveau@bar6.test'$$,
  'un admin peut changer le rôle d''un membre');
reset role;
select is((select role::text from public.app_users where email = 'nouveau@bar6.test'), 'admin',
  'le changement de rôle par l''admin est appliqué');
update public.app_users set role = 'member' where email = 'nouveau@bar6.test';

-- ---------------------------------------------------------------------------
-- 3. app_user_identities
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;
update public.app_user_identities set email = 'admin@bar6.test'
  where auth_uid = '00000000-0000-0000-0000-0000000000b1';
select is(public.is_admin_user(), false, 'usurpation par UPDATE de l''e-mail : toujours pas admin');
reset role;
select is((select email from public.app_user_identities where auth_uid = '00000000-0000-0000-0000-0000000000b1'),
  'membre@bar6.test', 'l''e-mail d''identité reste celui de auth.users');

select pg_temp.login('00000000-0000-0000-0000-0000000000e1');
set local role authenticated;
insert into public.app_user_identities (auth_uid, email)
  values ('00000000-0000-0000-0000-0000000000e1', 'admin@bar6.test');
select is(public.get_user_email(), 'nouveau@bar6.test', 'usurpation par INSERT : e-mail recopié depuis auth.users');
select throws_ok(
  $$insert into public.app_user_identities (auth_uid, email) values ('00000000-0000-0000-0000-0000000000a1', 'admin@bar6.test')
    on conflict (auth_uid) do update set last_login_at = now()$$,
  '42501', null, 'impossible de créer ou modifier l''identité d''un autre compte');
reset role;

-- ---------------------------------------------------------------------------
-- 5. Votes et commentaires
-- ---------------------------------------------------------------------------
select pg_temp.login('00000000-0000-0000-0000-0000000000b1');
set local role authenticated;

select throws_ok(
  $$insert into public.decision_votes (decision_id, user_id, vote)
    values ('00000000-0000-0000-0000-00000000de01', '00000000-0000-0000-0000-0000000000a1', 'reject')$$,
  '42501', null, 'impossible de voter au nom d''un autre');
select lives_ok(
  $$insert into public.decision_votes (decision_id, user_id, vote)
    values ('00000000-0000-0000-0000-00000000de01', '00000000-0000-0000-0000-0000000000b1', 'approve')$$,
  'un membre peut voter pour lui-même');
select throws_ok(
  $$update public.decision_votes set user_id = '00000000-0000-0000-0000-0000000000a1'
    where user_id = '00000000-0000-0000-0000-0000000000b1'$$,
  '42501', null, 'impossible de réattribuer son vote à un autre');
select throws_ok(
  $$insert into public.decision_votes (decision_id, user_id, vote)
    values ('00000000-0000-0000-0000-00000000de01', '00000000-0000-0000-0000-0000000000c1', 'reject')
    on conflict (decision_id, user_id) do update set vote = excluded.vote$$,
  '42501', null, 'upsert sur le vote d''un autre refusé');
update public.decision_votes set vote = 'reject' where user_id = '00000000-0000-0000-0000-0000000000c1';
delete from public.decision_votes where user_id = '00000000-0000-0000-0000-0000000000c1';

select throws_ok(
  $$insert into public.decision_comments (decision_id, user_id, content)
    values ('00000000-0000-0000-0000-00000000de01', '00000000-0000-0000-0000-0000000000c1', 'faux')$$,
  '42501', null, 'impossible de commenter au nom d''un autre');
update public.decision_comments set content = 'modifié' where id = '00000000-0000-0000-0000-00000000c001';
delete from public.decision_comments where id = '00000000-0000-0000-0000-00000000c001';

select throws_ok(
  $$select * from public.integration_tokens$$,
  '42501', null, 'integration_tokens inaccessible au rôle authenticated');
reset role;

select is((select vote::text from public.decision_votes where user_id = '00000000-0000-0000-0000-0000000000c1'),
  'approve', 'le vote d''un autre n''est ni modifié ni supprimé');
select is((select content from public.decision_comments where id = '00000000-0000-0000-0000-00000000c001'),
  'Commentaire de Autre', 'le commentaire d''un autre n''est ni modifié ni supprimé');

select pg_temp.login('00000000-0000-0000-0000-0000000000d1');
set local role authenticated;
select throws_ok(
  $$insert into public.decision_votes (decision_id, user_id, vote)
    values ('00000000-0000-0000-0000-00000000de01', '00000000-0000-0000-0000-0000000000d1', 'approve')$$,
  '42501', null, 'un membre inactif ne peut pas voter');
reset role;

-- ---------------------------------------------------------------------------
-- 3 bis. Connexion et comptes non confirmés (relecture BAR-17)
-- ---------------------------------------------------------------------------

-- Une connexion met à jour auth.users, ce qui relance handle_new_auth_user.
select lives_ok(
  $$update auth.users set last_sign_in_at = now() where id = '00000000-0000-0000-0000-0000000000b1'$$,
  'connexion (UPDATE de auth.users) toujours possible');
select is((select email from public.app_user_identities where auth_uid = '00000000-0000-0000-0000-0000000000b1'),
  'membre@bar6.test', 'après connexion, l''identité garde l''e-mail de auth.users');

-- Inscription e-mail non confirmée sur l'adresse d'un membre pré-inscrit.
select lives_ok(
  $$insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'preinscrit@bar6.test')$$,
  'une inscription non confirmée ne casse pas la création du compte');
select is((select count(*)::int from public.app_user_identities where auth_uid = '00000000-0000-0000-0000-0000000000f1'),
  0, 'compte non confirmé : aucune identité créée');

select pg_temp.login('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
insert into public.app_user_identities (auth_uid, email)
  values ('00000000-0000-0000-0000-0000000000f1', 'preinscrit@bar6.test');
select is(public.is_active_user(), false, 'compte non confirmé : pas membre, même en insérant son identité');
reset role;

-- À la confirmation, l'identité est créée normalement.
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-0000000000f1';
select pg_temp.login('00000000-0000-0000-0000-0000000000f1');
set local role authenticated;
select is(public.is_active_user(), true, 'après confirmation de l''e-mail, le pré-inscrit devient membre');
reset role;

select * from finish();
rollback;

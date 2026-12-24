-- BAR-143 (pour BAR-142 / recette de la reprise du lot 2, BAR-137) :
-- jeu de décisions 100 % synthétiques pour la BASE DE TEST uniquement.
--
-- Usage (base de test « Band Manager – Test », fjicharmrcxzngaacgke) :
--   psql "<url de la base de test>" -v ON_ERROR_STOP=1 -f supabase/tests/seed/decisions_lot2.sql
-- ou coller le fichier entier dans l'éditeur SQL du projet de test.
-- Empreinte avant / après reprise : supabase/tests/seed/decisions_lot2_empreinte.sql
--
-- Rejouable : le script supprime d'abord ses propres décisions (UUID préfixés
-- b0143001-, cascade sur versions, votes et commentaires), réactive ses votants,
-- puis recrée tout à l'identique. Aucune autre ligne n'est touchée.
--
-- Garde : le script s'arrête si un membre (app_users) a un e-mail hors du
-- domaine @bandmanager.test, ce qui est le cas de la prod. Aucune donnée de
-- prod n'est copiée : titres, personnes et e-mails sont inventés.
--
-- Contraintes de la base respectées sans désactiver de trigger :
--   - decision_votes_ouverts refuse un vote sur une décision close ou échue :
--     on vote d'abord (décisions ouvertes, sans échéance), puis on pose les
--     échéances et les statuts définitifs ;
--   - decision_versions_numerote attribue version_number dans l'ordre d'insertion.
--
-- Identifiants fixes :
--   votants    b0143000-0000-4000-8000-0000000000NN (01 à 07)
--   décisions  b0143001-0000-4000-8000-0000000000NN
--   versions   b0143002-0000-4000-8000-0000000NNN0K (décision NN, version K)
--   comment.   b0143003-0000-4000-8000-0000000000NN
--
-- Couverture (numéros de l'issue BAR-143) :
--   01 ouverte sans vote                      02 ouverte, votes mélangés
--   03 majorité Pour                          04 majorité Contre
--   05 égalité Pour/Contre (+1 abstention)    06 que des abstentions
--   07 trois versions, votes sur v1 et v2     08 échéance passée, encore open
--   09 close puis rouverte (+1 vote après)    10 close définitivement
--   11 vote d'un membre devenu inactif        12 commentaires (v1, v2, sans version, membre inactif)
--   13a-13k échéances 23:30 / 00:30 Europe/Paris, hiver, et autour des
--           changements d'heure du 29/03/2026, 25/10/2026, 28/03/2027, 31/10/2027
--   14 votes historiques sans version (version_id null)

begin;

-- ---------------------------------------------------------------------------
-- 0. Garde : base de test uniquement
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.app_users where email !~ '@bandmanager\.test$') then
    raise exception 'BAR-143 : un membre a un e-mail hors @bandmanager.test, cette base n''est pas la base de test. Seed annulé.';
  end if;
end;
$$;

create or replace function pg_temp.u(n int) returns uuid language sql immutable as
  $$ select ('b0143000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.d(n int) returns uuid language sql immutable as
  $$ select ('b0143001-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.v(n int, k int) returns uuid language sql immutable as
  $$ select ('b0143002-0000-4000-8000-' || lpad((n * 100 + k)::text, 12, '0'))::uuid $$;
create or replace function pg_temp.c(n int) returns uuid language sql immutable as
  $$ select ('b0143003-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;

-- ---------------------------------------------------------------------------
-- 1. Nettoyage du passage précédent
-- ---------------------------------------------------------------------------
delete from public.decisions where id::text like 'b0143001-%';

-- ---------------------------------------------------------------------------
-- 2. Votants synthétiques (app_users -> auth.users -> app_user_identities)
-- ---------------------------------------------------------------------------
-- Comptes sans mot de passe : ils ne peuvent pas se connecter, ils ne servent
-- qu'à porter des votes et des commentaires.
create temp table seed_votants (n int primary key, email text, nom text) on commit drop;
insert into seed_votants values
  (1, 'seed-lot2-alice@bandmanager.test',  'Alice (seed lot 2)'),
  (2, 'seed-lot2-bruno@bandmanager.test',  'Bruno (seed lot 2)'),
  (3, 'seed-lot2-chloe@bandmanager.test',  'Chloé (seed lot 2)'),
  (4, 'seed-lot2-david@bandmanager.test',  'David (seed lot 2)'),
  (5, 'seed-lot2-emma@bandmanager.test',   'Emma (seed lot 2)'),
  (6, 'seed-lot2-farid@bandmanager.test',  'Farid (seed lot 2)'),
  (7, 'seed-lot2-gaelle@bandmanager.test', 'Gaëlle (seed lot 2, devenue inactive)');

insert into public.app_users (email, name, role, is_active)
select email, nom, 'member', true from seed_votants
on conflict (email) do update set name = excluded.name, role = 'member', is_active = true;

-- Le trigger on_auth_user_created crée l'identité (app_user_identities).
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data, created_at)
select pg_temp.u(n), email, timestamptz '2026-11-01 10:00 Europe/Paris',
       jsonb_build_object('full_name', nom), timestamptz '2026-11-01 10:00 Europe/Paris'
  from seed_votants
on conflict (id) do nothing;

-- Colonnes propres à GoTrue (absentes de la coquille de test PGlite) : valeurs
-- attendues par l'API Auth pour qu'elle sache relire ces comptes.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'auth' and table_name = 'users' and column_name = 'aud') then
    execute $q$
      update auth.users
         set instance_id = '00000000-0000-0000-0000-000000000000',
             aud = 'authenticated', role = 'authenticated',
             raw_app_meta_data = '{"provider":"email","providers":["email"]}',
             confirmation_token = coalesce(confirmation_token, ''),
             recovery_token = coalesce(recovery_token, ''),
             email_change_token_new = coalesce(email_change_token_new, ''),
             email_change = coalesce(email_change, ''),
             updated_at = coalesce(updated_at, created_at)
       where id::text like 'b0143000-%'
    $q$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Décisions (ouvertes, sans échéance le temps des votes)
-- ---------------------------------------------------------------------------
create temp table seed_decisions (
  n int primary key,
  titre text not null,
  modele public.decision_template_type not null,
  cree_le timestamptz not null,
  echeance timestamptz,             -- posée après les votes
  statut public.decision_status not null default 'open',
  nb_versions int not null default 1
) on commit drop;

insert into seed_decisions (n, titre, modele, cree_le, echeance, statut, nb_versions) values
  ( 1, '01 · Ouverte sans vote',                        'binary', '2026-11-20 10:00 Europe/Paris', '2027-02-15 20:00 Europe/Paris', 'open',   1),
  ( 2, '02 · Ouverte, votes mélangés',                  'binary', '2026-11-20 10:05 Europe/Paris', null,                            'open',   1),
  ( 3, '03 · Majorité Pour',                            'post',   '2026-11-20 10:10 Europe/Paris', '2027-02-28 18:00 Europe/Paris', 'open',   1),
  ( 4, '04 · Majorité Contre',                          'story',  '2026-11-20 10:15 Europe/Paris', '2027-02-28 18:00 Europe/Paris', 'open',   1),
  ( 5, '05 · Égalité Pour/Contre',                      'binary', '2026-11-20 10:20 Europe/Paris', '2027-02-28 18:00 Europe/Paris', 'open',   1),
  ( 6, '06 · Que des abstentions',                      'reel',   '2026-11-20 10:25 Europe/Paris', null,                            'open',   1),
  ( 7, '07 · Trois versions, votes sur v1 et v2',       'post',   '2026-11-20 10:30 Europe/Paris', '2027-03-15 20:00 Europe/Paris', 'open',   3),
  ( 8, '08 · Échéance passée, encore ouverte',          'binary', '2026-11-20 10:35 Europe/Paris', '2026-12-01 20:00 Europe/Paris', 'open',   1),
  ( 9, '09 · Close puis rouverte',                      'binary', '2026-11-20 10:40 Europe/Paris', '2027-03-01 20:00 Europe/Paris', 'open',   1),
  (10, '10 · Close définitivement',                     'binary', '2026-11-20 10:45 Europe/Paris', '2026-11-30 20:00 Europe/Paris', 'closed', 1),
  (11, '11 · Vote d''un membre devenu inactif',         'binary', '2026-11-20 10:50 Europe/Paris', '2027-02-15 20:00 Europe/Paris', 'open',   1),
  (12, '12 · Avec commentaires',                        'story',  '2026-11-20 10:55 Europe/Paris', '2027-02-15 20:00 Europe/Paris', 'open',   2),
  (14, '14 · Votes historiques sans version',           'binary', '2026-11-20 11:00 Europe/Paris', null,                            'open',   1),
  -- 13 : fuseau Europe/Paris. Offsets explicites quand l'heure locale est ambiguë.
  (31, '13a · Échéance 15/01/2027 23:30 Paris (hiver)',              'binary', '2026-11-21 10:00 Europe/Paris', '2027-01-15 23:30+01', 'open', 1),
  (32, '13b · Échéance 16/01/2027 00:30 Paris (hiver)',              'binary', '2026-11-21 10:05 Europe/Paris', '2027-01-16 00:30+01', 'open', 1),
  (33, '13c · Échéance 28/03/2026 23:30, veille de l''heure d''été',  'binary', '2026-03-01 10:00 Europe/Paris', '2026-03-28 23:30+01', 'open', 1),
  (34, '13d · Échéance 29/03/2026 00:30, nuit du passage à l''été',   'binary', '2026-03-01 10:05 Europe/Paris', '2026-03-29 00:30+01', 'open', 1),
  (35, '13e · Échéance 29/03/2026 03:30, juste après le saut',        'binary', '2026-03-01 10:10 Europe/Paris', '2026-03-29 03:30+02', 'closed', 1),
  (36, '13f · Échéance 24/10/2026 23:30, veille de l''heure d''hiver','binary', '2026-10-01 10:00 Europe/Paris', '2026-10-24 23:30+02', 'open', 1),
  (37, '13g · Échéance 25/10/2026 00:30, nuit du passage à l''hiver', 'binary', '2026-10-01 10:05 Europe/Paris', '2026-10-25 00:30+02', 'open', 1),
  (38, '13h · Échéance 25/10/2026 02:30 (+02, 1er passage)',          'binary', '2026-10-01 10:10 Europe/Paris', '2026-10-25 02:30+02', 'open', 1),
  (39, '13i · Échéance 25/10/2026 02:30 (+01, 2e passage)',           'binary', '2026-10-01 10:15 Europe/Paris', '2026-10-25 02:30+01', 'closed', 1),
  (40, '13j · Échéance 28/03/2027 00:30, prochain passage à l''été',  'binary', '2026-11-21 10:10 Europe/Paris', '2027-03-28 00:30+01', 'open', 1),
  (41, '13k · Échéance 31/10/2027 00:30, prochain passage à l''hiver','binary', '2026-11-21 10:15 Europe/Paris', '2027-10-31 00:30+02', 'open', 1);

insert into public.decisions (id, title, description, template_type, status, created_by, deadline, created_at, updated_at)
select pg_temp.d(n), '[Seed lot 2] ' || titre,
       'Décision synthétique BAR-143 pour la recette de reprise du lot 2. Ne pas modifier à la main.',
       modele, 'open', pg_temp.u(1), null, cree_le, cree_le
  from seed_decisions;

-- ---------------------------------------------------------------------------
-- 4. Versions (version_number attribué par la base, dans l'ordre d'insertion)
-- ---------------------------------------------------------------------------
insert into public.decision_versions (id, decision_id, title, description, is_active, created_by, created_at)
select pg_temp.v(s.n, k), pg_temp.d(s.n),
       'Version ' || k,
       case when s.nb_versions > 1 then 'Proposition n° ' || k || ' (synthétique)' end,
       k = s.nb_versions,
       pg_temp.u(1),
       s.cree_le + make_interval(days => k - 1)
  from seed_decisions s
  cross join lateral generate_series(1, s.nb_versions) as k
 order by s.n, k;

-- ---------------------------------------------------------------------------
-- 5. Votes (décision, version, votant, choix)
-- ---------------------------------------------------------------------------
-- version 0 = vote sans version (version_id null).
create temp table seed_votes (n int, k int, votant int, choix public.decision_vote_value) on commit drop;
insert into seed_votes values
  -- 02 mélangés
  ( 2, 1, 2, 'approve'), ( 2, 1, 3, 'reject'), ( 2, 1, 4, 'abstain'), ( 2, 1, 5, 'approve'),
  -- 03 majorité Pour : 4 / 1 / 1
  ( 3, 1, 1, 'approve'), ( 3, 1, 2, 'approve'), ( 3, 1, 3, 'approve'), ( 3, 1, 4, 'approve'),
  ( 3, 1, 5, 'reject'),  ( 3, 1, 6, 'abstain'),
  -- 04 majorité Contre : 1 / 3 / 0
  ( 4, 1, 2, 'approve'), ( 4, 1, 3, 'reject'), ( 4, 1, 4, 'reject'), ( 4, 1, 5, 'reject'),
  -- 05 égalité : 2 / 2 / 1
  ( 5, 1, 2, 'approve'), ( 5, 1, 3, 'approve'), ( 5, 1, 4, 'reject'), ( 5, 1, 5, 'reject'), ( 5, 1, 6, 'abstain'),
  -- 06 que des abstentions
  ( 6, 1, 2, 'abstain'), ( 6, 1, 3, 'abstain'), ( 6, 1, 4, 'abstain'),
  -- 07 : v1 = 2 Pour, 1 Contre ; v2 = 2 Pour, 1 abstention ; v3 (active) sans vote
  ( 7, 1, 2, 'approve'), ( 7, 1, 3, 'approve'), ( 7, 1, 4, 'reject'),
  ( 7, 2, 5, 'approve'), ( 7, 2, 6, 'approve'), ( 7, 2, 1, 'abstain'),
  -- 08 échéance passée, encore ouverte
  ( 8, 1, 2, 'approve'), ( 8, 1, 3, 'reject'), ( 8, 1, 4, 'approve'),
  -- 09 avant la clôture (le vote du votant 4 est ajouté après la réouverture, § 7)
  ( 9, 1, 2, 'approve'), ( 9, 1, 3, 'approve'),
  -- 10 close définitivement (dont un vote du membre devenu inactif)
  (10, 1, 2, 'approve'), (10, 1, 3, 'approve'), (10, 1, 4, 'approve'), (10, 1, 5, 'reject'), (10, 1, 7, 'approve'),
  -- 11 vote du membre devenu inactif
  (11, 1, 7, 'approve'), (11, 1, 2, 'reject'), (11, 1, 3, 'approve'),
  -- 12 avec commentaires
  (12, 1, 2, 'approve'), (12, 2, 3, 'reject'), (12, 2, 7, 'abstain'),
  -- 14 votes sans version + un vote rattaché
  (14, 0, 2, 'approve'), (14, 0, 3, 'reject'), (14, 1, 4, 'approve'),
  -- 13 : trois votes par échéance
  (31, 1, 2, 'approve'), (31, 1, 3, 'reject'), (31, 1, 4, 'abstain'),
  (32, 1, 2, 'approve'), (32, 1, 3, 'reject'), (32, 1, 4, 'abstain'),
  (33, 1, 2, 'approve'), (33, 1, 3, 'reject'), (33, 1, 4, 'abstain'),
  (34, 1, 2, 'approve'), (34, 1, 3, 'reject'), (34, 1, 4, 'abstain'),
  (35, 1, 2, 'approve'), (35, 1, 3, 'reject'), (35, 1, 4, 'abstain'),
  (36, 1, 2, 'approve'), (36, 1, 3, 'reject'), (36, 1, 4, 'abstain'),
  (37, 1, 2, 'approve'), (37, 1, 3, 'reject'), (37, 1, 4, 'abstain'),
  (38, 1, 2, 'approve'), (38, 1, 3, 'reject'), (38, 1, 4, 'abstain'),
  (39, 1, 2, 'approve'), (39, 1, 3, 'reject'), (39, 1, 4, 'abstain'),
  (40, 1, 2, 'approve'), (40, 1, 3, 'reject'), (40, 1, 4, 'abstain'),
  (41, 1, 2, 'approve'), (41, 1, 3, 'reject'), (41, 1, 4, 'abstain');

insert into public.decision_votes (decision_id, version_id, user_id, vote, created_at, updated_at)
select pg_temp.d(sv.n), case when sv.k = 0 then null else pg_temp.v(sv.n, sv.k) end,
       pg_temp.u(sv.votant), sv.choix,
       sd.cree_le + make_interval(hours => sv.votant), sd.cree_le + make_interval(hours => sv.votant)
  from seed_votes sv
  join seed_decisions sd on sd.n = sv.n;

-- ---------------------------------------------------------------------------
-- 6. Commentaires (décision 12, et un sur la 10)
-- ---------------------------------------------------------------------------
insert into public.decision_comments (id, decision_id, version_id, user_id, content, created_at, updated_at) values
  (pg_temp.c(1), pg_temp.d(12), pg_temp.v(12, 1), pg_temp.u(2),
   'Je préfère la première version : plus courte.', '2026-11-21 09:00 Europe/Paris', '2026-11-21 09:00 Europe/Paris'),
  (pg_temp.c(2), pg_temp.d(12), pg_temp.v(12, 2), pg_temp.u(3),
   E'La v2 est trop chargée.\nOn peut retirer le deuxième visuel ?', '2026-11-22 18:30 Europe/Paris', '2026-11-22 18:30 Europe/Paris'),
  (pg_temp.c(3), pg_temp.d(12), null, pg_temp.u(1),
   'Commentaire général, sans version : on tranche avant la répète de jeudi 🎸', '2026-11-22 23:45 Europe/Paris', '2026-11-23 08:00 Europe/Paris'),
  (pg_temp.c(4), pg_temp.d(12), pg_temp.v(12, 2), pg_temp.u(7),
   'Avis de Gaëlle, devenue inactive depuis.', '2026-11-23 12:00 Europe/Paris', '2026-11-23 12:00 Europe/Paris'),
  (pg_temp.c(5), pg_temp.d(10), pg_temp.v(10, 1), pg_temp.u(5),
   'Contre, mais je m''aligne sur la majorité.', '2026-11-21 10:00 Europe/Paris', '2026-11-21 10:00 Europe/Paris');

-- ---------------------------------------------------------------------------
-- 7. États définitifs : clôtures, réouverture, échéances
-- ---------------------------------------------------------------------------
-- 09 : close manuellement puis rouverte, puis un vote après la réouverture.
update public.decisions set status = 'closed' where id = pg_temp.d(9);
update public.decisions set status = 'open'   where id = pg_temp.d(9);
insert into public.decision_votes (decision_id, version_id, user_id, vote, created_at, updated_at)
values (pg_temp.d(9), pg_temp.v(9, 1), pg_temp.u(4), 'reject',
        '2026-11-25 21:00 Europe/Paris', '2026-11-25 21:00 Europe/Paris');

update public.decisions d
   set deadline = s.echeance, status = s.statut
  from seed_decisions s
 where d.id = pg_temp.d(s.n);

-- 11 : le membre 07 devient inactif après avoir voté et commenté.
update public.app_users set is_active = false where email = 'seed-lot2-gaelle@bandmanager.test';

commit;

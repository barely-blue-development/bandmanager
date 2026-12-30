-- BAR-166 (recette du lot 3, BAR-170 ; parent BAR-163) : décisions de
-- démonstration des systèmes Choisir, Noter et Disponibilités, pour la BASE DE
-- TEST uniquement. Modèle : supabase/tests/seed/decisions_lot2.sql (BAR-143).
--
-- Usage (base de test « Band Manager – Test », fjicharmrcxzngaacgke) :
--   psql "<url de la base de test>" -v ON_ERROR_STOP=1 -f supabase/tests/seed/decisions_lot3.sql
-- ou coller le fichier entier dans l'éditeur SQL du projet de test.
-- Prérequis : migrations jusqu'à 20261212120000_decisions_bulletin_par_membre.
-- BAR-1168 (multi-groupe) : toutes les lignes vont dans Barely Blue, désigné par
-- son slug ; le script exige donc aussi 20261230120000_multi_groupe_base. Hors
-- connexion (psql, éditeur SQL), current_band_id() est NULL : band_id est passé
-- explicitement.
--
-- Rejouable : le script supprime d'abord ses propres décisions (UUID préfixés
-- b0166001-, cascade sur versions, options, votes et résultats figés),
-- réactive ses votants, puis recrée tout à l'identique. Aucune autre ligne
-- n'est touchée.
--
-- Garde : le script s'arrête si un membre (app_users) a un e-mail hors du
-- domaine @bandmanager.test, ce qui est le cas de la prod. Aucune donnée de
-- prod n'est copiée : titres, personnes et e-mails sont inventés.
--
-- Contraintes de la base respectées sans désactiver de trigger :
--   - decision_votes_ouverts refuse un vote sur une décision close ou échue :
--     on vote d'abord (décisions ouvertes, sans échéance), puis on clôt par
--     decision_freeze_result (résultat calculé par la base) et on pose les
--     échéances ;
--   - les options sont insérées par le propriétaire (decision_options_garde ne
--     s'applique qu'aux rôles de l'API) ;
--   - clôture automatique désactivée sur les décisions du seed
--     (auto_close_when_all_voted = false) : le résultat ne dépend pas du nombre
--     de membres actifs de la base de test.
--
-- Identifiants fixes :
--   votants    b0166000-0000-4000-8000-0000000000NN (01 à 06)
--   décisions  b0166001-0000-4000-8000-0000000000NN
--   versions   b0166002-0000-4000-8000-0000000000NN (une version par décision)
--   options    b0166004-0000-4000-8000-0000000NNNPP (décision NN, position PP)
--
-- Couverture :
--   Choisir   01 ouverte, choix unique, votes      02 ouverte, plusieurs réponses, votes
--             03 close, option retenue              04 close, égalité (ex æquo)
--             05 ouverte, sans vote
--   Noter     06 ouverte, bulletins partiels        07 close, option retenue
--             08 close, aucun vote (sans résultat)
--   Dispos    09 close, date retenue                10 close, égalité
--             11 ouverte, échéance future           12 close à l'échéance (auto_deadline)

begin;

-- ---------------------------------------------------------------------------
-- 0. Garde : base de test uniquement
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.app_users where email !~ '@bandmanager\.test$') then
    raise exception 'BAR-166 : un membre a un e-mail hors @bandmanager.test, cette base n''est pas la base de test. Seed annulé.';
  end if;
end;
$$;

create or replace function pg_temp.u(n int) returns uuid language sql immutable as
  $$ select ('b0166000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.d(n int) returns uuid language sql immutable as
  $$ select ('b0166001-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.v(n int) returns uuid language sql immutable as
  $$ select ('b0166002-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create or replace function pg_temp.o(n int, p int) returns uuid language sql immutable as
  $$ select ('b0166004-0000-4000-8000-' || lpad((n * 100 + p)::text, 12, '0'))::uuid $$;

-- ---------------------------------------------------------------------------
-- 1. Nettoyage du passage précédent
-- ---------------------------------------------------------------------------
delete from public.decisions where id::text like 'b0166001-%';

-- ---------------------------------------------------------------------------
-- 2. Votants synthétiques (app_users -> auth.users -> app_user_identities)
-- ---------------------------------------------------------------------------
-- Comptes sans mot de passe : ils ne peuvent pas se connecter, ils ne servent
-- qu'à porter des votes. Les testeurs utilisent leurs comptes recette-*.
create temp table seed_votants (n int primary key, email text, nom text) on commit drop;
insert into seed_votants values
  (1, 'seed-lot3-helene@bandmanager.test', 'Hélène (seed lot 3)'),
  (2, 'seed-lot3-igor@bandmanager.test', 'Igor (seed lot 3)'),
  (3, 'seed-lot3-julie@bandmanager.test',  'Julie (seed lot 3)'),
  (4, 'seed-lot3-kevin@bandmanager.test',  'Kévin (seed lot 3)'),
  (5, 'seed-lot3-lea@bandmanager.test',    'Léa (seed lot 3)'),
  (6, 'seed-lot3-malo@bandmanager.test',   'Malo (seed lot 3)');

insert into public.app_users (band_id, email, name, role, is_active)
select (select id from public.bands where slug = 'barely-blue'), email, nom, 'member', true from seed_votants
on conflict (email) do update set name = excluded.name, role = 'member', is_active = true;

-- Le trigger on_auth_user_created crée l'identité (app_user_identities).
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data, created_at)
select pg_temp.u(n), email, timestamptz '2026-12-01 10:00 Europe/Paris',
       jsonb_build_object('full_name', nom), timestamptz '2026-12-01 10:00 Europe/Paris'
  from seed_votants
on conflict (id) do nothing;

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
       where id::text like 'b0166000-%'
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
  systeme public.decision_vote_system not null,
  multiple boolean not null default false,
  cree_le timestamptz not null,
  echeance timestamptz,                       -- posée après les votes
  cloture public.decision_close_reason        -- null = reste ouverte
) on commit drop;

insert into seed_decisions (n, titre, systeme, multiple, cree_le, echeance, cloture) values
  ( 1, '01 · Choisir : salle de la release party (ouverte)',      'choice',       false, '2026-12-05 10:00 Europe/Paris', '2027-02-15 20:00 Europe/Paris', null),
  ( 2, '02 · Choisir plusieurs : morceaux du rappel (ouverte)',   'choice',       true,  '2026-12-05 10:05 Europe/Paris', null,                            null),
  ( 3, '03 · Choisir : couleur du merch (close, retenue)',        'choice',       false, '2026-12-01 10:00 Europe/Paris', '2026-12-08 20:00 Europe/Paris', 'manual'),
  ( 4, '04 · Choisir : nom de la tournée (close, égalité)',       'choice',       false, '2026-12-01 10:05 Europe/Paris', '2026-12-08 20:00 Europe/Paris', 'manual'),
  ( 5, '05 · Choisir : affiche du concert (ouverte, sans vote)',  'choice',       false, '2026-12-05 10:10 Europe/Paris', '2027-03-01 20:00 Europe/Paris', null),
  ( 6, '06 · Noter : maquettes du single (ouverte, partiel)',     'rating',       false, '2026-12-05 10:15 Europe/Paris', '2027-02-28 18:00 Europe/Paris', null),
  ( 7, '07 · Noter : propositions de logo (close, retenue)',      'rating',       false, '2026-12-01 10:10 Europe/Paris', '2026-12-09 18:00 Europe/Paris', 'manual'),
  ( 8, '08 · Noter : pochettes (close, aucun vote)',              'rating',       false, '2026-12-01 10:15 Europe/Paris', '2026-12-09 18:00 Europe/Paris', 'manual'),
  ( 9, '09 · Disponibilités : répète générale (close, retenue)',  'availability', false, '2026-12-01 10:20 Europe/Paris', '2026-12-10 20:00 Europe/Paris', 'manual'),
  (10, '10 · Disponibilités : séance photo (close, égalité)',     'availability', false, '2026-12-01 10:25 Europe/Paris', '2026-12-10 20:00 Europe/Paris', 'manual'),
  (11, '11 · Disponibilités : studio en janvier (ouverte)',       'availability', false, '2026-12-05 10:20 Europe/Paris', '2027-01-10 20:00 Europe/Paris', null),
  (12, '12 · Disponibilités : réunion bilan (close à l''échéance)','availability', false, '2026-12-01 10:30 Europe/Paris', '2026-12-11 12:00 Europe/Paris', 'auto_deadline');

insert into public.decisions (band_id, id, title, description, subject, vote_system, allow_multiple,
                              auto_close_when_all_voted, status, created_by, deadline, created_at, updated_at)
select (select id from public.bands where slug = 'barely-blue'), pg_temp.d(n), '[Seed lot 3] ' || titre,
       'Décision synthétique BAR-166 pour la recette du lot 3. Ne pas modifier à la main.',
       case when systeme = 'availability' then 'date' else 'options' end::public.decision_subject,
       systeme, multiple, false, 'open', pg_temp.u(1), null, cree_le, cree_le
  from seed_decisions;

-- ---------------------------------------------------------------------------
-- 4. Versions (une par décision) et options
-- ---------------------------------------------------------------------------
insert into public.decision_versions (band_id, id, decision_id, title, description, is_active, created_by, created_at)
select (select id from public.bands where slug = 'barely-blue'), pg_temp.v(n), pg_temp.d(n), 'Version 1', null, true, pg_temp.u(1), cree_le
  from seed_decisions order by n;

create temp table seed_options (n int, p int, libelle text, date_at timestamptz) on commit drop;
insert into seed_options values
  ( 1, 1, 'Le Petit Bain', null), ( 1, 2, 'La Maroquinerie', null), ( 1, 3, 'Le Point Éphémère', null),
  ( 2, 1, 'Reprise acoustique', null), ( 2, 2, 'Titre inédit', null), ( 2, 3, 'Premier single', null), ( 2, 4, 'Medley', null),
  ( 3, 1, 'Bleu nuit', null), ( 3, 2, 'Rouge brique', null), ( 3, 3, 'Vert sapin', null),
  ( 4, 1, 'Tournée des caves', null), ( 4, 2, 'Blue Roads', null),
  ( 5, 1, 'Affiche A (photo)', null), ( 5, 2, 'Affiche B (illustration)', null),
  ( 6, 1, 'Maquette 1', null), ( 6, 2, 'Maquette 2', null), ( 6, 3, 'Maquette 3', null),
  ( 7, 1, 'Logo rond', null), ( 7, 2, 'Logo manuscrit', null), ( 7, 3, 'Logo géométrique', null),
  ( 8, 1, 'Pochette claire', null), ( 8, 2, 'Pochette sombre', null),
  ( 9, 1, null, '2026-12-17 19:00 Europe/Paris'), ( 9, 2, null, '2026-12-18 19:00 Europe/Paris'), ( 9, 3, null, '2026-12-19 14:00 Europe/Paris'),
  (10, 1, null, '2026-12-20 10:00 Europe/Paris'), (10, 2, null, '2026-12-21 10:00 Europe/Paris'),
  (11, 1, null, '2027-01-16 10:00 Europe/Paris'), (11, 2, null, '2027-01-17 10:00 Europe/Paris'),
  (11, 3, null, '2027-01-23 10:00 Europe/Paris'), (11, 4, null, '2027-01-24 10:00 Europe/Paris'),
  (12, 1, null, '2026-12-14 20:30 Europe/Paris'), (12, 2, null, '2026-12-15 20:30 Europe/Paris');

insert into public.decision_options (band_id, id, decision_id, version_id, position, label, date_at, created_at)
select (select id from public.bands where slug = 'barely-blue'), pg_temp.o(so.n, so.p), pg_temp.d(so.n), pg_temp.v(so.n), so.p, so.libelle, so.date_at, sd.cree_le
  from seed_options so join seed_decisions sd on sd.n = so.n;

-- ---------------------------------------------------------------------------
-- 5. Bulletins
-- ---------------------------------------------------------------------------
-- rep : position de l'option -> réponse. choice : {"1": true, ...} ;
-- rating : {"1": 4, ...} ; availability : {"1": "yes" | "maybe" | "no", ...}.
create temp table seed_bulletins (n int, votant int, rep jsonb) on commit drop;
insert into seed_bulletins values
  -- 01 choix unique : 2 / 1 / 0
  ( 1, 2, '{"1": true}'), ( 1, 3, '{"1": true}'), ( 1, 4, '{"2": true}'),
  -- 02 plusieurs réponses
  ( 2, 2, '{"1": true, "3": true}'), ( 2, 3, '{"3": true}'), ( 2, 5, '{"2": true, "3": true, "4": true}'),
  -- 03 retenue : Bleu nuit 3, Rouge 1, Vert 1
  ( 3, 2, '{"1": true}'), ( 3, 3, '{"1": true}'), ( 3, 4, '{"1": true}'), ( 3, 5, '{"2": true}'), ( 3, 6, '{"3": true}'),
  -- 04 égalité 2 / 2
  ( 4, 2, '{"1": true}'), ( 4, 3, '{"1": true}'), ( 4, 4, '{"2": true}'), ( 4, 5, '{"2": true}'),
  -- 06 notes partielles
  ( 6, 2, '{"1": 4, "2": 3, "3": 5}'), ( 6, 3, '{"1": 2}'), ( 6, 4, '{"2": 5, "3": 4}'),
  -- 07 retenue : Logo manuscrit (moyenne 4,67)
  ( 7, 2, '{"1": 3, "2": 5, "3": 2}'), ( 7, 3, '{"1": 4, "2": 4, "3": 3}'), ( 7, 4, '{"1": 2, "2": 5, "3": 4}'),
  -- 09 retenue : 18/12 (4 dispo dont 3 oui)
  ( 9, 2, '{"1": "yes", "2": "yes", "3": "no"}'), ( 9, 3, '{"1": "no", "2": "yes", "3": "maybe"}'),
  ( 9, 4, '{"1": "maybe", "2": "yes", "3": "yes"}'), ( 9, 5, '{"1": "yes", "2": "maybe", "3": "no"}'),
  -- 10 égalité : 2 oui chacune
  (10, 2, '{"1": "yes", "2": "yes"}'), (10, 3, '{"1": "yes", "2": "no"}'), (10, 4, '{"1": "no", "2": "yes"}'),
  -- 11 ouverte, un bulletin partiel
  (11, 2, '{"1": "yes", "2": "maybe", "3": "no", "4": "yes"}'), (11, 3, '{"1": "no", "3": "yes"}'),
  (11, 5, '{"2": "yes", "4": "maybe"}'),
  -- 12 close à l'échéance
  (12, 2, '{"1": "yes", "2": "no"}'), (12, 3, '{"1": "maybe", "2": "yes"}'), (12, 6, '{"1": "yes", "2": "maybe"}');

insert into public.decision_votes (band_id, decision_id, version_id, user_id, vote, choice, created_at, updated_at)
select (select id from public.bands where slug = 'barely-blue'), pg_temp.d(b.n), pg_temp.v(b.n), pg_temp.u(b.votant), null,
       case sd.systeme
         when 'choice' then jsonb_build_object('options',
           (select jsonb_agg(pg_temp.o(b.n, k::int)::text order by k::int) from jsonb_object_keys(b.rep) k))
         when 'rating' then jsonb_build_object('ratings',
           (select jsonb_object_agg(pg_temp.o(b.n, e.key::int)::text, e.value) from jsonb_each(b.rep) e))
         else jsonb_build_object('availability',
           (select jsonb_object_agg(pg_temp.o(b.n, e.key::int)::text, e.value) from jsonb_each(b.rep) e))
       end,
       sd.cree_le + make_interval(hours => b.votant), sd.cree_le + make_interval(hours => b.votant)
  from seed_bulletins b
  join seed_decisions sd on sd.n = b.n;

-- ---------------------------------------------------------------------------
-- 6. Clôtures (résultat calculé et figé par la base), puis échéances
-- ---------------------------------------------------------------------------
select public.decision_freeze_result(
         pg_temp.d(n), cloture,
         case when cloture = 'manual' then pg_temp.u(1) end,
         case when cloture = 'manual' then echeance - interval '1 hour' else echeance end)
  from seed_decisions
 where cloture is not null
 order by n;

update public.decisions d
   set deadline = s.echeance
  from seed_decisions s
 where d.id = pg_temp.d(s.n);

commit;

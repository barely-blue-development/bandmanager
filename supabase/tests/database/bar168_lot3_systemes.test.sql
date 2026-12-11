-- Tests pgTAP BAR-168 : Décisions lot 3 (Disponibilités, Choisir une option,
-- Noter). Calcul des verdicts figés (exemples à 5 votants de « regles-verdict »,
-- égalités, aucun vote), validation des bulletins et droits.
-- Lancement : supabase test db (ou, sans Docker, rejoué sur PGlite par
-- src/test/rls/bar168.test.ts avec le mini-pgTAP du harnais). Tout est annulé
-- (rollback). Scénarios détaillés (reprise, retour arrière, échéance) :
-- src/test/rls/bar168.test.ts.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(43);

-- ---------------------------------------------------------------------------
-- Données (en tant que postgres) : 5 membres actifs, 1 ancien membre
-- ---------------------------------------------------------------------------
-- Les membres déjà présents (base de test) sont mis de côté le temps du test :
-- « tous ont voté » ne porte que sur les 5 membres ci-dessous.
update public.app_users set is_active = false where email not like '%@bar168tap.test';

insert into public.app_users (email, name, role, is_active) values
  ('c@bar168tap.test', 'Créateur', 'member', true),
  ('a@bar168tap.test', 'Admin', 'admin', true),
  ('m1@bar168tap.test', 'M1', 'member', true),
  ('m2@bar168tap.test', 'M2', 'member', true),
  ('m3@bar168tap.test', 'M3', 'member', true),
  ('x@bar168tap.test', 'Ancien', 'member', false);
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000168c01', 'c@bar168tap.test', now()),
  ('00000000-0000-0000-0000-000000168a01', 'a@bar168tap.test', now()),
  ('00000000-0000-0000-0000-000000168101', 'm1@bar168tap.test', now()),
  ('00000000-0000-0000-0000-000000168201', 'm2@bar168tap.test', now()),
  ('00000000-0000-0000-0000-000000168301', 'm3@bar168tap.test', now()),
  ('00000000-0000-0000-0000-000000168f01', 'x@bar168tap.test', now());
insert into public.app_user_identities (auth_uid, email) values
  ('00000000-0000-0000-0000-000000168c01', 'c@bar168tap.test'),
  ('00000000-0000-0000-0000-000000168a01', 'a@bar168tap.test'),
  ('00000000-0000-0000-0000-000000168101', 'm1@bar168tap.test'),
  ('00000000-0000-0000-0000-000000168201', 'm2@bar168tap.test'),
  ('00000000-0000-0000-0000-000000168301', 'm3@bar168tap.test'),
  ('00000000-0000-0000-0000-000000168f01', 'x@bar168tap.test')
on conflict (auth_uid) do nothing;

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  select set_config('request.jwt.claim.sub', p_uid::text, true);
$$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select case p when 'c' then '00000000-0000-0000-0000-000000168c01'
                when 'a' then '00000000-0000-0000-0000-000000168a01'
                when 'm1' then '00000000-0000-0000-0000-000000168101'
                when 'm2' then '00000000-0000-0000-0000-000000168201'
                when 'm3' then '00000000-0000-0000-0000-000000168301'
                when 'x' then '00000000-0000-0000-0000-000000168f01' end::uuid;
$$;
-- Décision k : retrouvée par sa clé de création.
create function pg_temp.d(k int) returns uuid language sql as $$
  select id from public.decisions
   where client_request_id = ('00000000-0000-0000-0168-' || lpad(k::text, 12, '0'))::uuid;
$$;
create function pg_temp.v(k int) returns uuid language sql as $$
  select id from public.decision_versions where decision_id = pg_temp.d(k) order by version_number desc limit 1;
$$;
create function pg_temp.o(k int, pos int) returns text language sql as $$
  select id::text from public.decision_options where version_id = pg_temp.v(k) and position = pos;
$$;
-- Création par le créateur : système, options (tableau JSON), plusieurs réponses, clôture auto.
create function pg_temp.creer(k int, sys text, opts jsonb, multi boolean default false, auto boolean default true)
returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.u('c'));
  set local role authenticated;
  perform public.create_decision(
    p_title => 'D' || k, p_subject => (case when sys = 'availability' then 'date' else 'options' end)::public.decision_subject,
    p_vote_system => sys::public.decision_vote_system, p_allow_multiple => multi,
    p_auto_close_when_all_voted => auto,
    p_versions => jsonb_build_array(jsonb_build_object('options', opts)),
    p_client_request_id => ('00000000-0000-0000-0168-' || lpad(k::text, 12, '0'))::uuid);
  reset role;
end $$;
-- Bulletin du membre p sur la décision k.
create function pg_temp.vote(p text, k int, c jsonb) returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.u(p));
  set local role authenticated;
  perform public.cast_decision_ballot(pg_temp.d(k), pg_temp.v(k), c);
  reset role;
end $$;
create function pg_temp.dispo(k int, variadic r text[]) returns jsonb language sql as $$
  select jsonb_build_object('availability', jsonb_object_agg(pg_temp.o(k, i), r[i])) from generate_subscripts(r, 1) i;
$$;
create function pg_temp.choix(k int, variadic p int[]) returns jsonb language sql as $$
  select jsonb_build_object('options', coalesce(jsonb_agg(pg_temp.o(k, x)), '[]')) from unnest(p) x;
$$;
create function pg_temp.notes(k int, variadic n int[]) returns jsonb language sql as $$
  select jsonb_build_object('ratings', jsonb_object_agg(pg_temp.o(k, i), n[i])) from generate_subscripts(n, 1) i;
$$;
create function pg_temp.verdict(k int) returns text language sql as $$
  select verdict::text from public.decision_results where decision_id = pg_temp.d(k);
$$;
create function pg_temp.top(k int) returns text language sql as $$
  select string_agg(o.position::text, ',' order by o.position)
    from public.decision_results r
    cross join lateral jsonb_array_elements_text(r.tally -> 'top_option_ids') t
    join public.decision_options o on o.id::text = t
   where r.decision_id = pg_temp.d(k);
$$;
create function pg_temp.cloturer(k int) returns void language plpgsql as $$
begin
  perform pg_temp.login(pg_temp.u('c'));
  set local role authenticated;
  perform public.close_decision(pg_temp.d(k));
  reset role;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Disponibilités
-- ---------------------------------------------------------------------------
-- Exemple de Hugo : sam. 3 Oui + 1 Si besoin + 1 Non ; dim. 4 Oui + 1 Non ; ven. 2 Oui.
select pg_temp.creer(1, 'availability',
  '[{"date_at":"2026-12-12T19:00:00+01:00"},{"date_at":"2026-12-13T19:00:00+01:00"},{"date_at":"2026-12-18T19:00:00+01:00"}]');
select pg_temp.vote('c', 1, pg_temp.dispo(1, 'yes', 'yes', 'yes'));
select pg_temp.vote('a', 1, pg_temp.dispo(1, 'yes', 'yes', 'yes'));
select pg_temp.vote('m1', 1, pg_temp.dispo(1, 'yes', 'yes', 'no'));
select pg_temp.vote('m2', 1, pg_temp.dispo(1, 'maybe', 'yes', 'no'));
select is((select status::text from public.decisions where id = pg_temp.d(1)), 'open', 'Disponibilités : ouverte tant qu''un membre n''a pas voté');
select pg_temp.vote('m3', 1, pg_temp.dispo(1, 'no', 'no', 'no'));
select is((select close_reason::text from public.decision_results where decision_id = pg_temp.d(1)), 'auto_all_voted',
  'Disponibilités : close automatiquement quand les 5 membres ont voté');
select is(pg_temp.verdict(1), 'selected', 'Disponibilités : une date retenue');
select is(pg_temp.top(1), '2', 'Disponibilités : dim. 13 (4 dispo, départagé par 4 Oui contre 3)');
select is((select (r.tally -> 'options' -> 0 ->> 'available')::int from public.decision_results r where decision_id = pg_temp.d(1)), 4,
  'Disponibilités : sam. 12 compte 4 dispo (Oui + Si besoin)');

-- Égalité : même nombre de dispo et de Oui.
select pg_temp.creer(2, 'availability', '[{"date_at":"2026-12-12T19:00:00+01:00"},{"date_at":"2026-12-13T19:00:00+01:00"}]', false, false);
select pg_temp.vote('m1', 2, pg_temp.dispo(2, 'yes', 'maybe'));
select pg_temp.vote('m2', 2, pg_temp.dispo(2, 'maybe', 'yes'));
select pg_temp.cloturer(2);
select is(pg_temp.verdict(2), 'tie', 'Disponibilités : égalité en tête = aucune date retenue');
select is(pg_temp.top(2), '1,2', 'Disponibilités : les dates ex æquo sont listées');

-- Personne de dispo / aucun vote.
select pg_temp.creer(3, 'availability', '[{"date_at":"2026-12-12T19:00:00+01:00"}]', false, false);
select pg_temp.vote('m1', 3, pg_temp.dispo(3, 'no'));
select pg_temp.cloturer(3);
select is(pg_temp.verdict(3), 'no_result', 'Disponibilités : une date sans personne dispo n''est pas retenue');
select pg_temp.creer(4, 'availability', '[{"date_at":"2026-12-12T19:00:00+01:00"}]', false, false);
select pg_temp.cloturer(4);
select is(pg_temp.verdict(4), 'no_result', 'Disponibilités : aucun vote = aucun résultat');

-- ---------------------------------------------------------------------------
-- 2. Choisir une option
-- ---------------------------------------------------------------------------
select pg_temp.creer(5, 'choice', '[{"label":"noir"},{"label":"blanc"}]', false, false);
select pg_temp.vote('c', 5, pg_temp.choix(5, 1));
select pg_temp.vote('a', 5, pg_temp.choix(5, 1));
select pg_temp.vote('m1', 5, pg_temp.choix(5, 1));
select pg_temp.vote('m2', 5, pg_temp.choix(5, 2));
select pg_temp.vote('m3', 5, pg_temp.choix(5, 2));
select pg_temp.cloturer(5);
select is(pg_temp.verdict(5), 'selected', 'Choix unique : noir retenu (3 voix contre 2)');
select is(pg_temp.top(5), '1', 'Choix unique : l''option gagnante est noir');

select pg_temp.creer(6, 'choice', '[{"label":"A"},{"label":"B"},{"label":"C"}]', false, false);
select pg_temp.vote('m1', 6, pg_temp.choix(6, 1));
select pg_temp.vote('m2', 6, pg_temp.choix(6, 2));
select pg_temp.cloturer(6);
select is(pg_temp.verdict(6), 'tie', 'Choix unique : égalité en tête = aucune option retenue');

select pg_temp.creer(7, 'choice', '[{"label":"A"},{"label":"B"}]', false, false);
select pg_temp.cloturer(7);
select is(pg_temp.verdict(7), 'no_result', 'Choix unique : aucun vote = aucun résultat');

-- Plusieurs réponses : noir 4, blanc 3, gris 2.
select pg_temp.creer(8, 'choice', '[{"label":"noir"},{"label":"blanc"},{"label":"gris"}]', true, false);
select pg_temp.vote('c', 8, pg_temp.choix(8, 1, 2));
select pg_temp.vote('a', 8, pg_temp.choix(8, 1, 2));
select pg_temp.vote('m1', 8, pg_temp.choix(8, 1, 2, 3));
select pg_temp.vote('m2', 8, pg_temp.choix(8, 1));
select pg_temp.vote('m3', 8, pg_temp.choix(8, 3));
select pg_temp.cloturer(8);
select is(pg_temp.top(8), '1', 'Plusieurs réponses : noir retenu (4 votants d''accord)');
select is((select string_agg(e ->> 'votes', ',' order by (e ->> 'position')::int)
             from public.decision_results r, jsonb_array_elements(r.tally -> 'options') e
            where r.decision_id = pg_temp.d(8)), '4,3,2', 'Plusieurs réponses : décompte par option');

-- ---------------------------------------------------------------------------
-- 3. Noter
-- ---------------------------------------------------------------------------
-- Exemple de Hugo : A 5,4,4,3,5 (4,2) ; B 5,5,3,2,4 (3,8).
select pg_temp.creer(9, 'rating', '[{"label":"A"},{"label":"B"}]');
select pg_temp.vote('c', 9, pg_temp.notes(9, 5, 5));
select pg_temp.vote('a', 9, pg_temp.notes(9, 4, 5));
select pg_temp.vote('m1', 9, pg_temp.notes(9, 4, 3));
select pg_temp.vote('m2', 9, pg_temp.notes(9, 3, 2));
select pg_temp.vote('m3', 9, pg_temp.notes(9, 5, 4));
select is(pg_temp.top(9), '1', 'Noter : A retenu (4,2 contre 3,8), clôture auto');
select is((select (r.tally -> 'options' -> 0 ->> 'average')::numeric from public.decision_results r where decision_id = pg_temp.d(9)), 4.20,
  'Noter : moyenne de A = 4,2');

-- Moyenne égale (4) : départage par le nombre de 5.
select pg_temp.creer(10, 'rating', '[{"label":"A"},{"label":"B"}]', false, false);
select pg_temp.vote('m1', 10, pg_temp.notes(10, 5, 4));
select pg_temp.vote('m2', 10, pg_temp.notes(10, 3, 4));
select pg_temp.cloturer(10);
select is(pg_temp.top(10), '1', 'Noter : moyenne égale, départagée par le nombre de 5');

select pg_temp.creer(11, 'rating', '[{"label":"A"},{"label":"B"}]', false, false);
select pg_temp.vote('m1', 11, pg_temp.notes(11, 5, 3));
select pg_temp.vote('m2', 11, pg_temp.notes(11, 3, 5));
select pg_temp.cloturer(11);
select is(pg_temp.verdict(11), 'tie', 'Noter : même moyenne et même nombre de 5 = égalité');

select pg_temp.creer(12, 'rating', '[{"label":"A"}]', false, false);
select pg_temp.cloturer(12);
select is(pg_temp.verdict(12), 'no_result', 'Noter : aucun vote = aucun résultat');

-- ---------------------------------------------------------------------------
-- 4. Validation des bulletins (décisions ouvertes 13 à 15)
-- ---------------------------------------------------------------------------
select pg_temp.creer(13, 'availability', '[{"date_at":"2026-12-12T19:00:00+01:00"},{"date_at":"2026-12-13T19:00:00+01:00"}]', false, false);
select pg_temp.creer(14, 'choice', '[{"label":"A"},{"label":"B"}]', false, false);
select pg_temp.creer(15, 'rating', '[{"label":"A"},{"label":"B"}]', false, false);

select lives_ok($$select pg_temp.vote('m1', 13, jsonb_build_object('availability', jsonb_build_object(pg_temp.o(13, 1), 'yes')))$$,
  'règles rév. 2 : bulletin partiel accepté (une date sans réponse)');
select lives_ok($$select pg_temp.vote('m1', 13, '{"availability":{}}')$$, 'bulletin vide accepté par la RPC');
select is((select count(*)::int from public.decision_votes where version_id = pg_temp.v(13)), 0,
  'bulletin vide = vote retiré (ligne supprimée)');
select throws_ok($$select pg_temp.vote('m1', 13, pg_temp.dispo(13, 'yes', 'peut-être'))$$,
  '22023', 'decision_choice_invalid_value', 'réponse autre que yes / maybe / no refusée');
select throws_ok($$select pg_temp.vote('m1', 14, '{"options":["00000000-0000-0000-0000-0000000000ff"]}')$$,
  '22023', 'decision_choice_unknown_option', 'option inconnue refusée');
select throws_ok($$select pg_temp.vote('m1', 14, pg_temp.choix(14, 1, 2))$$,
  '22023', 'decision_choice_single_only', 'plusieurs choix refusés en choix unique');
select throws_ok($$select pg_temp.vote('m1', 15, pg_temp.notes(15, 6, 3))$$,
  '22023', 'decision_rating_out_of_range', 'note 6 refusée');
select throws_ok($$select pg_temp.vote('m1', 15, pg_temp.notes(15, 0, 3))$$,
  '22023', 'decision_rating_out_of_range', 'note 0 refusée');
select lives_ok($$select pg_temp.vote('m1', 15, pg_temp.notes(15, 1, 5))$$, 'bulletin complet de notes accepté');

-- Clôture « tous ont voté » : bulletins complets seulement (revue Victor).
select pg_temp.creer(16, 'availability', '[{"date_at":"2026-12-12T19:00:00+01:00"},{"date_at":"2026-12-13T19:00:00+01:00"}]', false, true);
select pg_temp.vote(p, 16, jsonb_build_object('availability', jsonb_build_object(pg_temp.o(16, 1), 'yes')))
  from unnest(array['c', 'a', 'm1', 'm2', 'm3']) p;
select public.decisions_close_due();
select is((select status::text from public.decisions where id = pg_temp.d(16)), 'open',
  'bulletins partiels de tous les membres : pas de clôture automatique (trigger, tâche planifiée)');
select pg_temp.vote(p, 16, pg_temp.dispo(16, 'yes', 'no')) from unnest(array['c', 'a', 'm1', 'm2', 'm3']) p;
select is((select close_reason::text from public.decision_results where decision_id = pg_temp.d(16)), 'auto_all_voted',
  'bulletins complets de tous les membres : clôture automatique');

-- ---------------------------------------------------------------------------
-- 5. Droits
-- ---------------------------------------------------------------------------
select throws_ok($$select pg_temp.vote('x', 14, pg_temp.choix(14, 1))$$,
  '42501', 'decision_vote_not_member', 'un ancien membre ne vote pas');
select throws_ok($$select pg_temp.vote('m2', 5, pg_temp.choix(5, 2))$$,
  'P0001', 'decision_closed', 'aucun bulletin sur une décision close');

select pg_temp.login(pg_temp.u('m1'));
set local role authenticated;
select throws_ok(
  $$select public.cast_decision_vote(pg_temp.d(14), 'approve', pg_temp.v(14))$$,
  '22023', 'decision_choice_invalid', 'Pour / Contre refusé sur un nouveau système');
select throws_ok(
  $$insert into public.decision_options (decision_id, version_id, position, label) values (pg_temp.d(14), pg_temp.v(14), 3, 'C')$$,
  '42501', 'new row violates row-level security policy for table "decision_options"',
  'un membre (non créateur) n''ajoute pas d''option');
select throws_ok(
  $$update public.decision_votes set choice = '{"ratings":{}}' where version_id = pg_temp.v(15) and user_id = pg_temp.u('m1')$$,
  '22023', 'decision_choice_required', 'une écriture directe passe aussi par la validation (bulletin vide)');
reset role;

select pg_temp.login(pg_temp.u('c'));
set local role authenticated;
select throws_ok(
  $$insert into public.decision_options (decision_id, version_id, position, label) values (pg_temp.d(15), pg_temp.v(15), 3, 'C')$$,
  '42501', 'decision_version_locked', 'le créateur n''ajoute plus d''option après le premier vote');
select throws_ok(
  $$update public.decisions set allow_multiple = true where id = pg_temp.d(13)$$,
  '23514', 'new row for relation "decisions" violates check constraint "decisions_allow_multiple_choice"',
  'plusieurs réponses : refusé hors du système Choisir une option (contrainte)');
select throws_ok(
  $$update public.decisions set vote_system = 'availability' where id = pg_temp.d(14)$$,
  '42501', 'decision_vote_system_locked', 'système fixé à la création, même avant tout vote');
select throws_ok(
  $$delete from public.decision_options where id = pg_temp.o(14, 2)::uuid$$,
  '22023', 'decision_options_required', 'retrait refusé sous le minimum (2 options pour Choisir)');
select throws_ok(
  $$select public.create_decision(p_title => 'X', p_subject => 'date', p_vote_system => 'availability',
      p_versions => '[{"options":[{"date_at":"samedi soir"}]}]'::jsonb)$$,
  '22023', 'decision_options_invalid', 'date mal formée : code lisible');
select lives_ok(
  $$select public.add_decision_version(pg_temp.d(14), '{"title":"V2","options":[{"label":"X"},{"label":"Y"}]}'::jsonb)$$,
  'nouvelle version avec ses options');
select throws_ok(
  $$insert into public.decision_options (decision_id, version_id, position, label)
      select pg_temp.d(14), v.id, 3, 'C' from public.decision_versions v where v.decision_id = pg_temp.d(14) and v.version_number = 1$$,
  'P0001', 'decision_version_outdated', 'pas d''option ajoutée à une ancienne version');
reset role;

select finish();
rollback;

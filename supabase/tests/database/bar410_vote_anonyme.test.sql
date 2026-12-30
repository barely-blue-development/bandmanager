-- Tests pgTAP BAR-410 : Décisions lot 5, vote anonyme. Une assertion au moins
-- par condition C2 à C7 : compteurs sans droit (membre, admin, anon,
-- service_role), RPC de vote, participation seule journalisée, un seul tour,
-- résultat à la clôture et seuil de 3, compteurs supprimés à la clôture.
-- Lancement : supabase test db (ou, sans Docker, rejoué sur PGlite par
-- src/test/rls/bar410.test.ts avec le mini-pgTAP du harnais). Tout est annulé
-- (rollback). Scénarios détaillés : src/test/rls/bar410.test.ts.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(31);

-- ---------------------------------------------------------------------------
-- Données (en tant que postgres) : auteur, admin, 3 membres, 1 ancien membre
-- ---------------------------------------------------------------------------
update public.app_users set is_active = false where email not like '%@bar410tap.test';

insert into public.app_users (email, name, role, is_active) values
  ('c@bar410tap.test', 'Auteur', 'member', true),
  ('a@bar410tap.test', 'Admin', 'admin', true),
  ('m1@bar410tap.test', 'M1', 'member', true),
  ('m2@bar410tap.test', 'M2', 'member', true),
  ('m3@bar410tap.test', 'M3', 'member', true),
  ('x@bar410tap.test', 'Ancien', 'member', false);
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000410c01', 'c@bar410tap.test', now()),
  ('00000000-0000-0000-0000-000000410a01', 'a@bar410tap.test', now()),
  ('00000000-0000-0000-0000-000000410101', 'm1@bar410tap.test', now()),
  ('00000000-0000-0000-0000-000000410201', 'm2@bar410tap.test', now()),
  ('00000000-0000-0000-0000-000000410301', 'm3@bar410tap.test', now()),
  ('00000000-0000-0000-0000-000000410f01', 'x@bar410tap.test', now());
insert into public.app_user_identities (auth_uid, email) values
  ('00000000-0000-0000-0000-000000410c01', 'c@bar410tap.test'),
  ('00000000-0000-0000-0000-000000410a01', 'a@bar410tap.test'),
  ('00000000-0000-0000-0000-000000410101', 'm1@bar410tap.test'),
  ('00000000-0000-0000-0000-000000410201', 'm2@bar410tap.test'),
  ('00000000-0000-0000-0000-000000410301', 'm3@bar410tap.test'),
  ('00000000-0000-0000-0000-000000410f01', 'x@bar410tap.test')
on conflict (auth_uid) do nothing;

create function pg_temp.login(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  select set_config('request.jwt.claim.sub', p_uid::text, true);
$$;
create function pg_temp.u(p text) returns uuid language sql as $$
  select case p when 'c' then '00000000-0000-0000-0000-000000410c01'
                when 'a' then '00000000-0000-0000-0000-000000410a01'
                when 'm1' then '00000000-0000-0000-0000-000000410101'
                when 'm2' then '00000000-0000-0000-0000-000000410201'
                when 'm3' then '00000000-0000-0000-0000-000000410301'
                when 'x' then '00000000-0000-0000-0000-000000410f01' end::uuid;
$$;
-- Décision k : retrouvée par sa clé de création.
create function pg_temp.d(k int) returns uuid language sql as $$
  select id from public.decisions
   where client_request_id = ('00000000-0000-0000-0410-' || lpad(k::text, 12, '0'))::uuid;
$$;
create function pg_temp.v(k int) returns uuid language sql as $$
  select public.decision_latest_version_id(pg_temp.d(k));
$$;

-- Décisions anonymes Pour/Contre 1 à 4, créées par l'auteur.
select pg_temp.login(pg_temp.u('c'));
set local role authenticated;
select public.create_decision(
  p_title => 'Anonyme ' || k, p_subject => 'question', p_privacy => 'anonymous',
  p_versions => '[{"title":"Version 1"}]'::jsonb, p_auto_close_when_all_voted => false,
  p_client_request_id => ('00000000-0000-0000-0410-' || lpad(k::text, 12, '0'))::uuid)
  from generate_series(1, 4) k;
reset role;

-- ---------------------------------------------------------------------------
-- C2 : compteurs sans aucun droit pour l'API
-- ---------------------------------------------------------------------------
select pg_temp.login(pg_temp.u('m1'));
set local role authenticated;
select throws_ok('select * from private.decision_anonymous_tallies', '42501', null,
  'C2 : un membre ne lit pas les compteurs');
reset role;

select pg_temp.login(pg_temp.u('a'));
set local role authenticated;
select throws_ok('select * from private.decision_anonymous_tallies', '42501', null,
  'C2 : un admin ne lit pas les compteurs');
select throws_ok('update private.decision_anonymous_tallies set n = n + 1', '42501', null,
  'C2 : un admin n''écrit pas les compteurs');
reset role;

set local role anon;
select throws_ok('select * from private.decision_anonymous_tallies', '42501', null,
  'C2 : anon ne lit pas les compteurs');
reset role;

set local role service_role;
select throws_ok('select * from private.decision_anonymous_tallies', '42501', null,
  'C2 : service_role ne lit pas les compteurs');
select throws_ok('delete from private.decision_anonymous_tallies', '42501', null,
  'C2 : service_role n''écrit pas les compteurs');
reset role;

select is((select bool_or(has_schema_privilege(r, 'private', 'usage'))
             from unnest(array['anon', 'authenticated', 'service_role']) r),
          false, 'C2 : aucun USAGE sur private pour anon, authenticated, service_role');
select is((select count(*)::int from pg_publication_tables where schemaname = 'private'), 0,
  'C2 : compteurs hors de toute publication');
-- BAR-1168 : seul aa_band_id_immutable (G3), qui refuse un changement de groupe.
select is((select string_agg(tgname::text, ',' order by tgname) from pg_trigger
            where tgrelid = 'private.decision_anonymous_tallies'::regclass and not tgisinternal),
          'aa_band_id_immutable',
  'C2 : aucun trigger sur les compteurs, hors aa_band_id_immutable');
select is((select count(*)::int from private.decision_anonymous_tallies where decision_id = pg_temp.d(1)
              and n = 0), 3,
  'C7 : compteurs Pour/Contre créés à zéro à la création');

-- ---------------------------------------------------------------------------
-- C3 : RPC de vote
-- ---------------------------------------------------------------------------
select is((select prosecdef and provolatile = 'v' and prorettype = 'void'::regtype
                  and proconfig = array['search_path=""']
             from pg_proc where oid = 'public.cast_anonymous_ballot(uuid, uuid, jsonb)'::regprocedure),
          true, 'C3 : SECURITY DEFINER, VOLATILE, void, search_path vide');
select is(has_function_privilege('anon', 'public.cast_anonymous_ballot(uuid, uuid, jsonb)', 'execute'), false,
  'C3 : anon ne peut pas voter');

select pg_temp.login(pg_temp.u('x'));
set local role authenticated;
select throws_ok(format('select public.cast_anonymous_ballot(%L, %L, ''{"vote":"approve"}'')',
                        pg_temp.d(1), pg_temp.v(1)), '42501', null,
  'C3 : un ancien membre ne vote pas');
reset role;

select pg_temp.login(pg_temp.u('m1'));
set local role authenticated;
select throws_ok(format('select public.cast_anonymous_ballot(%L, %L, ''{"vote":"oui"}'')',
                        pg_temp.d(1), pg_temp.v(1)), '22023', null,
  'C3 : bulletin invalide refusé');
select lives_ok(format('select public.cast_anonymous_ballot(%L, %L, ''{"vote":"approve"}'')',
                       pg_temp.d(1), pg_temp.v(1)),
  'C3 : vote d''un membre accepté');
select throws_ok(format('select public.cast_anonymous_ballot(%L, %L, ''{"vote":"reject"}'')',
                        pg_temp.d(1), pg_temp.v(1)), 'P0001', null,
  'C7 : double vote refusé (decision_already_voted)');
select is((select count(*)::int from public.decision_participations
            where decision_id = pg_temp.d(1) and voter_email = public.get_user_email()), 1,
  'C7 : le membre relit sa propre participation');
select throws_ok(format('select public.cast_decision_vote(%L, ''approve'', %L)', pg_temp.d(1), pg_temp.v(1)),
  '42501', null, 'C5 : vote nominatif refusé sur une décision anonyme');
reset role;

-- ---------------------------------------------------------------------------
-- C4 : participation, seule écriture journalisée
-- ---------------------------------------------------------------------------
select is((select count(*)::int from public.activity_log
            where entity_type = 'decision_participations' and entity_id = pg_temp.d(1)::text
              and event_type = 'create' and changed_fields is null), 1,
  'C4 : une ligne de journal par vote, sans champ');
select is((select count(*)::int from public.activity_log
            where entity_id = pg_temp.d(1)::text and entity_type <> 'decision_participations'
              and actor_uid = pg_temp.u('m1')), 0,
  'C4 : aucune autre ligne de journal pour ce vote');

-- ---------------------------------------------------------------------------
-- C5 : un seul tour, mode figé
-- ---------------------------------------------------------------------------
select pg_temp.login(pg_temp.u('c'));
set local role authenticated;
select lives_ok(format('select public.add_decision_version(%L, ''{"title":"Version 2"}'')', pg_temp.d(2)),
  'C5 : nouvelle version acceptée avant le 1er vote');
select throws_ok(format('select public.add_decision_version(%L, ''{"title":"Version 2"}'')', pg_temp.d(1)),
  '42501', null, 'C5 : nouvelle version refusée après le 1er vote (RPC)');
select throws_ok(format('insert into public.decision_versions (decision_id, title) values (%L, ''Directe'')',
                        pg_temp.d(1)),
  '42501', null, 'C5 : nouvelle version refusée après le 1er vote (écriture directe)');
select throws_ok(format('update public.decisions set privacy = ''nominative'' where id = %L', pg_temp.d(2)),
  '42501', null, 'C5 : anonyme → nominatif refusé');
reset role;
select is((select count(*)::int from private.decision_anonymous_tallies where decision_id = pg_temp.d(2)), 3,
  'C5 : compteurs inchangés par la version ajoutée avant le 1er vote');

-- ---------------------------------------------------------------------------
-- C6 : résultat après clôture, seuil de 3
-- ---------------------------------------------------------------------------
select is((select count(*)::int from public.decision_results where decision_id = pg_temp.d(1)), 0,
  'C6 : aucun résultat avant la clôture');

select pg_temp.login(pg_temp.u('c'));
set local role authenticated;
select public.close_decision(pg_temp.d(1));
reset role;
select is((select verdict::text || ' ' || tally::text from public.decision_results where decision_id = pg_temp.d(1)),
          'withheld {"system": "approve_reject", "voters": 1}',
  'C6 : sous 3 participants, withheld et nombre de participants seulement');

select pg_temp.login(pg_temp.u('m1'));
set local role authenticated;
select public.cast_anonymous_ballot(pg_temp.d(3), pg_temp.v(3), '{"vote":"approve"}');
select pg_temp.login(pg_temp.u('m2'));
select public.cast_anonymous_ballot(pg_temp.d(3), pg_temp.v(3), '{"vote":"reject"}');
select pg_temp.login(pg_temp.u('m3'));
select public.cast_anonymous_ballot(pg_temp.d(3), pg_temp.v(3), '{"vote":"approve"}');
reset role;
update public.decisions set deadline = now() - interval '1 minute' where id = pg_temp.d(3);
select public.decisions_close_due();
select is((select verdict::text || ' ' || tally::text from public.decision_results where decision_id = pg_temp.d(3)),
          'adopted {"reject": 1, "abstain": 0, "approve": 2}',
  'C6 : à 3 participants, verdict et score publiés à l''échéance');

-- ---------------------------------------------------------------------------
-- C7 : compteurs supprimés à la clôture
-- ---------------------------------------------------------------------------
select is((select count(*)::int from private.decision_anonymous_tallies
            where decision_id in (pg_temp.d(1), pg_temp.d(3))), 0,
  'C7 : plus aucun compteur après la clôture manuelle et à l''échéance');
select is((select count(*)::int from public.decision_results r
             join public.decision_participations p on p.decision_id = r.decision_id
            where r.decision_id = pg_temp.d(3) and p.xmin = r.xmin), 0,
  'C7 : le résultat n''est pas écrit par la transaction d''un vote');

select pg_temp.login(pg_temp.u('m2'));
set local role authenticated;
select throws_ok(format('select public.cast_anonymous_ballot(%L, %L, ''{"vote":"approve"}'')',
                        pg_temp.d(1), pg_temp.v(1)), 'P0001', null,
  'C7 : vote refusé après la clôture');
reset role;

select * from finish();
rollback;

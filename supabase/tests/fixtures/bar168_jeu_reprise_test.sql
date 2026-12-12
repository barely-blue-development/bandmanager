-- BAR-168 : jeu de décisions « date » synthétique pour tester la reprise du lot 3
-- (20261211180200) sur la base de test (fjicharmrcxzngaacgke) UNIQUEMENT.
-- Aucune donnée de prod. À exécuter APRÈS 20261211180100 et AVANT 20261211180200
-- (règles du lot 2 : un vote par membre et par version, seule la dernière
-- version se vote, d'où l'ordre des insertions).
-- Comptes : ceux de la base de test (BAR-19 / BAR-21).
--   T1 3 versions : v1 sam., v2 dim., v3 sam. (doublon)        -> 2 dates, bulletins regroupés
--   T2 1 date, Pour / Contre / Abstention                       -> Oui / Non / Si besoin
--   T3 close (résultat figé du lot 2)                           -> inchangée
--   T4 échéance passée, encore ouverte                          -> close selon Pour / Contre
--   T5 sans date                                                -> laissée en Pour / Contre
-- Relançable tant que 20261211180200 n'est pas appliquée : supprime d'abord les
-- décisions [BAR-168 reprise].
begin;

do $$
begin
  if exists (select 1 from public.app_users where email not like '%@bandmanager.test') then
    raise exception 'BAR-168 : jeu réservé à la base de test (un membre hors @bandmanager.test existe)';
  end if;
end;
$$;

delete from public.decisions where title like '[BAR-168 reprise]%';

insert into public.decisions (id, title, template_type, subject, status, created_by, deadline, auto_close_when_all_voted) values
  ('b1680000-0000-4000-8000-000000000001','[BAR-168 reprise] T1 trois versions','date','date','open','889a6cf0-07b6-48e6-941e-3bb1f211ef26', now() + interval '14 days', true),
  ('b1680000-0000-4000-8000-000000000002','[BAR-168 reprise] T2 une date','date','date','open','0ddf1713-0f69-4ec5-8149-238b817cb56c', now() + interval '14 days', true),
  ('b1680000-0000-4000-8000-000000000003','[BAR-168 reprise] T3 close','date','date','open','0ddf1713-0f69-4ec5-8149-238b817cb56c', null, true),
  ('b1680000-0000-4000-8000-000000000004','[BAR-168 reprise] T4 échéance passée','date','date','open','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495', now() + interval '1 day', true),
  ('b1680000-0000-4000-8000-000000000005','[BAR-168 reprise] T5 sans date','date','date','open','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495', null, true);

insert into public.decision_versions (id, decision_id, title, date_option, created_by) values
  ('b1680000-0000-4000-8001-000000000011','b1680000-0000-4000-8000-000000000001','T1 v1 samedi','2026-12-19T20:00:00+01:00','889a6cf0-07b6-48e6-941e-3bb1f211ef26'),
  ('b1680000-0000-4000-8001-000000000021','b1680000-0000-4000-8000-000000000002','T2 v1','2026-12-26T20:30:00+01:00','0ddf1713-0f69-4ec5-8149-238b817cb56c'),
  ('b1680000-0000-4000-8001-000000000031','b1680000-0000-4000-8000-000000000003','T3 v1','2026-12-05T20:00:00+01:00','0ddf1713-0f69-4ec5-8149-238b817cb56c'),
  ('b1680000-0000-4000-8001-000000000041','b1680000-0000-4000-8000-000000000004','T4 v1','2026-12-12T20:00:00+01:00','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495'),
  ('b1680000-0000-4000-8001-000000000051','b1680000-0000-4000-8000-000000000005','T5 v1',null,'ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495');

-- T1 v1 : membre Pour, recette-membre Abstention.
insert into public.decision_votes (decision_id, version_id, user_id, vote) values
  ('b1680000-0000-4000-8000-000000000001','b1680000-0000-4000-8001-000000000011','889a6cf0-07b6-48e6-941e-3bb1f211ef26','approve'),
  ('b1680000-0000-4000-8000-000000000001','b1680000-0000-4000-8001-000000000011','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495','abstain');
insert into public.decision_versions (id, decision_id, title, date_option, created_by) values
  ('b1680000-0000-4000-8001-000000000012','b1680000-0000-4000-8000-000000000001','T1 v2 dimanche','2026-12-20T18:00:00+01:00','889a6cf0-07b6-48e6-941e-3bb1f211ef26');
-- T1 v2 : membre Contre, admin Pour.
insert into public.decision_votes (decision_id, version_id, user_id, vote) values
  ('b1680000-0000-4000-8000-000000000001','b1680000-0000-4000-8001-000000000012','889a6cf0-07b6-48e6-941e-3bb1f211ef26','reject'),
  ('b1680000-0000-4000-8000-000000000001','b1680000-0000-4000-8001-000000000012','0ddf1713-0f69-4ec5-8149-238b817cb56c','approve');
insert into public.decision_versions (id, decision_id, title, date_option, created_by) values
  ('b1680000-0000-4000-8001-000000000013','b1680000-0000-4000-8000-000000000001','T1 v3 samedi (reproposé)','2026-12-19T20:00:00+01:00','889a6cf0-07b6-48e6-941e-3bb1f211ef26');
-- T1 v3 : recette-membre Contre (remplace son abstention sur samedi).
insert into public.decision_votes (decision_id, version_id, user_id, vote) values
  ('b1680000-0000-4000-8000-000000000001','b1680000-0000-4000-8001-000000000013','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495','reject'),
  ('b1680000-0000-4000-8000-000000000002','b1680000-0000-4000-8001-000000000021','889a6cf0-07b6-48e6-941e-3bb1f211ef26','approve'),
  ('b1680000-0000-4000-8000-000000000002','b1680000-0000-4000-8001-000000000021','0ddf1713-0f69-4ec5-8149-238b817cb56c','reject'),
  ('b1680000-0000-4000-8000-000000000002','b1680000-0000-4000-8001-000000000021','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495','abstain'),
  ('b1680000-0000-4000-8000-000000000003','b1680000-0000-4000-8001-000000000031','889a6cf0-07b6-48e6-941e-3bb1f211ef26','approve'),
  ('b1680000-0000-4000-8000-000000000004','b1680000-0000-4000-8001-000000000041','889a6cf0-07b6-48e6-941e-3bb1f211ef26','approve'),
  ('b1680000-0000-4000-8000-000000000004','b1680000-0000-4000-8001-000000000041','0ddf1713-0f69-4ec5-8149-238b817cb56c','approve'),
  ('b1680000-0000-4000-8000-000000000005','b1680000-0000-4000-8001-000000000051','9b5be432-6b59-4a4c-bf26-cb0ef8cb2da2','approve');

select public.decision_freeze_result('b1680000-0000-4000-8000-000000000003', 'manual', '0ddf1713-0f69-4ec5-8149-238b817cb56c');
update public.decisions set deadline = now() - interval '1 hour'
 where id = 'b1680000-0000-4000-8000-000000000004';
commit;

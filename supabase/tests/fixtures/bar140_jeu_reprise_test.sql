-- BAR-140 : jeu de décisions synthétique pour tester la reprise du lot 2 sur la
-- base de test (fjicharmrcxzngaacgke) UNIQUEMENT. Aucune donnée de prod.
-- À exécuter AVANT la migration 20261211120000 (règles du lot 0).
-- Comptes : ceux de la base de test (BAR-19 / BAR-21).
--   R1 story ouverte, 2 versions, un vote sur v1, un vote sur v2   -> 2 votes sur v2
--   R2 binary close, 2 pour / 1 contre                              -> adopté
--   R3 date close, 1 pour / 1 contre / 1 abstention                 -> rejeté (égalité)
--   R4 google_drive close, aucun vote                               -> rejeté (zéro vote)
--   R5 google_drive ouverte sans version                            -> version 1 créée
--   R6 reel close, vote sans version (cas BAR-124)                  -> rattaché, adopté
--   R7 post ouverte, échéance passée, 1 pour                        -> close par la tâche (auto_deadline)
--   R8 binary ouverte, les 4 membres actifs ont voté                -> close par la tâche (auto_all_voted)
-- Relançable : supprime d'abord les décisions [BAR-140 reprise].
begin;
delete from public.decisions where title like '[BAR-140 reprise]%';

insert into public.decisions (id, title, template_type, status, created_by, deadline) values
  ('b1400000-0000-4000-8000-000000000001','[BAR-140 reprise] R1 story 2 versions','story','open','889a6cf0-07b6-48e6-941e-3bb1f211ef26',null),
  ('b1400000-0000-4000-8000-000000000002','[BAR-140 reprise] R2 close adoptée','binary','open','889a6cf0-07b6-48e6-941e-3bb1f211ef26',null),
  ('b1400000-0000-4000-8000-000000000003','[BAR-140 reprise] R3 close égalité','date','open','0ddf1713-0f69-4ec5-8149-238b817cb56c',null),
  ('b1400000-0000-4000-8000-000000000004','[BAR-140 reprise] R4 close sans vote','google_drive','open','0ddf1713-0f69-4ec5-8149-238b817cb56c',null),
  ('b1400000-0000-4000-8000-000000000005','[BAR-140 reprise] R5 sans version','google_drive','open','889a6cf0-07b6-48e6-941e-3bb1f211ef26',null),
  ('b1400000-0000-4000-8000-000000000006','[BAR-140 reprise] R6 close vote sans version','reel','open','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495',null),
  ('b1400000-0000-4000-8000-000000000007','[BAR-140 reprise] R7 échéance passée','post','open','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495',now() + interval '1 day'),
  ('b1400000-0000-4000-8000-000000000008','[BAR-140 reprise] R8 tout le monde a voté','binary','open','9b5be432-6b59-4a4c-bf26-cb0ef8cb2da2',null);

insert into public.decision_versions (id, decision_id, version_number, title, created_by) values
  ('b1400000-0000-4000-8001-000000000011','b1400000-0000-4000-8000-000000000001',1,'R1 v1','889a6cf0-07b6-48e6-941e-3bb1f211ef26'),
  ('b1400000-0000-4000-8001-000000000012','b1400000-0000-4000-8000-000000000001',2,'R1 v2','889a6cf0-07b6-48e6-941e-3bb1f211ef26'),
  ('b1400000-0000-4000-8001-000000000021','b1400000-0000-4000-8000-000000000002',1,'R2 v1','889a6cf0-07b6-48e6-941e-3bb1f211ef26'),
  ('b1400000-0000-4000-8001-000000000031','b1400000-0000-4000-8000-000000000003',1,'R3 v1','0ddf1713-0f69-4ec5-8149-238b817cb56c'),
  ('b1400000-0000-4000-8001-000000000041','b1400000-0000-4000-8000-000000000004',1,'R4 v1','0ddf1713-0f69-4ec5-8149-238b817cb56c'),
  ('b1400000-0000-4000-8001-000000000061','b1400000-0000-4000-8000-000000000006',1,'R6 v1','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495'),
  ('b1400000-0000-4000-8001-000000000071','b1400000-0000-4000-8000-000000000007',1,'R7 v1','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495'),
  ('b1400000-0000-4000-8001-000000000081','b1400000-0000-4000-8000-000000000008',1,'R8 v1','9b5be432-6b59-4a4c-bf26-cb0ef8cb2da2');

insert into public.decision_votes (decision_id, version_id, user_id, vote) values
  ('b1400000-0000-4000-8000-000000000001','b1400000-0000-4000-8001-000000000011','889a6cf0-07b6-48e6-941e-3bb1f211ef26','approve'),
  ('b1400000-0000-4000-8000-000000000001','b1400000-0000-4000-8001-000000000012','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495','reject'),
  ('b1400000-0000-4000-8000-000000000002','b1400000-0000-4000-8001-000000000021','0ddf1713-0f69-4ec5-8149-238b817cb56c','approve'),
  ('b1400000-0000-4000-8000-000000000002','b1400000-0000-4000-8001-000000000021','889a6cf0-07b6-48e6-941e-3bb1f211ef26','approve'),
  ('b1400000-0000-4000-8000-000000000002','b1400000-0000-4000-8001-000000000021','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495','reject'),
  ('b1400000-0000-4000-8000-000000000003','b1400000-0000-4000-8001-000000000031','0ddf1713-0f69-4ec5-8149-238b817cb56c','approve'),
  ('b1400000-0000-4000-8000-000000000003','b1400000-0000-4000-8001-000000000031','889a6cf0-07b6-48e6-941e-3bb1f211ef26','reject'),
  ('b1400000-0000-4000-8000-000000000003','b1400000-0000-4000-8001-000000000031','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495','abstain'),
  ('b1400000-0000-4000-8000-000000000006',null,'889a6cf0-07b6-48e6-941e-3bb1f211ef26','approve'),
  ('b1400000-0000-4000-8000-000000000007','b1400000-0000-4000-8001-000000000071','0ddf1713-0f69-4ec5-8149-238b817cb56c','approve'),
  ('b1400000-0000-4000-8000-000000000008','b1400000-0000-4000-8001-000000000081','0ddf1713-0f69-4ec5-8149-238b817cb56c','approve'),
  ('b1400000-0000-4000-8000-000000000008','b1400000-0000-4000-8001-000000000081','889a6cf0-07b6-48e6-941e-3bb1f211ef26','approve'),
  ('b1400000-0000-4000-8000-000000000008','b1400000-0000-4000-8001-000000000081','9b5be432-6b59-4a4c-bf26-cb0ef8cb2da2','reject'),
  ('b1400000-0000-4000-8000-000000000008','b1400000-0000-4000-8001-000000000081','ee6892cd-3bfd-4a1c-a9fe-2bb35d3f9495','approve');

update public.decisions set status = 'closed'
 where id in ('b1400000-0000-4000-8000-000000000002','b1400000-0000-4000-8000-000000000003',
              'b1400000-0000-4000-8000-000000000004','b1400000-0000-4000-8000-000000000006');
update public.decisions set deadline = now() - interval '1 hour'
 where id = 'b1400000-0000-4000-8000-000000000007';
commit;

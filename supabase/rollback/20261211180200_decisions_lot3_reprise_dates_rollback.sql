-- Retour arrière de 20261211180200_decisions_lot3_reprise_dates.sql (BAR-168).
-- Remet en Pour / Contre les décisions « date » converties en Disponibilités, à
-- partir du journal decision_reprise_dates_lot3.
--
-- Ce qui est rétabli, pour chaque décision convertie :
--   - vote_system = approve_reject ;
--   - les options posées sur la dernière version sont retirées ;
--   - les bulletins ajoutés par la reprise (lignes sans vote Pour / Contre) sont
--     retirés ; les lignes existantes gardent leur vote d'origine, choice = null.
--
-- Garde (le script s'arrête sans rien changer) : une décision convertie a été
-- close depuis (résultat Disponibilités figé), ou a reçu un bulletin après la
-- reprise (il serait perdu). Le traiter d'abord, avec le feu vert de Tom.
-- Non rétabli : les décisions « closed_legacy » (ouvertes mais échues, closes
-- par la reprise selon la règle Pour / Contre) restent closes. C'est ce que la
-- tâche planifiée aurait fait dans la minute, et une clôture est définitive.
-- Durée : quelques secondes (une poignée de décisions).

begin;

do $$
declare
  n integer;
begin
  select count(*) into n
    from public.decision_reprise_dates_lot3 r
    join public.decisions d on d.id = r.decision_id
   where r.action = 'converted' and d.status = 'closed';
  if n > 0 then
    raise exception 'BAR-168 retour arrière : % décision(s) convertie(s) close(s) depuis la reprise : arrêt, rien n''est modifié', n;
  end if;

  select count(*) into n
    from public.decision_reprise_dates_lot3 r
    join public.decision_votes vo on vo.decision_id = r.decision_id
   where r.action = 'converted'
     and (vo.updated_at > r.migrated_at or vo.created_at > r.migrated_at);
  if n > 0 then
    raise exception 'BAR-168 retour arrière : % vote(s) posé(s) après la reprise : arrêt, rien n''est modifié', n;
  end if;
end;
$$;

alter table public.decision_votes disable trigger decision_votes_ouverts;
alter table public.decision_votes disable trigger decision_votes_cloture_auto;

do $$
declare
  rec record;
  n integer := 0;
begin
  for rec in select * from public.decision_reprise_dates_lot3 where action = 'converted' loop
    delete from public.decision_votes where id = any (rec.ballots_inserted);
    update public.decision_votes set choice = null where id = any (rec.ballots_updated);
    delete from public.decision_options where version_id = rec.latest_version_id;
    update public.decisions set vote_system = 'approve_reject' where id = rec.decision_id;
    n := n + 1;
  end loop;
  raise notice 'BAR-168 retour arrière : % décision(s) remise(s) en Pour / Contre', n;
end;
$$;

alter table public.decision_votes enable trigger decision_votes_ouverts;
alter table public.decision_votes enable trigger decision_votes_cloture_auto;

drop table public.decision_reprise_dates_lot3;

commit;

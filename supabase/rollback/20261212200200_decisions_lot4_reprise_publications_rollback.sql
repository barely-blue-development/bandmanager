-- Retour arrière de 20261212200200_decisions_lot4_reprise_publications.sql (BAR-213).
-- Remet en Pour / Contre les publications converties en validation par élément,
-- à partir du journal decision_reprise_publications_lot4.
--
-- Ce qui est rétabli, pour chaque décision convertie :
--   - vote_system = approve_reject, auto_close_when_all_voted d'origine ;
--   - les votes par élément et les éléments posés par la reprise sont retirés ;
--   - les votes Pour / Contre d'origine n'ont jamais été touchés : ils
--     comptent de nouveau.
--
-- Garde (le script s'arrête sans rien changer) : une décision convertie a été
-- close depuis (résultat figé), a reçu un vote par élément ou une nouvelle
-- version après la reprise (ils seraient perdus). Le traiter d'abord, avec le
-- feu vert de Tom.
-- Non rétabli : les décisions « closed_legacy » (ouvertes mais échues, closes
-- par la reprise selon Pour / Contre) restent closes : c'est ce que la tâche
-- planifiée aurait fait dans la minute, et une clôture est définitive.

begin;

do $$
declare
  n integer;
begin
  select count(*) into n
    from public.decision_reprise_publications_lot4 r
    join public.decisions d on d.id = r.decision_id
   where r.action = 'converted' and d.status = 'closed';
  if n > 0 then
    raise exception 'BAR-213 retour arrière : % publication(s) convertie(s) close(s) depuis la reprise : arrêt, rien n''est modifié', n;
  end if;

  select count(*) into n
    from public.decision_reprise_publications_lot4 r
    join public.decision_element_votes vo on vo.decision_id = r.decision_id
   where r.action = 'converted'
     and (not (vo.id = any (r.votes_created)) or vo.updated_at > r.migrated_at);
  if n > 0 then
    raise exception 'BAR-213 retour arrière : % vote(s) par élément posé(s) après la reprise : arrêt, rien n''est modifié', n;
  end if;

  select count(*) into n
    from public.decision_reprise_publications_lot4 r
    join public.decision_versions v on v.decision_id = r.decision_id
   where r.action = 'converted'
     and (v.created_at > r.migrated_at or v.is_draft);
  if n > 0 then
    raise exception 'BAR-213 retour arrière : % version(s) ajoutée(s) après la reprise : arrêt, rien n''est modifié', n;
  end if;
end;
$$;

do $$
declare
  rec record;
  n integer := 0;
begin
  for rec in select * from public.decision_reprise_publications_lot4 where action = 'converted' loop
    delete from public.decision_element_votes where id = any (rec.votes_created);
    delete from public.decision_elements where id = any (rec.elements_created);
    update public.decisions
       set vote_system = 'approve_reject',
           auto_close_when_all_voted = coalesce(rec.previous_auto_close, true)
     where id = rec.decision_id;
    n := n + 1;
  end loop;
  raise notice 'BAR-213 retour arrière : % publication(s) remise(s) en Pour / Contre', n;
end;
$$;

drop table public.decision_reprise_publications_lot4;

commit;

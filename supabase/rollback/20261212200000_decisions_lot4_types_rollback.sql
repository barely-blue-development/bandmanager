-- Retour arrière de 20261212200000_decisions_lot4_types.sql (BAR-213).
--
-- Postgres ne sait pas retirer une valeur d'une énumération. element_review
-- (decision_vote_system), draft (decision_status), published et withdrawn
-- (decision_verdict) restent donc en place. C'est sans effet une fois
-- 20261212200100_decisions_lot4_publication_rollback.sql appliqué : plus aucune
-- contrainte, fonction ni ligne ne les utilise. Ce script vérifie seulement que
-- c'est bien le cas.

do $$
begin
  if exists (select 1 from public.decisions
              where vote_system::text = 'element_review' or status::text = 'draft')
     or exists (select 1 from public.decision_results
                 where vote_system::text = 'element_review'
                    or verdict::text in ('published', 'withdrawn')) then
    raise exception 'BAR-213 : des données utilisent encore les valeurs du lot 4 : appliquer d''abord les retours arrière 20261212200200 puis 20261212200100';
  end if;
  raise notice 'BAR-213 : valeurs d''énumération du lot 4 inutilisées ; elles restent dans les types (sans effet).';
end;
$$;

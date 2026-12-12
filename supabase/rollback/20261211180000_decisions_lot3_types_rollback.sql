-- Retour arrière de 20261211180000_decisions_lot3_types.sql (BAR-168).
--
-- Postgres ne sait pas retirer une valeur d'une énumération (pas de
-- ALTER TYPE ... DROP VALUE). Les valeurs availability, choice, rating
-- (decision_vote_system) et selected, tie, no_result (decision_verdict)
-- restent donc en place. C'est sans effet : une fois
-- 20261211180100_decisions_lot3_systemes_rollback.sql appliqué, plus aucune
-- contrainte, fonction ni ligne ne les utilise, et l'écran du lot 2 ne les
-- envoie pas. Ce script vérifie seulement que c'est bien le cas.
--
-- Recréer les types sans ces valeurs demanderait de réécrire les colonnes et les
-- fonctions qui les utilisent. C'est une opération lourde, sans bénéfice ici.

do $$
begin
  if exists (select 1 from public.decisions where vote_system::text in ('availability', 'choice', 'rating'))
     or exists (select 1 from public.decision_results
                 where vote_system::text in ('availability', 'choice', 'rating')
                    or verdict::text in ('selected', 'tie', 'no_result')) then
    raise exception 'BAR-168 : des données utilisent encore les valeurs du lot 3 : appliquer d''abord les retours arrière 20261211180200 puis 20261211180100';
  end if;
  raise notice 'BAR-168 : valeurs d''énumération du lot 3 inutilisées ; elles restent dans les types (sans effet).';
end;
$$;

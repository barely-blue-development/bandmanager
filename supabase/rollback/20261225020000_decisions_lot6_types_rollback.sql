-- Retour arrière de 20261225020000_decisions_lot6_types.sql (BAR-877).
--
-- Postgres ne sait pas retirer une valeur d'une énumération : majority_judgment,
-- ranking et elimination restent donc dans decision_vote_system. C'est sans
-- effet une fois 20261225020100_decisions_lot6_nominatif_rollback.sql (et, s'il
-- a été appliqué, 20261225020200_decisions_lot6_anonyme_rollback.sql) passé :
-- plus aucune décision, aucun résultat ni aucune fonction ne les utilise. Ce
-- script vérifie seulement que c'est bien le cas. À lancer en dernier.
-- Puis : delete from supabase_migrations.schema_migrations where version = '20261225020000';

do $$
begin
  if exists (select 1 from public.decisions
              where vote_system::text in ('majority_judgment', 'ranking', 'elimination'))
     or exists (select 1 from public.decision_results
                 where vote_system::text in ('majority_judgment', 'ranking', 'elimination')) then
    raise exception 'BAR-877 : des décisions du lot 6 existent encore : appliquer d''abord le retour arrière 20261225020100';
  end if;
  raise notice 'BAR-877 : valeurs majority_judgment, ranking et elimination inutilisées ; elles restent dans le type (sans effet).';
end;
$$;

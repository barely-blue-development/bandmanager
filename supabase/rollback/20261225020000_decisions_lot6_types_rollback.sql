-- Retour arrière de 20261225020000_decisions_lot6_types.sql (BAR-877).
--
-- Postgres ne sait pas retirer une valeur d'une énumération : majority_judgment,
-- ranking et elimination restent donc dans decision_vote_system. C'est sans
-- effet une fois 20261225020100_decisions_lot6_nominatif_rollback.sql (et, s'il
-- a été appliqué, 20261225020200_decisions_lot6_anonyme_rollback.sql) passé :
-- plus aucune décision, aucun résultat ni aucune fonction ne les utilise. Ce
-- script vérifie seulement que c'est bien le cas. À lancer en dernier.
-- Mise en œuvre (BAR-1153) : ce script ne s'exécute pas tel quel et aucune ligne
-- d'historique n'est supprimée. Pour revenir en arrière, recopier dans une seule
-- nouvelle migration
--   supabase/migrations/<version postérieure à toutes les autres>_decisions_lot6_retour_arriere.sql
-- les scripts 20261225020200_decisions_lot6_anonyme_rollback.sql,
-- 20261225020100_decisions_lot6_nominatif_rollback.sql puis
-- 20261225020000_decisions_lot6_types_rollback.sql, dans cet ordre et sans leurs
-- lignes begin; / commit; (db push exécute déjà chaque migration dans une
-- transaction), puis lancer `supabase db push --linked --dry-run` (seule cette
-- migration doit être listée) et `supabase db push --linked`. Empreinte de schéma
-- attendue après : 6bcd64d341455e522a2e4f88003added (1132 objets), c'est-à-dire
-- l'empreinte prod d'avant le lot 6 (7f914bf0…) sauf la composante « types ».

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

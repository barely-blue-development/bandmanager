-- Retour arrière de 20261217120000_decisions_lot5_types.sql (BAR-410).
--
-- Postgres ne sait pas retirer une valeur d'une énumération : withheld
-- (decision_verdict) reste donc en place. C'est sans effet une fois
-- 20261217120100_decisions_lot5_vote_anonyme_rollback.sql appliqué : plus
-- aucune contrainte, fonction ni ligne ne l'utilise. Ce script vérifie
-- seulement que c'est bien le cas. À lancer après celui de 20261217120100.
-- Puis : delete from supabase_migrations.schema_migrations where version = '20261217120000';

do $$
begin
  if exists (select 1 from public.decision_results where verdict::text = 'withheld') then
    raise exception 'BAR-410 : des résultats utilisent encore withheld : appliquer d''abord le retour arrière 20261217120100';
  end if;
  raise notice 'BAR-410 : valeur d''énumération withheld inutilisée ; elle reste dans le type (sans effet).';
end;
$$;

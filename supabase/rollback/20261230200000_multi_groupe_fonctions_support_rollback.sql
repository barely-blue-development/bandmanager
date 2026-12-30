-- Retour arrière de 20261230200000_multi_groupe_fonctions_support (BAR-1193).
--
-- Retire les trois fonctions de support de la bêta. Aucune table, aucune donnée
-- ni aucun droit d'une autre fonction n'est touché : les groupes déjà créés par
-- creer_groupe restent en place.
--
-- En prod, ce script s'exécute sous forme d'une NOUVELLE migration (BAR-1153).

begin;

drop function if exists public.creer_groupe(text, text, text, text);
drop function if exists public.releve_beta(text);
drop function if exists public.supprimer_groupe(text);

commit;

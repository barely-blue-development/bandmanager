-- Retour arrière de 20261230180000_multi_groupe_drive_racines (BAR-1172).
--
-- Supprime la table des dossiers racine Drive par groupe et ses fonctions.
-- ATTENTION : drive-media (version BAR-1172) appelle drive_media_root_owners ;
-- sans elle, il répond « indisponible » pour tous les fichiers. Redéployer
-- d'abord la version précédente de drive-media, ou garder cette migration.
-- Les racines enregistrées (identifiants de dossiers) sont perdues : les noter
-- avant (select band_id, folder_id, label from public.band_drive_roots).
--
-- En prod, ce script s'exécute sous forme d'une NOUVELLE migration (BAR-1153).

begin;

drop function if exists public.drive_media_root_owners(uuid, text[]);
drop table if exists public.band_drive_roots;
drop function if exists private.band_drive_roots_un_seul_groupe();

commit;

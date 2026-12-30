-- BAR-1172 (G16) : enregistrer le dossier Drive racine d'un groupe.
--
-- À lancer dans le SQL Editor du projet voulu (« Band Manager – Test », puis la
-- prod au moment de sa mise en production), APRÈS la migration
-- 20261230180000_multi_groupe_drive_racines. Un seul INSERT : aucune ligne
-- existante n'est modifiée ; rejouable sans effet (on conflict do nothing).
--
-- Remplacer les deux valeurs de la ligne « values » (tant que le lien n'est pas
-- collé, la requête est refusée par la base : rien n'est enregistré) :
--   1. le slug du groupe (barely-blue pour Barely Blue) ;
--   2. le lien du dossier Drive partagé avec le compte de service de CET
--      environnement (https://drive.google.com/drive/folders/<identifiant>…),
--      ou l'identifiant seul. Pour un Drive partagé : le lien de sa racine.
-- Le dossier doit appartenir au groupe (dossier dédié, jamais « Mon Drive »
-- entier, GUIDE.md) : tout fichier rangé dessous devient visible des membres du
-- groupe dans les décisions. Un dossier déjà racine d'un autre groupe est refusé.
--
-- Les identifiants de dossiers ne vont jamais dans le dépôt (public).

with params (slug, dossier, libelle) as (
  values ('barely-blue', '<coller ici le lien du dossier>', 'Dossier partagé avec le compte de service')
)
insert into public.band_drive_roots (band_id, folder_id, label)
select b.id,
       coalesce(substring(p.dossier from '/folders/([A-Za-z0-9_-]{10,128})'), btrim(p.dossier)),
       p.libelle
  from params p
  join public.bands b on b.slug = p.slug
on conflict do nothing
returning band_id, folder_id, label;

-- Vérification (lecture seule) : racines par groupe.
select b.slug, r.folder_id, r.label, r.created_at
  from public.band_drive_roots r
  join public.bands b on b.id = r.band_id
 order by b.slug, r.created_at;

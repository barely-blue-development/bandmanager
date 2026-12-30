# Sauvegarde complète d'une base Supabase et retour arrière (BAR-1171)

L'offre gratuite de Supabase ne fournit aucune sauvegarde exploitable : avant une migration à risque (multi-groupe, BAR-1167), on exporte toute la base **hors de Supabase**, on vérifie qu'elle se restaure, et on garde la commande de retour arrière prête.

| Script | Rôle | Écrit sur la base ? |
|---|---|---|
| `sauvegarde.sh <ref> <dossier>` | export `pg_dump` complet (schéma, données, droits) + comptages avant / après + empreinte du schéma + sommes SHA-256. Chiffrement à la volée possible (`CHIFFRER_POUR`) | non (lecture seule) |
| `restaurer-local.sh <dossier> <url>` | restaure la sauvegarde dans un PostgreSQL 17 **vide, hors de Supabase**, et prouve qu'elle est complète (mêmes comptages, même empreinte) | uniquement la base locale |
| `restaurer-en-place.sh <dossier> <ref> [--executer]` | retour arrière **en place** : remplace public, private et l'historique des migrations par la sauvegarde, en une transaction | oui avec `--executer`, **destructif** |
| `comptages.sql`, `dependances_externes.sql` | requêtes de lecture utilisées par les scripts | non |

## Prérequis

- `SUPABASE_ACCESS_TOKEN` (déjà fourni aux runs de Jerome et Karim). **Aucun mot de passe de base** : les scripts demandent à l'API de gestion un rôle de connexion temporaire (5 min, membre de `postgres`), exactement comme la CLI Supabase pour `db push`. Le mot de passe va directement dans un `.pgpass` temporaire (mode 600), jamais à l'écran ni dans un journal.
- `pg_dump`, `pg_restore`, `psql` **version 17** (les serveurs Supabase sont en 17.x). Dans un run d'agent, sans droits root (Debian) :
  ```sh
  D=$PAPERCLIP_TASK_SCRATCH_DIR/pg && mkdir -p $D/apt/lists/partial $D/apt/cache/archives/partial && cd $D
  A="-o Dir::State::Lists=$D/apt/lists -o Dir::Cache=$D/apt/cache -o Debug::NoLocking=1"
  apt-get $A update && apt-get $A download postgresql-client-17 libpq5
  for f in *.deb; do env -u LD_LIBRARY_PATH dpkg-deb -x $f root; done
  export PGBIN=$D/root/usr/lib/postgresql/17/bin LD_LIBRARY_PATH=$D/root/usr/lib/x86_64-linux-gnu
  ```
- Pour `restaurer-local.sh` : un serveur PostgreSQL 17 jetable. Dans un run d'agent : binaires `@embedded-postgres/linux-x64@17.12.0-beta.19` (`npm pack`, puis `initdb` + `pg_ctl start` sur un socket du dossier de travail). **Arrête-le (`pg_ctl stop`) avant la fin du run.**

## Procédure avant la migration de prod

Le jour de la mise en production, **juste avant** `supabase db push --linked` :

```sh
# 1. Export (lecture seule). Dossier hors du dépôt, jamais commité.
CHIFFRER_POUR=destinataire.pem \
  supabase/ops/sauvegarde/sauvegarde.sh vxjavwfqbtmaqayukaan "$HOME/sauvegardes/prod-$(date +%Y%m%d-%H%M)"
# → sauvegarde.dump.cms, comptages_avant.txt = comptages_apres.txt, empreinte.txt, SHA256SUMS
# Le script échoue si une ligne a changé pendant l'export : recommencer.

# 2. Preuve de restauration (par le détenteur de la clé, ou sur une sauvegarde non chiffrée)
openssl cms -decrypt -binary -inform DER -inkey cle_privee.pem \
  -in sauvegarde.dump.cms -out sauvegarde.dump
supabase/ops/sauvegarde/restaurer-local.sh <dossier> postgresql://postgres@localhost:5432/restauration
# → « ✓ restauration complète : N tables, comptages identiques, M objets de schéma »

# 3. Coller dans la tâche : empreinte.txt, nombre de tables et de lignes, SHA-256 du fichier
#    (jamais le contenu de comptages pour les tables de votes, jamais de données).
```

`comptages.sql` ne compte jamais les tables du schéma `private` (compteurs du vote anonyme, règle C11) : seul leur nombre apparaît.

## Retour arrière en place (incident uniquement)

```sh
# Préparer et valider à blanc (transaction annulée, rien ne change) :
supabase/ops/sauvegarde/restaurer-en-place.sh <dossier> vxjavwfqbtmaqayukaan
# Appliquer, sur décision écrite de Hugo, Tom prévenu AVANT (opération destructive) :
supabase/ops/sauvegarde/restaurer-en-place.sh <dossier> vxjavwfqbtmaqayukaan --executer
```

- Une seule transaction : `drop schema private cascade`, `drop schema public cascade`, recréation de `public`, vidage de `supabase_migrations.schema_migrations`, puis restauration de public, private (structure, données, droits), de l'historique des migrations, des droits sur les schémas, et des objets d'autres schémas qui dépendent de public (aujourd'hui les déclencheurs `on_auth_user_created` et `activity_log_sign_in` sur `auth.users`, trouvés par `dependances_externes.sql`). Une dépendance d'un type non prévu arrête le script avant toute écriture.
- **Non restaurés** (inchangés) : les comptes `auth.*` (une personne inscrite après la sauvegarde garde son compte), `storage`, les tâches `pg_cron`, le coffre `vault`, les secrets et les fonctions edge. Si la migration a ajouté une tâche `pg_cron`, la retirer par la procédure de `supabase/ops/`.
- Préférer, quand c'est possible, une **migration d'annulation** (BAR-1153) : la restauration en place sert quand des données ont été perdues ou abîmées.
- Après : empreinte du schéma relevée et consignée dans `CLAUDE.md` (« Migration history »). Deux écarts d'écriture, sans effet, sont connus et signalés par `~` : les parenthèses d'un `CHECK` réécrites par PostgreSQL et un droit explicite du propriétaire sur `private` qui redevient « défaut ».

## Où garder la sauvegarde

Un export de la prod contient **tout** : comptes et empreintes de mots de passe (`auth`), jetons OAuth Gmail (`integration_tokens`), coffre `vault` (chiffré), données personnelles des membres, et les votes, nominatifs et anonymes. C'est un secret au même titre qu'une clé.

- Jamais dans le dépôt, une tâche, une PR, un journal de run ni un dossier partagé en clair.
- Avec `CHIFFRER_POUR=<certificat.pem>`, `pg_dump` est chiffré à la volée (CMS, AES-256) pour un certificat dont **seul le détenteur a la clé privée** : aucun fichier en clair n'est écrit, et l'agent qui fait l'export ne peut plus le relire. La paire de clés relève de l'utilisateur (nouveau secret).
- **Prod : règle C11 du vote anonyme** (`CLAUDE.md`, « Anonymous votes ») : copier des données de vote de la prod hors de Supabase est interdit aux agents, et `pg_dump` lit la table des compteurs. L'export de prod attend donc l'arbitrage écrit de Hugo et de Charles sur BAR-1171 (exception encadrée, ou export fait par l'utilisateur lui-même).

## Répétition sur la base Test (30/12/2026, BAR-1171)

Base Test `fjicharmrcxzngaacgke` (données synthétiques) : export chiffré de 1,6 Mo en 11 s (82 tables, 2 427 lignes hors `private`, empreinte `f91d27022d3f870ec8c9c4235c8dd6b1`, 1 139 objets), déchiffrement, restauration complète dans un PostgreSQL 17.12 vierge (comptages identiques). Puis, sur cette copie locale, simulation d'une migration ratée (table `bands`, colonnes `band_id`, 100 lignes de `activity_log` supprimées, version de migration ajoutée) et retour arrière en place : `bands` disparue, 1 143 lignes de nouveau, historique revenu à `20261225020200`, déclencheurs de `auth.users` recréés, comptages identiques à la sauvegarde. Le retour arrière en place n'a **pas** été rejoué sur la base Test elle-même (BAR-1153, et travaux de Karim en cours dessus).

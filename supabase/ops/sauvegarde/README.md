# Sauvegarde complète d'une base Supabase et retour arrière (BAR-1171)

L'offre gratuite de Supabase ne fournit aucune sauvegarde exploitable : avant une migration à risque (multi-groupe, BAR-1167), on exporte toute la base **hors de Supabase**, on vérifie qu'elle se restaure, et on garde la commande de retour arrière prête.

| Script | Rôle | Écrit sur la base ? |
|---|---|---|
| `sauvegarde.sh <ref> <dossier>` | export `pg_dump` complet (schéma, données, droits) + comptages avant / après + empreinte du schéma + sommes SHA-256. Chiffrement à la volée (`CHIFFRER_POUR` + `CHIFFRER_EMPREINTE`), **obligatoire pour tout projet autre que Test** | non (lecture seule) |
| `restaurer-local.sh <dossier> <url>` | restaure la sauvegarde dans un PostgreSQL 17 **vide, hors de Supabase**, et prouve qu'elle est complète (mêmes comptages, même empreinte) | uniquement la base locale |
| `restaurer-en-place.sh <dossier> <ref> [--executer]` | retour arrière **en place** : remplace public, private et l'historique des migrations par la sauvegarde, en une transaction. Le plan SQL (données en clair) est généré dans un dossier temporaire supprimé à la sortie | oui avec `--executer`, **destructif** |
| `comptages.sql`, `dependances_externes.sql` | requêtes de lecture utilisées par les scripts | non |

## Prérequis

- `SUPABASE_ACCESS_TOKEN` (déjà fourni aux runs de Jerome et Karim). **Aucun mot de passe de base** : les scripts demandent à l'API de gestion un rôle de connexion temporaire (5 min, membre de `postgres`), exactement comme la CLI Supabase pour `db push`. Le mot de passe va directement dans un `.pgpass` temporaire (mode 600), jamais à l'écran ni dans un journal.
- `git`, `curl`, `python3` (`git` sert au contrôle B5 : refus d'une sortie dans un dépôt ; sans `git`, les scripts refusent de tourner).
- `pg_dump`, `pg_restore`, `psql` **version 17** (les serveurs Supabase sont en 17.x). Dans un run d'agent, sans droits root (Debian) :
  ```sh
  D=$PAPERCLIP_TASK_SCRATCH_DIR/pg && mkdir -p $D/apt/lists/partial $D/apt/cache/archives/partial && cd $D
  A="-o Dir::State::Lists=$D/apt/lists -o Dir::Cache=$D/apt/cache -o Debug::NoLocking=1"
  apt-get $A update && apt-get $A download postgresql-client-17 libpq5
  for f in *.deb; do env -u LD_LIBRARY_PATH dpkg-deb -x $f root; done
  export PGBIN=$D/root/usr/lib/postgresql/17/bin LD_LIBRARY_PATH=$D/root/usr/lib/x86_64-linux-gnu
  ```
- Pour `restaurer-local.sh` : un serveur PostgreSQL 17 jetable. Dans un run d'agent : binaires `@embedded-postgres/linux-x64@17.12.0-beta.19` (`npm pack`, puis `initdb` + `pg_ctl start` sur un socket du dossier de travail). **Arrête-le (`pg_ctl stop`) avant la fin du run.**

## Garde-fous du script (avis sécurité de Charles, BAR-1180)

Vérifiés **avant `pg_tools` et avant toute connexion** : un refus ne touche ni au réseau ni à la base.

- **B1** : sans `CHIFFRER_POUR`, seule la base Test (`fjicharmrcxzngaacgke`) s'exporte ; la prod et tout autre projet sont refusés. En mode chiffré, aucune option `pg_dump` supplémentaire n'est acceptée (un `-f fichier` écrirait l'export en clair pendant qu'`openssl` chiffrerait un flux vide).
- **B2** : `CHIFFRER_EMPREINTE` (SHA-256 du certificat, avec ou sans `:`, préfixe `sha256 Fingerprint=` accepté) est obligatoire avec `CHIFFRER_POUR`. Le script refuse un fichier qui contient une clé privée ou plus d'un certificat, compare l'empreinte et chiffre avec la copie qu'il a vérifiée. **L'empreinte attendue vient de l'utilisateur, par Tom, jamais d'un agent** : un certificat dont un agent détient la clé (celui d'une répétition, par exemple) ne doit pas pouvoir servir par erreur.
- **B5** : le dossier de sortie ne peut être ni dans un dépôt git, quel qu'il soit, ni dans l'espace de travail partagé `/paperclip/instances/*/projects` (E1). Le plan gardé par `restaurer-en-place.sh --garder-plan` suit la même règle. Le contrôle ne dépend pas que de git (E2) : une remontée en pur shell refuse tout dossier dont un parent contient une entrée `.git` ou a la forme d'un dépôt nu, et `git` absent fait refuser l'export.
- **B6** : si des lignes changent pendant l'export, le script affiche les **noms** des tables concernées, jamais leurs comptages.

## Paire de clés de l'utilisateur (B3, une fois)

Nouveau secret : il est demandé à l'utilisateur **par Tom**. L'utilisateur génère la paire **sur sa machine** ; la clé privée n'en sort jamais (ni Paperclip Secrets, ni run d'agent, ni dossier partagé de l'hôte). Seuls le certificat public et son empreinte sont transmis.

```sh
# Sur la machine de l'utilisateur, dans un dossier à lui :
openssl req -x509 -newkey rsa:4096 -sha256 -days 3650 \
  -keyout bandmanager-sauvegarde.key -out bandmanager-sauvegarde.pem \
  -subj "/CN=Band Manager - sauvegarde"
# Une phrase de passe est demandée pour protéger la clé privée : la garder avec la clé.
openssl x509 -in bandmanager-sauvegarde.pem -noout -fingerprint -sha256
# → transmettre à Tom : bandmanager-sauvegarde.pem (public) et cette empreinte.
#   Ne jamais transmettre bandmanager-sauvegarde.key.
```

## Procédure avant la migration de prod

Exception écrite à C11 (décision de Hugo sur BAR-1180) : **un seul** export, par ce script, chiffré pour le certificat épinglé de l'utilisateur, la veille ou le jour du `supabase db push --linked`, sur la décision de mise en production de Hugo. Toute autre copie de données de la prod hors de Supabase reste interdite. Après l'embarquement d'un groupe testeur, aucun nouvel export sans nouvelle décision écrite de Hugo **et** mise à jour préalable de la mention RGPD (BAR-1188).

```sh
# 1. Export (lecture seule). Dossier hors de tout dépôt git et hors de l'espace de travail partagé (refusé sinon).
CHIFFRER_POUR=bandmanager-sauvegarde.pem CHIFFRER_EMPREINTE=<empreinte fournie par l'utilisateur via Tom> \
  supabase/ops/sauvegarde/sauvegarde.sh vxjavwfqbtmaqayukaan "<dossier privé>/prod-$(date +%Y%m%d-%H%M)"
# → sauvegarde.dump.cms, comptages_avant.txt = comptages_apres.txt, empreinte.txt, SHA256SUMS
# Le script échoue si une ligne a changé pendant l'export : recommencer.

# 2. Coller dans la tâche les seules lignes de synthèse du script (B6) :
#    taille, SHA-256 de sauvegarde.dump.cms, empreinte du schéma, nombre de tables, total des lignes.
#    Jamais comptages_avant.txt, jamais les comptages des tables de vote, jamais de données.

# 3. L'utilisateur récupère le dossier, vérifie le SHA-256 (sha256sum --ignore-missing -c SHA256SUMS :
#    la ligne de sauvegarde.dump, somme du clair, ne se vérifie qu'après déchiffrement) et confirme
#    la concordance sur la tâche AVANT le db push (B5). L'agent supprime alors sa copie et le note.
```

- **B4 : aucun agent ne déchiffre l'export de la prod.** La preuve de restauration repose sur la répétition faite sur Test (ci-dessous), la concordance des SHA-256 et, s'il le souhaite, le `restaurer-local.sh` de l'utilisateur sur sa machine :
  ```sh
  openssl cms -decrypt -binary -inform DER -inkey bandmanager-sauvegarde.key \
    -in sauvegarde.dump.cms -out sauvegarde.dump
  supabase/ops/sauvegarde/restaurer-local.sh <dossier> postgresql://postgres@localhost:5432/restauration
  # → « ✓ restauration complète : N tables, comptages identiques, M objets de schéma »
  rm sauvegarde.dump   # le clair, dès la vérification faite
  ```
  `SHA256SUMS` contient aussi la somme du `sauvegarde.dump` en clair, calculée pendant l'export : `restaurer-local.sh` et `restaurer-en-place.sh` vérifient donc le fichier déchiffré, même une fois le `.cms` retiré, et refusent un `sauvegarde.dump` absent de `SHA256SUMS`.
  En incident, si un retour arrière en place exige le clair, c'est l'utilisateur qui déchiffre. Le confier à un agent demande une nouvelle décision écrite de Hugo et de Charles sur la tâche d'incident ; le clair va alors dans le dossier de travail de la tâche et est supprimé juste après, ce qui est noté dans la tâche. Un essai de restauration hors de chez l'utilisateur neutralise `integration_tokens` (G22).
- **B5 : conservation.** Le `.cms` ne va ni en pièce jointe Paperclip, ni sur GitHub, ni dans le dépôt. L'utilisateur fixe sa date de suppression (proposition : 30 jours après la validation de la migration multi-groupe).
- **B7** : Tom est prévenu au moment de l'export qu'une copie chiffrée de la prod existe chez l'utilisateur (document interne `acces-prod-vote-anonyme`, BAR-411).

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
- **Compte supprimé depuis la sauvegarde.** Comme `auth` n'est pas restauré, les lignes de `public` qui référencent un compte supprimé entre la sauvegarde et l'incident (clés étrangères vers `auth.users`, présentes sur plusieurs tables) rendent le plan invalide. La validation à blanc le signale (`violates foreign key constraint … is not present in table "users"`) **sans rien changer**, et l'exécution échouerait de même, en une transaction annulée. Le retour arrière est alors impossible tel quel. Conduite à tenir : s'arrêter et rendre compte sur la tâche d'incident. Il s'agit de données personnelles : la décision écrite revient à Hugo **et** Charles, entre deux voies :
  1. **remettre le compte** : réinsérer ses lignes `auth.users` et `auth.identities` depuis la sauvegarde, avec le même identifiant (une nouvelle inscription en créerait un autre), par l'utilisateur ou dans les conditions de B4, puis relancer la validation à blanc ;
  2. **renoncer à ses lignes** : `--garder-plan <fichier hors du dépôt>` sans `--executer`, retirer du plan les lignes de ce compte, puis `--depuis-plan <fichier>` (validation à blanc, puis `--executer`). Le plan contient toutes les données en clair (jetons `integration_tokens`, compteurs du vote anonyme) : le supprimer juste après, et le noter dans la tâche.
- Préférer, quand c'est possible, une **migration d'annulation** (BAR-1153) : la restauration en place sert quand des données ont été perdues ou abîmées.
- Après : empreinte du schéma relevée et consignée dans `CLAUDE.md` (« Migration history »). Deux écarts d'écriture, sans effet, sont connus et signalés par `~` : les parenthèses d'un `CHECK` réécrites par PostgreSQL et un droit explicite du propriétaire sur `private` qui redevient « défaut ».

## Où garder la sauvegarde

Un export de la prod contient **tout** : comptes et empreintes de mots de passe (`auth`), jetons OAuth Gmail (`integration_tokens`), coffre `vault` (chiffré), données personnelles des membres, et les votes, nominatifs et anonymes. C'est un secret au même titre qu'une clé.

- Jamais dans le dépôt, une tâche, une PR, un journal de run ni un dossier partagé en clair.
- Toute sauvegarde de la prod faite par un agent est **chiffrée** pour le certificat de l'utilisateur (le script refuse sinon) : `pg_dump` est chiffré à la volée (CMS, AES-256), l'export n'écrit aucun fichier en clair, et l'agent qui le fait ne peut pas le relire. Un export en clair laisserait lisibles les jetons OAuth Gmail et les empreintes de mots de passe.
- Cette garantie vaut pour l'**export** seulement. Une restauration repart du `sauvegarde.dump` **déchiffré**, en clair : il se supprime dès la restauration ou la vérification faite. Le plan de `restaurer-en-place.sh` (lui aussi en clair) reste dans un dossier temporaire supprimé à la sortie, sauf copie demandée par `--garder-plan`, à supprimer de même.
- **Prod : règle C11 du vote anonyme** (`CLAUDE.md`, « Anonymous votes ») : copier des données de vote de la prod hors de Supabase reste interdit aux agents, sauf l'exception unique décrite plus haut (décision de Hugo, avis de Charles sur BAR-1180). Option de repli : l'utilisateur lance lui-même le script sur sa machine (B3 et B5 s'appliquent aussi).

## Répétition sur la base Test (30/12/2026, BAR-1171)

Base Test `fjicharmrcxzngaacgke` (données synthétiques) : export chiffré de 1,6 Mo en 11 s (82 tables, 2 427 lignes hors `private`, empreinte `f91d27022d3f870ec8c9c4235c8dd6b1`, 1 139 objets), déchiffrement, restauration complète dans un PostgreSQL 17.12 vierge (comptages identiques). Puis, sur cette copie locale, simulation d'une migration ratée (table `bands`, colonnes `band_id`, 100 lignes de `activity_log` supprimées, version de migration ajoutée) et retour arrière en place : `bands` disparue, 1 143 lignes de nouveau, historique revenu à `20261225020200`, déclencheurs de `auth.users` recréés, comptages identiques à la sauvegarde. Le retour arrière en place n'a **pas** été rejoué sur la base Test elle-même (BAR-1153, et travaux de Karim en cours dessus).

Nettoyage (B8) : la paire de clés de la répétition, l'export de Test déchiffré et le dossier de données du PostgreSQL local étaient dans le dossier de travail du run, supprimé à sa fin ; contrôle du 30/12 sur tout le disque de l'hôte, rien ne subsiste. Le certificat de la répétition ne peut de toute façon plus servir pour la prod : son empreinte n'est pas celle de l'utilisateur (B2).

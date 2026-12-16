# Rappels de préparation de concert : activation de la tâche planifiée (BAR-20)

> ⚠️ Toute étape marquée **[PROD]** demande un feu vert humain explicite obtenu
> via Tom sur la tâche concernée. Ne jamais utiliser `supabase db push` vers la
> prod (historique des migrations cassé).
>
> ⚠️ `supabase/config.toml` est **partiel** : il ne versionne que `verify_jwt`.
> Toutes les sections absentes (auth, URL du site, redirections…) prennent les
> valeurs par défaut de la CLI. **Ne jamais lancer `supabase config push` vers
> la prod** avec ce fichier : la configuration Auth distante serait écrasée.

## État constaté (15 déc. 2026, lecture seule, BAR-335)

| Élément | Prod (`vxjavwfqbtmaqayukaan`) | Test (`fjicharmrcxzngaacgke`) |
| --- | --- | --- |
| `concert-preparation-reminders` | déployée (v9), `verify_jwt = true`, **aucun appelant** | non déployée |
| `push-notifications` | déployée (v2), CORS restreint (BAR-24) | non déployée |
| `concert-preparation-members` | déployée (v2), CORS restreint | non déployée |
| `pg_cron` | installée (1.6.4) : `activity-log-purge`, `decisions-cloture-auto` | installée (1.6.4) |
| `pg_net` | **non installée** | **non installée** |
| Secrets Vault `bandmanager_*` | **aucun** | aucun |
| Abonnements push | 1 (1 membre sur 5 actifs) | 0 |
| Concerts à venir | **0** (dernier : 18/07/2026) | 0 |

Les secrets des fonctions (`CRON_SECRET`, `WEB_PUSH_*`) ne sont pas lisibles
via l'outillage MCP : à vérifier dans *Edge Functions → Secrets*.

## Fonctionnement

```
pg_cron (07:00 UTC, quotidien)
  └─ pg_net POST /functions/v1/concert-preparation-reminders
       Authorization: Bearer <clé anon legacy>   ← exigé par verify_jwt = true
       x-cron-secret: <CRON_SECRET>              ← vérifié par la fonction
```

- La passerelle exige un **JWT** : utiliser la clé anon **legacy** (`eyJ…`),
  pas la clé `sb_publishable_…` (qui n'est pas un JWT et serait refusée).
- La clé anon seule ne suffit pas : la fonction refuse tout appel sans
  `x-cron-secret` valide (ou sans la clé service-role), cf.
  `isAuthorizedSchedulerCall` dans `supabase/functions/_shared/security.ts`.
- Les trois valeurs sont stockées dans **Supabase Vault** et relues à chaque
  exécution ; aucune n'apparaît dans `cron.job`.
- **Fuseau (BAR-335)** : J-14 / J-7 / J-1 se comptent en jours calendaires
  **Europe/Paris** (`_shared/preparationReminders.ts`). Un concert le 19/07
  à 00:30 (Paris) reçoit son J-1 le 18/07, même s'il est encore le 18 en UTC.
- **Anti-doublon (BAR-335)** : avant chaque envoi, la fonction « réserve » le
  rappel par une mise à jour conditionnelle (`reminder_sent_* is null`),
  atomique en base. Deux passages le même jour, même simultanés, n'envoient
  qu'une fois. Si aucun appareil du membre n'a reçu la notification, la
  réservation est libérée (nouvel essai au passage suivant, s'il tombe encore
  sur l'échéance).
- Concerts `cancelled` / `refused` : aucun rappel.
- Membres non abonnés au push : rien n'est envoyé ni marqué.
- Effet de bord à connaître : à chaque passage, la fonction crée la ligne
  `concert_preparation` (statut `not_started`) des concerts des 14 prochains
  jours qui n'en ont pas. Les rappels J-14 / J-7 / J-1 ne sont envoyés qu'une
  fois par membre (colonnes `reminder_sent_*`).

## Fichiers

- `supabase/ops/concert_preparation_reminders_cron.sql` : installe `pg_cron`
  et `pg_net`, vérifie les secrets Vault, (re)crée la tâche. Idempotent.
- `supabase/ops/concert_preparation_reminders_cron_rollback.sql` : retire la tâche.
- `supabase/tests/harness/bar20_cron.test.mjs` : test PGlite (pg_cron, pg_net
  et Vault simulés).
- `supabase/config.toml` : `verify_jwt = true` pour chaque fonction.

Ce ne sont **pas** des migrations : rien ne s'applique automatiquement.

## Étape 1 — validation sur une branche Supabase

1. Créer une branche Supabase depuis le projet Band Manager.
2. Déployer sur la branche, depuis le dépôt :
   `push-notifications` puis `concert-preparation-reminders`
   (`supabase functions deploy <nom> --project-ref <ref-branche>` : la CLI lit
   `verify_jwt` dans `supabase/config.toml`).
3. Secrets des fonctions de la branche :
   - `CRON_SECRET` : valeur aléatoire propre à la branche
     (`openssl rand -hex 32`) ;
   - `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, `WEB_PUSH_SUBJECT`
     (`mailto:` d'une vraie adresse de contact). La clé publique doit être
     **la même** que `VITE_WEB_PUSH_PUBLIC_KEY` côté front, sinon les
     abonnements existants ne seront pas utilisables.
4. Secrets Vault de la branche (éditeur SQL de la branche, valeurs saisies à
   la main, jamais copiées dans un commentaire ou une PR) :
   ```sql
   select vault.create_secret('<url du projet de branche>', 'bandmanager_project_url');
   select vault.create_secret('<clé anon legacy de la branche>', 'bandmanager_anon_jwt');
   select vault.create_secret('<même valeur que CRON_SECRET>', 'bandmanager_cron_secret');
   ```
5. Exécuter `supabase/ops/concert_preparation_reminders_cron.sql`.
   Puis vérifier que le schéma `net` n'est **pas exposé** par l'API. Les
   en-têtes des requêtes, dont `x-cron-secret`, transitent quelques secondes
   par `net.http_request_queue`.
   > Constat BAR-335 (base de test, 16/12/2026) : sur Supabase, `pg_net`
   > appartient à `supabase_admin`, qui accorde ses tables et ses fonctions à
   > **PUBLIC**. Le rôle `postgres` ne peut pas retirer ces droits : un
   > `revoke` passe sans erreur mais ne fait rien. La protection repose donc
   > sur l'API : `net` ne doit jamais figurer dans *Settings → API → Exposed
   > schemas* (ni dans l'`extra_search_path`).
   ```sh
   # attendu : 406 « Invalid schema: net » pour les deux appels
   curl -s "$URL/rest/v1/http_request_queue?select=id&limit=1" \
     -H "apikey: $ANON" -H "Authorization: Bearer $ANON" -H "Accept-Profile: net"
   curl -s -X POST "$URL/rest/v1/rpc/http_get" -H "Content-Profile: net" \
     -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
     -H "Content-Type: application/json" -d '{"url":"https://example.invalid"}'
   ```
   ```sql
   -- attendu : 0 (la file se vide dès l'envoi ; _http_response ne garde pas
   -- les en-têtes de la requête)
   select count(*) from net.http_request_queue;
   ```
6. Déclencher immédiatement une fois (sans attendre 07:00 UTC). **Sur la
   branche uniquement** : cette commande envoie un vrai rappel.
   ```sql
   select command from cron.job where jobname = 'concert-preparation-reminders';
   -- exécuter la commande obtenue, puis :
   select status_code, content from net._http_response order by created desc limit 1;
   ```
   Attendu : `200`. Un `401` signale un `x-cron-secret` ou un JWT incorrect ;
   un `500 Missing web push env` signale des `WEB_PUSH_*` manquantes.
7. Scénario de bout en bout : un membre abonné au web push, un concert à
   J-7, préparation non terminée → notification reçue, colonne
   `reminder_sent_7_days_at` remplie ; un second déclenchement ne renvoie rien.
   Vérifier aussi qu'un appel avec la seule clé anon (sans `x-cron-secret`)
   reçoit `401`.

## Étape 2 — activation en prod **[PROD]**

Préalables : PR #110 relue (Victor → Rached → Charles) et fusionnée dans
`dev`, puis feu vert humain explicite (Hugo, via Tom) sur BAR-335. Chaque
étape ci-dessous est une écriture en prod.

1. **Déployer `concert-preparation-reminders`** depuis `dev` après la fusion :
   `supabase functions deploy concert-preparation-reminders --project-ref vxjavwfqbtmaqayukaan`.
   La v9 en prod calcule les échéances en UTC et n'a pas l'anti-doublon
   atomique : ne **jamais** planifier la tâche avant ce déploiement.
   `push-notifications` et `concert-preparation-members` sont déjà déployées
   avec un CORS restreint (constat du 15/12) : rien à faire.
2. **Secrets des fonctions** (tableau de bord, saisis par un humain) :
   `CRON_SECRET` = nouvelle valeur (`openssl rand -hex 32`), différente du
   test. `WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY` / `WEB_PUSH_SUBJECT`
   déjà présents en prod : la clé publique doit être celle de
   `VITE_WEB_PUSH_PUBLIC_KEY` (Production) sur Vercel, sinon le service push
   refuse l'envoi (403).
3. **Secrets Vault** (éditeur SQL de la prod, saisis par un humain) :
   ```sql
   select vault.create_secret('https://vxjavwfqbtmaqayukaan.supabase.co', 'bandmanager_project_url');
   select vault.create_secret('<clé anon legacy de la prod, eyJ…>', 'bandmanager_anon_jwt');
   select vault.create_secret('<même valeur que CRON_SECRET>', 'bandmanager_cron_secret');
   ```
4. **Exécuter `supabase/ops/concert_preparation_reminders_cron.sql`** (installe
   `pg_net`, vérifie les 3 secrets, planifie à 07:00 UTC). Puis le contrôle
   de l'étape 1.5 avec l'URL et la clé anon de prod.
5. **Contrôle immédiat sans envoi** : la prod n'a aucun concert à venir
   (15/12). Un déclenchement manuel (étape 1.6) ne peut donc rien envoyer,
   et il valide les secrets : attendu `200` avec `concerts: 0`. S'il y a un
   concert dans les 14 jours, **ne pas** déclencher : attendre 07:00 UTC.
6. **Le lendemain** : `cron.job_run_details` (statut `succeeded`),
   `net._http_response` (200), journaux de la fonction,
   `push_subscriptions.last_failure_reason` vide.
7. Le clic sur une notification avec l'app ouverte n'ouvre la checklist
   qu'avec le service worker de la PR #110 : il faut donc une mise en prod
   du front (`dev` → `main`). Sans elle, les rappels partent quand même, mais
   le clic ramène seulement l'app au premier plan.

## Retour arrière (testé sur la base de test le 16/12/2026)

- **Arrêt de la tâche** : exécuter
  `supabase/ops/concert_preparation_reminders_cron_rollback.sql`. Testé : la
  tâche disparaît, `activity-log-purge` et `decisions-cloture-auto` restent
  intactes, une deuxième exécution ne fait rien (sans erreur), et le script
  d'activation la recrée à l'identique.
- **Coupure immédiate sans toucher à la base** : changer `CRON_SECRET` côté
  fonction. Testé : un appel avec un mauvais secret reçoit `401`.
- **Retour au code précédent de la fonction** : redéployer depuis le commit
  antérieur. À éviter tant que la tâche est planifiée (calcul UTC, sans
  anti-doublon atomique) : arrêter la tâche d'abord.
- `pg_net` et les secrets Vault peuvent rester en place. Les retirer
  (`drop extension pg_net;`, `delete from vault.secrets where name like
  'bandmanager_%';`) seulement si aucune autre tâche ne s'en sert.

# Journal d'activité : purge planifiée à 12 mois (BAR-88)

> ⚠️ Toute étape marquée **[PROD]** demande un feu vert humain explicite obtenu
> via Tom sur la tâche concernée.

## Décision

- Rétention : **12 mois**, fixée par Charles lors de la relecture sécurité de
  BAR-84 (BAR-86).
- Fonction existante : `public.purge_activity_log(p_older_than interval default '12 months')`
  (migration `20261207171500_activity_log.sql`). `SECURITY DEFINER`, propriétaire
  `postgres`. Exécution retirée à `public`, `anon` et `authenticated`, accordée
  à `service_role` seulement. Elle refuse toute durée inférieure à 1 mois.

## Mécanisme retenu : `pg_cron` en SQL pur

```
pg_cron (03:15 UTC, quotidien, rôle postgres)
  └─ select public.purge_activity_log(interval '12 months')
```

Pourquoi pas une tâche HTTP protégée par un secret partagé, comme pour BAR-20 :

- la purge est une simple requête SQL. Une fonction edge, `pg_net`, Vault et un
  `CRON_SECRET` ajouteraient une surface d'attaque et des secrets à gérer sans
  rien apporter ;
- la tâche tourne **dans** la base, sous le rôle `postgres` qui l'a créée.
  Aucun point d'entrée n'est exposé : `anon` et `authenticated` ne peuvent
  toujours pas appeler la fonction ;
- la durée est passée explicitement (`12 months`) : changer la valeur par
  défaut de la fonction ne modifie pas la rétention sans que ce script soit
  relancé ;
- la suppression s'appuie sur l'index `activity_log_occurred_idx`. À 03:15 UTC
  (04:15 ou 05:15 à Paris), le journal ne reçoit quasiment aucune écriture.

## Fichiers

- `supabase/ops/activity_log_purge_cron.sql` : installe `pg_cron`, vérifie que
  la fonction existe, puis (re)crée la tâche `activity-log-purge`. Idempotent.
- `supabase/ops/activity_log_purge_cron_rollback.sql` : retire la tâche. Ne
  désinstalle pas `pg_cron`, sans effet si l'extension est absente.
- `src/test/rls/bar88.test.ts` : test PGlite avec la vraie migration BAR-51 et
  `pg_cron` simulé. Il vérifie qu'une entrée de plus de 12 mois est supprimée,
  qu'une entrée récente est conservée, que le script est idempotent, que la
  commande est refusée à `anon` / `authenticated` et que le rollback fonctionne.

Ce ne sont **pas** des migrations : rien ne s'applique automatiquement.

## Étape 1 : base de test (`fjicharmrcxzngaacgke`) — faite le 09/12/2026

1. Exécuter `supabase/ops/activity_log_purge_cron.sql`.
2. Contrôle : `select jobname, schedule, command, username, active from cron.job;`
   → `activity-log-purge | 15 3 * * * | select public.purge_activity_log(interval '12 months') | postgres | true`.
3. Essai de bout en bout par `pg_cron` lui-même : une entrée datée de 12 mois
   et 1 jour plus une entrée datée d'1 mois, puis une tâche temporaire
   `bar88-test-purge` (`* * * * *`, même commande), puis :
   `cron.job_run_details` (statut `succeeded`, `1 row`), lecture du journal et
   retrait de la tâche temporaire.

## Étape 2 : prod **[PROD]** — faite le 09/12/2026 (feu vert humain sur BAR-88)

Résultat : `pg_cron` 1.6.4 installé, fonction présente, `0` ligne à purger,
tâche `activity-log-purge` (jobid 1) active sous `postgres`. `anon`,
`authenticated` et `service_role` n'ont pas accès au schéma `cron` ; seul
`service_role` peut exécuter la fonction. Advisors : rien de nouveau.
Reste le contrôle 2.4 après la première exécution (10/12/2026, 03:15 UTC).

Seulement après relecture de la PR et feu vert humain via Tom :

1. Vérifier que `pg_cron` peut être installé (*Database → Extensions*) et que
   la fonction existe :
   `select to_regprocedure('public.purge_activity_log(interval)');`
2. Mesurer ce que la première exécution supprimera (lecture seule) :
   `select count(*) from public.activity_log where occurred_at < now() - interval '12 months';`
   Le journal est en prod depuis le 09/12/2026 : on attend `0` jusqu'en
   décembre 2027.
3. Exécuter `supabase/ops/activity_log_purge_cron.sql`, puis refaire le
   contrôle de l'étape 1.2.
4. Contrôler le lendemain :
   ```sql
   select status, return_message, start_time
   from cron.job_run_details
   where jobid = (select jobid from cron.job where jobname = 'activity-log-purge')
   order by start_time desc limit 5;
   ```

À noter : `cron.job_run_details` grossit aussi. Si d'autres tâches s'ajoutent,
prévoir sa propre purge (hors périmètre ici : une ligne par jour).

## Retour arrière

Exécuter `supabase/ops/activity_log_purge_cron_rollback.sql`. Les lignes déjà
purgées ne sont pas récupérables (comportement voulu : c'est la rétention).

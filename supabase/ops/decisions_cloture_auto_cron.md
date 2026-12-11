# Clôture automatique des décisions (BAR-140)

Tâche `pg_cron` **`decisions-cloture-auto`**, toutes les minutes :
`select public.decisions_close_due()`.

- Clôt les décisions ouvertes dont l'échéance est passée (`close_reason = 'auto_deadline'`,
  `closed_at` = l'échéance), puis celles où tous les membres actifs ont voté sur la
  dernière version (`close_reason = 'auto_all_voted'`), si `auto_close_when_all_voted`.
- Idempotente : un résultat déjà figé n'est jamais recalculé.
- La clôture « tout le monde a voté » a aussi lieu immédiatement au dernier vote
  (trigger `decision_votes_cloture_auto`) ; le refus de vote après échéance
  (trigger `decision_votes_ouverts`) refuse le vote **dès l'échéance** (`now() >= deadline`), sans attendre le passage suivant.
- Pas d'appel HTTP ni de secret : la fonction est SQL, `security definer`, et son
  droit `EXECUTE` est retiré à `anon` et `authenticated`.

## Activation

1. Migration `20261211120000_decisions_moteur_vote` appliquée.
2. `supabase/ops/decisions_cloture_auto_cron.sql` exécuté (base de test, puis prod
   après feu vert humain via Tom).
3. Contrôle :
   ```sql
   select jobname, schedule, command, active from cron.job where jobname = 'decisions-cloture-auto';
   select status, return_message, start_time from cron.job_run_details
    where jobid = (select jobid from cron.job where jobname = 'decisions-cloture-auto')
    order by start_time desc limit 5;
   ```

## Retour arrière

`supabase/ops/decisions_cloture_auto_cron_rollback.sql` (avant le retour arrière de
la migration).

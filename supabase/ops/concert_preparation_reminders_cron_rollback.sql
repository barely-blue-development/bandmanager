-- BAR-20 : retrait de la tâche planifiée des rappels (retour arrière).
-- Ne supprime ni les extensions ni les secrets Vault (à faire à la main si
-- besoin, après vérification qu'aucune autre tâche ne les utilise).
-- Sans effet si pg_cron n'est pas installé (SQL dynamique : cron.job n'est
-- résolu que s'il existe).
do $$
declare
  found boolean;
begin
  if to_regclass('cron.job') is null then
    return;
  end if;
  execute 'select exists (select 1 from cron.job where jobname = $1)'
    into found using 'concert-preparation-reminders';
  if found then
    execute 'select cron.unschedule($1)' using 'concert-preparation-reminders';
  end if;
end
$$;

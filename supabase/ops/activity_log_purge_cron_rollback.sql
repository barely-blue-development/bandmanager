-- BAR-88 : retrait de la tâche planifiée de purge du journal (retour arrière).
-- Ne désinstalle pas pg_cron (d'autres tâches peuvent l'utiliser) et ne
-- restaure évidemment pas les lignes déjà purgées.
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
    into found using 'activity-log-purge';
  if found then
    execute 'select cron.unschedule($1)' using 'activity-log-purge';
  end if;
end
$$;

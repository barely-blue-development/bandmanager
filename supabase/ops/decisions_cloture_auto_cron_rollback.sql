-- BAR-140 : retrait de la tâche planifiée de clôture automatique des décisions.
-- Sans effet (et sans erreur) si pg_cron ou la tâche n'existent pas.
do $$
begin
  if to_regclass('cron.job') is not null
     and exists (select 1 from cron.job where jobname = 'decisions-cloture-auto') then
    perform cron.unschedule('decisions-cloture-auto');
  end if;
end;
$$;

-- BAR-88 : purge planifiée du journal d'activité (rétention 12 mois, BAR-86).
--
-- ⚠️ Script d'exploitation, PAS une migration : il n'est appliqué par aucun
-- `supabase db push`. On l'exécute à la main (éditeur SQL ou MCP) :
--   1. d'abord sur la base de test ;
--   2. ensuite en prod, uniquement après feu vert humain via Tom.
-- Procédure complète : supabase/ops/activity_log_purge_cron.md
--
-- Mécanisme : pg_cron exécute directement public.purge_activity_log() dans
-- la base. Ni appel HTTP, ni fonction edge, ni pg_net, ni secret : la tâche
-- tourne sous le rôle qui l'a créée (postgres, propriétaire de la fonction).
--
-- Idempotent : peut être relancé (la tâche existante est remplacée).

create extension if not exists pg_cron;

do $$
begin
  if to_regprocedure('public.purge_activity_log(interval)') is null then
    raise exception 'BAR-88 : public.purge_activity_log(interval) absente (migration 20261207171500 non appliquée) : rien n''a été planifié';
  end if;

  -- Remplace une éventuelle version précédente de la tâche.
  if exists (select 1 from cron.job where jobname = 'activity-log-purge') then
    perform cron.unschedule('activity-log-purge');
  end if;

  -- Tous les jours à 03:15 UTC (heure creuse). Rétention explicite de 12 mois
  -- (décision de Charles, BAR-86) : on ne dépend pas de la valeur par défaut
  -- de la fonction. La suppression s'appuie sur activity_log_occurred_idx.
  perform cron.schedule(
    'activity-log-purge',
    '15 3 * * *',
    $job$select public.purge_activity_log(interval '12 months')$job$
  );
end
$$;

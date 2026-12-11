-- BAR-140 : tâche planifiée de clôture automatique des décisions.
--
-- ⚠️ Script d'exploitation, PAS une migration : aucun `supabase db push` ne
-- l'applique. On l'exécute à la main (éditeur SQL ou MCP execute_sql), APRÈS
-- la migration 20261211120000_decisions_moteur_vote :
--   1. sur la base de test (fjicharmrcxzngaacgke) ;
--   2. en prod, uniquement après feu vert humain via Tom.
-- Procédure : supabase/ops/decisions_cloture_auto_cron.md
--
-- Aucun secret, aucun appel HTTP : pg_cron exécute directement la fonction SQL
-- public.decisions_close_due() (security definer, EXECUTE retiré à anon et
-- authenticated : seul le propriétaire, donc pg_cron, peut l'appeler).
--
-- Idempotent : peut être relancé (la tâche existante est remplacée).

create extension if not exists pg_cron;

do $$
begin
  if to_regprocedure('public.decisions_close_due()') is null then
    raise exception 'BAR-140 : public.decisions_close_due() absente, appliquer d''abord la migration 20261211120000 (rien n''a été planifié)';
  end if;

  if exists (select 1 from cron.job where jobname = 'decisions-cloture-auto') then
    perform cron.unschedule('decisions-cloture-auto');
  end if;

  -- Toutes les minutes : délai maximal entre l'échéance et la clôture. Le vote,
  -- lui, est refusé dès l'échéance par la base, sans attendre ce passage.
  -- (La clôture « tout le monde a voté » est immédiate, au dernier vote ;
  -- la tâche la rattrape seulement si un membre est désactivé entre-temps.)
  perform cron.schedule(
    'decisions-cloture-auto',
    '* * * * *',
    'select public.decisions_close_due()'
  );
end;
$$;

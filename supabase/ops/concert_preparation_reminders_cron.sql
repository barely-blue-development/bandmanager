-- BAR-20 : tâche planifiée des rappels de préparation de concert.
--
-- ⚠️ Script d'exploitation, PAS une migration : il n'est appliqué par aucun
-- `supabase db push`. On l'exécute à la main (éditeur SQL ou MCP) :
--   1. d'abord sur une branche Supabase, pour valider le web push ;
--   2. ensuite en prod, uniquement après feu vert humain via Tom.
-- Procédure complète : supabase/ops/concert_preparation_reminders_cron.md
--
-- Aucun secret ici : l'URL du projet, la clé anon (JWT) et le secret partagé
-- sont lus dans Supabase Vault au moment de chaque exécution. Le script
-- échoue (et ne planifie rien) si l'un d'eux manque dans Vault.
--
-- Idempotent : peut être relancé (la tâche existante est remplacée).

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
declare
  missing text[];
begin
  select array_agg(required.name order by required.name)
    into missing
    from (values
      ('bandmanager_project_url'),
      ('bandmanager_anon_jwt'),
      ('bandmanager_cron_secret')
    ) as required(name)
   where not exists (
     select 1
       from vault.decrypted_secrets s
      where s.name = required.name
        and coalesce(btrim(s.decrypted_secret), '') <> ''
   );

  if missing is not null then
    raise exception 'BAR-20 : secrets Vault manquants : % (rien n''a été planifié)', array_to_string(missing, ', ');
  end if;

  -- Remplace une éventuelle version précédente de la tâche.
  if exists (select 1 from cron.job where jobname = 'concert-preparation-reminders') then
    perform cron.unschedule('concert-preparation-reminders');
  end if;

  -- Tous les jours à 07:00 UTC (08:00 heure d'hiver / 09:00 heure d'été à
  -- Paris). La fonction calcule J-14 / J-7 / J-1 en jours calendaires de Paris
  -- (BAR-335) et réserve chaque rappel en base avant l'envoi (colonnes
  -- reminder_sent_*) : un second passage le même jour n'envoie rien.
  perform cron.schedule(
    'concert-preparation-reminders',
    '0 7 * * *',
    $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'bandmanager_project_url')
             || '/functions/v1/concert-preparation-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        -- JWT exigé par la passerelle (verify_jwt = true, cf. supabase/config.toml)
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'bandmanager_anon_jwt'),
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'bandmanager_anon_jwt'),
        -- Secret partagé vérifié par la fonction (CRON_SECRET)
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'bandmanager_cron_secret')
      ),
      body := jsonb_build_object('source', 'pg_cron'),
      timeout_milliseconds := 60000
    ) as request_id;
    $job$
  );
end
$$;

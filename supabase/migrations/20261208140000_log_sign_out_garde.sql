-- BAR-68 (BAR-66 / BAR-67, point n° 3 de Charles) : garde sur log_sign_out().
--
-- Avant : seule condition, auth.uid() non nul. N'importe quel compte Google
-- (session OAuth obtenue avant le refus d'accès, cf. AccessDeniedPage) pouvait
-- appeler la RPC en boucle : écriture illimitée dans activity_log, donc risque
-- d'atteindre le quota disque et de passer la base en lecture seule.
--
-- Après :
-- 1. Pas de session          -> exception 42501 (inchangé).
-- 2. Appelant non lié à un membre (app_user_identities -> app_users)
--                            -> return silencieux, ni insertion ni exception,
--                               pour ne jamais bloquer la déconnexion côté client.
-- 3. Un 'logout' du même actor_uid existe déjà dans les 10 dernières secondes
--                            -> return silencieux (dédoublonnage). La recherche
--                               utilise activity_log_actor_occurred_idx
--                               (actor_uid, occurred_at desc).
--    Un verrou consultatif propre à l'appelant (le temps de la transaction)
--    sérialise les appels concurrents du même compte : sans lui, deux appels
--    simultanés pourraient chacun ne rien voir et insérer tous les deux.
--
-- Arbitrage en attente (Hugo) : exiger un membre ACTIF ou tout membre lié.
-- Cette version accepte tout membre lié ; le filtre is_active s'ajoutera par
-- une migration distincte si la décision est « actif uniquement ».
--
-- Ne modifie pas 20261207171500_activity_log.sql.
-- Retour arrière : supabase/rollback/20261208140000_log_sign_out_garde_rollback.sql

begin;

create or replace function public.log_sign_out()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;

  -- Non-membre : rien à journaliser, et surtout pas d'erreur.
  if not exists (
    select 1
    from public.app_user_identities i
    join public.app_users u on u.email = i.email
    where i.auth_uid = v_uid
  ) then
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('log_sign_out:' || v_uid::text, 0)
  );

  if exists (
    select 1
    from public.activity_log l
    where l.actor_uid = v_uid
      and l.occurred_at > pg_catalog.now() - interval '10 seconds'
      and l.event_type = 'logout'
  ) then
    return;
  end if;

  insert into public.activity_log (event_type, module, actor_uid)
  values ('logout', 'auth', v_uid);
end;
$$;

revoke all on function public.log_sign_out() from public, anon;
grant execute on function public.log_sign_out() to authenticated;

commit;

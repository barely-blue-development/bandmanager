-- BAR-916 (audit BAR-5, durcissement RLS) : push_subscriptions en lecture seule
-- pour les membres ; seules les fonctions edge (client service-role) écrivent.
--
-- Écrivains de la table, relevés le 25/12/2026 sur dev et sur la branche de la
-- PR #142 (BAR-843) :
--   * push-notifications (abonnement, désabonnement, statut), après contrôle du
--     JWT de l'appelant (requireMember, _shared/auth.ts), toujours filtré sur
--     l'e-mail de l'appelant ;
--   * concert-notifications et concert-preparation-reminders (envoi, suivi des
--     échecs, suppression des endpoints expirés) ;
--   * le déclencheur app_users_purge_push_subscriptions (BAR-847, security
--     definer) et la cascade de push_subscriptions_app_user_email_fkey.
--   Aucun de ces chemins n'utilise les droits de anon ou authenticated. Le front
--   ne lit ni n'écrit la table directement : il appelle push-notifications
--   (supabase.functions.invoke).
--
-- Cette migration :
--   1. retire tous les droits de table à anon et à authenticated (INSERT,
--      UPDATE, DELETE, mais aussi TRUNCATE, REFERENCES, TRIGGER, que la RLS ne
--      couvre pas), puis rend SELECT seul à authenticated ;
--   2. supprime « Users can manage own push_subscriptions » (FOR ALL) ;
--   3. remplace « Users can read own push_subscriptions » : un membre actif lit
--      ses propres lignes, sans passe-droit administrateur (aucun code ne lit
--      les abonnements d'un autre membre avec un client authenticated).
--
-- service_role garde ses droits (fonctions edge). Les politiques étant réservées
-- à authenticated, anon n'avait déjà accès à aucune ligne.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261225010000_push_subscriptions_lecture_seule_rollback.sql

begin;

revoke all on table public.push_subscriptions from anon, authenticated;
grant select on table public.push_subscriptions to authenticated;

drop policy if exists "Users can manage own push_subscriptions" on public.push_subscriptions;
drop policy if exists "Users can read own push_subscriptions" on public.push_subscriptions;

create policy "Users can read own push_subscriptions"
  on public.push_subscriptions
  as permissive
  for select
  to authenticated
  using (
    (select public.is_active_user())
    and app_user_email = (select public.get_user_email())
  );

commit;

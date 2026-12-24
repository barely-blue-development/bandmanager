-- BAR-847 (audit BAR-5, sécurité, suite de BAR-48 ; constat BAR-846) : un
-- membre désactivé ne garde aucun abonnement Web Push.
--
-- Constat : désactiver un membre (app_users.is_active → false) laissait ses
--   lignes push_subscriptions en place. Seule la suppression du membre les
--   effaçait (push_subscriptions_app_user_email_fkey … ON DELETE CASCADE). Le
--   membre désactivé ne peut pas non plus les supprimer lui-même : la fonction
--   push-notifications exige un membre actif, et la politique « Users can manage
--   own push_subscriptions » exige is_active_user(). concert-notifications
--   envoyait donc la salle et la date de chaque nouveau concert à d'anciens
--   membres.
--
-- Correctif principal (hors migration) : concert-notifications ne lit que les
--   abonnements de membres actifs (jointure interne sur app_users).
--
-- Cette migration (défense en profondeur) :
--   * ajoute le déclencheur app_users_purge_push_subscriptions : quand
--     is_active d'un membre change et que la nouvelle valeur n'est pas « vrai »
--     (true → false, ou → null, que is_active_user() traite aussi comme
--     inactif), toutes ses lignes push_subscriptions sont supprimées. Un futur
--     expéditeur qui oublierait le filtre ne trouve donc rien à envoyer, et les
--     endpoints (données personnelles) qui ne servent plus disparaissent ;
--   * purge une fois les abonnements des membres déjà désactivés.
--
-- Réactivation : rien n'est recréé. Le membre se réabonne depuis l'app
--   (Paramètres > Notifications), qui affiche « désactivées » tant que la base
--   n'a aucune ligne pour lui.
--
-- Fonction security definer (search_path vide, row_security off, noms
--   qualifiés) : la suppression ne dépend pas des politiques RLS de
--   push_subscriptions, qui ne changent pas. Une fonction de déclencheur ne peut
--   pas être appelée en dehors d'un déclencheur ; le droit EXECUTE est retiré à
--   public, anon et authenticated par hygiène (il n'est pas vérifié quand le
--   déclencheur se déclenche).
--
-- On supprime par old.email : ce sont les lignes qui désignaient le membre
--   avant la mise à jour. La clé étrangère (sans ON UPDATE) interdit de toute
--   façon de changer l'e-mail d'un membre qui a des abonnements.
--
-- Comptes en prod relevés le 24/12/2026 (lecture seule, BAR-847) : 0
--   abonnement de membre inactif, la purge initiale ne supprime rien à cette
--   date. À relever de nouveau avant le db push.
--
-- Ne modifie aucune migration existante ni les politiques RLS.
-- Retour arrière : supabase/rollback/20261224120000_purge_push_subscriptions_on_deactivation_rollback.sql
-- (les lignes purgées ne sont pas restaurées : les membres se réabonnent).

begin;

create or replace function public.purge_push_subscriptions_on_deactivation()
  returns trigger
  language plpgsql
  security definer
  set search_path to ''
  set row_security to 'off'
as $function$
begin
  delete from public.push_subscriptions
   where app_user_email = old.email;
  return null;
end;
$function$;

revoke execute on function public.purge_push_subscriptions_on_deactivation() from public, anon, authenticated;

drop trigger if exists app_users_purge_push_subscriptions on public.app_users;
create trigger app_users_purge_push_subscriptions
  after update of is_active on public.app_users
  for each row
  when (old.is_active is distinct from new.is_active and new.is_active is not true)
  execute function public.purge_push_subscriptions_on_deactivation();

-- Purge initiale : abonnements des membres déjà désactivés (is_active false ou null).
delete from public.push_subscriptions ps
 using public.app_users u
 where u.email = ps.app_user_email
   and u.is_active is not true;

commit;

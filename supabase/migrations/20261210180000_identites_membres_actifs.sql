-- BAR-109 (Décisions, lot 1 / BAR-108) : un membre actif peut lire la
-- correspondance auth_uid → e-mail des autres membres actifs.
--
-- Besoin : decision_votes.user_id est un uid auth. Pour afficher « x/y ont voté »
--   et « En attente : Paul, Léa », le front relie uid → e-mail → app_users.name
--   (listAppUsersWithAuthUid, src/lib/app-users.ts). Jusqu'ici, la seule
--   politique SELECT (app_user_identities_select_own) limitait un non-admin à sa
--   propre ligne.
--
-- Après :
--   * une seule politique SELECT (app_user_identities_select), qui remplace
--     app_user_identities_select_own (une seule politique permissive pour éviter
--     l'avertissement multiple_permissive_policies) :
--       - sa propre ligne, comme avant (y compris pour un compte non membre ou
--         désactivé, BAR-73) ;
--       - si l'appelant est membre actif : les lignes dont l'e-mail correspond à
--         un membre actif de app_users. Les identités de membres désactivés et
--         celles de comptes sans membre restent invisibles.
--   * droits de table inchangés. Masquer last_login_at par droits de colonne a
--     été écarté : l'upsert de connexion (AuthContext, ON CONFLICT (auth_uid) DO
--     UPDATE SET last_login_at = …) exige le droit SELECT sur cette colonne et
--     échouerait. last_login_at des membres actifs devient donc lisible par les
--     membres actifs : exposition acceptée en revue sécurité (Charles, PR #57),
--     les membres actifs voyant déjà e-mail, nom et rôle des autres.
--   * aucune politique d'écriture ne change : chacun n'insère / ne modifie que sa
--     propre ligne, et le déclencheur app_user_identities_enforce_auth_email
--     impose toujours l'e-mail du compte auth.
--
-- Exposition : les e-mails et noms des membres actifs étaient déjà lisibles par
--   tout membre actif via app_users (« Users can view all active users ») ; seul
--   l'uid auth est nouveau pour eux.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261210180000_identites_membres_actifs_rollback.sql

begin;

drop policy if exists app_user_identities_select_own on public.app_user_identities;
drop policy if exists app_user_identities_select on public.app_user_identities;

-- Fonction security definer (row_security off), comme is_active_user() : une
-- sous-requête directe sur app_users bouclerait, ses politiques relisant
-- app_user_identities (infinite recursion). Ne répond « vrai » que si l'appelant
-- est lui-même membre actif : un compte non membre ne peut pas s'en servir pour
-- sonder la liste des membres.
create or replace function public.identite_visible_par_membre(p_email text)
  returns boolean
  language sql
  stable
  security definer
  set search_path to 'public'
  set row_security to 'off'
as $function$
  select public.is_active_user()
    and exists (
      select 1
      from public.app_users u
      where u.email = p_email
        and u.is_active = true
    );
$function$;

revoke execute on function public.identite_visible_par_membre(text) from public, anon;
grant execute on function public.identite_visible_par_membre(text) to authenticated;

create policy app_user_identities_select on public.app_user_identities
  as permissive for select to authenticated
  using (
    auth_uid = (select auth.uid())
    or public.identite_visible_par_membre(email)
  );

commit;

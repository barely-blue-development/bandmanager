-- BAR-894 (suite de BAR-842, Paramètres > Profil ; exigence BAR-834 « départ
-- d'un membre ») : droits sur la fiche d'un membre désactivé.
--
-- Un membre désactivé garde sa fiche (son nom reste dans l'historique : votes,
-- matériel, encaissements…), mais elle est figée et ne garde que ce qui sert à
-- l'historique.
--
-- 1. Fiche figée : la politique « Users can update their own profile » exige
--    désormais aussi is_active_user(), dans USING et dans WITH CHECK. Un membre
--    actif modifie toujours sa propre fiche (nom, téléphone, instruments) ; un
--    membre désactivé n'en modifie plus aucune (0 ligne). Les administrateurs
--    actifs gardent leurs politiques (« Admins can manage all users »,
--    « Admins can update users ») et modifient toutes les fiches. Appels
--    enveloppés dans (select …) : évalués une fois par requête (initplan).
--
-- 2. Téléphone effacé à la désactivation : déclencheur BEFORE UPDATE OF
--    is_active app_users_clear_phone_on_deactivation. Même condition que
--    app_users_purge_push_subscriptions (BAR-847, 20261224120000) : is_active
--    change et la nouvelle valeur n'est pas « vrai » (true → false, ou → null,
--    que is_active_user() traite aussi comme inactif). new.phone passe à NULL,
--    y compris si la même requête envoie un numéro. Le nom, les instruments, la
--    couleur, le rôle et l'e-mail ne changent pas.
--    Réactivation : rien n'est recréé, le membre saisit de nouveau son numéro
--    s'il le souhaite.
--    Ordre des déclencheurs BEFORE (alphabétique) : celui-ci passe avant
--    app_users_protect_sensitive_columns (qui refuse toujours à un non-admin de
--    changer is_active : la requête entière échoue alors) et avant
--    zz_activity_log_capture_mod, qui voit donc la valeur finale (phone figure
--    dans changed_fields ; le journal ne garde que les noms des colonnes, jamais
--    leurs valeurs).
--    Fonction security invoker (elle ne lit ni n'écrit aucune table, elle ne
--    modifie que new), search_path vide ; EXECUTE retiré à public, anon et
--    authenticated par hygiène (il n'est pas vérifié quand le déclencheur se
--    déclenche).
--
-- 3. Une fois : téléphone effacé sur les fiches déjà désactivées (is_active
--    false ou null). Relevé du 24/12/2026 (lecture seule) : 0 fiche concernée,
--    ni sur la base de test (22 fiches, 3 inactives) ni en prod (5 fiches,
--    aucune inactive). À relever de nouveau avant le db push.
--
-- Ne modifie aucune migration existante, aucune colonne ni aucune autre
-- politique.
-- Retour arrière : supabase/rollback/20261224203000_fiche_membre_desactive_rollback.sql
-- (les numéros effacés ne sont pas restaurés).

begin;

-- 1. Fiche figée pour un membre désactivé -----------------------------------

alter policy "Users can update their own profile" on public.app_users
  using (
    email = (select public.get_user_email())
    and (select public.is_active_user())
  )
  with check (
    email = (select public.get_user_email())
    and (select public.is_active_user())
  );

-- 2. Téléphone effacé à la désactivation ------------------------------------

create or replace function public.clear_phone_on_deactivation()
  returns trigger
  language plpgsql
  set search_path to ''
as $function$
begin
  new.phone := null;
  return new;
end;
$function$;

revoke execute on function public.clear_phone_on_deactivation() from public, anon, authenticated;

drop trigger if exists app_users_clear_phone_on_deactivation on public.app_users;
create trigger app_users_clear_phone_on_deactivation
  before update of is_active on public.app_users
  for each row
  when (old.is_active is distinct from new.is_active and new.is_active is not true)
  execute function public.clear_phone_on_deactivation();

-- 3. Fiches déjà désactivées ------------------------------------------------

update public.app_users
   set phone = null
 where is_active is not true
   and phone is not null;

commit;

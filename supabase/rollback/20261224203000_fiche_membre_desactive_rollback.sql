-- Retour arrière de 20261224203000_fiche_membre_desactive (BAR-894).
--
-- Remet app_users dans l'état d'avant :
--   * politique « Users can update their own profile » : expressions de la
--     baseline 20261204190919 (e-mail seul) ;
--   * déclencheur app_users_clear_phone_on_deactivation et sa fonction
--     supprimés : la désactivation ne touche plus au téléphone.
-- Les numéros effacés (à la migration ou par le déclencheur) ne sont pas
-- restaurés.
--
-- Après exécution, supprimer la ligne d'historique correspondante :
--   delete from supabase_migrations.schema_migrations where version = '20261224203000';

begin;

alter policy "Users can update their own profile" on public.app_users
  using ((email = ( SELECT get_user_email() AS get_user_email)))
  with check ((email = ( SELECT get_user_email() AS get_user_email)));

drop trigger if exists app_users_clear_phone_on_deactivation on public.app_users;
drop function if exists public.clear_phone_on_deactivation();

commit;

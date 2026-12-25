-- Retour arrière de 20261225030000_fiche_inactive_sans_telephone (BAR-921).
--
-- Remet app_users dans l'état de 20261224203000 (BAR-894) :
--   * contrainte app_users_phone_inactive_check supprimée ;
--   * déclencheur app_users_clear_phone_on_deactivation redéfini comme dans
--     BAR-894 : BEFORE UPDATE OF is_active, à la désactivation seulement. Son
--     commentaire (BAR-921) disparaît avec lui (drop trigger) : BAR-894 n'en
--     posait pas. La fonction public.clear_phone_on_deactivation() n'a pas
--     changé et reste.
-- Les numéros effacés (à la migration ou par le déclencheur) ne sont pas
-- restaurés.
--
-- À exécuter AVANT les retours arrière de 20261224203000 et de 20261224180000
-- si ceux-ci doivent suivre (ordre inverse des migrations).
--
-- Après exécution, supprimer la ligne d'historique correspondante :
--   delete from supabase_migrations.schema_migrations where version = '20261225030000';

begin;

alter table public.app_users
  drop constraint if exists app_users_phone_inactive_check;

drop trigger if exists app_users_clear_phone_on_deactivation on public.app_users;
create trigger app_users_clear_phone_on_deactivation
  before update of is_active on public.app_users
  for each row
  when (old.is_active is distinct from new.is_active and new.is_active is not true)
  execute function public.clear_phone_on_deactivation();

commit;

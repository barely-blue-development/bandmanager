-- Retour arrière de 20261230220000_fiche_inactive_sans_telephone (BAR-921).
--
-- Remet app_users dans l'état d'avant cette migration (déclencheur de
-- 20261224203000, BAR-894 ; le multi-groupe ne touche ni à ce déclencheur ni à
-- la colonne phone) :
--   * contrainte app_users_phone_inactive_check supprimée ;
--   * déclencheur app_users_clear_phone_on_deactivation redéfini comme dans
--     BAR-894 : BEFORE UPDATE OF is_active, à la désactivation seulement. Son
--     commentaire (BAR-921) disparaît avec lui (drop trigger) : BAR-894 n'en
--     posait pas. La fonction public.clear_phone_on_deactivation() n'a pas
--     changé et reste.
-- Les numéros effacés (à la migration ou par le déclencheur) ne sont pas
-- restaurés.
--
-- À exécuter AVANT les retours arrière du multi-groupe (20261230120000), de
-- 20261224203000 et de 20261224180000 si ceux-ci doivent suivre (ordre inverse
-- des migrations).
--
-- Sur une base Supabase (test ou prod), ce script s'exécute sous forme d'une
-- NOUVELLE migration (BAR-1153), appliquée par supabase db push : l'historique
-- garde 20261230220000 et gagne la version du retour arrière. Jamais de
-- delete dans supabase_migrations.schema_migrations.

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

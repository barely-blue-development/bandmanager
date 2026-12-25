-- Retour arrière de 20261224180000_profil_lot1 (BAR-842).
--
-- Remet app_users et app_user_identities dans l'état d'avant :
--   * couleur de nouveau modifiable par un membre sur sa fiche (corps d'origine
--     de app_users_protect_sensitive_columns, baseline 20261204190919) ;
--   * plus de contrainte ni de NOT NULL sur name ;
--   * colonnes instruments, phone et previous_login_at supprimées, avec leur
--     contenu (non restauré : les membres ressaisissent instruments et
--     téléphone) ;
--   * déclencheur et fonctions ajoutés supprimés : last_login_at redevient la
--     valeur envoyée par le client.
--
-- À déployer en même temps : le front d'avant BAR-839 (il lit instruments,
-- phone et previous_login_at).
--
-- Après exécution, supprimer la ligne d'historique correspondante :
--   delete from supabase_migrations.schema_migrations where version = '20261224180000';

begin;

drop trigger if exists app_user_identities_track_login on public.app_user_identities;
drop function if exists public.app_user_identities_track_login();
alter table public.app_user_identities drop column if exists previous_login_at;

create or replace function public.app_users_protect_sensitive_columns()
  returns trigger
  language plpgsql
  set search_path to ''
as $function$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin_user() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active
       or new.email is distinct from old.email then
      raise exception 'Seul un administrateur peut modifier le rôle, le statut ou l''e-mail d''un membre'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;

alter table public.app_users drop constraint if exists app_users_name_check;
alter table public.app_users drop constraint if exists app_users_phone_check;
alter table public.app_users drop constraint if exists app_users_instruments_check;
alter table public.app_users alter column name drop not null;
alter table public.app_users drop column if exists phone;
alter table public.app_users drop column if exists instruments;
drop function if exists public.app_users_instruments_valides(text[]);

commit;

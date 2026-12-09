-- Retour arrière de 20261208190000_connexion_non_membre.sql (BAR-73).
-- Restaure :
--   - handle_new_auth_user() telle que relevée en prod le 4 déc. 2026
--     (supabase/tests/harness/bar6_prod_baseline.sql) ;
--   - activity_log_capture_sign_in() telle que définie par 20261207171500_activity_log.sql.
-- Attention : ce retour arrière rétablit l'erreur « Database error granting user »
-- pour les non-membres et la journalisation de leurs connexions.

begin;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.app_user_identities (auth_uid, email) values (new.id, new.email)
  on conflict (auth_uid) do update set email = excluded.email, updated_at = now();
  return new;
end $$;

create or replace function public.activity_log_capture_sign_in()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into public.activity_log (event_type, module, entity_type, entity_id, actor_uid)
    values ('login', 'auth', null, null, new.id);
  exception when others then
    raise warning 'activity_log: connexion non journalisée (%)', sqlstate;
  end;
  return null;
end;
$$;
revoke all on function public.activity_log_capture_sign_in() from public, anon, authenticated;

commit;

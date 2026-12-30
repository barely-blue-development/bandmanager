-- Retour arrière de 20261230140000_multi_groupe_conditions_t (BAR-1168).
--
-- Remet exactement l'état laissé par 20261230120000_multi_groupe_base :
-- déclencheur band_id_immuable (BEFORE UPDATE seul) et sa fonction, message
-- band_id_immuable dans app_users_protect_sensitive_columns, politique
-- restrictive exacte sur app_users, current_band_id() réservée à authenticated.
-- Pour revenir avant le multi-groupe, enchaîner ensuite
-- 20261230120000_multi_groupe_base_rollback.sql (qui retire aussi, à lui seul,
-- les objets des deux migrations).
--
-- En prod, ce script s'exécute sous forme d'une NOUVELLE migration (BAR-1153).

begin;

create or replace function private.band_id_immuable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.band_id is distinct from old.band_id then
    raise exception 'band_id_immuable'
      using errcode = '42501', hint = 'Une ligne ne change jamais de groupe.';
  end if;
  return new;
end;
$$;

revoke all on function private.band_id_immuable() from public, anon, authenticated, service_role;

do $$
declare
  r record;
begin
  for r in select g.tgrelid::regclass as tbl from pg_catalog.pg_trigger g where g.tgname = 'aa_band_id_immutable' loop
    execute format('drop trigger if exists aa_band_id_immutable on %s', r.tbl);
    execute format('drop trigger if exists band_id_immuable on %s', r.tbl);
    execute format('create trigger band_id_immuable before update on %s '
                   'for each row execute function private.band_id_immuable()', r.tbl);
  end loop;
end;
$$;

drop function if exists private.band_id_immutable();

-- public.app_users_protect_sensitive_columns (version de 20261230120000.)
create or replace function public.app_users_protect_sensitive_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.band_id is distinct from old.band_id then
    raise exception 'band_id_immuable'
      using errcode = '42501', hint = 'Un membre ne change jamais de groupe.';
  end if;
  if current_user in ('anon', 'authenticated') and not public.is_admin_user() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active
       or new.email is distinct from old.email
       or new.color is distinct from old.color then
      raise exception 'Seul un administrateur peut modifier le rôle, le statut, la couleur ou l''e-mail d''un membre'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop policy if exists band_isolation on public.app_users;
create policy band_isolation on public.app_users as restrictive for all to public
  using (band_id = (select public.current_band_id()))
  with check (band_id = (select public.current_band_id()));

revoke execute on function public.current_band_id() from service_role;

commit;

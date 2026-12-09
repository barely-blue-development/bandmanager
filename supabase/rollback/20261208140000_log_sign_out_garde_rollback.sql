-- Retour arrière de 20261208140000_log_sign_out_garde.sql (BAR-68).
-- Restaure log_sign_out() telle que définie par 20261207171500_activity_log.sql.
-- Attention : ce retour arrière rouvre la faille BAR-67 n° 3 (écriture illimitée).

begin;

create or replace function public.log_sign_out()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;
  insert into public.activity_log (event_type, module, actor_uid)
  values ('logout', 'auth', auth.uid());
end;
$$;
revoke all on function public.log_sign_out() from public, anon;
grant execute on function public.log_sign_out() to authenticated;

commit;

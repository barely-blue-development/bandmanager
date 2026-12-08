-- Retour arrière BAR-51 : supprime le journal d'activité (les entrées sont perdues).
begin;
do $$
declare t record;
begin
  for t in select tgrelid::regclass as rel, tgname from pg_trigger
           where tgname in ('activity_log_capture_ins', 'zz_activity_log_capture_mod') loop
    execute format('drop trigger if exists %I on %s', t.tgname, t.rel);
  end loop;
end $$;
drop trigger if exists activity_log_sign_in on auth.users;
drop function if exists public.get_activity_log(text[], text[], text[], text, text, timestamptz, timestamptz, text, boolean, timestamptz, bigint, integer);
drop function if exists public.count_activity_log(text[], text[], text[], text, text, timestamptz, timestamptz, text, boolean);
drop function if exists public._activity_log_filtered(text[], text[], text[], text, text, timestamptz, timestamptz, text, boolean);
drop function if exists public.purge_activity_log(interval);
drop function if exists public.log_sign_out();
drop function if exists public.activity_log_capture_sign_in();
drop function if exists public.activity_log_capture();
drop table if exists public.activity_log;
commit;

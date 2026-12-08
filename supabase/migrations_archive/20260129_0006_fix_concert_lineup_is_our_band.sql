-- Fix: ensure concert_lineup.is_our_band exists (older DBs may have the table without this column)

begin;

alter table public.concert_lineup
  add column if not exists is_our_band boolean;

update public.concert_lineup
set is_our_band = false
where is_our_band is null;

alter table public.concert_lineup
  alter column is_our_band set default false,
  alter column is_our_band set not null;

commit;

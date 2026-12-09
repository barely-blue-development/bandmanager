-- Fix: ensure concert_lineup.slot_start and slot_end exist (older DBs may have the table without these columns)

begin;

alter table public.concert_lineup
  add column if not exists slot_start time;

alter table public.concert_lineup
  add column if not exists slot_end time;

commit;

-- Phase 3C: Concert preparation workflow

begin;

create extension if not exists pgcrypto;

-- Enum for preparation status
DO $$
begin
  if not exists (select 1 from pg_type where typname = 'concert_preparation_status') then
    create type public.concert_preparation_status as enum ('not_started', 'in_progress', 'completed', 'overdue');
  end if;
end $$;

-- Table: concert_preparation
create table if not exists public.concert_preparation (
  id uuid primary key default gen_random_uuid(),
  concert_id uuid not null unique references public.concerts(id) on delete cascade,
  status public.concert_preparation_status not null default 'not_started',
  reminder_sent_3_days boolean not null default false,
  reminder_sent_1_day boolean not null default false,
  completed_at timestamp with time zone,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

create index if not exists idx_concert_preparation_concert on public.concert_preparation(concert_id);
create index if not exists idx_concert_preparation_status on public.concert_preparation(status);

-- updated_at trigger
DO $$
begin
  if exists (select 1 from pg_proc where proname = 'update_updated_at_column') then
    execute 'DROP TRIGGER IF EXISTS update_concert_preparation_updated_at ON public.concert_preparation';
    execute 'CREATE TRIGGER update_concert_preparation_updated_at BEFORE UPDATE ON public.concert_preparation FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()';
  end if;
end $$;

-- RLS policies
alter table public.concert_preparation enable row level security;

DROP POLICY IF EXISTS "Active users can read concert_preparation" ON public.concert_preparation;
DROP POLICY IF EXISTS "Active users can manage concert_preparation" ON public.concert_preparation;
DROP POLICY IF EXISTS "Admins can manage concert_preparation" ON public.concert_preparation;

create policy "Active users can read concert_preparation"
  on public.concert_preparation
  for select
  to authenticated
  using (public.is_active_user());

create policy "Active users can manage concert_preparation"
  on public.concert_preparation
  for all
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

-- Refine concert_equipment permissions for Phase 3C
DROP POLICY IF EXISTS "Active users can read concert_equipment" ON public.concert_equipment;
DROP POLICY IF EXISTS "Active users can manage concert_equipment" ON public.concert_equipment;

create policy "Active users can read concert_equipment"
  on public.concert_equipment
  for select
  to authenticated
  using (public.is_active_user());

create policy "Authorized users can manage concert_equipment"
  on public.concert_equipment
  for all
  to authenticated
  using (
    public.is_active_user()
    and (
      public.is_admin_user()
      or exists (
        select 1
        from public.equipment e
        where e.id = concert_equipment.equipment_id
          and (
            (e.owner_type = 'personal'::public.equipment_owner_type and e.owner_id = public.get_user_email())
            or (e.owner_type = 'shared'::public.equipment_owner_type and e.stored_at_user_id = public.get_user_email())
          )
      )
    )
  )
  with check (
    public.is_active_user()
    and (
      public.is_admin_user()
      or exists (
        select 1
        from public.equipment e
        where e.id = concert_equipment.equipment_id
          and (
            (e.owner_type = 'personal'::public.equipment_owner_type and e.owner_id = public.get_user_email())
            or (e.owner_type = 'shared'::public.equipment_owner_type and e.stored_at_user_id = public.get_user_email())
          )
      )
    )
  );

commit;

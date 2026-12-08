begin;

DO $$ BEGIN
  CREATE TYPE concert_income_category AS ENUM ('merch', 'billets', 'bar', 'subvention', 'autre');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

create table if not exists public.concert_incomes (
  id uuid primary key default gen_random_uuid(),
  concert_id uuid not null references public.concerts(id) on delete cascade,
  category concert_income_category not null,
  description text,
  amount numeric not null default 0,
  collected_by text references public.app_users(email) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create index if not exists idx_concert_incomes_concert on public.concert_incomes(concert_id);
create index if not exists idx_concert_incomes_category on public.concert_incomes(category);

alter table public.concert_incomes enable row level security;

drop policy if exists "Active users can read concert_incomes" on public.concert_incomes;
create policy "Active users can read concert_incomes"
  on public.concert_incomes
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert concert_incomes" on public.concert_incomes;
create policy "Active users can insert concert_incomes"
  on public.concert_incomes
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update concert_incomes" on public.concert_incomes;
create policy "Active users can update concert_incomes"
  on public.concert_incomes
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete concert_incomes" on public.concert_incomes;
create policy "Active users can delete concert_incomes"
  on public.concert_incomes
  for delete
  to authenticated
  using (public.is_active_user());

drop trigger if exists update_concert_incomes_updated_at on public.concert_incomes;
create trigger update_concert_incomes_updated_at
  before update on public.concert_incomes
  for each row
  execute function public.update_updated_at_column();

commit;

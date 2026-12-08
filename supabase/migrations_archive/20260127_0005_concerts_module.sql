-- Phase 3: Concerts (concerts + expenses + parking + captation + lineup)

begin;

create extension if not exists pgcrypto;

-- Venues: add opening/closing times (optional but used for suggestions)
alter table public.venues add column if not exists opening_time time;
alter table public.venues add column if not exists closing_time time;

-- Enums
DO $$ BEGIN
  CREATE TYPE concert_status AS ENUM ('contacted', 'negotiating', 'accepted', 'refused', 'completed', 'cancelled');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE concert_expense_category AS ENUM ('transport', 'hebergement', 'repas', 'materiel', 'captation', 'parking', 'autre');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE concert_parking_status AS ENUM ('reserved', 'to_book', 'not_needed', 'free_parking');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE captation_type AS ENUM ('photo', 'video', 'audio');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- Table: concerts
create table if not exists public.concerts (
  id uuid primary key default gen_random_uuid(),
  date_start timestamptz not null,
  date_end timestamptz,
  doors_time time,
  soundcheck_time time,
  concert_start_time time,
  status concert_status not null default 'contacted',
  venue_id uuid references public.venues(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  cachet numeric,
  notes text,
  gmail_thread_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

-- Table: concert_expenses
create table if not exists public.concert_expenses (
  id uuid primary key default gen_random_uuid(),
  concert_id uuid not null references public.concerts(id) on delete cascade,
  category concert_expense_category not null,
  description text,
  amount numeric not null default 0,
  paid_by text references public.app_users(email) on delete set null,
  source_table text,
  source_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create unique index if not exists idx_concert_expenses_source_unique
  on public.concert_expenses(concert_id, source_table, source_id)
  where source_table is not null and source_id is not null;

create index if not exists idx_concert_expenses_concert on public.concert_expenses(concert_id);
create index if not exists idx_concert_expenses_category on public.concert_expenses(category);

-- Table: concert_parking (one per concert)
create table if not exists public.concert_parking (
  id uuid primary key default gen_random_uuid(),
  concert_id uuid not null unique references public.concerts(id) on delete cascade,
  status concert_parking_status not null default 'to_book',
  address text,
  lat double precision,
  lng double precision,
  google_maps_url text,
  access_code text,
  price numeric,
  notes text,
  expense_id uuid references public.concert_expenses(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create index if not exists idx_concert_parking_concert on public.concert_parking(concert_id);

-- Table: concert_captation
create table if not exists public.concert_captation (
  id uuid primary key default gen_random_uuid(),
  concert_id uuid not null references public.concerts(id) on delete cascade,
  type captation_type not null,
  contact_id uuid references public.contacts(id) on delete set null,
  contact_name text,
  contact_email text,
  contact_phone text,
  is_paid boolean not null default false,
  amount numeric,
  notes text,
  expense_id uuid references public.concert_expenses(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create index if not exists idx_concert_captation_concert on public.concert_captation(concert_id);

-- Table: concert_lineup
create table if not exists public.concert_lineup (
  id uuid primary key default gen_random_uuid(),
  concert_id uuid not null references public.concerts(id) on delete cascade,
  order_index integer not null default 0,
  artist_name text not null,
  is_our_band boolean not null default false,
  slot_start time,
  slot_end time,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create index if not exists idx_concert_lineup_concert_order
  on public.concert_lineup(concert_id, order_index);

-- Enable RLS
alter table public.concerts enable row level security;
alter table public.concert_expenses enable row level security;
alter table public.concert_parking enable row level security;
alter table public.concert_captation enable row level security;
alter table public.concert_lineup enable row level security;

-- Policies: allow active authenticated users

-- concerts
drop policy if exists "Active users can read concerts" on public.concerts;
create policy "Active users can read concerts"
  on public.concerts
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert concerts" on public.concerts;
create policy "Active users can insert concerts"
  on public.concerts
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update concerts" on public.concerts;
create policy "Active users can update concerts"
  on public.concerts
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete concerts" on public.concerts;
create policy "Active users can delete concerts"
  on public.concerts
  for delete
  to authenticated
  using (public.is_active_user());

-- concert_expenses
drop policy if exists "Active users can read concert_expenses" on public.concert_expenses;
create policy "Active users can read concert_expenses"
  on public.concert_expenses
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert concert_expenses" on public.concert_expenses;
create policy "Active users can insert concert_expenses"
  on public.concert_expenses
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update concert_expenses" on public.concert_expenses;
create policy "Active users can update concert_expenses"
  on public.concert_expenses
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete concert_expenses" on public.concert_expenses;
create policy "Active users can delete concert_expenses"
  on public.concert_expenses
  for delete
  to authenticated
  using (public.is_active_user());

-- concert_parking
drop policy if exists "Active users can read concert_parking" on public.concert_parking;
create policy "Active users can read concert_parking"
  on public.concert_parking
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert concert_parking" on public.concert_parking;
create policy "Active users can insert concert_parking"
  on public.concert_parking
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update concert_parking" on public.concert_parking;
create policy "Active users can update concert_parking"
  on public.concert_parking
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete concert_parking" on public.concert_parking;
create policy "Active users can delete concert_parking"
  on public.concert_parking
  for delete
  to authenticated
  using (public.is_active_user());

-- concert_captation
drop policy if exists "Active users can read concert_captation" on public.concert_captation;
create policy "Active users can read concert_captation"
  on public.concert_captation
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert concert_captation" on public.concert_captation;
create policy "Active users can insert concert_captation"
  on public.concert_captation
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update concert_captation" on public.concert_captation;
create policy "Active users can update concert_captation"
  on public.concert_captation
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete concert_captation" on public.concert_captation;
create policy "Active users can delete concert_captation"
  on public.concert_captation
  for delete
  to authenticated
  using (public.is_active_user());

-- concert_lineup
drop policy if exists "Active users can read concert_lineup" on public.concert_lineup;
create policy "Active users can read concert_lineup"
  on public.concert_lineup
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert concert_lineup" on public.concert_lineup;
create policy "Active users can insert concert_lineup"
  on public.concert_lineup
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update concert_lineup" on public.concert_lineup;
create policy "Active users can update concert_lineup"
  on public.concert_lineup
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete concert_lineup" on public.concert_lineup;
create policy "Active users can delete concert_lineup"
  on public.concert_lineup
  for delete
  to authenticated
  using (public.is_active_user());

-- updated_at triggers

drop trigger if exists update_concerts_updated_at on public.concerts;
create trigger update_concerts_updated_at
  before update on public.concerts
  for each row
  execute function public.update_updated_at_column();

drop trigger if exists update_concert_expenses_updated_at on public.concert_expenses;
create trigger update_concert_expenses_updated_at
  before update on public.concert_expenses
  for each row
  execute function public.update_updated_at_column();

drop trigger if exists update_concert_parking_updated_at on public.concert_parking;
create trigger update_concert_parking_updated_at
  before update on public.concert_parking
  for each row
  execute function public.update_updated_at_column();

drop trigger if exists update_concert_captation_updated_at on public.concert_captation;
create trigger update_concert_captation_updated_at
  before update on public.concert_captation
  for each row
  execute function public.update_updated_at_column();

drop trigger if exists update_concert_lineup_updated_at on public.concert_lineup;
create trigger update_concert_lineup_updated_at
  before update on public.concert_lineup
  for each row
  execute function public.update_updated_at_column();

commit;

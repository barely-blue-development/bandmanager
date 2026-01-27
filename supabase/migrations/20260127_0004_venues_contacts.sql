-- Phase 2: Venues + Contacts + Associations

begin;

-- Extensions
create extension if not exists pgcrypto;

-- Enum: venue_type
DO $$ BEGIN
  CREATE TYPE venue_type AS ENUM ('salle', 'festival', 'bar', 'autre');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- Table: venues
create table if not exists public.venues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type venue_type not null,
  address text,
  city text,
  country text,
  postal_code text,
  lat double precision,
  lng double precision,
  capacity integer,
  website text,
  phone text,
  email text,
  instagram text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

-- Table: contacts
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  first_name text,
  last_name text,
  role text,
  email text,
  phone text,
  instagram text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

-- Table: venue_contacts
create table if not exists public.venue_contacts (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique(venue_id, contact_id)
);

-- One primary contact per venue
create unique index if not exists idx_venue_contacts_primary_per_venue
  on public.venue_contacts(venue_id)
  where is_primary = true;

-- Enable RLS
alter table public.venues enable row level security;
alter table public.contacts enable row level security;
alter table public.venue_contacts enable row level security;

-- Policies: allow active authenticated users

drop policy if exists "Active users can read venues" on public.venues;
create policy "Active users can read venues"
  on public.venues
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert venues" on public.venues;
create policy "Active users can insert venues"
  on public.venues
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update venues" on public.venues;
create policy "Active users can update venues"
  on public.venues
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete venues" on public.venues;
create policy "Active users can delete venues"
  on public.venues
  for delete
  to authenticated
  using (public.is_active_user());


drop policy if exists "Active users can read contacts" on public.contacts;
create policy "Active users can read contacts"
  on public.contacts
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert contacts" on public.contacts;
create policy "Active users can insert contacts"
  on public.contacts
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update contacts" on public.contacts;
create policy "Active users can update contacts"
  on public.contacts
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete contacts" on public.contacts;
create policy "Active users can delete contacts"
  on public.contacts
  for delete
  to authenticated
  using (public.is_active_user());


drop policy if exists "Active users can read venue_contacts" on public.venue_contacts;
create policy "Active users can read venue_contacts"
  on public.venue_contacts
  for select
  to authenticated
  using (public.is_active_user());

drop policy if exists "Active users can insert venue_contacts" on public.venue_contacts;
create policy "Active users can insert venue_contacts"
  on public.venue_contacts
  for insert
  to authenticated
  with check (public.is_active_user());

drop policy if exists "Active users can update venue_contacts" on public.venue_contacts;
create policy "Active users can update venue_contacts"
  on public.venue_contacts
  for update
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());

drop policy if exists "Active users can delete venue_contacts" on public.venue_contacts;
create policy "Active users can delete venue_contacts"
  on public.venue_contacts
  for delete
  to authenticated
  using (public.is_active_user());

-- updated_at triggers

drop trigger if exists update_venues_updated_at on public.venues;
create trigger update_venues_updated_at
  before update on public.venues
  for each row
  execute function public.update_updated_at_column();

drop trigger if exists update_contacts_updated_at on public.contacts;
create trigger update_contacts_updated_at
  before update on public.contacts
  for each row
  execute function public.update_updated_at_column();

-- indexes
create index if not exists idx_venues_type on public.venues(type);
create index if not exists idx_venues_name on public.venues(name);
create index if not exists idx_contacts_last_name on public.contacts(last_name);
create index if not exists idx_contacts_email on public.contacts(email);
create index if not exists idx_venue_contacts_venue on public.venue_contacts(venue_id);
create index if not exists idx_venue_contacts_contact on public.venue_contacts(contact_id);

commit;

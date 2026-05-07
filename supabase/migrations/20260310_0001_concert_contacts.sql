begin;

create table if not exists public.concert_contacts (
  id uuid primary key default gen_random_uuid(),
  concert_id uuid not null references public.concerts(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  unique(concert_id, contact_id)
);

alter table public.concert_contacts enable row level security;

create policy "Active users can read concert_contacts" on public.concert_contacts
  for select to authenticated using (public.is_active_user());

create policy "Active users can insert concert_contacts" on public.concert_contacts
  for insert to authenticated with check (public.is_active_user());

create policy "Active users can update concert_contacts" on public.concert_contacts
  for update to authenticated using (public.is_active_user()) with check (public.is_active_user());

create policy "Active users can delete concert_contacts" on public.concert_contacts
  for delete to authenticated using (public.is_active_user());

insert into public.concert_contacts (concert_id, contact_id)
select id, contact_id from public.concerts where contact_id is not null
on conflict do nothing;

commit;

-- Phase 3B: Equipment module (schema + RLS)
--
-- Notes:
-- - The project uses `app_users.email` (text) as the human identifier.
-- - Existing schema uses `equipment.owner_id` (text) for owner email.
-- - Existing schema uses `equipment.stored_at_user_id` (text) for storage holder email.
-- - `concert_equipment.status` uses enum `equipment_check_status`.

begin;

create extension if not exists pgcrypto;

-- Add missing columns (idempotent)
alter table public.equipment add column if not exists serial_number text;

-- Ensure defaults and non-null where safe
update public.equipment
set
  category = coalesce(category, 'autre'::public.equipment_category),
  is_active = coalesce(is_active, true)
where category is null or is_active is null;

-- owner_type/owner_id normalization (avoid failing constraints on existing data)
update public.equipment
set owner_type = case
  when owner_type is not null then owner_type
  when owner_id is null then 'shared'::public.equipment_owner_type
  else 'personal'::public.equipment_owner_type
end
where owner_type is null;

DO $$
declare
  v_ambiguous_personal_without_owner_id_count bigint;
begin
  select count(*) into v_ambiguous_personal_without_owner_id_count
  from public.equipment
  where owner_type = 'personal'::public.equipment_owner_type
    and owner_id is null;

  if v_ambiguous_personal_without_owner_id_count > 0 then
    RAISE NOTICE
      '[migration 20260129_0008_equipment_module_fix] Found % equipment row(s) with owner_type = personal and owner_id IS NULL before normalization to shared.',
      v_ambiguous_personal_without_owner_id_count;
  end if;
end $$;
update public.equipment
set owner_type = 'shared'::public.equipment_owner_type
where owner_type = 'personal'::public.equipment_owner_type and owner_id is null;

alter table public.equipment alter column category set default 'autre'::public.equipment_category;
alter table public.equipment alter column is_active set default true;

-- For new rows we want consistent ownership
DO $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'equipment_owner_consistency'
      and conrelid = 'public.equipment'::regclass
  ) then
    alter table public.equipment
      add constraint equipment_owner_consistency
      check (
        (owner_type = 'personal' and owner_id is not null) or
        (owner_type = 'shared' and owner_id is null)
      );
  end if;
end $$;

-- Concert equipment: backfill and defaults
update public.concert_equipment
set
  is_required = coalesce(is_required, true),
  status = coalesce(status, 'pending'::public.equipment_check_status)
where is_required is null or status is null;

alter table public.concert_equipment alter column is_required set default true;
alter table public.concert_equipment alter column status set default 'pending'::public.equipment_check_status;

-- Unique constraint per concert/equipment
DO $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'concert_equipment_concert_id_equipment_id_key'
      and conrelid = 'public.concert_equipment'::regclass
  ) then
    alter table public.concert_equipment
      add constraint concert_equipment_concert_id_equipment_id_key unique (concert_id, equipment_id);
  end if;
end $$;

-- Indexes
create index if not exists idx_equipment_owner_type on public.equipment(owner_type);
create index if not exists idx_equipment_owner_id on public.equipment(owner_id);
create index if not exists idx_equipment_stored_at_user_id on public.equipment(stored_at_user_id);
create index if not exists idx_equipment_is_active on public.equipment(is_active);

create index if not exists idx_concert_equipment_concert on public.concert_equipment(concert_id);
create index if not exists idx_concert_equipment_equipment on public.concert_equipment(equipment_id);
create index if not exists idx_concert_equipment_status on public.concert_equipment(status);

-- updated_at triggers
DO $$
begin
  if exists (select 1 from pg_proc where proname = 'update_updated_at_column') then
    execute 'DROP TRIGGER IF EXISTS update_equipment_updated_at ON public.equipment';
    execute 'CREATE TRIGGER update_equipment_updated_at BEFORE UPDATE ON public.equipment FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()';

    execute 'DROP TRIGGER IF EXISTS update_concert_equipment_updated_at ON public.concert_equipment';
    execute 'CREATE TRIGGER update_concert_equipment_updated_at BEFORE UPDATE ON public.concert_equipment FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()';
  end if;
end $$;

-- RLS policies: drop and recreate to match requirements

-- equipment
DROP POLICY IF EXISTS "Active users can view equipment" ON public.equipment;
DROP POLICY IF EXISTS "Active users can insert equipment" ON public.equipment;
DROP POLICY IF EXISTS "Owner or admin can update equipment" ON public.equipment;
DROP POLICY IF EXISTS "Owner or admin can delete equipment" ON public.equipment;

create policy "Active users can read equipment"
  on public.equipment
  for select
  to authenticated
  using (
    public.is_active_user()
    and (
      is_active = true
      or public.is_admin_user()
      or (owner_type = 'personal'::public.equipment_owner_type and owner_id = public.get_user_email())
    )
  );

create policy "Users can insert own personal equipment"
  on public.equipment
  for insert
  to authenticated
  with check (
    public.is_active_user()
    and owner_type = 'personal'::public.equipment_owner_type
    and owner_id = public.get_user_email()
  );

create policy "Admins can insert shared equipment"
  on public.equipment
  for insert
  to authenticated
  with check (
    public.is_admin_user()
    and owner_type = 'shared'::public.equipment_owner_type
    and owner_id is null
  );

create policy "Users can update own personal equipment"
  on public.equipment
  for update
  to authenticated
  using (
    public.is_active_user()
    and owner_type = 'personal'::public.equipment_owner_type
    and owner_id = public.get_user_email()
  )
  with check (
    public.is_active_user()
    and owner_type = 'personal'::public.equipment_owner_type
    and owner_id = public.get_user_email()
  );

create policy "Admins can update shared equipment"
  on public.equipment
  for update
  to authenticated
  using (
    public.is_admin_user()
    and owner_type = 'shared'::public.equipment_owner_type
  )
  with check (
    public.is_admin_user()
    and owner_type = 'shared'::public.equipment_owner_type
  );

create policy "Users can delete own personal equipment"
  on public.equipment
  for delete
  to authenticated
  using (
    public.is_active_user()
    and owner_type = 'personal'::public.equipment_owner_type
    and owner_id = public.get_user_email()
  );

create policy "Admins can delete shared equipment"
  on public.equipment
  for delete
  to authenticated
  using (
    public.is_admin_user()
    and owner_type = 'shared'::public.equipment_owner_type
  );

-- concert_equipment (kept permissive for now; refined in Phase 3C)
DROP POLICY IF EXISTS "Active users can view concert_equipment" ON public.concert_equipment;
DROP POLICY IF EXISTS "Active users can manage concert_equipment" ON public.concert_equipment;

create policy "Active users can read concert_equipment"
  on public.concert_equipment
  for select
  to authenticated
  using (public.is_active_user());

create policy "Active users can manage concert_equipment"
  on public.concert_equipment
  for all
  to authenticated
  using (public.is_active_user())
  with check (public.is_active_user());



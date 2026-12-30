-- BAR-1172 (parent BAR-1167) : périmètre Drive par groupe (condition G16 de
-- Charles, BAR-1170, variante (a) : sans nouveau secret).
--
-- Un seul compte de service Google lit les fichiers Drive de tous les groupes.
-- Chaque groupe a donc ses dossiers racine, enregistrés EN SQL à l'embarquement
-- (jamais depuis l'application) : drive-media ne sert un fichier que s'il est
-- rangé sous une racine du groupe de l'appelant, et sous aucune racine d'un
-- autre groupe (supabase/functions/_shared/driveScope.ts).
--
--   1. Table public.band_drive_roots (band_id, folder_id, label) : mêmes règles
--      que toute table à band_id (BAR-1168) : défaut current_band_id(), clé vers
--      bands ON DELETE RESTRICT, RLS + politique restrictive band_isolation,
--      déclencheur aa_band_id_immutable. Aucun droit pour anon ni authenticated.
--   2. Un dossier n'appartient qu'à un seul groupe (G16) : déclencheur, sans
--      unicité globale (G6 : toute unicité inclut band_id).
--   3. public.drive_media_root_owners(p_band_id, p_folder_ids) : pour les
--      dossiers d'une chaîne de parents, dit lesquels sont des racines du groupe
--      p_band_id (true) ou d'un autre groupe (false). service_role seulement :
--      drive-media l'appelle avec le groupe de l'appelant (requireMember).
--
-- Les identifiants des dossiers ne sont pas dans le dépôt (public) : chaque
-- environnement les enregistre à part (supabase/ops/bar1172_drive_racine.sql).
-- Tant qu'un groupe n'a pas de racine, drive-media répond « non partagé » pour
-- tous ses fichiers (échec fermé).
-- Idempotente. Retour arrière : supabase/rollback/20261230180000_multi_groupe_drive_racines_rollback.sql.

begin;

-- 1. Dossiers racine Drive par groupe
create table if not exists public.band_drive_roots (
  band_id uuid not null default public.current_band_id(),
  folder_id text not null,
  label text,
  created_at timestamptz not null default now(),
  constraint band_drive_roots_pkey primary key (band_id, folder_id),
  constraint band_drive_roots_band_id_fkey foreign key (band_id) references public.bands (id) on delete restrict,
  -- Même liste blanche que les identifiants de fichiers (security.ts, BAR-211 B3).
  constraint band_drive_roots_folder_id_format check (folder_id ~ '^[A-Za-z0-9_-]{10,128}$'),
  constraint band_drive_roots_label_check check (label is null or (btrim(label) <> '' and char_length(label) <= 100))
);

comment on table public.band_drive_roots is
  'BAR-1172 (G16) : dossiers Drive racine de chaque groupe, partagés avec le compte de service. '
  'drive-media ne sert un fichier que s''il est rangé sous une racine du groupe de l''appelant, '
  'et sous aucune racine d''un autre groupe. Écriture en SQL seulement (embarquement), aucun droit pour l''application.';

-- PK (band_id, folder_id) sert aussi d'index sur band_id. Index de recherche par dossier.
create index if not exists band_drive_roots_folder_id_idx on public.band_drive_roots (folder_id);

alter table public.band_drive_roots enable row level security;
revoke all on table public.band_drive_roots from public, anon, authenticated, service_role;
grant select on table public.band_drive_roots to service_role;

drop policy if exists band_isolation on public.band_drive_roots;
create policy band_isolation on public.band_drive_roots as restrictive for all to public
  using (band_id = (select public.current_band_id()))
  with check (band_id = (select public.current_band_id()));

drop trigger if exists aa_band_id_immutable on public.band_drive_roots;
create trigger aa_band_id_immutable before insert or update on public.band_drive_roots
  for each row execute function private.band_id_immutable();

-- 2. Un dossier, un seul groupe (G16). Verrou par dossier : deux insertions
--    simultanées du même dossier dans deux groupes ne passent pas toutes les deux.
--    (Même sans ce garde-fou, drive-media refuse un dossier enregistré pour
--    deux groupes : la racine d'un autre groupe dans la chaîne l'emporte.)
create or replace function private.band_drive_roots_un_seul_groupe()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('band_drive_roots:' || new.folder_id));
  if exists (
    select 1 from public.band_drive_roots r
     where r.folder_id = new.folder_id and r.band_id <> new.band_id
  ) then
    raise exception 'drive_root_other_band'
      using errcode = '23505', hint = 'Ce dossier Drive est déjà la racine d''un autre groupe.';
  end if;
  return new;
end;
$$;

revoke all on function private.band_drive_roots_un_seul_groupe() from public, anon, authenticated, service_role;

-- Nom après aa_band_id_immutable : l'immuabilité de band_id passe d'abord.
drop trigger if exists band_drive_roots_un_seul_groupe on public.band_drive_roots;
create trigger band_drive_roots_un_seul_groupe before insert or update on public.band_drive_roots
  for each row execute function private.band_drive_roots_un_seul_groupe();

-- 3. Propriétaires des racines d'une chaîne de dossiers
create or replace function public.drive_media_root_owners(p_band_id uuid, p_folder_ids text[])
returns table (folder_id text, own boolean)
language plpgsql
stable
set search_path = ''
as $$
begin
  -- Le groupe est celui de l'appelant, déduit de son JWT par drive-media
  -- (requireMember), jamais d'un paramètre client ; il doit exister.
  if p_band_id is null or not exists (select 1 from public.bands b where b.id = p_band_id) then
    raise exception 'drive_scope_invalid' using errcode = '22023';
  end if;
  -- Au plus 25 fichiers × 12 dossiers par appel (driveMedia.ts, driveScope.ts).
  if p_folder_ids is null or pg_catalog.cardinality(p_folder_ids) = 0 or pg_catalog.cardinality(p_folder_ids) > 400
     or exists (select 1 from pg_catalog.unnest(p_folder_ids) f(id) where f.id is null or f.id !~ '^[A-Za-z0-9_-]{10,128}$') then
    raise exception 'drive_scope_invalid' using errcode = '22023';
  end if;

  -- Une racine enregistrée pour un autre groupe donne false, même si elle l'est
  -- aussi pour p_band_id (échec fermé ; le déclencheur l'empêche de toute façon).
  return query
    select r.folder_id, bool_and(r.band_id = p_band_id)
      from public.band_drive_roots r
     where r.folder_id = any (p_folder_ids)
     group by r.folder_id;
end;
$$;

comment on function public.drive_media_root_owners(uuid, text[]) is
  'BAR-1172 (G16) : racines Drive enregistrées parmi p_folder_ids ; own = racine du groupe p_band_id, '
  'false = racine d''un autre groupe. service_role seulement (drive-media, groupe de l''appelant).';

revoke all on function public.drive_media_root_owners(uuid, text[]) from public, anon, authenticated;
grant execute on function public.drive_media_root_owners(uuid, text[]) to service_role;

-- 4. Contrôle final
do $$
begin
  if not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = 'public.band_drive_roots'::regclass) then
    raise exception 'BAR-1172 : band_drive_roots sans RLS';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_policy p
     where p.polrelid = 'public.band_drive_roots'::regclass and p.polname = 'band_isolation' and not p.polpermissive
  ) then
    raise exception 'BAR-1172 : band_drive_roots sans politique restrictive band_isolation';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger g
     where g.tgrelid = 'public.band_drive_roots'::regclass and g.tgname = 'aa_band_id_immutable'
       and g.tgfoid = 'private.band_id_immutable()'::regprocedure
  ) then
    raise exception 'BAR-1172 : band_drive_roots sans déclencheur aa_band_id_immutable';
  end if;
  if pg_catalog.has_table_privilege('anon', 'public.band_drive_roots', 'select, insert, update, delete')
     or pg_catalog.has_table_privilege('authenticated', 'public.band_drive_roots', 'select, insert, update, delete') then
    raise exception 'BAR-1172 : band_drive_roots ne doit être lisible ni modifiable par l''application';
  end if;
  if pg_catalog.has_function_privilege('anon', 'public.drive_media_root_owners(uuid, text[])', 'execute')
     or pg_catalog.has_function_privilege('authenticated', 'public.drive_media_root_owners(uuid, text[])', 'execute') then
    raise exception 'BAR-1172 : drive_media_root_owners exposée à l''application';
  end if;
end;
$$;

commit;

-- BAR-1168 (parent BAR-1167) : multi-groupe, conditions T1 à T6 de la relecture
-- sécurité de Charles (BAR-1190), sur 20261230120000_multi_groupe_base.
--
-- Migration distincte : 20261230120000 est déjà appliquée sur la base Test ; on
-- avance par une nouvelle migration au lieu de réécrire l'historique (BAR-1153).
-- En prod, les deux passent dans le même db push, dans l'ordre.
--
-- 1. G3 / T5 : déclencheur d'immuabilité renommé et message normalisé.
--    - Erreur : 'band_id_immutable', errcode 42501 (convention des tests
--      d'étanchéité BAR-1169), au lieu de 'band_id_immuable'.
--    - Nom : aa_band_id_immutable. Postgres lance les déclencheurs BEFORE
--      UPDATE d'une table par ordre de nom (octet par octet) : celui-ci passe
--      avant tout déclencheur métier (decision_version_locked, garde des
--      décisions, app_users_*…), qui répondait jusqu'ici avant lui.
--    - Fonction : private.band_id_immutable() remplace private.band_id_immuable().
--    - G24 / T4 : le même déclencheur passe aussi en BEFORE INSERT et refuse un
--      band_id NULL avec 23502 (not_null_violation, message de Postgres), avant
--      les déclencheurs métier : sans lui, un déclencheur qui lit le parent du
--      groupe de la ligne (decision_votes : « decision_closed ») répondait avant
--      la contrainte not null et masquait l'oubli de band_id.
--    - app_users_protect_sensitive_columns : même message (le déclencheur
--      d'immuabilité passe de toute façon avant lui).
-- 2. T1 (décision 2 de Charles) : politique restrictive de public.app_users.
--    USING : son groupe, OU sa propre fiche par l'e-mail de son identité
--    (get_user_email(), unique dans toute la base, G2) : un membre désactivé lit
--    sa fiche (écran « accès refusé », BAR-894). WITH CHECK : expression exacte,
--    sans OR : un inactif ne crée ni ne modifie aucune fiche (T6). Toutes les
--    autres tables gardent l'expression exacte. current_band_id() garde son
--    filtre is_active (G1).
-- 3. G24 / T4 : current_band_id() exécutable aussi par service_role, où elle
--    renvoie NULL (pas de JWT de membre, G1). Une insertion service_role qui
--    oublie band_id échoue donc sur le not null (23502), au lieu d'une erreur de
--    droit sur la fonction. anon n'y a toujours pas accès ; service_role
--    contourne déjà la RLS, ce droit ne lui ouvre rien.
-- 4. T2 : contrôle final resserré. Seule unicité sans band_id admise : celle
--    qui contient id, quand id est À ELLE SEULE la clé primaire, en uuid avec
--    défaut ou en identité generated always (cible d'une clé composite
--    (id, parent_id) par exemple) ; plus app_users.email (G2).
--
-- Retour arrière : supabase/rollback/20261230120000_multi_groupe_base_rollback.sql
-- annule les deux migrations (il retire les objets de l'une et de l'autre).

begin;

-- 1. Déclencheur d'immuabilité
create or replace function private.band_id_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.band_id is null then
      raise exception 'null value in column "band_id" of relation "%" violates not-null constraint', tg_table_name
        using errcode = '23502', column = 'band_id', table = tg_table_name, schema = tg_table_schema;
    end if;
  elsif new.band_id is distinct from old.band_id then
    raise exception 'band_id_immutable'
      using errcode = '42501', hint = 'Une ligne ne change jamais de groupe.';
  end if;
  return new;
end;
$$;

revoke all on function private.band_id_immutable() from public, anon, authenticated, service_role;

do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as tbl
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'band_id' and not a.attisdropped
     where c.relkind in ('r', 'p') and n.nspname in ('public', 'private')
       and c.oid <> 'public.bands'::regclass
  loop
    execute format('drop trigger if exists band_id_immuable on %s', r.tbl);
    execute format('drop trigger if exists aa_band_id_immutable on %s', r.tbl);
    execute format('create trigger aa_band_id_immutable before insert or update on %s '
                   'for each row execute function private.band_id_immutable()', r.tbl);
  end loop;
end;
$$;

drop function if exists private.band_id_immuable();

-- public.app_users_protect_sensitive_columns (repris de 20261230120000 : seul le
-- message band_id_immutable change.)
create or replace function public.app_users_protect_sensitive_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.band_id is distinct from old.band_id then
    raise exception 'band_id_immutable'
      using errcode = '42501', hint = 'Un membre ne change jamais de groupe.';
  end if;
  if current_user in ('anon', 'authenticated') and not public.is_admin_user() then
    if new.role is distinct from old.role
       or new.is_active is distinct from old.is_active
       or new.email is distinct from old.email
       or new.color is distinct from old.color then
      raise exception 'Seul un administrateur peut modifier le rôle, le statut, la couleur ou l''e-mail d''un membre'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- 2. T1 : politique restrictive de app_users
drop policy if exists band_isolation on public.app_users;
create policy band_isolation on public.app_users as restrictive for all to public
  using (band_id = (select public.current_band_id()) or email = (select public.get_user_email()))
  with check (band_id = (select public.current_band_id()));

-- 3. G24 / T4 : NULL (et non une erreur de droit) pour service_role
grant execute on function public.current_band_id() to service_role;

-- 4. Contrôle final : la migration échoue, et rien n'est appliqué, si l'un de ces
--    points manque.
do $$
declare
  v_plateforme text[] := array['pg_catalog', 'information_schema', 'pg_toast', 'auth', 'extensions',
    'storage', 'realtime', 'vault', 'graphql', 'graphql_public', 'net', 'cron', 'supabase_functions',
    'pgsodium', 'pgsodium_masks', 'supabase_migrations'];
  v_exact text := 'band_id=(SELECTcurrent_band_id()AScurrent_band_id)';
  v_app_users text := '(band_id=(SELECTcurrent_band_id()AScurrent_band_id))OR(email=(SELECTget_user_email()ASget_user_email))';
  r record;
  v_using text;
  v_check text;
begin
  if to_regprocedure('private.band_id_immuable()') is not null then
    raise exception 'BAR-1168 : private.band_id_immuable() toujours présente';
  end if;
  if has_function_privilege('anon', 'public.current_band_id()', 'execute')
     or not has_function_privilege('authenticated', 'public.current_band_id()', 'execute')
     or not has_function_privilege('service_role', 'public.current_band_id()', 'execute') then
    raise exception 'BAR-1168 : droits de current_band_id() inattendus';
  end if;

  for r in
    select c.oid::regclass as tbl, format('%I.%I', n.nspname, c.relname) as nom
      from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'band_id' and not a.attisdropped
     where c.relkind in ('r', 'p') and n.nspname not like 'pg\_%' and n.nspname <> all (v_plateforme)
       and c.oid <> 'public.bands'::regclass
  loop
    -- G3 / T5 / T4 : déclencheur présent, actif, BEFORE INSERT OR UPDATE par
    -- ligne, et premier des déclencheurs BEFORE par ligne de la table.
    if not exists (select 1 from pg_catalog.pg_trigger g
                    where g.tgrelid = r.tbl and g.tgname = 'aa_band_id_immutable' and g.tgenabled = 'O'
                      and g.tgfoid = 'private.band_id_immutable()'::regprocedure
                      and (g.tgtype & 1) = 1 and (g.tgtype & 2) = 2 and (g.tgtype & 4) = 4 and (g.tgtype & 16) = 16) then
      raise exception 'BAR-1168 : % sans déclencheur aa_band_id_immutable (BEFORE INSERT OR UPDATE)', r.tbl;
    end if;
    if exists (select 1 from pg_catalog.pg_trigger g
                where g.tgrelid = r.tbl and not g.tgisinternal
                  and (g.tgtype & 1) = 1 and (g.tgtype & 2) = 2 and (g.tgtype & (4 | 16)) <> 0
                  and g.tgname::text collate "C" < 'aa_band_id_immutable') then
      raise exception 'BAR-1168 : un déclencheur BEFORE de % passe avant aa_band_id_immutable', r.tbl;
    end if;
    if exists (select 1 from pg_catalog.pg_trigger g where g.tgrelid = r.tbl and g.tgname = 'band_id_immuable') then
      raise exception 'BAR-1168 : % garde l''ancien déclencheur band_id_immuable', r.tbl;
    end if;

    -- G4 / T1 : politique restrictive exacte (forme admise de app_users seulement).
    select pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(
             pg_catalog.pg_get_expr(p.polqual, p.polrelid), 'public.', ''), '\s+', '', 'g'), '^\((.*)\)$', '\1'),
           pg_catalog.regexp_replace(pg_catalog.regexp_replace(pg_catalog.replace(
             pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), 'public.', ''), '\s+', '', 'g'), '^\((.*)\)$', '\1')
      into v_using, v_check
      from pg_catalog.pg_policy p
     where p.polrelid = r.tbl and p.polname = 'band_isolation' and not p.polpermissive
       and p.polcmd = '*' and p.polroles = array[0::oid];
    if v_check is distinct from v_exact
       or v_using is distinct from (case when r.tbl = 'public.app_users'::regclass then v_app_users else v_exact end) then
      raise exception 'BAR-1168 : % : politique band_isolation inattendue (using %, check %)', r.tbl, v_using, v_check;
    end if;

    -- G6 / T2 : toute unicité inclut band_id, sauf la clé primaire id seule
    -- (uuid avec défaut, ou identité generated always) et app_users.email (G2).
    if exists (
      select 1 from pg_catalog.pg_index i
       where i.indrelid = r.tbl and i.indisunique
         and not exists (select 1 from pg_catalog.pg_attribute a
                          where a.attrelid = i.indrelid and a.attnum = any (i.indkey) and a.attname = 'band_id')
         and not (i.indrelid = 'public.app_users'::regclass and i.indisprimary)
         and not exists (
               select 1 from pg_catalog.pg_attribute a
                 join pg_catalog.pg_constraint pk
                   on pk.conrelid = a.attrelid and pk.contype = 'p' and pk.conkey = array[a.attnum]
                where a.attrelid = i.indrelid and a.attnum = any (i.indkey) and a.attname = 'id'
                  and ((a.atttypid = 'uuid'::regtype and a.atthasdef) or a.attidentity = 'a'))) then
      raise exception 'BAR-1168 : % a une unicité sans band_id hors clé primaire id non devinable', r.tbl;
    end if;
  end loop;
end;
$$;

commit;

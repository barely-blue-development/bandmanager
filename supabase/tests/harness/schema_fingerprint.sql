-- Empreinte du schéma applicatif (BAR-70). Lecture seule : uniquement des SELECT
-- sur le catalogue. Donne une ligne par composant (md5 + nombre d'objets) et
-- une ligne « total ». À exécuter avec le même search_path partout
-- (public, extensions) : pg_get_expr / format_type en dépendent.
set search_path to public, extensions;

with parts as (
  select 'types' as part, count(*) as n, md5(coalesce(string_agg(x, E'\n' order by x collate "C"), '')) as h from (
    select t.typname || ':' || string_agg(e.enumlabel, ',' order by e.enumsortorder) as x
    from pg_type t join pg_namespace n on n.oid = t.typnamespace join pg_enum e on e.enumtypid = t.oid
    where n.nspname = 'public' group by t.typname) s
  union all
  select 'colonnes', count(*), md5(coalesce(string_agg(x, E'\n' order by x collate "C"), '')) from (
    select c.relname || '.' || lpad((row_number() over (partition by c.oid order by a.attnum))::text, 3, '0') || ' ' || a.attname
      || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end
      || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') as x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')) s
  union all
  select 'contraintes', count(*), md5(coalesce(string_agg(x, E'\n' order by x collate "C"), '')) from (
    select c.relname || '.' || k.conname || ' ' || pg_get_constraintdef(k.oid) as x
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
    -- 'n' : contraintes NOT NULL cataloguées depuis PG18 (PGlite) ; déjà
    -- couvertes par la composante « colonnes ».
    where n.nspname = 'public' and k.contype <> 'n') s
  union all
  select 'index', count(*), md5(coalesce(string_agg(x, E'\n' order by x collate "C"), '')) from (
    select indexname || ' ' || indexdef as x from pg_indexes where schemaname = 'public') s
  union all
  select 'fonctions', count(*), md5(coalesce(string_agg(x, E'\n' order by x collate "C"), '')) from (
    select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || md5(pg_get_functiondef(p.oid))
      || ' acl=' || coalesce(p.proacl::text, 'défaut') as x
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f') s
  union all
  select 'politiques', count(*), md5(coalesce(string_agg(x, E'\n' order by x collate "C"), '')) from (
    select tablename || '.' || policyname || ' ' || permissive || ' ' || cmd || ' ' || roles::text
      || ' using=' || coalesce(qual, '') || ' check=' || coalesce(with_check, '') as x
    from pg_policies where schemaname = 'public') s
  union all
  select 'triggers', count(*), md5(coalesce(string_agg(x, E'\n' order by x collate "C"), '')) from (
    select pg_get_triggerdef(t.oid) as x
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid join pg_namespace pn on pn.oid = p.pronamespace
    where not t.tgisinternal and (n.nspname = 'public' or pn.nspname = 'public')) s
  union all
  select 'rls+droits tables', count(*), md5(coalesce(string_agg(x, E'\n' order by x collate "C"), '')) from (
    select c.relname || ' rls=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity
      || ' acl=' || coalesce(c.relacl::text, 'défaut') as x
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'S')) s
)
select part, n, h from parts
union all
select 'total', sum(n), md5(string_agg(part || '=' || h, ';' order by part)) from parts
order by 1;

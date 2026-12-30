-- Objets situés HORS des schémas public et private qui dépendent d'un objet de
-- public ou private (lecture seule du catalogue, BAR-1171). « drop schema …
-- cascade » les supprimerait : la restauration en place doit les recréer.
-- Format : type|schéma|table|nom
with app as (select oid from pg_namespace where nspname in ('public', 'private')),
refs as (
  select d.classid, d.objid, d.objsubid
  from pg_depend d
  where d.deptype in ('n', 'a')
    and (   (d.refclassid = 'pg_class'::regclass and d.refobjid in (select oid from pg_class where relnamespace in (select oid from app)))
         or (d.refclassid = 'pg_proc'::regclass  and d.refobjid in (select oid from pg_proc  where pronamespace in (select oid from app)))
         or (d.refclassid = 'pg_type'::regclass  and d.refobjid in (select oid from pg_type  where typnamespace in (select oid from app))))
)
-- déclencheurs et règles RLS : rattachés à leur table
select 'trigger' as type, n.nspname, c.relname, t.tgname
from refs r join pg_trigger t on r.classid = 'pg_trigger'::regclass and t.oid = r.objid
join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
where n.nspname not in ('public', 'private')
union
select 'policy', n.nspname, c.relname, p.polname
from refs r join pg_policy p on r.classid = 'pg_policy'::regclass and p.oid = r.objid
join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
where n.nspname not in ('public', 'private')
union
select 'constraint', n.nspname, c.relname, k.conname
from refs r join pg_constraint k on r.classid = 'pg_constraint'::regclass and k.oid = r.objid
join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
where n.nspname not in ('public', 'private')
union
-- tout le reste (vue, fonction, colonne typée… d'un autre schéma) : non géré, à traiter à la main
select o.type, o.schema, '', o.identity
from refs r cross join lateral pg_identify_object(r.classid, r.objid, r.objsubid) o
where r.classid not in ('pg_trigger'::regclass, 'pg_policy'::regclass, 'pg_constraint'::regclass, 'pg_namespace'::regclass)
  and o.schema is not null and o.schema not in ('public', 'private')
order by 1, 2, 3, 4;

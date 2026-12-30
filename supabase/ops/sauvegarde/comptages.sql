-- Comptage exact des lignes par table (lecture seule, BAR-1171).
-- Schémas couverts : ceux que la restauration en place remet en état
-- (public, private, supabase_migrations) et auth / storage pour contrôle.
-- Les tables du schéma private (compteurs du vote anonyme, C11) ne sont
-- jamais comptées : seul le nombre de tables apparaît, pas leur contenu.
select n.nspname || '.' || c.relname as table_name,
       case when n.nspname = 'private' then null
            else (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint
       end as lignes
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p')
  and n.nspname in ('public', 'private', 'auth', 'storage', 'supabase_migrations')
order by 1;

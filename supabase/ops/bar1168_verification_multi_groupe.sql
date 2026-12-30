-- BAR-1168 : vérification avant / après les migrations multi-groupe
-- (20261230120000_multi_groupe_base.sql et 20261230140000_multi_groupe_conditions_t.sql),
-- pour la base Test puis la prod.
--
-- LECTURE SEULE : uniquement des SELECT (les comptages passent par
-- query_to_xml). Se lance tel quel AVANT et APRÈS la migration ; on colle les
-- deux sorties dans la tâche de mise en production et on les compare.
-- L'empreinte du schéma se relève à part, avec
-- supabase/tests/harness/schema_fingerprint.sql (même procédure qu'en BAR-70).
--
-- Attendu après la migration, sur la prod :
--   1. « lignes » identique, table par table, au relevé d'avant ;
--   2. « sans_groupe » = 0 partout, et toutes les lignes dans barely-blue ;
--   3. un seul groupe, barely-blue ;
--   4. chaque table à band_id porte band_isolation (restrictive) et
--      aa_band_id_immutable, et aucune n'a d'unicité sans band_id (hors clé
--      primaire id et app_users.email) ; les migrations l'ont déjà vérifié
--      avant de valider. Après la première migration seule, le déclencheur
--      s'appelle encore band_id_immuable.

-- 1. Lignes par table (public et private), avec la répartition par groupe
--    quand la table porte band_id.
with t as (
  select n.nspname as schema, c.relname as tbl,
         exists (select 1 from pg_attribute a
                  where a.attrelid = c.oid and a.attname = 'band_id' and not a.attisdropped) as a_band
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p') and n.nspname in ('public', 'private')
)
select t.schema, t.tbl,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', t.schema, t.tbl), false, true, '')))[1]::text::bigint as lignes,
       case when t.a_band then
         (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I where band_id is null', t.schema, t.tbl), false, true, '')))[1]::text::bigint
       end as sans_groupe,
       case when t.a_band and to_regclass('public.bands') is not null then
         (xpath('/row/r/text()', query_to_xml(format(
           'select coalesce(string_agg(s || '':'' || n, '', '' order by s), '''') as r from ('
           || 'select coalesce(b.slug, ''?'') as s, count(*) as n from %I.%I x left join public.bands b on b.id = x.band_id group by 1) q',
           t.schema, t.tbl), false, true, '')))[1]::text
       end as par_groupe
  from t
 order by t.schema, t.tbl;

-- 2. Groupes (null avant la migration : la table bands n'existe pas encore).
select case when to_regclass('public.bands') is not null then
         (xpath('/row/r/text()', query_to_xml(
           'select coalesce(string_agg(slug || '' ('' || name || '')'', '', '' order by slug), '''') as r from public.bands',
           false, true, '')))[1]::text
       end as groupes;

-- 3. Garde-fous par table à band_id (vide avant la migration).
select format('%I.%I', n.nspname, c.relname) as tbl,
       c.relrowsecurity as rls,
       exists (select 1 from pg_policy p
                where p.polrelid = c.oid and p.polname = 'band_isolation' and not p.polpermissive) as band_isolation,
       (select string_agg(g.tgname, ',' order by g.tgname) from pg_trigger g
         where g.tgrelid = c.oid and g.tgname in ('aa_band_id_immutable', 'band_id_immuable')
           and g.tgenabled = 'O') as declencheur_immuabilite,
       (select a.attnotnull from pg_attribute a
         where a.attrelid = c.oid and a.attname = 'band_id' and not a.attisdropped) as band_id_not_null,
       (select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_attribute a
          on a.attrelid = d.adrelid and a.attnum = d.adnum
         where a.attrelid = c.oid and a.attname = 'band_id') as defaut
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind = 'r' and n.nspname in ('public', 'private')
   and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'band_id' and not a.attisdropped)
 order by 1;

-- 4. Résumé : une ligne, à comparer d'un coup d'œil.
select count(*) filter (where n.nspname in ('public', 'private')) as tables,
       count(*) filter (where exists (select 1 from pg_attribute a
                                       where a.attrelid = c.oid and a.attname = 'band_id' and not a.attisdropped)) as tables_a_band_id,
       (select count(*) from pg_policy p where p.polname = 'band_isolation') as politiques_band_isolation,
       (select count(*) from pg_trigger g where g.tgname = 'aa_band_id_immutable') as declencheurs_aa_band_id_immutable,
       (select count(*) from pg_trigger g where g.tgname = 'band_id_immuable') as declencheurs_band_id_immuable_ancien,
       to_regprocedure('public.current_band_id()') is not null as current_band_id,
       to_regprocedure('public.band_public_name(text)') is not null as band_public_name
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind in ('r', 'p') and n.nspname in ('public', 'private');

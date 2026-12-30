-- BAR-1168 : mode « un seul groupe » des tests historiques (src/test/rls/barNNN).
--
-- Ces tests ont été écrits avant le multi-groupe : leurs jeux de données sont
-- insérés en superutilisateur, sans JWT et sans band_id. Sur le schéma
-- multi-groupe, le défaut current_band_id() y vaut null et l'insertion échoue
-- (not null), comme le veut le contrat pour service_role.
--
-- Pour qu'ils continuent de vérifier le comportement d'un groupe (votes,
-- clôture, publications…) sur le schéma final, ce script range par défaut
-- toute nouvelle ligne dans Barely Blue, comme les données de la prod au moment
-- de la reprise. Il ne sert QU'AUX TESTS, après le rejeu des migrations : en
-- base, le défaut reste current_band_id(). Sans effet si la table bands
-- n'existe pas (rejeu arrêté avant 20261230120000).
--
-- L'étanchéité entre groupes est prouvée ailleurs, sans ce script
-- (bar1169_etancheite.test.ts, bar1168_multi_groupe.test.ts).
do $$
declare
  v_band uuid;
  r record;
begin
  if to_regclass('public.bands') is null then
    return;
  end if;
  select b.id into v_band from public.bands b where b.slug = 'barely-blue';
  for r in
    select c.oid::regclass as tbl
      from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where a.attname = 'band_id' and not a.attisdropped and c.relkind = 'r'
       and n.nspname in ('public', 'private') and c.relname <> 'bands'
  loop
    execute format('alter table %s alter column band_id set default %L', r.tbl, v_band);
  end loop;
end;
$$;

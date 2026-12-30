-- Retour arrière de 20261230235000_app_users_adresse_normalisee (BAR-1316).
--
-- Rend exactement le schéma d'avant : retire la contrainte
-- app_users_email_normalisee et remet supprimer_groupe de 20261230200000
-- (rapprochement des identités et des comptes Auth par lower()), avec les
-- droits de 20261230230000 (postgres seulement). Aucune donnée n'est touchée.
--
-- ATTENTION : ce retour arrière complet défait le durcissement de BAR-1316
-- (supprimer_groupe rapproche de nouveau les comptes par lower(), sans
-- contrainte de casse sur les fiches). À préférer : corriger en avant.
-- Si seule la contrainte gêne (une écriture légitime refusée), n'en faire
-- qu'une migration qui retire la contrainte (première instruction
-- ci-dessous) et garder supprimer_groupe à l'égalité exacte, qui ne dépend
-- pas de la contrainte.
--
-- En prod, ce script s'exécute sous forme d'une NOUVELLE migration (BAR-1153).

begin;

alter table public.app_users drop constraint if exists app_users_email_normalisee;

-- Corps repris à l'identique de 20261230200000_multi_groupe_fonctions_support.sql.
create or replace function public.supprimer_groupe(p_slug text)
returns table (nom_table text, lignes bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_plateforme text[] := array['pg_catalog', 'information_schema', 'pg_toast', 'auth', 'extensions',
    'storage', 'realtime', 'vault', 'graphql', 'graphql_public', 'net', 'cron', 'supabase_functions',
    'pgsodium', 'pgsodium_masks', 'supabase_migrations'];
  v_band uuid;
  v_slug text;
  v_tables regclass[];
  v_restantes regclass[];
  v_suivante regclass;
  v_t regclass;
  v_n bigint;
  v_comptes jsonb := '{}'::jsonb;
  v_emails text[];
  v_uids uuid[];
  v_n_identites bigint;
  v_n_auth bigint;
begin
  select b.id, b.slug into v_band, v_slug
    from public.bands b
   where b.slug = p_slug
     for update;
  if v_band is null then
    raise exception 'band_not_found'
      using errcode = 'P0002', hint = 'Aucun groupe ne porte ce slug.';
  end if;
  if v_slug = 'barely-blue' or v_band = 'b1ae0b1e-0000-4000-8000-000000000001'::uuid then
    raise exception 'band_protected'
      using errcode = '42501', hint = 'Barely Blue est exclu des fonctions de support de la bêta.';
  end if;

  -- auth.uid() nulle jusqu'à la fin de la transaction : aucune entrée de
  -- journal n'est attribuée à l'appelant (et rangée dans le groupe en cours de
  -- suppression). claim.sub (ancien réglage de PostgREST) n'est vidé que s'il
  -- est renseigné.
  perform pg_catalog.set_config('request.jwt.claims', '{}', true);
  if coalesce(pg_catalog.current_setting('request.jwt.claim.sub', true), '') <> '' then
    perform pg_catalog.set_config('request.jwt.claim.sub', '', true);
  end if;

  -- Tables qui portent des données de groupe : colonne band_id, hors schémas
  -- de la plateforme (même périmètre que le contrôle final de BAR-1168).
  select pg_catalog.array_agg(c.oid::regclass order by c.oid::regclass::text)
    into v_tables
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'band_id' and not a.attisdropped
   where c.relkind in ('r', 'p') and not c.relispartition
     and n.nspname not like 'pg\_%' and n.nspname <> all (v_plateforme)
     and c.oid <> 'public.bands'::regclass;

  foreach v_t in array v_tables loop
    execute pg_catalog.format('select pg_catalog.count(*) from %s where band_id = $1', v_t) into v_n using v_band;
    v_comptes := v_comptes || pg_catalog.jsonb_build_object(v_t::text, v_n);
  end loop;

  select coalesce(pg_catalog.array_agg(pg_catalog.lower(u.email)), '{}') into v_emails
    from public.app_users u where u.band_id = v_band;
  select coalesce(pg_catalog.array_agg(i.auth_uid), '{}'), pg_catalog.count(*) into v_uids, v_n_identites
    from public.app_user_identities i where pg_catalog.lower(i.email) = any (v_emails);
  select pg_catalog.count(*) into v_n_auth
    from auth.users au
   where au.id = any (v_uids) or pg_catalog.lower(au.email) = any (v_emails);

  -- Décisions d'abord : versions, éléments, options, bulletins, participations,
  -- résultats, commentaires, compteurs anonymes et reprises suivent par cascade.
  delete from public.decisions d where d.band_id = v_band;

  -- Autres tables, enfants avant parents. app_users vient après (étape
  -- suivante) : les tables qui la référencent sont donc déjà vides.
  v_restantes := pg_catalog.array_remove(pg_catalog.array_remove(v_tables,
    'public.decisions'::regclass), 'public.app_users'::regclass);
  while pg_catalog.cardinality(v_restantes) > 0 loop
    -- Une table qu'aucune autre table restante ne référence…
    select t into v_suivante
      from pg_catalog.unnest(v_restantes) as t
     where not exists (select 1 from pg_catalog.pg_constraint k
                        where k.contype = 'f' and k.confrelid = t and k.conrelid <> t
                          and k.conrelid = any (v_restantes))
     order by t::text
     limit 1;
    -- …sinon (cycle), une table que seules des clés en cascade ou en mise à
    -- null référencent encore.
    if v_suivante is null then
      select t into v_suivante
        from pg_catalog.unnest(v_restantes) as t
       where not exists (select 1 from pg_catalog.pg_constraint k
                          where k.contype = 'f' and k.confrelid = t and k.conrelid <> t
                            and k.conrelid = any (v_restantes) and k.confdeltype in ('a', 'r'))
       order by t::text
       limit 1;
    end if;
    if v_suivante is null then
      raise exception 'band_delete_order_unresolved'
        using errcode = 'P0001', hint = 'Ordre de suppression introuvable : rien n''a été supprimé.';
    end if;
    execute pg_catalog.format('delete from %s where band_id = $1', v_suivante) using v_band;
    v_restantes := pg_catalog.array_remove(v_restantes, v_suivante);
    v_suivante := null;
  end loop;

  -- Fiches du groupe (app_user_identities suit par cascade).
  delete from public.app_users u where u.band_id = v_band;

  -- Comptes Auth des membres (adresse et connexions) : par l'identité qui les
  -- relie à une fiche du groupe, ou par l'adresse d'une fiche du groupe.
  -- app_users.email est unique dans toute la base (G2) : aucun compte d'un
  -- autre groupe n'est concerné.
  delete from auth.users au
   where au.id = any (v_uids) or pg_catalog.lower(au.email) = any (v_emails);

  -- Contrôle : plus aucune ligne du groupe, nulle part.
  foreach v_t in array v_tables loop
    execute pg_catalog.format('select pg_catalog.count(*) from %s where band_id = $1', v_t) into v_n using v_band;
    if v_n > 0 then
      raise exception 'band_delete_incomplete'
        using errcode = 'P0001', hint = 'Des lignes du groupe subsistent : rien n''a été supprimé.';
    end if;
  end loop;

  delete from public.bands b where b.id = v_band;

  return query
  select x.nom, x.nombre
    from (
      select e.key as nom, e.value::bigint as nombre
        from pg_catalog.jsonb_each_text(v_comptes) as e
      union all select 'public.app_user_identities', v_n_identites
      union all select 'auth.users', v_n_auth
      union all select 'public.bands', 1::bigint
    ) x
   order by x.nom;
end;
$$;

revoke all on function public.supprimer_groupe(text) from public, anon, authenticated, service_role;

commit;

-- BAR-1316 (revue sécurité de Charles, BAR-1315) : l'adresse d'une fiche est
-- normalisée en base, et supprimer_groupe ne rapproche plus les comptes que par
-- adresse exacte.
--
--   1. Contrainte app_users_email_normalisee : l'adresse d'une fiche est en
--      minuscules et ne contient aucun caractère blanc (ni au début, ni à la
--      fin, ni au milieu). Avec la clé primaire app_users_pkey (égalité
--      exacte), deux fiches ne peuvent plus porter la même adresse à la casse
--      près : G2 (une adresse, un seul groupe) ne dépend plus du front. La
--      règle vaut pour tous les rôles, admin et éditeur SQL compris.
--      Pas d'index unique sur lower(email) : il serait refusé par le contrôle
--      G6 (toute unicité inclut band_id, sauf app_users_pkey), et la
--      contrainte le rend inutile.
--      Données vérifiées en lecture le 30/12/2026, base de test et prod :
--      aucune fiche hors règle. Sinon l'ajout échoue et rien n'est appliqué.
--   2. supprimer_groupe : identités et comptes Auth rapprochés par ÉGALITÉ
--      EXACTE avec les adresses des fiches du groupe. L'identité porte
--      l'adresse exacte de sa fiche (app_user_identities_email_fkey) et celle
--      de son compte Auth (app_user_identities_enforce_auth_email). Le
--      rapprochement ne dépend donc plus de la contrainte 1 : même sans elle,
--      un compte d'un autre groupe dont l'adresse ne diffère que par la casse
--      n'est pas touché.
--
-- creer_groupe compare encore en lower() : avec la contrainte 1, c'est la même
-- chose qu'une égalité exacte sur l'adresse déjà mise en minuscules.
--
-- Tests : src/test/rls/bar1316_adresse_normalisee.test.ts.
-- Retour arrière : supabase/rollback/20261230235000_app_users_adresse_normalisee_rollback.sql.

begin;

-- 1. Adresse normalisée ----------------------------------------------------------

alter table public.app_users drop constraint if exists app_users_email_normalisee;
alter table public.app_users
  add constraint app_users_email_normalisee
  check (email = pg_catalog.lower(email) and email !~ '[[:space:]]');

comment on constraint app_users_email_normalisee on public.app_users is
  'BAR-1316 : adresse en minuscules, sans caractère blanc. Avec app_users_pkey, une adresse '
  'appartient à une seule fiche, donc à un seul groupe (G2), quelle que soit la casse saisie.';

-- 2. supprimer_groupe : rapprochement exact --------------------------------------
--
-- Corps repris de 20261230200000_multi_groupe_fonctions_support.sql ; seuls
-- changent la collecte des adresses, des identités et des comptes Auth (égalité
-- exacte au lieu de lower()) et le commentaire de la suppression des comptes.
-- create or replace garde les droits de 20261230230000 (postgres seulement),
-- revérifiés par le contrôle final.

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

  -- Adresses EXACTES des fiches du groupe (BAR-1316) : aucune mise en
  -- minuscules, qui rapprocherait le compte d'un autre groupe dont l'adresse
  -- ne diffère que par la casse.
  select coalesce(pg_catalog.array_agg(u.email), '{}') into v_emails
    from public.app_users u where u.band_id = v_band;
  select coalesce(pg_catalog.array_agg(i.auth_uid), '{}'), pg_catalog.count(*) into v_uids, v_n_identites
    from public.app_user_identities i where i.email = any (v_emails);
  select pg_catalog.count(*) into v_n_auth
    from auth.users au
   where au.id = any (v_uids) or au.email = any (v_emails);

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
  -- relie à une fiche du groupe (clé étrangère exacte vers app_users.email), ou
  -- par l'adresse EXACTE d'une fiche du groupe (compte jamais relié). Une
  -- adresse n'a qu'une fiche (app_users_pkey) : aucun compte d'un autre groupe
  -- n'est concerné, y compris quand son adresse ne diffère que par la casse.
  delete from auth.users au
   where au.id = any (v_uids) or au.email = any (v_emails);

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

-- 3. Contrôle final : sinon rien n'est appliqué -----------------------------------
do $$
declare
  v_f regprocedure := 'public.supprimer_groupe(text)'::regprocedure;
  v_def text;
begin
  if not exists (select 1 from pg_catalog.pg_constraint k
                  where k.conrelid = 'public.app_users'::regclass
                    and k.conname = 'app_users_email_normalisee'
                    and k.contype = 'c' and k.convalidated) then
    raise exception 'BAR-1316 : contrainte app_users_email_normalisee absente ou non validée';
  end if;

  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = v_f and p.prosecdef
                    and (coalesce(p.proconfig, '{}') @> array['search_path=""']
                         or coalesce(p.proconfig, '{}') @> array['search_path='])) then
    raise exception 'BAR-1316 : supprimer_groupe doit rester security definer avec search_path vide';
  end if;
  if exists (select 1 from pg_catalog.pg_proc p,
                    pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
              where p.oid = v_f and x.grantee = 0 and x.privilege_type = 'EXECUTE')
     or pg_catalog.has_function_privilege('anon', v_f, 'execute')
     or pg_catalog.has_function_privilege('authenticated', v_f, 'execute')
     or pg_catalog.has_function_privilege('service_role', v_f, 'execute') then
    raise exception 'BAR-1316 : supprimer_groupe ne doit être exécutable que par postgres';
  end if;

  -- Plus aucun rapprochement d'adresse par lower() dans la fonction.
  v_def := pg_catalog.pg_get_functiondef(v_f);
  if v_def ~* 'lower\s*\(' then
    raise exception 'BAR-1316 : supprimer_groupe rapproche encore des adresses par lower()';
  end if;
end;
$$;

commit;

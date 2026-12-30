-- BAR-1193, revue sécurité de Charles (BAR-1251, point 2) : un refus de
-- creer_groupe ne lève plus d'erreur.
--
-- Pourquoi : avec log_min_error_statement = error, une ERROR fait journaliser
-- le texte de l'appel, donc le vrai nom du groupe et l'adresse du premier
-- admin. Ces journaux sont lisibles avec l'outil query-logs. Un appel qui se
-- termine sans erreur n'est pas journalisé.
--
--   1. creer_groupe renvoie une ligne (resultat, band_id) :
--        ('ok', id du groupe) si le groupe est créé ;
--        (code du refus, null) sinon, et rien n'est créé. Codes :
--        band_slug_invalid, band_slug_reserved, band_slug_taken,
--        band_name_invalid, band_admin_email_invalid, band_admin_email_taken,
--        band_admin_name_invalid.
--      Une course perdue (slug ou adresse pris par un autre appel entre la
--      vérification et l'insertion) est rattrapée et renvoie le même code :
--      l'erreur d'unicité, dont le détail cite la valeur, ne remonte pas.
--      Seule une erreur imprévue lève encore une exception. Aucun message
--      (notice, warning…) n'est émis.
--   2. execute retiré à service_role sur creer_groupe et supprimer_groupe
--      (recommandation de Charles) : elles ne s'exécutent que depuis l'éditeur
--      SQL du tableau de bord (postgres). Une requête /rpc, même avec la clé
--      service-role, ne peut ni créer ni effacer un groupe. releve_beta garde
--      service_role pour la routine hebdomadaire de Jerome.
--
-- Modèle de l'appel pour l'utilisateur (procédure BAR-1171). Les valeurs sont
-- entre dollars : une apostrophe (« L'Écho ») ne casse pas la requête.
--   select * from public.creer_groupe(
--     $v$beta1$v$,
--     $v$Nom du groupe$v$,
--     $v$adresse du premier admin$v$,
--     $v$Prénom du premier admin$v$
--   );
--
-- Tests : src/test/rls/bar1193_support_beta.test.ts.
-- Retour arrière : supabase/rollback/20261230230000_creer_groupe_refus_sans_erreur_rollback.sql.

begin;

-- Le type de retour change (uuid → table) : create or replace ne suffit pas.
drop function public.creer_groupe(text, text, text, text);

create function public.creer_groupe(
  p_slug text,
  p_nom text,
  p_admin_email text,
  p_admin_nom text
)
returns table (resultat text, band_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- Espaces de début et de fin retirés (y compris tabulations et retours à la
  -- ligne d'un copier-coller) ; adresse en minuscules, comme à la connexion.
  v_nom text := pg_catalog.regexp_replace(p_nom, '^\s+|\s+$', '', 'g');
  v_email text := pg_catalog.lower(pg_catalog.regexp_replace(p_admin_email, '^\s+|\s+$', '', 'g'));
  v_admin text := pg_catalog.regexp_replace(p_admin_nom, '^\s+|\s+$', '', 'g');
  v_refus text;
  v_band uuid;
  v_contrainte text;
begin
  -- Refus prévus, dans l'ordre : le premier qui s'applique est renvoyé.
  v_refus := case
    -- Slug : étiquette DNS du sous-domaine <slug>.band-manager.org. Règle de
    -- la procédure (BAR-1171) : 3 à 30 caractères [a-z0-9-], sans tiret au
    -- début ni à la fin ; plus stricte que la contrainte bands_slug_format.
    when p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'
      then 'band_slug_invalid'
    -- Liste réservée de la contrainte bands_slug_reserved, complétée par celle
    -- de la procédure (BAR-1171).
    when p_slug = any (array['www', 'app', 'api', 'auth', 'admin', 'mail', 'smtp', 'support', 'test',
                             'dev', 'staging', 'preview', 'status', 'barely-blue'])
      then 'band_slug_reserved'
    when exists (select 1 from public.bands b where b.slug = p_slug)
      then 'band_slug_taken'
    when v_nom is null or v_nom = '' or pg_catalog.char_length(v_nom) > 100
      then 'band_name_invalid'
    when v_email is null or pg_catalog.char_length(v_email) > 254
         or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
      then 'band_admin_email_invalid'
    -- G2 : une adresse appartient à un seul groupe (app_users.email est unique
    -- dans toute la base). Le code ne dit pas dans quel groupe.
    when exists (select 1 from public.app_users u where pg_catalog.lower(u.email) = v_email)
      then 'band_admin_email_taken'
    when v_admin is null or v_admin = '' or pg_catalog.char_length(v_admin) > 40
      then 'band_admin_name_invalid'
  end;

  if v_refus is not null then
    return query select v_refus, null::uuid;
    return;
  end if;

  begin
    insert into public.bands (slug, name)
    values (p_slug, v_nom)
    returning id into v_band;

    insert into public.app_users (band_id, email, name, role, is_active)
    values (v_band, v_email, v_admin, 'admin', true);
  exception
    when unique_violation then
      -- Course perdue : le bloc est annulé (rien n'est créé) et l'erreur ne
      -- remonte pas. Une autre contrainte d'unicité est imprévue : l'erreur
      -- remonte telle quelle.
      get stacked diagnostics v_contrainte = constraint_name;
      if v_contrainte = 'bands_slug_key' then
        return query select 'band_slug_taken'::text, null::uuid;
        return;
      elsif v_contrainte in ('app_users_pkey', 'app_users_email_band_id_key') then
        return query select 'band_admin_email_taken'::text, null::uuid;
        return;
      end if;
      raise;
  end;

  return query select 'ok'::text, v_band;
end;
$$;

comment on function public.creer_groupe(text, text, text, text) is
  'BAR-1193 : crée un groupe (bands) et la fiche de son premier admin (app_users, admin actif, '
  'adresse en minuscules), en une transaction. Renvoie (resultat, band_id) : (''ok'', id) ou '
  '(code du refus, null), sans lever d''erreur pour un refus prévu (rien n''est journalisé). '
  'Exécutée par l''utilisateur dans l''éditeur SQL (procédure BAR-1171 §2), valeurs entre $v$. '
  'postgres seulement.';

revoke all on function public.creer_groupe(text, text, text, text) from public, anon, authenticated, service_role;

revoke all on function public.supprimer_groupe(text) from service_role;

comment on function public.supprimer_groupe(text) is
  'BAR-1193 (G23) : supprime toutes les lignes d''un groupe (tables à band_id lues dans le catalogue), '
  'ses fiches, les comptes Auth de ses membres et sa ligne bands ; refuse barely-blue ; renvoie des '
  'comptages par table. Tout ou rien. Jamais sans décision écrite de Hugo sur une tâche dédiée, '
  'après information de Tom. postgres seulement.';

-- Contrôle final : sinon rien n'est appliqué ---------------------------------------
do $$
declare
  r record;
  v_n int := 0;
begin
  for r in
    select p.oid::regprocedure as f, p.prosecdef as sd, coalesce(p.proconfig, '{}') as cfg,
           exists (select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
                    where x.grantee = 0 and x.privilege_type = 'EXECUTE') as pour_public,
           p.oid = 'public.releve_beta(text)'::regprocedure as pour_routine
      from pg_catalog.pg_proc p
     where p.oid in ('public.creer_groupe(text, text, text, text)'::regprocedure,
                     'public.releve_beta(text)'::regprocedure,
                     'public.supprimer_groupe(text)'::regprocedure)
  loop
    v_n := v_n + 1;
    if not r.sd or not (r.cfg @> array['search_path=""'] or r.cfg @> array['search_path=']) then
      raise exception 'BAR-1193 : % doit être security definer avec search_path vide', r.f;
    end if;
    if r.pour_public
       or pg_catalog.has_function_privilege('anon', r.f, 'execute')
       or pg_catalog.has_function_privilege('authenticated', r.f, 'execute') then
      raise exception 'BAR-1193 : % ne doit être exécutable ni par public, ni par anon, ni par authenticated', r.f;
    end if;
    -- service_role : releve_beta seulement (routine hebdomadaire).
    if pg_catalog.has_function_privilege('service_role', r.f, 'execute') <> r.pour_routine then
      raise exception 'BAR-1193 : service_role ne doit exécuter que releve_beta (%)', r.f;
    end if;
  end loop;
  if v_n <> 3 then
    raise exception 'BAR-1193 : % fonction(s) de support trouvée(s) sur 3', v_n;
  end if;
end;
$$;

commit;

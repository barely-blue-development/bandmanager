-- BAR-1193 (parent BAR-1167) : fonctions de support de la bêta multi-groupe.
-- Décidé sur BAR-1188 (points 3 et 5) et BAR-1171 (procédure d'embarquement).
-- But : ni le nom réel du groupe testeur ni une adresse e-mail ne passent par
-- une tâche, un journal de run ou le dépôt.
--
--   1. public.creer_groupe(slug, nom, adresse du premier admin, nom du premier
--      admin) : crée le groupe et la fiche admin active, renvoie l'id du groupe
--      et rien d'autre. Exécutée par l'utilisateur dans l'éditeur SQL du
--      tableau de bord, avec les vraies valeurs ; l'équipe ne fournit que le slug.
--   2. public.releve_beta(slug) : relevé hebdomadaire, compteurs seulement,
--      limité au groupe demandé ; refuse barely-blue. Seule lecture des données
--      du groupe testeur autorisée aux agents (BAR-1165 §3).
--   3. public.supprimer_groupe(slug) : départ du groupe testeur (G23). Supprime
--      toutes ses lignes, ses fiches, les comptes Auth de ses membres, puis sa
--      ligne bands ; refuse barely-blue ; renvoie des comptages par table.
--      Jamais appelée sans décision écrite de Hugo sur une tâche dédiée, après
--      information de Tom.
--
-- Règles communes : security definer, search_path vide, execute révoqué pour
-- public, anon et authenticated (postgres, propriétaire, et service_role
-- seulement). Elles restent donc hors de la liste figée des fonctions exposées
-- (G9, bar1169_etancheite.test.ts), qui échoue si l'une d'elles le devient.
-- Aucun message d'erreur ne contient le nom du groupe, une adresse ou un nom.
--
-- Tests : src/test/rls/bar1193_support_beta.test.ts.
-- Retour arrière : supabase/rollback/20261230200000_multi_groupe_fonctions_support_rollback.sql.

begin;

-- 1. Création d'un groupe et de son premier admin -------------------------------

-- Rejeu de la chaîne multi-groupe (bar1168_multi_groupe.test.ts) : après
-- 20261230230000, creer_groupe renvoie une table, et create or replace ne peut
-- pas changer un type de retour. Sans effet sur une base où elle n'existe pas.
drop function if exists public.creer_groupe(text, text, text, text);

create or replace function public.creer_groupe(
  p_slug text,
  p_nom text,
  p_admin_email text,
  p_admin_nom text
)
returns uuid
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
  v_band uuid;
begin
  -- Slug : étiquette DNS du sous-domaine <slug>.band-manager.org. Règle de la
  -- procédure (BAR-1171) : 3 à 30 caractères [a-z0-9-], sans tiret au début ni
  -- à la fin ; plus stricte que la contrainte bands_slug_format, qui reste le
  -- dernier rempart.
  if p_slug is null or p_slug !~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$' then
    raise exception 'band_slug_invalid'
      using errcode = '22023',
            hint = 'Slug : 3 à 30 caractères parmi a-z, 0-9 et -, sans tiret au début ni à la fin.';
  end if;
  -- Liste réservée de la contrainte bands_slug_reserved, complétée par celle de
  -- la procédure (BAR-1171).
  if p_slug = any (array['www', 'app', 'api', 'auth', 'admin', 'mail', 'smtp', 'support', 'test',
                         'dev', 'staging', 'preview', 'status', 'barely-blue']) then
    raise exception 'band_slug_reserved'
      using errcode = '22023', hint = 'Ce slug est réservé.';
  end if;
  if exists (select 1 from public.bands b where b.slug = p_slug) then
    raise exception 'band_slug_taken'
      using errcode = '23505', hint = 'Un groupe porte déjà ce slug.';
  end if;

  if v_nom is null or v_nom = '' or pg_catalog.char_length(v_nom) > 100 then
    raise exception 'band_name_invalid'
      using errcode = '22023', hint = 'Nom du groupe : 1 à 100 caractères.';
  end if;

  if v_email is null or pg_catalog.char_length(v_email) > 254
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'band_admin_email_invalid'
      using errcode = '22023', hint = 'Adresse du premier admin invalide (une seule adresse, sans espace).';
  end if;
  -- G2 : une adresse appartient à un seul groupe (app_users.email est unique
  -- dans toute la base). Message neutre : il ne dit pas dans quel groupe.
  if exists (select 1 from public.app_users u where pg_catalog.lower(u.email) = v_email) then
    raise exception 'band_admin_email_taken'
      using errcode = '23505', hint = 'Cette adresse a déjà une fiche dans un groupe.';
  end if;

  if v_admin is null or v_admin = '' or pg_catalog.char_length(v_admin) > 40 then
    raise exception 'band_admin_name_invalid'
      using errcode = '22023', hint = 'Nom du premier admin : 1 à 40 caractères.';
  end if;

  insert into public.bands (slug, name)
  values (p_slug, v_nom)
  returning id into v_band;

  insert into public.app_users (band_id, email, name, role, is_active)
  values (v_band, v_email, v_admin, 'admin', true);

  return v_band;
end;
$$;

comment on function public.creer_groupe(text, text, text, text) is
  'BAR-1193 : crée un groupe (bands) et la fiche de son premier admin (app_users, admin actif, '
  'adresse en minuscules), en une transaction. Renvoie seulement l''id du groupe. Exécutée par '
  'l''utilisateur dans l''éditeur SQL (procédure BAR-1171 §2). postgres et service_role seulement.';

revoke all on function public.creer_groupe(text, text, text, text) from public, anon, authenticated;
grant execute on function public.creer_groupe(text, text, text, text) to service_role;

-- 2. Relevé hebdomadaire de la bêta : compteurs seulement ----------------------
--
-- Période : les 7 jours calendaires (heure de Paris) qui précèdent le jour de
-- l'appel, de 00:00 à 00:00. Deux relevés lancés le même jour de la semaine se
-- suivent sans trou ni recouvrement. Exception : « membres_actifs_7_jours »
-- compte aussi le jour de l'appel (app_user_identities ne garde que la
-- dernière connexion).
--
-- Indicateurs (tableau de BAR-1161 §3) :
--   periode_premier_jour, periode_dernier_jour   AAAAMMJJ
--   membres_actifs                    fiches actives du groupe
--   membres_actifs_connectes          dont le compte s'est connecté au moins une fois (activation)
--   membres_actifs_7_jours            fiches actives connectées ou auteures d'une action dans le journal
--   concerts_crees, concerts_modifies fiches concert créées / modifiées par un membre (journal d'activité)
--   decisions_creees_<système>        décisions créées (hors brouillons), par système de vote
--   decisions_closes_<système>        décisions closes dans la période
--   participation_votants_<système>   somme des votants de ces décisions closes
--   participation_membres_<système>   somme des membres actifs à leur clôture
--   disponibilites_reponses           premières réponses aux Disponibilités dans la période
--   disponibilites_delai_median_heures  médiane (heures, 1 décimale) entre création de la décision et réponse
--   checklist_materiel_coche          éléments de matériel cochés
--   checklists_terminees              checklists de préparation terminées
--   checklists_concerts_passes        checklists des concerts joués dans la période
--   checklists_concerts_passes_terminees  dont terminées avant le concert
--   membres_abonnes, appareils_abonnes, appareils_ios, appareils_android, appareils_autres
--   rappels_j14|j7|j1_membres_concernes  paires (concert, membre actif) dont l'échéance tombe dans
--                                         la période, checklist non terminée avant ce jour
--   rappels_j14|j7|j1_attendus        dont membres abonnés aux notifications (aujourd'hui)
--   rappels_j14|j7|j1_envoyes         dont rappel horodaté
--   Ratios : envoyés / attendus (critère de 90 %) et attendus / concernés (couverture).
--
-- Confidentialité (revue Charles) : aucune valeur ne désigne une personne, une
-- ligne ou un contenu (ni nom, ni e-mail, ni titre, ni montant, ni
-- identifiant), aucun détail par décision ni par membre. Le vote anonyme : la
-- fonction ne lit ni les compteurs (private.decision_anonymous_tallies), ni le
-- résultat (tally, verdict), ni le contenu d'un bulletin (choice, vote) ; de
-- decision_participations, elle ne lit que la date, pour un délai médian
-- toutes décisions confondues.

create or replace function public.releve_beta(p_slug text)
returns table (indicateur text, valeur numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_band uuid;
  v_slug text;
  v_aujourdhui date := (pg_catalog.now() at time zone 'Europe/Paris')::date;
  v_premier_jour date := (pg_catalog.now() at time zone 'Europe/Paris')::date - 7;
  v_debut timestamptz := ((pg_catalog.now() at time zone 'Europe/Paris')::date - 7)::timestamp at time zone 'Europe/Paris';
  v_fin timestamptz := ((pg_catalog.now() at time zone 'Europe/Paris')::date)::timestamp at time zone 'Europe/Paris';
begin
  select b.id, b.slug into v_band, v_slug from public.bands b where b.slug = p_slug;
  if v_band is null then
    raise exception 'band_not_found'
      using errcode = 'P0002', hint = 'Aucun groupe ne porte ce slug.';
  end if;
  -- Les données de Barely Blue n'entrent jamais dans les chiffres de la bêta.
  if v_slug = 'barely-blue' or v_band = 'b1ae0b1e-0000-4000-8000-000000000001'::uuid then
    raise exception 'band_protected'
      using errcode = '42501', hint = 'Barely Blue est exclu des fonctions de support de la bêta.';
  end if;

  return query
  with membres as (
    select u.email
      from public.app_users u
     where u.band_id = v_band and u.is_active
  ),
  identites as (
    select i.auth_uid, i.last_login_at
      from public.app_user_identities i
      join membres m on m.email = i.email
  ),
  abonnements as (
    select s.app_user_email, s.user_agent
      from public.push_subscriptions s
      join membres m on m.email = s.app_user_email
     where s.band_id = v_band
  ),
  journal as (
    select l.entity_type, l.event_type, l.entity_id
      from public.activity_log l
     where l.band_id = v_band and l.occurred_at >= v_debut and l.occurred_at < v_fin
  ),
  resultats as (
    select r.vote_system, r.voters_count, r.active_members_count
      from public.decision_results r
     where r.band_id = v_band and not r.migrated
       and r.closed_at >= v_debut and r.closed_at < v_fin
  ),
  -- Première réponse de chaque membre à chaque décision Disponibilités :
  -- bulletin nominatif (decision_votes) ou participation anonyme
  -- (decision_participations), dates seulement.
  reponses as (
    select x.decision_id, x.votant, pg_catalog.min(x.repondu_le) as repondu_le
      from (
        select v.decision_id, coalesce(v.voter_email, v.user_id::text) as votant, v.created_at as repondu_le
          from public.decision_votes v
         where v.band_id = v_band
        union all
        select p.decision_id, p.voter_email, p.created_at
          from public.decision_participations p
         where p.band_id = v_band
      ) x
     group by x.decision_id, x.votant
  ),
  delais as (
    select pg_catalog.date_part('epoch', r.repondu_le - d.created_at) / 3600.0 as heures
      from reponses r
      join public.decisions d on d.id = r.decision_id and d.band_id = v_band
     where d.vote_system = 'availability'::public.decision_vote_system
       and r.repondu_le >= v_debut and r.repondu_le < v_fin
  ),
  checklists_passees as (
    select s.completed_at, c.date_start
      from public.concert_preparation_member_statuses s
      join public.concerts c on c.id = s.concert_id and c.band_id = v_band
     where s.band_id = v_band
       and c.date_start >= v_debut and c.date_start < v_fin
       and (c.status is null or c.status not in ('cancelled', 'refused'))
  ),
  -- Rappels J-14 / J-7 / J-1 (BAR-335) : échéance en jour calendaire de Paris,
  -- concerts ni annulés ni refusés, membres actifs dont la checklist n'était
  -- pas terminée au début du jour de l'échéance.
  echeances as (
    select c.id as concert_id, e.n,
           (c.date_start at time zone 'Europe/Paris')::date - e.n as jour
      from public.concerts c
     cross join (values (14), (7), (1)) as e(n)
     where c.band_id = v_band
       and (c.status is null or c.status not in ('cancelled', 'refused'))
  ),
  paires as (
    select e.n,
           exists (select 1 from abonnements a where a.app_user_email = m.email) as abonne,
           case e.n
             when 14 then s.reminder_sent_14_days_at
             when 7 then s.reminder_sent_7_days_at
             else s.reminder_sent_1_day_at
           end is not null as envoye
      from echeances e
     cross join membres m
      left join public.concert_preparation_member_statuses s
        on s.concert_id = e.concert_id and s.member_email = m.email and s.band_id = v_band
     where e.jour >= v_premier_jour and e.jour < v_aujourdhui
       and (s.completed_at is null or s.completed_at >= (e.jour::timestamp at time zone 'Europe/Paris'))
  ),
  systemes as (
    select s.systeme, s.rang::int as rang
      from pg_catalog.unnest(pg_catalog.enum_range(null::public.decision_vote_system)) with ordinality as s(systeme, rang)
  ),
  lignes (rang, nom, nombre) as (
    select 1, 'periode_premier_jour', pg_catalog.to_char(v_premier_jour, 'YYYYMMDD')::numeric
    union all select 2, 'periode_dernier_jour', pg_catalog.to_char(v_aujourdhui - 1, 'YYYYMMDD')::numeric
    union all select 10, 'membres_actifs', (select pg_catalog.count(*) from membres)::numeric
    union all select 11, 'membres_actifs_connectes',
      (select pg_catalog.count(*) from membres m
        where exists (select 1 from public.app_user_identities i where i.email = m.email))::numeric
    union all select 12, 'membres_actifs_7_jours',
      (select pg_catalog.count(*) from identites i
        where i.last_login_at >= v_debut
           or exists (select 1 from public.activity_log l
                       where l.band_id = v_band and l.actor_uid = i.auth_uid and l.occurred_at >= v_debut))::numeric
    union all select 20, 'concerts_crees',
      (select pg_catalog.count(distinct j.entity_id) from journal j
        where j.entity_type = 'concerts' and j.event_type = 'create')::numeric
    union all select 21, 'concerts_modifies',
      (select pg_catalog.count(distinct j.entity_id) from journal j
        where j.entity_type = 'concerts' and j.event_type = 'update')::numeric
    union all
    select 100 + 10 * sy.rang + k.k,
           case k.k
             when 0 then 'decisions_creees_'
             when 1 then 'decisions_closes_'
             when 2 then 'participation_votants_'
             else 'participation_membres_'
           end || sy.systeme::text,
           case k.k
             when 0 then (select pg_catalog.count(*) from public.decisions d
                           where d.band_id = v_band and d.vote_system = sy.systeme
                             and d.status <> 'draft'::public.decision_status
                             and d.created_at >= v_debut and d.created_at < v_fin)::numeric
             when 1 then (select pg_catalog.count(*) from resultats r where r.vote_system = sy.systeme)::numeric
             when 2 then (select coalesce(pg_catalog.sum(r.voters_count), 0) from resultats r where r.vote_system = sy.systeme)::numeric
             else (select coalesce(pg_catalog.sum(r.active_members_count), 0) from resultats r where r.vote_system = sy.systeme)::numeric
           end
      from systemes sy
     cross join (values (0), (1), (2), (3)) as k(k)
    union all select 300, 'disponibilites_reponses', (select pg_catalog.count(*) from delais)::numeric
    union all select 301, 'disponibilites_delai_median_heures',
      (select pg_catalog.round((pg_catalog.percentile_cont(0.5) within group (order by d.heures))::numeric, 1) from delais d)
    union all select 400, 'checklist_materiel_coche',
      (select pg_catalog.count(*) from public.concert_equipment ce
        where ce.band_id = v_band and ce.checked_at >= v_debut and ce.checked_at < v_fin)::numeric
    union all select 401, 'checklists_terminees',
      (select pg_catalog.count(*) from public.concert_preparation_member_statuses s
        where s.band_id = v_band and s.completed_at >= v_debut and s.completed_at < v_fin)::numeric
    union all select 402, 'checklists_concerts_passes', (select pg_catalog.count(*) from checklists_passees)::numeric
    union all select 403, 'checklists_concerts_passes_terminees',
      (select pg_catalog.count(*) from checklists_passees c where c.completed_at <= c.date_start)::numeric
    union all select 500, 'membres_abonnes', (select pg_catalog.count(distinct a.app_user_email) from abonnements a)::numeric
    union all select 501, 'appareils_abonnes', (select pg_catalog.count(*) from abonnements)::numeric
    union all select 502, 'appareils_ios',
      (select pg_catalog.count(*) from abonnements a where a.user_agent ~* '(iphone|ipad|ipod)')::numeric
    union all select 503, 'appareils_android',
      (select pg_catalog.count(*) from abonnements a
        where a.user_agent ~* 'android' and a.user_agent !~* '(iphone|ipad|ipod)')::numeric
    union all select 504, 'appareils_autres',
      (select pg_catalog.count(*) from abonnements a
        where a.user_agent is null or a.user_agent !~* '(iphone|ipad|ipod|android)')::numeric
    union all
    select 600 + 10 * r.ordre + k.k,
           'rappels_j' || r.n || case k.k when 0 then '_membres_concernes' when 1 then '_attendus' else '_envoyes' end,
           case k.k
             when 0 then (select pg_catalog.count(*) from paires p where p.n = r.n)::numeric
             when 1 then (select pg_catalog.count(*) from paires p where p.n = r.n and p.abonne)::numeric
             else (select pg_catalog.count(*) from paires p where p.n = r.n and p.abonne and p.envoye)::numeric
           end
      from (values (1, 14), (2, 7), (3, 1)) as r(ordre, n)
     cross join (values (0), (1), (2)) as k(k)
  )
  select l.nom, l.nombre
    from lignes l
   order by l.rang;
end;
$$;

comment on function public.releve_beta(text) is
  'BAR-1193 : relevé hebdomadaire de la bêta, compteurs seulement, limité au groupe du slug '
  '(refuse barely-blue). Période : les 7 jours (heure de Paris) avant le jour de l''appel. '
  'Seule lecture des données du groupe testeur autorisée aux agents (BAR-1165 §3). '
  'postgres et service_role seulement.';

revoke all on function public.releve_beta(text) from public, anon, authenticated;
grant execute on function public.releve_beta(text) to service_role;

-- 3. Départ du groupe testeur (G23) ---------------------------------------------
--
-- Ordre : verrou sur la ligne bands (toute insertion concurrente dans le groupe
-- attend, puis échoue sur la clé band_id → bands), comptages, décisions (leurs
-- tables filles suivent par cascade, et les gardes Décisions laissent passer
-- une suppression dont la décision a disparu), puis toutes les autres tables à
-- band_id, LUES DANS LE CATALOGUE, enfants avant parents (une table ajoutée
-- plus tard, comme band_drive_roots de BAR-1172, est prise en compte sans
-- modifier la fonction), puis les fiches (app_user_identities suit par
-- cascade), les comptes Auth des membres, un contrôle qu'il ne reste aucune
-- ligne du groupe, et enfin la ligne bands. Tout ou rien : la moindre erreur
-- annule l'ensemble.
-- Le JWT éventuel de l'appelant est neutralisé (dans la transaction) : la
-- suppression n'est attribuée à personne dans le journal d'activité.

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

comment on function public.supprimer_groupe(text) is
  'BAR-1193 (G23) : supprime toutes les lignes d''un groupe (tables à band_id lues dans le catalogue), '
  'ses fiches, les comptes Auth de ses membres et sa ligne bands ; refuse barely-blue ; renvoie des '
  'comptages par table. Tout ou rien. Jamais sans décision écrite de Hugo sur une tâche dédiée, '
  'après information de Tom. postgres et service_role seulement.';

revoke all on function public.supprimer_groupe(text) from public, anon, authenticated;
grant execute on function public.supprimer_groupe(text) to service_role;

-- 4. Contrôle final : sinon rien n'est appliqué -----------------------------------
do $$
declare
  r record;
  v_n int := 0;
begin
  for r in
    select p.oid::regprocedure as f, p.prosecdef as sd, coalesce(p.proconfig, '{}') as cfg,
           exists (select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x
                    where x.grantee = 0 and x.privilege_type = 'EXECUTE') as pour_public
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
    if not pg_catalog.has_function_privilege('service_role', r.f, 'execute') then
      raise exception 'BAR-1193 : % doit rester exécutable par service_role', r.f;
    end if;
  end loop;
  if v_n <> 3 then
    raise exception 'BAR-1193 : % fonction(s) de support trouvée(s) sur 3', v_n;
  end if;
end;
$$;

commit;

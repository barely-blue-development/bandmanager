-- BAR-51 (BAR-50 / BAR-48) : journal d'activité pour la page admin.
--
-- * Table public.activity_log : connexions + actions métier des membres.
-- * Lecture réservée aux admins (RLS + RPC qui revérifie is_admin_user()).
-- * Journal inaltérable : aucun droit INSERT/UPDATE/DELETE pour anon et
--   authenticated ; les lignes ne sont écrites que par des fonctions
--   SECURITY DEFINER (triggers + log_sign_out) qui imposent l'auteur
--   (auth.uid() ou l'id du compte qui se connecte) et un type fermé.
-- * Minimisation : jamais de copie de ligne ni de valeurs. On garde le type,
--   le module, la table, l'id, l'auteur, la date, les NOMS des colonnes
--   modifiées et un libellé court uniquement pour des objets non personnels
--   (salle, matériel, décision, morceau…). Ni IP, ni user-agent.
-- * Rétention proposée : 12 mois (purge_activity_log, réservée au
--   service_role, non planifiée tant que Charles n'a pas arbitré).
--
-- Retour arrière : supabase/rollback/20261207171500_activity_log_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Table
-- ---------------------------------------------------------------------------
create table if not exists public.activity_log (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default now(),
  event_type     text not null
                 check (event_type in ('login', 'logout', 'create', 'update', 'delete')),
  module         text not null
                 check (module in ('auth', 'concerts', 'finances', 'venues', 'contacts',
                                   'equipment', 'decisions', 'publications', 'repertoire',
                                   'emails', 'users', 'settings')),
  entity_type    text check (entity_type ~ '^[a-z_]{1,63}$'),
  entity_id      text check (char_length(entity_id) <= 320),
  label          text check (char_length(label) <= 80),
  changed_fields text[],
  is_sensitive   boolean not null default false,
  -- Effacement du compte => l'entrée reste mais devient anonyme.
  actor_uid      uuid references auth.users (id) on delete set null
);

-- Les privilèges par défaut de Supabase donnent ALL sur les nouvelles séquences
-- à anon/authenticated : un setval() suffirait à provoquer des collisions de clé
-- primaire et donc à bloquer connexions et écritures journalisées (revue Charles).
revoke all on sequence public.activity_log_id_seq from public, anon, authenticated;

comment on table public.activity_log is
  'Journal d''activité (BAR-51). Lecture admin uniquement, écriture par triggers SECURITY DEFINER. Aucune valeur de ligne copiée.';

create index if not exists activity_log_occurred_idx
  on public.activity_log (occurred_at desc, id desc);
create index if not exists activity_log_event_occurred_idx
  on public.activity_log (event_type, occurred_at desc);
create index if not exists activity_log_module_occurred_idx
  on public.activity_log (module, occurred_at desc);
create index if not exists activity_log_actor_occurred_idx
  on public.activity_log (actor_uid, occurred_at desc);
create index if not exists activity_log_entity_idx
  on public.activity_log (entity_type, entity_id);
create index if not exists activity_log_sensitive_idx
  on public.activity_log (occurred_at desc) where is_sensitive;

alter table public.activity_log enable row level security;

-- Supabase accorde par défaut tous les droits aux nouveaux objets : on repart de zéro.
revoke all on table public.activity_log from public, anon, authenticated;
grant select on table public.activity_log to authenticated;

drop policy if exists activity_log_admin_read on public.activity_log;
create policy activity_log_admin_read
  on public.activity_log
  for select
  to authenticated
  using ((select public.is_admin_user()));
-- Volontairement AUCUNE politique INSERT / UPDATE / DELETE.

-- ---------------------------------------------------------------------------
-- 2. Collecte des actions métier (trigger générique)
-- ---------------------------------------------------------------------------
-- Arguments du trigger : module, colonne identifiant, [colonne libellé, longueur max].
-- Deux triggers par table :
--  * activity_log_capture_ins    AFTER INSERT  (la ligne existe vraiment) ;
--  * zz_activity_log_capture_mod BEFORE UPDATE OR DELETE, nommé « zz » pour
--    passer après les autres triggers BEFORE (valeurs finales, pas d'annulation
--    ultérieure). En BEFORE, pg_trigger_depth() distingue l'action directe des
--    effets en cascade (les actions FK reportent leurs triggers AFTER au niveau
--    de la requête d'origine, où la profondeur vaut 1).
-- Si la requête échoue ensuite, l'entrée est annulée avec la transaction.
create or replace function public.activity_log_capture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor   uuid := auth.uid();
  v_row     jsonb;
  v_old     jsonb;
  v_event   text := case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'delete' end;
  v_changed text[];
  v_label   text;
  v_len     int;
  v_ret     record;
begin
  v_ret := case when tg_op = 'DELETE' then old else new end;
  -- Seules les actions d'un membre connecté sont journalisées : les écritures
  -- du service_role (fonctions edge, tâches planifiées) n'ont pas d'auteur.
  if v_actor is null then
    return v_ret;
  end if;
  -- Effets en cascade (FK on delete cascade, triggers de synchronisation) :
  -- seule l'action directe du membre est journalisée.
  if pg_trigger_depth() > 1 then
    return v_ret;
  end if;

  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
  else
    v_row := to_jsonb(new);
  end if;

  if tg_op = 'UPDATE' then
    v_old := to_jsonb(old);
    select array_agg(k order by k) into v_changed
    from jsonb_object_keys(v_row) as k
    where k not in ('updated_at', 'created_at')
      and (v_row -> k) is distinct from (v_old -> k);
    if v_changed is null then
      return v_ret; -- rien de significatif n'a changé
    end if;
  end if;

  if tg_nargs >= 3 then
    v_len := case when tg_nargs >= 4 then tg_argv[3]::int else 80 end;
    v_label := nullif(left(v_row ->> tg_argv[2], least(v_len, 80)), '');
  end if;

  insert into public.activity_log
    (event_type, module, entity_type, entity_id, label, changed_fields, is_sensitive, actor_uid)
  values (
    v_event,
    tg_argv[0],
    tg_table_name,
    left(v_row ->> tg_argv[1], 320),
    v_label,
    v_changed,
    coalesce(v_event = 'delete'
      or (tg_table_name = 'app_users'
          and (v_event = 'create' or v_changed && array['role', 'is_active', 'email'])), false),
    v_actor
  );
  return v_ret; -- ignoré pour le trigger AFTER INSERT
end;
$$;

revoke all on function public.activity_log_capture() from public, anon, authenticated;

-- Attache le trigger aux tables présentes (certaines n'existent qu'en prod).
do $$
declare
  t      record;
  v_args text;
begin
  for t in
    select * from (values
      -- table,                               module,         id,        libellé,      longueur
      ('concerts',                            'concerts',     'id',      'date_start', '10'),
      ('concert_lineup',                      'concerts',     'id',      null,         null),
      ('concert_parking',                     'concerts',     'id',      null,         null),
      ('concert_captation',                   'concerts',     'id',      null,         null),
      ('concert_preparation',                 'concerts',     'id',      null,         null),
      ('concert_preparation_member_statuses', 'concerts',     'id',      null,         null),
      ('concert_equipment',                   'concerts',     'id',      null,         null),
      ('concert_contacts',                    'concerts',     'id',      null,         null),
      ('concert_incomes',                     'finances',     'id',      null,         null),
      ('concert_transactions',                'finances',     'id',      null,         null),
      ('venues',                              'venues',       'id',      'name',       null),
      ('venue_contacts',                      'venues',       'id',      null,         null),
      ('contacts',                            'contacts',     'id',      null,         null),
      ('contact_roles',                       'contacts',     'id',      'label',      null),
      ('equipment',                           'equipment',    'id',      'name',       null),
      ('decisions',                           'decisions',    'id',      'title',      null),
      ('decision_versions',                   'decisions',    'id',      'title',      null),
      ('decision_votes',                      'decisions',    'id',      null,         null),
      ('decision_comments',                   'decisions',    'id',      null,         null),
      ('publications',                        'publications', 'id',      null,         null),
      ('publication_versions',                'publications', 'id',      null,         null),
      ('publication_votes',                   'publications', 'card_id', null,         null),
      ('publication_comments',                'publications', 'id',      null,         null),
      ('publication_media',                   'publications', 'id',      null,         null),
      ('songs',                               'repertoire',   'id',      'title',      null),
      ('setlists',                            'repertoire',   'id',      'name',       null),
      ('setlist_songs',                       'repertoire',   'id',      null,         null),
      ('gmail_threads',                       'emails',       'id',      null,         null),
      ('app_users',                           'users',        'email',   null,         null),
      ('app_settings',                        'settings',     'key',     null,         null)
    ) as v(tbl, module, id_col, label_col, label_len)
  loop
    if to_regclass(format('public.%I', t.tbl)) is null then
      raise notice 'activity_log : table public.% absente, ignorée', t.tbl;
      continue;
    end if;
    v_args := concat_ws(', ', quote_literal(t.module), quote_literal(t.id_col),
                        quote_literal(t.label_col), quote_literal(t.label_len));
    execute format('drop trigger if exists activity_log_capture_ins on public.%I', t.tbl);
    execute format('drop trigger if exists zz_activity_log_capture_mod on public.%I', t.tbl);
    execute format(
      'create trigger activity_log_capture_ins after insert on public.%I '
      'for each row execute function public.activity_log_capture(%s)', t.tbl, v_args);
    execute format(
      'create trigger zz_activity_log_capture_mod before update or delete on public.%I '
      'for each row execute function public.activity_log_capture(%s)', t.tbl, v_args);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Connexions / déconnexions
-- ---------------------------------------------------------------------------
-- GoTrue met à jour auth.users.last_sign_in_at à chaque connexion réussie
-- (mot de passe, lien magique, OAuth), pas au rafraîchissement du jeton :
-- la connexion est donc journalisée côté serveur, sans appel client forgeable.
create or replace function public.activity_log_capture_sign_in()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Le journal ne doit jamais bloquer une connexion : en cas d'échec de
  -- l'insertion, la connexion GoTrue passe et on émet un simple avertissement.
  -- (Les triggers métier, eux, restent fail-closed : une action qui ne peut pas
  -- être journalisée est refusée.)
  begin
    insert into public.activity_log (event_type, module, entity_type, entity_id, actor_uid)
    values ('login', 'auth', null, null, new.id);
  exception when others then
    raise warning 'activity_log: connexion non journalisée (%)', sqlstate;
  end;
  return null;
end;
$$;
revoke all on function public.activity_log_capture_sign_in() from public, anon, authenticated;

drop trigger if exists activity_log_sign_in on auth.users;
create trigger activity_log_sign_in
  after update of last_sign_in_at on auth.users
  for each row
  when (new.last_sign_in_at is distinct from old.last_sign_in_at)
  execute function public.activity_log_capture_sign_in();

-- Déconnexion : appelée par le client juste avant supabase.auth.signOut().
-- L'auteur est toujours auth.uid() : impossible de journaliser au nom d'un autre.
create or replace function public.log_sign_out()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;
  insert into public.activity_log (event_type, module, actor_uid)
  values ('logout', 'auth', auth.uid());
end;
$$;
revoke all on function public.log_sign_out() from public, anon;
grant execute on function public.log_sign_out() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Lecture : RPC paginée (curseur) + filtrable, et compteur
-- ---------------------------------------------------------------------------
-- Interne : applique les filtres. Non exposée aux clients.
create or replace function public._activity_log_filtered(
  p_event_types    text[],
  p_modules        text[],
  p_actor_emails   text[],
  p_entity_type    text,
  p_entity_id      text,
  p_from           timestamptz,
  p_to             timestamptz,
  p_search         text,
  p_sensitive_only boolean
)
returns setof public.activity_log
language sql
stable
set search_path = ''
as $$
  select l.*
  from public.activity_log l
  where (p_event_types is null or l.event_type = any (p_event_types))
    and (p_modules is null or l.module = any (p_modules))
    and (p_actor_emails is null or l.actor_uid in (
          select i.auth_uid from public.app_user_identities i
          where lower(i.email) = any (select lower(e) from unnest(p_actor_emails) as e)))
    and (p_entity_type is null or l.entity_type = p_entity_type)
    and (p_entity_id is null or l.entity_id = p_entity_id)
    and (p_from is null or l.occurred_at >= p_from)
    and (p_to is null or l.occurred_at < p_to)
    and (coalesce(p_search, '') = ''
         or l.label ilike '%' || replace(replace(replace(p_search, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    and (not coalesce(p_sensitive_only, false) or l.is_sensitive)
$$;
revoke all on function public._activity_log_filtered(text[], text[], text[], text, text, timestamptz, timestamptz, text, boolean)
  from public, anon, authenticated;

create or replace function public.get_activity_log(
  p_event_types        text[]      default null,
  p_modules            text[]      default null,
  p_actor_emails       text[]      default null,
  p_entity_type        text        default null,
  p_entity_id          text        default null,
  p_from               timestamptz default null,
  p_to                 timestamptz default null,
  p_search             text        default null,
  p_sensitive_only     boolean     default false,
  p_before_occurred_at timestamptz default null,
  p_before_id          bigint      default null,
  p_limit              integer     default 50
)
returns table (
  id             bigint,
  occurred_at    timestamptz,
  event_type     text,
  module         text,
  entity_type    text,
  entity_id      text,
  label          text,
  changed_fields text[],
  is_sensitive   boolean,
  actor_uid      uuid,
  actor_email    text,
  actor_name     text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin_user() then
    raise exception 'Réservé aux administrateurs' using errcode = '42501';
  end if;

  return query
  select l.id, l.occurred_at, l.event_type, l.module, l.entity_type, l.entity_id,
         l.label, l.changed_fields, l.is_sensitive, l.actor_uid,
         i.email::text, u.name::text
  from public._activity_log_filtered(p_event_types, p_modules, p_actor_emails, p_entity_type,
                                     p_entity_id, p_from, p_to, p_search, p_sensitive_only) l
  left join public.app_user_identities i on i.auth_uid = l.actor_uid
  left join public.app_users u on u.email = i.email
  where p_before_occurred_at is null
     or (l.occurred_at, l.id) < (p_before_occurred_at, coalesce(p_before_id, 9223372036854775807))
  order by l.occurred_at desc, l.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;
revoke all on function public.get_activity_log(text[], text[], text[], text, text, timestamptz, timestamptz, text, boolean, timestamptz, bigint, integer)
  from public, anon;
grant execute on function public.get_activity_log(text[], text[], text[], text, text, timestamptz, timestamptz, text, boolean, timestamptz, bigint, integer)
  to authenticated;

create or replace function public.count_activity_log(
  p_event_types    text[]      default null,
  p_modules        text[]      default null,
  p_actor_emails   text[]      default null,
  p_entity_type    text        default null,
  p_entity_id      text        default null,
  p_from           timestamptz default null,
  p_to             timestamptz default null,
  p_search         text        default null,
  p_sensitive_only boolean     default false
)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin_user() then
    raise exception 'Réservé aux administrateurs' using errcode = '42501';
  end if;
  return (select count(*) from public._activity_log_filtered(
    p_event_types, p_modules, p_actor_emails, p_entity_type, p_entity_id,
    p_from, p_to, p_search, p_sensitive_only));
end;
$$;
revoke all on function public.count_activity_log(text[], text[], text[], text, text, timestamptz, timestamptz, text, boolean)
  from public, anon;
grant execute on function public.count_activity_log(text[], text[], text[], text, text, timestamptz, timestamptz, text, boolean)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Rétention (proposition : 12 mois — à arbitrer avec Charles)
-- ---------------------------------------------------------------------------
create or replace function public.purge_activity_log(p_older_than interval default interval '12 months')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count bigint;
begin
  if p_older_than < interval '1 month' then
    raise exception 'Durée de rétention trop courte' using errcode = '22023';
  end if;
  delete from public.activity_log where occurred_at < now() - p_older_than;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.purge_activity_log(interval) from public, anon, authenticated;
grant execute on function public.purge_activity_log(interval) to service_role;

commit;

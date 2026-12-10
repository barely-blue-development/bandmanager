-- BAR-107 (Décisions, lot 0 ; audit BAR-96 §1.4 B3, B4, B5, B6) :
-- les règles des décisions sont imposées par la base, plus seulement par l'écran.
--
-- Avant (baseline 20261204190919_baseline_prod.sql, l. 836-847) :
--   - decisions / decision_versions : insert, update, delete permis à tout membre
--     actif (is_active_user(), rôle public) ;
--   - decision_votes : chacun vote pour lui, mais ni status ni deadline contrôlés ;
--   - création en deux appels, version_number calculé par le client, sans unicité.
--
-- Après :
--   1. decisions : lecture par les membres actifs ; création par un membre actif
--      avec created_by = auth.uid() ; modification, clôture, réouverture et
--      suppression réservées au créateur ou à un admin. created_by est immuable
--      (trigger) pour anon / authenticated.
--   2. decision_versions : lecture par les membres actifs ; ajout, modification et
--      suppression réservés au créateur de la décision ou à un admin. Le numéro
--      de version et l'auteur sont attribués par la base (trigger), sous verrou
--      par décision : pas de collision entre deux ajouts concurrents.
--      decision_id, version_number et created_by sont immuables.
--   3. unique (decision_id, version_number), après renumérotation des décisions
--      qui auraient des doublons (ordre conservé : numéro, date, id).
--   4. decision_votes : aucun vote ajouté, modifié ou retiré sur une décision
--      close ou dont l'échéance est passée (trigger, erreurs decision_closed /
--      decision_deadline_passed). Les cascades (suppression de la décision,
--      version_id remis à null à la suppression d'une version) restent permises.
--   5. RPC create_decision (décision + versions en une transaction) et
--      add_decision_version, toutes deux security invoker : les règles RLS
--      ci-dessus s'appliquent telles quelles.
--
-- Une décision dont le créateur a été supprimé (created_by null) n'est plus
-- modifiable que par un admin.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261209143000_decisions_droits_base_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Données existantes : renumérotation des doublons de version_number
-- ---------------------------------------------------------------------------
-- Seules les décisions ayant au moins un doublon sont renumérotées (1..n), dans
-- l'ordre actuel ; les autres gardent leurs numéros, trous compris.
with doublons as (
  select decision_id
    from public.decision_versions
   group by decision_id, version_number
  having count(*) > 1
),
renum as (
  select v.id,
         row_number() over (partition by v.decision_id
                            order by v.version_number, v.created_at, v.id) as n
    from public.decision_versions v
   where v.decision_id in (select decision_id from doublons)
)
update public.decision_versions v
   set version_number = r.n
  from renum r
 where r.id = v.id
   and v.version_number is distinct from r.n;

alter table public.decision_versions
  add constraint decision_versions_decision_id_version_number_key
  unique (decision_id, version_number);

-- ---------------------------------------------------------------------------
-- 2. decisions : droits du créateur ou d'un admin
-- ---------------------------------------------------------------------------
drop policy if exists "Active users can read decisions" on public.decisions;
drop policy if exists "Active users can insert decisions" on public.decisions;
drop policy if exists "Active users can update decisions" on public.decisions;
drop policy if exists "Active users can delete decisions" on public.decisions;

create policy "Members can read decisions" on public.decisions
  as permissive for select to authenticated
  using ((select public.is_active_user()));

create policy "Members can insert own decisions" on public.decisions
  as permissive for insert to authenticated
  with check (
    (select public.is_active_user())
    and created_by = (select auth.uid())
  );

create policy "Creator or admin can update decisions" on public.decisions
  as permissive for update to authenticated
  using (
    (select public.is_active_user())
    and (created_by = (select auth.uid()) or (select public.is_admin_user()))
  )
  with check (
    (select public.is_active_user())
    and (created_by = (select auth.uid()) or (select public.is_admin_user()))
  );

create policy "Creator or admin can delete decisions" on public.decisions
  as permissive for delete to authenticated
  using (
    (select public.is_active_user())
    and (created_by = (select auth.uid()) or (select public.is_admin_user()))
  );

-- created_by immuable pour les rôles de l'API (les cascades et la maintenance,
-- exécutées sous un autre rôle, ne sont pas concernées).
create or replace function public.decisions_garde_created_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated')
     and new.created_by is distinct from old.created_by then
    raise exception 'decision_created_by_immutable'
      using errcode = '42501',
            hint = 'Le créateur d''une décision ne peut pas être modifié.';
  end if;
  return new;
end;
$$;

revoke all on function public.decisions_garde_created_by() from public, anon, authenticated;

create trigger decisions_garde_created_by
  before update on public.decisions
  for each row execute function public.decisions_garde_created_by();

-- ---------------------------------------------------------------------------
-- 3. decision_versions : droits hérités de la décision
-- ---------------------------------------------------------------------------
drop policy if exists "Active users can read decision_versions" on public.decision_versions;
drop policy if exists "Active users can insert decision_versions" on public.decision_versions;
drop policy if exists "Active users can update decision_versions" on public.decision_versions;
drop policy if exists "Active users can delete decision_versions" on public.decision_versions;

create policy "Members can read decision_versions" on public.decision_versions
  as permissive for select to authenticated
  using ((select public.is_active_user()));

create policy "Creator or admin can insert decision_versions" on public.decision_versions
  as permissive for insert to authenticated
  with check (
    (select public.is_active_user())
    and exists (
      select 1 from public.decisions d
       where d.id = decision_id
         and (d.created_by = (select auth.uid()) or (select public.is_admin_user()))
    )
  );

create policy "Creator or admin can update decision_versions" on public.decision_versions
  as permissive for update to authenticated
  using (
    (select public.is_active_user())
    and exists (
      select 1 from public.decisions d
       where d.id = decision_id
         and (d.created_by = (select auth.uid()) or (select public.is_admin_user()))
    )
  )
  with check (
    (select public.is_active_user())
    and exists (
      select 1 from public.decisions d
       where d.id = decision_id
         and (d.created_by = (select auth.uid()) or (select public.is_admin_user()))
    )
  );

create policy "Creator or admin can delete decision_versions" on public.decision_versions
  as permissive for delete to authenticated
  using (
    (select public.is_active_user())
    and exists (
      select 1 from public.decisions d
       where d.id = decision_id
         and (d.created_by = (select auth.uid()) or (select public.is_admin_user()))
    )
  );

-- Numéro et auteur attribués par la base. Le verrou consultatif (par décision,
-- libéré en fin de transaction) sérialise les ajouts concurrents : le second
-- attend le premier puis lit le nouveau maximum, sans erreur d'unicité.
create or replace function public.decision_versions_numerote()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('decision_versions:' || new.decision_id::text, 0));

  select coalesce(max(v.version_number), 0) + 1
    into new.version_number
    from public.decision_versions v
   where v.decision_id = new.decision_id;

  if current_user in ('anon', 'authenticated') then
    new.created_by := auth.uid();
  end if;
  return new;
end;
$$;

revoke all on function public.decision_versions_numerote() from public, anon, authenticated;

create trigger decision_versions_numerote
  before insert on public.decision_versions
  for each row execute function public.decision_versions_numerote();

create or replace function public.decision_versions_garde_immuables()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated')
     and (new.decision_id, new.version_number, new.created_by)
         is distinct from (old.decision_id, old.version_number, old.created_by) then
    raise exception 'decision_version_immutable'
      using errcode = '42501',
            hint = 'La décision, le numéro et l''auteur d''une version ne peuvent pas être modifiés.';
  end if;
  return new;
end;
$$;

revoke all on function public.decision_versions_garde_immuables() from public, anon, authenticated;

create trigger decision_versions_garde_immuables
  before update on public.decision_versions
  for each row execute function public.decision_versions_garde_immuables();

-- ---------------------------------------------------------------------------
-- 4. decision_votes : vote fermé sur décision close ou échéance passée
-- ---------------------------------------------------------------------------
create or replace function public.decision_votes_ouverts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_decision_id uuid;
  v_status public.decision_status;
  v_deadline timestamptz;
begin
  if tg_op = 'UPDATE'
     and old.version_id is not null
     and new.version_id is null
     and (new.decision_id, new.user_id, new.vote)
         is not distinct from (old.decision_id, old.user_id, old.vote)
     and not exists (select 1 from public.decision_versions v where v.id = old.version_id) then
    -- Seul version_id est remis à null et la version n'existe plus : cascade
    -- ON DELETE SET NULL d'une version supprimée. Ce n'est pas un vote.
    return new;
  end if;

  v_decision_id := case when tg_op = 'DELETE' then old.decision_id else new.decision_id end;

  select d.status, d.deadline
    into v_status, v_deadline
    from public.decisions d
   where d.id = v_decision_id;

  if not found then
    -- Décision invisible ou inexistante : cascade de sa suppression, ou appel
    -- que la RLS / la clé étrangère refuseront d'elles-mêmes.
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if v_status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001',
            hint = 'La décision est close : les votes sont fermés.';
  end if;

  if v_deadline is not null and pg_catalog.now() > v_deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001',
            hint = 'L''échéance de la décision est passée : les votes sont fermés.';
  end if;

  if tg_op = 'UPDATE' and new.decision_id is distinct from old.decision_id then
    -- Un vote ne change pas de décision : l'ancienne doit aussi être ouverte.
    raise exception 'decision_vote_immutable'
      using errcode = '42501',
            hint = 'Un vote ne peut pas être déplacé vers une autre décision.';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.decision_votes_ouverts() from public, anon, authenticated;

create trigger decision_votes_ouverts
  before insert or update or delete on public.decision_votes
  for each row execute function public.decision_votes_ouverts();

-- ---------------------------------------------------------------------------
-- 5. RPC : ajout d'une version et création atomique
-- ---------------------------------------------------------------------------
-- p_version : objet JSON avec les champs optionnels title, description,
-- media_url, google_drive_url, date_option, drive_file_id, drive_file_name,
-- drive_mime_type, publication_date, content_urls (tableau), content_text,
-- music, tags (tableau de textes), is_active. Chaînes vides = null.
create or replace function public.add_decision_version(
  p_decision_id uuid,
  p_version jsonb default '{}'::jsonb
)
returns public.decision_versions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v public.decision_versions;
  j jsonb := coalesce(p_version, '{}'::jsonb);
begin
  if jsonb_typeof(j) <> 'object' then
    raise exception 'decision_version_invalid'
      using errcode = '22023', hint = 'Une version doit être un objet JSON.';
  end if;

  insert into public.decision_versions (
    decision_id, title, description, media_url, google_drive_url, date_option,
    drive_file_id, drive_file_name, drive_mime_type, publication_date,
    content_urls, content_text, music, tags, is_active
  ) values (
    p_decision_id,
    nullif(btrim(j->>'title'), ''),
    nullif(btrim(j->>'description'), ''),
    nullif(btrim(j->>'media_url'), ''),
    nullif(btrim(j->>'google_drive_url'), ''),
    nullif(j->>'date_option', '')::timestamptz,
    nullif(j->>'drive_file_id', ''),
    nullif(j->>'drive_file_name', ''),
    nullif(j->>'drive_mime_type', ''),
    nullif(j->>'publication_date', '')::timestamptz,
    case when jsonb_typeof(j->'content_urls') = 'array'
              and jsonb_array_length(j->'content_urls') > 0
         then j->'content_urls' end,
    nullif(btrim(j->>'content_text'), ''),
    nullif(btrim(j->>'music'), ''),
    case when jsonb_typeof(j->'tags') = 'array' and jsonb_array_length(j->'tags') > 0
         then array(select jsonb_array_elements_text(j->'tags')) end,
    coalesce((j->>'is_active')::boolean, false)
  )
  returning * into v;

  return v;
end;
$$;

revoke all on function public.add_decision_version(uuid, jsonb) from public, anon;
grant execute on function public.add_decision_version(uuid, jsonb) to authenticated;

create or replace function public.create_decision(
  p_title text,
  p_template_type public.decision_template_type,
  p_description text default null,
  p_deadline timestamptz default null,
  p_versions jsonb default '[]'::jsonb
)
returns public.decisions
language plpgsql
security invoker
set search_path = ''
as $$
declare
  d public.decisions;
  v jsonb;
begin
  if nullif(btrim(p_title), '') is null then
    raise exception 'decision_title_required'
      using errcode = '22023', hint = 'Le titre de la décision est obligatoire.';
  end if;
  if jsonb_typeof(p_versions) is distinct from 'array'
     or jsonb_array_length(p_versions) = 0 then
    raise exception 'decision_requires_version'
      using errcode = '22023', hint = 'Une décision doit avoir au moins une version.';
  end if;

  insert into public.decisions (title, description, template_type, status, created_by, deadline)
  values (btrim(p_title), nullif(btrim(p_description), ''), p_template_type, 'open',
          auth.uid(), p_deadline)
  returning * into d;

  for v in select e.value from jsonb_array_elements(p_versions) with ordinality e
            order by e.ordinality loop
    perform public.add_decision_version(d.id, v);
  end loop;

  return d;
end;
$$;

revoke all on function public.create_decision(text, public.decision_template_type, text, timestamptz, jsonb) from public, anon;
grant execute on function public.create_decision(text, public.decision_template_type, text, timestamptz, jsonb) to authenticated;

commit;

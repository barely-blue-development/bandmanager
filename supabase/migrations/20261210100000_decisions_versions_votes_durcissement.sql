-- BAR-124 (suite de la revue BAR-122 sur BAR-107) : durcissement des versions
-- et des votes des décisions, avant le vote anonyme (BAR-99).
--
-- 1. Une version verrouillée ne change plus de contenu et ne se supprime plus.
--    Une version est verrouillée quand elle a reçu au moins un vote ou quand sa
--    décision est close. Seule la colonne is_active (marqueur d'affichage)
--    reste modifiable. La garde ne vise que les rôles de l'API (anon,
--    authenticated), comme les triggers de 20261209143000 : la cascade RI
--    d'une décision supprimée tourne sous le propriétaire de la table et n'est
--    pas gênée.
--    Le contrôle « a des votes » passe par une fonction security definer : il
--    doit rester juste quand BAR-99 masquera les votes aux membres (RLS).
-- 2. Un vote ne peut viser qu'une version de sa propre décision :
--    unique (id, decision_id) sur decision_versions et clé étrangère composite
--    (version_id, decision_id) sur decision_votes, qui remplace la clé simple.
--    ON DELETE SET NULL (version_id) : seule version_id est remise à null
--    (decision_id est not null).
--    Données existantes : les votes rattachés à une version d'une autre
--    décision sont détachés (version_id = null) et comptés dans un NOTICE.
--
-- Ne modifie aucune migration existante.
-- Retour arrière : supabase/rollback/20261210100000_decisions_versions_votes_durcissement_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Votes incohérents existants : détachés puis signalés
-- ---------------------------------------------------------------------------
-- Le trigger decision_votes_ouverts refuserait la mise à jour sur une décision
-- close : il est suspendu le temps du nettoyage (même transaction).
alter table public.decision_votes disable trigger decision_votes_ouverts;

do $$
declare
  n integer;
begin
  update public.decision_votes vo
     set version_id = null
    from public.decision_versions v
   where v.id = vo.version_id
     and v.decision_id <> vo.decision_id;
  get diagnostics n = row_count;
  if n > 0 then
    raise notice 'BAR-124 : % vote(s) rattaché(s) à une version d''une autre décision, version_id remis à null', n;
  end if;
end;
$$;

alter table public.decision_votes enable trigger decision_votes_ouverts;

-- ---------------------------------------------------------------------------
-- 2. Clé étrangère composite vote -> version de la même décision
-- ---------------------------------------------------------------------------
alter table public.decision_versions
  add constraint decision_versions_id_decision_id_key unique (id, decision_id);

alter table public.decision_votes
  drop constraint decision_votes_version_id_fkey;

alter table public.decision_votes
  add constraint decision_votes_version_id_decision_id_fkey
  foreign key (version_id, decision_id)
  references public.decision_versions (id, decision_id)
  on delete set null (version_id);

-- Index de la clé étrangère (advisor « unindexed foreign keys »).
create index if not exists decision_votes_version_id_decision_id_idx
  on public.decision_votes (version_id, decision_id);

-- ---------------------------------------------------------------------------
-- 3. Verrouillage des versions votées ou dont la décision est close
-- ---------------------------------------------------------------------------
-- Vrai si la version a au moins un vote ou si sa décision est close.
-- security definer : lit les votes et la décision quelle que soit la RLS.
create or replace function public.decision_version_verrouillee(p_version_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.decision_votes vo where vo.version_id = p_version_id)
      or exists (
           select 1
             from public.decision_versions v
             join public.decisions d on d.id = v.decision_id
            where v.id = p_version_id
              and d.status = 'closed'
         );
$$;

revoke all on function public.decision_version_verrouillee(uuid) from public, anon;
-- Appelée par le trigger ci-dessous, qui s'exécute sous le rôle de l'appelant.
grant execute on function public.decision_version_verrouillee(uuid) to authenticated;

create or replace function public.decision_versions_garde_verrou()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'UPDATE'
     and (pg_catalog.to_jsonb(new) - 'is_active') = (pg_catalog.to_jsonb(old) - 'is_active') then
    -- Seul is_active change (ou rien) : pas une modification du contenu.
    return new;
  end if;

  if public.decision_version_verrouillee(old.id) then
    raise exception 'decision_version_locked'
      using errcode = '42501',
            hint = 'Cette version a reçu des votes ou sa décision est close : elle ne peut plus être modifiée ni supprimée.';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function public.decision_versions_garde_verrou() from public, anon, authenticated;

create trigger decision_versions_garde_verrou
  before update or delete on public.decision_versions
  for each row execute function public.decision_versions_garde_verrou();

commit;

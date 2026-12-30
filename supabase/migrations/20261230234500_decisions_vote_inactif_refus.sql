-- BAR-1259 (parent BAR-6) : un compte inactif qui vote en nominatif reçoit
-- decision_vote_not_member (42501), et non plus un 23502 sur band_id.
--
-- Constat (recette BAR-880, base Test, 30/12/2026) : cast_decision_ballot appelé
-- par un compte inactif répondait 23502 « null value in column "band_id" of
-- relation "decision_votes" violates not-null constraint ».
--
-- Ordre des contrôles d'une insertion dans decision_votes, côté Postgres :
--   1. valeurs par défaut : band_id = current_band_id(), NULL pour un compte
--      inactif (filtre is_active, G1 de BAR-1170) ;
--   2. déclencheurs BEFORE INSERT par ordre de nom : aa_band_id_immutable
--      (20261230140000, condition T4 / G24 de BAR-1190), puis
--      decision_votes_ouverts, puis decision_votes_votant ;
--   3. politiques RLS (WITH CHECK), puis contraintes (not null, check), puis
--      index uniques (ON CONFLICT).
-- aa_band_id_immutable refuse un band_id NULL avec un 23502 qui reprend le
-- message de Postgres, AVANT decision_votes_ouverts qui porte le refus métier
-- decision_vote_not_member. Ce n'est donc pas la contrainte not null qui répond,
-- mais ce déclencheur, voulu pour qu'un oubli de band_id ne soit jamais masqué.
-- Le refus tenait (aucune ligne écrite), mais avec le mauvais code.
--
-- Les tests historiques ne le voyaient pas : supabase/tests/harness/un_groupe.sql
-- remplace le défaut de band_id par Barely Blue, donc band_id n'y est jamais
-- NULL, même pour un compte inactif (src/test/rls/bar877.test.ts « membre
-- inactif refusé » passait). Le nouveau test bar1259 rejoue le vrai défaut.
--
-- Correctif : les RPC de vote nominatif contrôlent is_active_user() en tête,
-- comme retract_decision_vote (20261217120100) et cast_anonymous_ballot
-- (20261230160000) : même erreur, même errcode, même message. Le déclencheur
-- aa_band_id_immutable n'est pas touché (condition T4 de Charles).
--   - public.cast_decision_vote (Approuver / Refuser) ;
--   - public.cast_decision_ballot (bulletin des autres systèmes) ;
--   - public.cast_element_vote (validation d'un élément de publication) ;
--   - public.approve_remaining_elements (« tout valider » d'une publication).
-- Le reste du corps est celui de 20261230120000_multi_groupe_base, à
-- l'identique. Droits, propriétaire, search_path et commentaires : inchangés
-- (create or replace les conserve).
--
-- Hors périmètre, inchangé : une écriture directe d'un compte inactif dans
-- decision_votes ou decision_element_votes (sans RPC) répond toujours 23502
-- (aa_band_id_immutable) ; elle est refusée, aucune ligne n'est écrite, et l'app
-- ne passe jamais par là.
--
-- Retour arrière : supabase/rollback/20261230234500_decisions_vote_inactif_refus_rollback.sql
-- (sous forme d'une nouvelle migration, BAR-1153).

begin;

create or replace function public.cast_decision_vote(
  p_decision_id uuid,
  p_vote public.decision_vote_value,
  p_version_id uuid default null,
  p_choice jsonb default null
)
returns public.decision_votes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.decision_votes;
begin
  -- BAR-1259 : avant l'insertion, dont le band_id par défaut est NULL pour un
  -- compte inactif (aa_band_id_immutable répondrait 23502).
  if not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;

  insert into public.decision_votes (decision_id, version_id, user_id, vote, choice)
  values (p_decision_id, p_version_id, auth.uid(), p_vote, p_choice)
  on conflict (version_id, voter_email, band_id) do update
    set user_id = excluded.user_id, vote = excluded.vote, choice = excluded.choice
  returning * into r;
  return r;
end;
$$;

create or replace function public.cast_decision_ballot(
  p_decision_id uuid,
  p_version_id uuid,
  p_choice jsonb
)
returns public.decision_votes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.decision_votes;
  v_key text;
begin
  -- BAR-1259 : avant l'insertion, dont le band_id par défaut est NULL pour un
  -- compte inactif (aa_band_id_immutable répondrait 23502).
  if not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;

  select case d.vote_system when 'availability' then 'availability'
                            when 'choice' then 'options'
                            when 'rating' then 'ratings' end
    into v_key
    from public.decisions d where d.id = p_decision_id;

  if v_key is not null
     and jsonb_typeof(p_choice) = 'object'
     and array(select jsonb_object_keys(p_choice)) = array[v_key]
     and p_choice -> v_key in ('{}'::jsonb, '[]'::jsonb) then
    perform public.retract_decision_vote(p_decision_id, p_version_id);
    return null;
  end if;

  insert into public.decision_votes (decision_id, version_id, user_id, vote, choice)
  values (p_decision_id, p_version_id, auth.uid(), null, p_choice)
  on conflict (version_id, voter_email, band_id) do update
    set user_id = excluded.user_id, vote = null, choice = excluded.choice
  returning * into r;
  return r;
end;
$$;

create or replace function public.cast_element_vote(
  p_decision_id uuid,
  p_version_id uuid,
  p_element_id uuid,
  p_value public.decision_element_vote_value,
  p_comment text default null
)
returns public.decision_element_votes
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.decision_element_votes;
begin
  -- BAR-1259 : avant l'insertion, dont le band_id par défaut est NULL pour un
  -- compte inactif (aa_band_id_immutable répondrait 23502).
  if not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;

  insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, value, comment)
  values (p_decision_id, p_version_id, p_element_id, auth.uid(), p_value, p_comment)
  on conflict (element_id, voter_email, band_id) do update
    set user_id = excluded.user_id, value = excluded.value, comment = excluded.comment
  returning * into r;
  return r;
end;
$$;

create or replace function public.approve_remaining_elements(p_decision_id uuid, p_version_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
  v_email text := public.get_user_email();
begin
  -- BAR-1259 : avant l'insertion, dont le band_id par défaut est NULL pour un
  -- compte inactif (aa_band_id_immutable répondrait 23502).
  if not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;

  insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, value)
  select e.decision_id, e.version_id, e.id, auth.uid(), 'ok'
    from public.decision_elements e
   where e.decision_id = p_decision_id
     and e.version_id = p_version_id
     and not exists (select 1 from public.decision_element_votes vo
                      where vo.element_id = e.id and vo.voter_email = v_email)
   order by e.kind, e.position
  on conflict (element_id, voter_email, band_id) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Contrôle final : chaque RPC de vote nominatif contrôle le membre actif avant
-- toute écriture, et garde la cible ON CONFLICT par groupe ; sinon rien n'est
-- appliqué.
do $$
declare
  r record;
  v_src text;
begin
  for r in
    select * from (values
      ('public.cast_decision_vote(uuid, public.decision_vote_value, uuid, jsonb)'::regprocedure, 'insert into public.decision_votes'),
      ('public.cast_decision_ballot(uuid, uuid, jsonb)'::regprocedure, 'select case d.vote_system'),
      ('public.cast_element_vote(uuid, uuid, uuid, public.decision_element_vote_value, text)'::regprocedure, 'insert into public.decision_element_votes'),
      ('public.approve_remaining_elements(uuid, uuid)'::regprocedure, 'insert into public.decision_element_votes')
    ) t(fn, premiere_ecriture)
  loop
    select p.prosrc into v_src from pg_catalog.pg_proc p where p.oid = r.fn;
    if position('decision_vote_not_member' in v_src) = 0
       or position('decision_vote_not_member' in v_src) > position(r.premiere_ecriture in v_src) then
      raise exception 'BAR-1259 : % sans contrôle du membre actif en tête', r.fn;
    end if;
    if position('band_id) do' in v_src) = 0 then
      raise exception 'BAR-1259 : % sans cible ON CONFLICT par groupe', r.fn;
    end if;
  end loop;
end;
$$;

commit;

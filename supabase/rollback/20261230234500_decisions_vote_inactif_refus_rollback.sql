-- Retour arrière de 20261230234500_decisions_vote_inactif_refus (BAR-1259).
--
-- Remet les quatre RPC de vote nominatif dans leur état de
-- 20261230120000_multi_groupe_base (corps repris à l'identique) : sans le
-- contrôle du membre actif en tête. Un compte inactif y reçoit de nouveau un
-- 23502 sur band_id (déclencheur aa_band_id_immutable) au lieu de
-- decision_vote_not_member ; le refus tient dans les deux cas.
--
-- Pour annuler tout le multi-groupe, ne PAS passer par ce script :
-- supabase/rollback/20261230120000_multi_groupe_base_rollback.sql remet les
-- versions d'avant le multi-groupe, où decision_votes_ouverts répond
-- decision_vote_not_member.
--
-- En prod, ce script s'exécute sous forme d'une NOUVELLE migration (BAR-1153).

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
  insert into public.decision_votes (decision_id, version_id, user_id, vote, choice)
  values (p_decision_id, p_version_id, auth.uid(), p_vote, p_choice)
  on conflict (version_id, voter_email, band_id) do update
    set user_id = excluded.user_id, vote = excluded.vote, choice = excluded.choice
  returning * into r;
  return r;
end;
$$;

-- public.cast_decision_ballot (repris de 20261212120000_decisions_bulletin_par_membre.sql.)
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

-- public.cast_element_vote (repris de 20261212200150_decisions_lot4_brouillons_durcissement.sql.)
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
  insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, value, comment)
  values (p_decision_id, p_version_id, p_element_id, auth.uid(), p_value, p_comment)
  on conflict (element_id, voter_email, band_id) do update
    set user_id = excluded.user_id, value = excluded.value, comment = excluded.comment
  returning * into r;
  return r;
end;
$$;

-- public.approve_remaining_elements (repris de 20261212200100_decisions_lot4_publication.sql.)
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

commit;

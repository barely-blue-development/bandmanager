-- BAR-185 (suites de BAR-181 ; audit BAR-5 « sécurité RLS ») : le bulletin
-- appartient à la personne (voter_email), plus au compte de connexion.
--
-- 1. Vue decision_current_votes : expose voter_email. La vue de 20261211120000
--    (select vo.*) a été figée avant l'ajout de la colonne par BAR-181 ; l'écran
--    peut désormais rattacher un bulletin au membre par son e-mail, même quand
--    il a été déposé par un ancien compte de la même personne.
-- 2. RLS update / delete de decision_votes : seulement la personne du bulletin
--    (voter_email = son e-mail membre). La branche « user_id = soi » de
--    20261212120000 est retirée : un compte rattaché depuis à un autre membre
--    ne touche plus au bulletin déposé au nom de l'ancien. with check inchangé.
--    Un bulletin sans personne (voter_email null, ancien membre) n'est plus
--    modifiable ni retirable par l'API (son compte n'est de toute façon plus
--    membre actif).
-- 3. retract_decision_vote : même critère que la RLS.
--
-- Retour arrière : supabase/rollback/20261212160000_decisions_votant_par_email_rollback.sql

begin;

-- ---------------------------------------------------------------------------
-- 1. Vue : voter_email ajouté en dernière colonne (create or replace view
--    n'accepte qu'un ajout en fin de liste).
-- ---------------------------------------------------------------------------
create or replace view public.decision_current_votes
with (security_invoker = true) as
select vo.id, vo.decision_id, vo.version_id, vo.user_id, vo.vote, vo.created_at, vo.updated_at,
       vo.choice, vo.voter_email
  from public.decision_votes vo
 where vo.version_id = (
         select v.id from public.decision_versions v
          where v.decision_id = vo.decision_id
          order by v.version_number desc
          limit 1
       );

revoke all on table public.decision_current_votes from anon, authenticated;
grant select on table public.decision_current_votes to authenticated;

comment on view public.decision_current_votes is
  'BAR-140 : votes de la dernière version de chaque décision (ceux qui comptent). Sous la RLS de decision_votes. '
  'BAR-185 : voter_email rattache le bulletin au membre, quel que soit le compte qui l''a déposé.';

-- ---------------------------------------------------------------------------
-- 2. RLS : la personne du bulletin, et elle seule
-- ---------------------------------------------------------------------------
drop policy "Members can update own decision_votes" on public.decision_votes;
create policy "Members can update own decision_votes" on public.decision_votes
  for update to authenticated
  using (
    (select public.is_active_user())
    and voter_email = (select public.get_user_email())
  )
  with check (
    (select public.is_active_user()) and user_id = (select auth.uid())
  );

drop policy "Members can delete own decision_votes" on public.decision_votes;
create policy "Members can delete own decision_votes" on public.decision_votes
  for delete to authenticated
  using (
    (select public.is_active_user())
    and voter_email = (select public.get_user_email())
  );

-- ---------------------------------------------------------------------------
-- 3. retract_decision_vote : même critère (seule la dernière ligne change par
--    rapport à 20261212120000).
-- ---------------------------------------------------------------------------
create or replace function public.retract_decision_vote(
  p_decision_id uuid,
  p_version_id uuid default null
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  n integer;
  d public.decisions;
begin
  if not (select public.is_active_user()) then
    raise exception 'decision_vote_not_member'
      using errcode = '42501', hint = 'Seuls les membres actifs du groupe votent.';
  end if;
  select * into d from public.decisions where id = p_decision_id;
  if not found then
    raise exception 'decision_not_found'
      using errcode = 'P0002', hint = 'Cette décision n''existe plus.';
  end if;
  if d.status = 'closed' then
    raise exception 'decision_closed'
      using errcode = 'P0001', hint = 'La décision est close : les votes sont fermés.';
  end if;
  if d.deadline is not null and pg_catalog.now() >= d.deadline then
    raise exception 'decision_deadline_passed'
      using errcode = 'P0001', hint = 'L''échéance de la décision est passée : les votes sont fermés.';
  end if;
  if p_version_id is null then
    raise exception 'decision_version_required'
      using errcode = '22023', hint = 'Un vote porte sur une version précise.';
  end if;
  if not exists (select 1 from public.decision_versions v
                  where v.id = p_version_id and v.decision_id = p_decision_id) then
    raise exception 'decision_version_not_found'
      using errcode = 'P0002', hint = 'Cette version n''appartient pas à la décision.';
  end if;
  if p_version_id is distinct from public.decision_latest_version_id(p_decision_id) then
    raise exception 'decision_version_outdated'
      using errcode = 'P0001',
            hint = 'Une nouvelle version a été publiée : les votes ont été remis à zéro, votez sur la dernière version.';
  end if;

  delete from public.decision_votes
   where decision_id = p_decision_id
     and version_id = p_version_id
     and voter_email = public.get_user_email();
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

revoke all on function public.retract_decision_vote(uuid, uuid) from public, anon;
grant execute on function public.retract_decision_vote(uuid, uuid) to authenticated;

commit;

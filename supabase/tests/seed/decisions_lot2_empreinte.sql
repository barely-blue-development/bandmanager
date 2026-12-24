-- BAR-143 : empreinte des décisions, à lancer AVANT et APRÈS la reprise du
-- lot 2 (BAR-137), puis à comparer. Lecture seule, sur la base de test.
--
-- Deux requêtes :
--   1. détail : une ligne par décision et par version (plus une ligne
--      « sans version » s'il existe des votes ou commentaires sans version),
--      avec le décompte Pour / Contre / Abstention ;
--   2. synthèse : totaux et un condensé md5 du détail. Deux condensés égaux =
--      aucun écart sur les décisions, statuts, échéances, versions et votes
--      (votant compris : si la reprise change volontairement les votants,
--      comparer le détail plutôt que le condensé).
--
-- Portée : toutes les décisions de la base (colonne seed = ligne créée par
-- supabase/tests/seed/decisions_lot2.sql). Pour ne garder que le seed,
-- décommenter le filtre « and d.id::text like 'b0143001-%' ».
-- Les échéances sont affichées en heure de Paris (format 24 h, avec l'offset).

-- 1. Détail ------------------------------------------------------------------
with lignes as (
  select d.id as decision_id, v.id as version_id, v.version_number, v.is_active
    from public.decisions d
    left join public.decision_versions v on v.decision_id = d.id
  union
  select d.id, null, null, null
    from public.decisions d
   where exists (select 1 from public.decision_votes vo where vo.decision_id = d.id and vo.version_id is null)
      or exists (select 1 from public.decision_comments c where c.decision_id = d.id and c.version_id is null)
)
select
  d.id::text like 'b0143001-%'                                         as seed,
  d.id                                                                 as decision_id,
  d.title                                                              as titre,
  d.status::text                                                       as statut,
  to_char((d.deadline at time zone 'Europe/Paris'), 'YYYY-MM-DD HH24:MI') || ' +0'
    || extract(hour from (d.deadline at time zone 'Europe/Paris') - (d.deadline at time zone 'UTC'))::int
                                                                       as echeance_paris,
  coalesce('v' || l.version_number, 'sans version')                    as version,
  coalesce(l.is_active, false)                                         as version_active,
  count(vo.id) filter (where vo.vote = 'approve')                      as pour,
  count(vo.id) filter (where vo.vote = 'reject')                       as contre,
  count(vo.id) filter (where vo.vote = 'abstain')                      as abstention,
  count(vo.id)                                                         as total_votes,
  count(vo.id) filter (where not coalesce(u.is_active, false))         as votes_membres_inactifs,
  (select count(*) from public.decision_comments c
    where c.decision_id = d.id and c.version_id is not distinct from l.version_id) as commentaires
from lignes l
join public.decisions d on d.id = l.decision_id
left join public.decision_votes vo
  on vo.decision_id = l.decision_id and vo.version_id is not distinct from l.version_id
left join public.app_user_identities i on i.auth_uid = vo.user_id
left join public.app_users u on u.email = i.email
where true
  -- and d.id::text like 'b0143001-%'
group by d.id, d.title, d.status, d.deadline, l.version_id, l.version_number, l.is_active
order by d.title, l.version_number nulls last;

-- 2. Synthèse ----------------------------------------------------------------
select
  (select count(*) from public.decisions)                                      as decisions,
  (select count(*) from public.decisions where status = 'open')                as ouvertes,
  (select count(*) from public.decisions where status = 'closed')              as closes,
  (select count(*) from public.decisions where status = 'open' and deadline < now()) as ouvertes_echues,
  (select count(*) from public.decision_versions)                              as versions,
  (select count(*) from public.decision_votes)                                 as votes,
  (select count(*) from public.decision_votes where vote = 'approve')          as pour,
  (select count(*) from public.decision_votes where vote = 'reject')           as contre,
  (select count(*) from public.decision_votes where vote = 'abstain')          as abstention,
  (select count(*) from public.decision_votes where version_id is null)        as votes_sans_version,
  (select count(*) from public.decision_comments)                              as commentaires,
  (select md5(string_agg(x, '|' order by x)) from (
     select concat_ws(';', d.id, d.status, d.deadline, v.version_number, vo.user_id, vo.vote) as x
       from public.decision_votes vo
       join public.decisions d on d.id = vo.decision_id
       left join public.decision_versions v on v.id = vo.version_id
     union all
     select concat_ws(';', d.id, d.status, d.deadline, v.version_number, 'version')
       from public.decisions d
       left join public.decision_versions v on v.decision_id = d.id
  ) t)                                                                           as condense_md5;

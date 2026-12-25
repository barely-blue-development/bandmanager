/**
 * Harnais `?__e2e` des décisions (BAR-200) : une petite base en localStorage, amorcée avec
 * une décision Pour / Contre nominative ouverte (BAR-1003), des décisions du lot 3
 * (Disponibilités, Choisir, Noter), ouvertes et closes, des votes anonymes du lot 5 (BAR-413)
 * et des décisions du lot 6 (Mentions, Classer, Élimination, BAR-879), dont les résultats sont
 * des décomptes réels de la base.
 *
 * Utilisé uniquement en mode E2E (`isE2EMode()`, donc jamais en production). Il ne
 * recalcule **aucun** verdict : les résultats des décisions closes sont figés dans les
 * données d'amorce, comme la base le ferait. Un bulletin envoyé ne clôt pas la décision.
 */
import { ANONYMOUS_RESULT_THRESHOLD } from '@/lib/decision-constants'
import { E2E_OTHER_MEMBERS, e2eStorageGet, e2eStorageSet, e2eUuid, getE2EUser } from '@/lib/e2e'
import { seedE2EPublications, type E2EPublicationsDb } from '@/lib/e2e-publications'
import type { Json } from '@/types/supabase'
import type { DecisionOption, DecisionOptionDraft } from '@/lib/decision-systems'
import type { DecisionParticipationRow } from '@/lib/decision-participations'
import type {
  Decision,
  DecisionDraftInput,
  DecisionResult,
  DecisionVersion,
  DecisionVersionDraft,
  DecisionVote,
  DecisionVoteValue,
} from '@/lib/decisions'

export const E2E_DECISIONS_KEY = 'bm_e2e_decisions'

export interface E2EDecisionsDb extends Partial<E2EPublicationsDb> {
  decisions: Decision[]
  versions: DecisionVersion[]
  options: DecisionOption[]
  votes: DecisionVote[]
  results: DecisionResult[]
  /**
   * Lot 5 : participations aux votes anonymes (qui a voté, jamais quoi). Absent d'une base
   * enregistrée avant le lot 5 : lu comme vide.
   */
  participations?: DecisionParticipationRow[]
}

/**
 * Pannes simulées du vote anonyme (BAR-413, specs de Rached) : le harnais ne passe pas par
 * le réseau, la spec pose donc la panne voulue avant l'envoi. Elle ne sert qu'une fois.
 * - `lost_response` : vote enregistré, réponse perdue ; la relecture de la participation passe.
 * - `lost_response_offline` : vote enregistré, réponse perdue, et la relecture échoue aussi
 *   (réseau toujours coupé) : l'écran propose « Réessayer ».
 * - `already_voted` : la base répond « déjà voté » (participation enregistrée).
 * - `not_member` : la base refuse l'envoi, membre plus actif (`decision_vote_not_member`,
 *   premier contrôle de la RPC) ; rien n'est enregistré. Refus définitif : l'écran retire le bulletin.
 */
export type E2EAnonymousFault = 'lost_response' | 'lost_response_offline' | 'already_voted' | 'not_member'

declare global {
  interface Window {
    __e2eAnonymousFault?: E2EAnonymousFault
    /**
     * Panne de la RPC `decision_voters` (BAR-940) : tant qu'elle est posée, toute lecture de la
     * liste des votants échoue comme un réseau coupé. À poser avant le chargement de la page
     * (`page.addInitScript`), à retirer avant « Réessayer ».
     */
    __e2eVotersFault?: boolean
  }
}

const OTHER_MEMBER = '00000000-0000-0000-0000-000000000002'
const CREATED = '2026-12-01T10:00:00.000Z'
const CLOSED = '2026-12-05T18:00:00.000Z'

export function e2eDecisionRow(
  id: string,
  title: string,
  system: Decision['vote_system'],
  extra: Partial<Decision> = {}
): Decision {
  return {
    id,
    title,
    description: null,
    template_type: null,
    subject: system === 'availability' ? 'date' : 'options',
    vote_system: system,
    privacy: 'nominative',
    auto_close_when_all_voted: false,
    allow_multiple: false,
    client_request_id: null,
    status: 'open',
    created_by: OTHER_MEMBER,
    deadline: null,
    created_at: CREATED,
    updated_at: CREATED,
    ...extra,
  }
}

export function e2eVersionRow(decisionId: string, n = 1): DecisionVersion {
  return {
    id: `${decisionId}-v${n}`,
    decision_id: decisionId,
    version_number: n,
    title: null,
    description: null,
    media_url: null,
    google_drive_url: null,
    date_option: null,
    drive_file_id: null,
    drive_file_name: null,
    drive_mime_type: null,
    publication_date: null,
    content_urls: null,
    content_text: null,
    music: null,
    tags: null,
    is_active: true,
    created_by: OTHER_MEMBER,
    created_at: CREATED,
  }
}

function options(decisionId: string, drafts: DecisionOptionDraft[], versionId = `${decisionId}-v1`): DecisionOption[] {
  // Options de la V1 : identifiants historiques (`<décision>-o1`) ; versions suivantes : préfixées par la version.
  const prefix = versionId === `${decisionId}-v1` ? decisionId : versionId
  return drafts.map((d, i) => ({
    id: `${prefix}-o${i + 1}`,
    decision_id: decisionId,
    version_id: versionId,
    position: i + 1,
    label: 'label' in d ? d.label : null,
    date_at: 'date_at' in d ? d.date_at : null,
  }))
}

function result(
  decisionId: string,
  system: Decision['vote_system'],
  verdict: DecisionResult['verdict'],
  tally: unknown,
  extra: Partial<DecisionResult> = {}
): DecisionResult {
  return {
    decision_id: decisionId,
    version_id: `${decisionId}-v1`,
    version_number: 1,
    vote_system: system,
    verdict,
    tally: tally as DecisionResult['tally'],
    voters_count: 1,
    active_members_count: 1,
    non_voters_count: 0,
    closed_at: CLOSED,
    close_reason: 'manual',
    closed_by: OTHER_MEMBER,
    migrated: false,
    created_at: CLOSED,
    ...extra,
  }
}

/**
 * Dates « pièges » (heure de Paris) : une date sans heure (00:00 Paris = 23:00 UTC la
 * veille), une heure juste après minuit la nuit du passage à l'heure d'été, une soirée.
 */
export const E2E_AVAILABILITY_DATES = [
  '2027-01-14T23:00:00.000Z', // ven. 15 janv. (sans heure)
  '2027-03-27T23:30:00.000Z', // dim. 28 mars · 00:30 (nuit du changement d'heure)
  '2027-04-02T18:30:00.000Z', // ven. 2 avr. · 20:30 (heure d'été)
]

/**
 * Pour / Contre nominatif (BAR-1003) : ouverte, sans échéance ni vote amorcé. Sert à la spec
 * « Retirer mon vote » → « Annuler » → « Vote rétabli » (e2e/decisions-vote.spec.ts).
 */
export const E2E_NOMINATIVE_OPEN_ID = 'e2e-pour'

/** Votes anonymes amorcés (BAR-413) : identifiants stables, cités dans la PR et les specs. */
export const E2E_ANONYMOUS_IDS = {
  /** S1 : ouverte, pas encore votée par le membre connecté (Pour / Contre, 1 participation). */
  open: 'e2e-anon-pour',
  /** S1, autres systèmes : ouvertes, sans participation. */
  openAvailability: 'e2e-anon-dispo',
  openChoice: 'e2e-anon-choix',
  openRating: 'e2e-anon-note',
  /** S2 : ouverte, déjà votée par le membre connecté. */
  voted: 'e2e-anon-vote',
  /** S3 : close, 3 participations, résultat publié (Disponibilités). */
  closed: 'e2e-anon-close',
  /** S4 : close, 2 participations : pas de résultat publié (`withheld`). */
  withheld: 'e2e-anon-close-2',
  /** Recette de Susan : ouvertes, 2 puis 3 participations (sans le membre connecté). */
  twoVotes: 'e2e-anon-2votes',
  threeVotes: 'e2e-anon-3votes',
  /**
   * Clôture automatique en retard (BAR-410 §5.4, BAR-478) : échéance dépassée depuis longtemps,
   * décision toujours ouverte. Le membre connecté (admin) voit le signal d'échec.
   */
  overdueDeadline: 'e2e-anon-retard',
  /** Clôture « tous ont voté » en retard (BAR-478) : les 5 membres ont voté, décision toujours ouverte. */
  overdueAllVoted: 'e2e-anon-tous-retard',
} as const

/** Échéance fixe, toujours dépassée quel que soit le jour où la spec tourne (BAR-215). */
export const E2E_OVERDUE_DEADLINE = '2026-12-10T18:00:00.000Z'

const [LEO, MAX, NINA, SAM] = E2E_OTHER_MEMBERS.map((m) => m.email)

function participations(decisionId: string, emails: readonly string[]): DecisionParticipationRow[] {
  return emails.map((voter_email, i) => ({
    decision_id: decisionId,
    voter_email,
    created_at: `2026-12-0${2 + i}T09:00:00.000Z`,
  }))
}

/** États du vote anonyme (lot 5) : dates fixes, aucun `Date.now()` (BAR-215). */
function seedAnonymous(add: (d: Decision, o: DecisionOption[], r?: DecisionResult) => void, db: E2EDecisionsDb) {
  const me = getE2EUser().email ?? 'e2e@example.com'
  const anon = (id: string, title: string, system: Decision['vote_system'], extra: Partial<Decision> = {}) =>
    e2eDecisionRow(id, title, system, {
      privacy: 'anonymous',
      ...(system === 'approve_reject' ? { subject: 'question' as const } : {}),
      ...extra,
    })
  const ids = E2E_ANONYMOUS_IDS
  const parts: DecisionParticipationRow[] = []

  add(anon(ids.open, 'On change de batteur ?', 'approve_reject'), [])
  parts.push(...participations(ids.open, [LEO]))
  add(
    anon(ids.openAvailability, 'Date du filage', 'availability'),
    options(ids.openAvailability, E2E_AVAILABILITY_DATES.map((date_at) => ({ date_at })))
  )
  add(
    anon(ids.openChoice, 'Nom de la tournée', 'choice'),
    options(ids.openChoice, [{ label: 'Bleu Nuit' }, { label: 'Hors Saison' }, { label: 'Les Grandes Marées' }])
  )
  add(
    anon(ids.openRating, 'Morceaux du rappel', 'rating'),
    options(ids.openRating, [{ label: 'Blue Hour' }, { label: 'Rivière' }, { label: 'Néons' }])
  )
  add(anon(ids.voted, 'Nouveau local de répétition ?', 'approve_reject'), [])
  parts.push(...participations(ids.voted, [me, MAX]))
  add(
    anon(ids.twoVotes, 'Tenue de scène', 'choice'),
    options(ids.twoVotes, [{ label: 'Tout en noir' }, { label: 'Chemises à fleurs' }])
  )
  parts.push(...participations(ids.twoVotes, [LEO, NINA]))
  add(anon(ids.threeVotes, 'On enregistre un live ?', 'approve_reject'), [])
  parts.push(...participations(ids.threeVotes, [LEO, MAX, NINA]))
  // Clôture automatique en retard (BAR-478) : dates fixes et passées, la base n'a pas clos.
  add(anon(ids.overdueDeadline, 'On passe à 300 € de cachet minimum ?', 'approve_reject', { deadline: E2E_OVERDUE_DEADLINE }), [])
  parts.push(...participations(ids.overdueDeadline, [LEO, MAX, NINA]))
  add(anon(ids.overdueAllVoted, 'On ouvre la tournée à Nantes ?', 'approve_reject', { auto_close_when_all_voted: true }), [])
  parts.push(...participations(ids.overdueAllVoted, [me, LEO, MAX, NINA, SAM]))

  // Closes : résultat figé dans la forme publiée par la base (BAR-410 §6) — agrégat seul.
  const closedDates = options(ids.closed, [{ date_at: '2027-04-17T18:00:00.000Z' }, { date_at: '2027-04-24T18:00:00.000Z' }])
  add(
    anon(ids.closed, 'Date du concert de printemps', 'availability', { status: 'closed' }),
    closedDates,
    result(
      ids.closed,
      'availability',
      'selected',
      {
        system: 'availability',
        voters: 3,
        options: [
          { option_id: closedDates[0].id, position: 1, label: null, date_at: closedDates[0].date_at, available: 3 },
          { option_id: closedDates[1].id, position: 2, label: null, date_at: closedDates[1].date_at, available: 1 },
        ],
        top_option_ids: [closedDates[0].id],
      },
      { voters_count: 3, active_members_count: 5, non_voters_count: 2, close_reason: 'auto_deadline', closed_by: null, privacy: 'anonymous' }
    )
  )
  parts.push(...participations(ids.closed, [me, LEO, MAX]))
  add(
    anon(ids.withheld, 'On joue au festival de juin ?', 'approve_reject', { status: 'closed' }),
    [],
    result(
      ids.withheld,
      'approve_reject',
      'withheld',
      { system: 'approve_reject', voters: 2 },
      { voters_count: 2, active_members_count: 5, non_voters_count: 3, privacy: 'anonymous' }
    )
  )
  parts.push(...participations(ids.withheld, [LEO, NINA]))
  db.participations = parts
}

// --- Lot 6 (BAR-879) : Mentions, Classer, Élimination ---

/**
 * Décisions du lot 6 amorcées pour les specs de Rached (plan de test BAR-880 §6) et les captures
 * à 375 px. Identifiants stables, cités dans la PR. Aucune date du jour (BAR-215) : les
 * décisions ouvertes n'ont pas d'échéance, les closes ont des dates fixes.
 *
 * Résultats des décisions closes : **décomptes réels** de la base, obtenus en rejouant les
 * vecteurs de `src/test/decisions-lot6/vecteurs.json` par les vraies RPC (PGlite + migrations de
 * BAR-877), options renommées. L'écran les lit sans rien recalculer (C6-c). Verdict attendu entre
 * crochets.
 */
export const E2E_LOT6_IDS = {
  // Ouvertes, nominatives : bulletin complet, « Valider mon vote » (B3), aucun résultat avant la clôture (B7).
  /** Mentions, 4 salles ; Léo et Max ont voté (« A voté », jamais leur bulletin). */
  mentionsOpen: 'e2e-l6-mentions',
  /** Mentions, 10 salles, aucun vote (captures, borne haute B4). */
  mentionsOpen10: 'e2e-l6-mentions-10',
  /** Mentions, 3 salles, déjà voté par le membre connecté (et Max) : « ✓ Ton vote est enregistré · Modifier ». */
  mentionsVoted: 'e2e-l6-mentions-vote',
  /** Classer, 4 morceaux ; Léo a voté. */
  rankingOpen: 'e2e-l6-classer',
  /** Classer, 8 morceaux dont un libellé de 40 caractères, aucun vote (captures). */
  rankingOpen8: 'e2e-l6-classer-8',
  /** Classer, 4 morceaux, déjà voté par le membre connecté (et Léo). */
  rankingVoted: 'e2e-l6-classer-vote',
  /** Élimination, 4 titres ; Nina a voté. */
  eliminationOpen: 'e2e-l6-elimination',
  // Ouvertes, anonymes : qui a voté, jamais quoi (lot 5).
  /** Mentions anonyme, 4 studios, 1 participation (Léo). */
  anonMentionsOpen: 'e2e-l6-anon-mentions',
  /** Classer anonyme, 5 groupes, aucune participation. */
  anonRankingOpen: 'e2e-l6-anon-classer',
  /** Élimination anonyme, 4 titres, 2 participations (Léo, Nina). */
  anonEliminationOpen: 'e2e-l6-anon-elimination',
  // Closes, nominatives : bulletins conservés (« Voir le vote de chacun »), votants Léo, Max, Nina, Sam puis moi.
  /** M1 [selected] : Retenu La Cave à Musique, départagée de Le Ferrailleur sur « Bien » ; 5 votants dont moi. */
  m1: 'e2e-l6-m1',
  /** M3 [rejected, B5] : meilleure mention « Insuffisant », aucune option nommée. */
  m3: 'e2e-l6-m3',
  /** M4 [tie] : égalité au seuil « Passable » entre Studio Lumen et Atelier Argentique (rangs 1, 1, 3). */
  m4: 'e2e-l6-m4',
  /** M8 [selected] : retenue avec exactement « Passable » (borne de B5). */
  m8: 'e2e-l6-m8',
  /** M9 [rejected, B5] : ex æquo sous le seuil (« Insuffisant ») : aucune option retenue, jamais « Égalité ». */
  m9: 'e2e-l6-m9',
  /** C1 [selected] : Minuit Pile, 11 points sur 15 (11 / 10 / 8 / 1) ; 5 votants dont moi. */
  c1: 'e2e-l6-c1',
  /** C2 [selected] : 4 points chacune, départagée par les 1res places (2 contre 1) ; rangs 1, 2, 2. */
  c2: 'e2e-l6-c2',
  /** C3 [tie] : 3 options à 3 points et 1 première place chacune. */
  c3: 'e2e-l6-c3',
  /** C5 [selected] : ex æquo sous la 1re place (rangs 1, 2, 2, 4). */
  c5: 'e2e-l6-c5',
  /** E1 [selected] : 3 tours (11 / 10 / 8 / 1, puis 6 / 5 / 4, puis 3 contre 2) ; 5 votants dont moi. */
  e1: 'e2e-l6-e1',
  /** E3 [selected] : égalité pour la dernière place, Le Premier Rang perd son duel contre La Meute. */
  e3: 'e2e-l6-e3',
  /** E4 [selected] : sans duel final, Le Hibou retenu au 1er tour (2 options éliminées ensemble). */
  e4: 'e2e-l6-e4',
  /** E8 [tie] : duel final nul au 2e tour. */
  e8: 'e2e-l6-e8',
  /** Classer [no_result] : close sans aucun vote. */
  noVote: 'e2e-l6-sans-vote',
  // Closes, anonymes : agrégat seul (lot 5), aucun bulletin.
  /** M1 en anonyme [selected] : profil des mentions publié ; 5 participations dont moi. */
  anonM1: 'e2e-l6-anon-m1',
  /** C1 en anonyme [selected] : `first_places` null, pas de « 1re place pour… » (C6-a). */
  anonC1: 'e2e-l6-anon-c1',
  /** C2 en anonyme [selected] : départage par les 1res places, seul cas où elles sont publiées (L6-10). */
  anonC2: 'e2e-l6-anon-c2',
  /** E1 en anonyme [selected] : frise des tours en points (C6). */
  anonE1: 'e2e-l6-anon-e1',
  /** E9 en anonyme [selected] : 10 options, 9 tours. */
  anonE9: 'e2e-l6-anon-e9',
  /** Classer anonyme [withheld] : 2 participations, aucun résultat publié. */
  anonWithheld: 'e2e-l6-anon-withheld',
} as const

type Lot6Key = keyof typeof E2E_LOT6_IDS
type Lot6System = 'majority_judgment' | 'ranking' | 'elimination'

const LOT6_SYSTEMS: readonly string[] = ['majority_judgment', 'ranking', 'elimination']

function isLot6System(system: string): system is Lot6System {
  return LOT6_SYSTEMS.includes(system)
}

/** Décompte réel de Mentions, options nommées par lettre (A = 1re option) : [option, rang, mention majoritaire, profil]. */
interface MentionsCompact {
  voters: number
  best: number | null
  support: number | null
  top: string[]
  bestIds: string[]
  rows: [string, number | null, number | null, number[]][]
}

/** Décompte réel de Classer : [option, rang, points, 1res places (null en anonyme hors départage)]. */
interface RankingCompact {
  voters: number
  max: number
  tiebreak: boolean
  top: string[]
  rows: [string, number | null, number, number | null][]
}

/** Décompte réel d'Élimination : tours [motif, points, éliminées, duel], duel final [gagnante, adversaire, pour, contre]. */
interface EliminationCompact {
  voters: number
  top: string[]
  finalRound: number | null
  finalDuel: [string, string, number, number] | null
  rounds: [string, [string, number][], string[], [string, number][] | null][]
}

interface Lot6Closed<T> {
  key: Lot6Key
  privacy: 'nominative' | 'anonymous'
  title: string
  verdict: DecisionResult['verdict']
  voters: number
  /** Libellés des options A, B, C… (ordre de l'auteur). */
  labels: string[]
  /** Absent : `withheld` (`{ system, voters }`) ou `no_result` (décompte vide de la base). */
  tally?: T
  /** Nominatif : bulletins dans l'ordre des votants (Léo, Max, Nina, Sam, puis moi). */
  ballots?: (Record<string, number> | string[])[]
}

const LOT6_MENTIONS: readonly Lot6Closed<MentionsCompact>[] = [
  { key: 'm1', privacy: 'nominative', title: 'Salle du concert de rentrée', verdict: 'selected', voters: 5, labels: ['Le Ferrailleur', 'La Cave à Musique', 'Le Petit Bain'], tally: { voters: 5, best: 4, support: 3, top: ['B'], bestIds: ['B'], rows: [['B', 1, 4, [0, 1, 0, 1, 1, 2]], ['A', 2, 4, [1, 0, 1, 0, 2, 1]], ['C', 3, 3, [0, 0, 2, 2, 1, 0]]] }, ballots: [{ A: 5, B: 5, C: 4 }, { A: 4, B: 5, C: 3 }, { A: 4, B: 4, C: 3 }, { A: 2, B: 3, C: 2 }, { A: 0, B: 1, C: 2 }] },
  { key: 'm3', privacy: 'nominative', title: 'Bar pour l’after', verdict: 'rejected', voters: 3, labels: ['Le Comptoir', 'Chez Paulette', 'L’Annexe'], tally: { voters: 3, best: 1, support: null, top: [], bestIds: ['A'], rows: [['A', 1, 1, [1, 2, 0, 0, 0, 0]], ['B', 2, 0, [2, 0, 0, 0, 0, 1]], ['C', 3, 0, [3, 0, 0, 0, 0, 0]]] }, ballots: [{ A: 1, B: 0, C: 0 }, { A: 1, B: 0, C: 0 }, { A: 0, B: 5, C: 0 }] },
  { key: 'm4', privacy: 'nominative', title: 'Photographe de la tournée', verdict: 'tie', voters: 3, labels: ['Studio Lumen', 'Atelier Argentique', 'Flash Back'], tally: { voters: 3, best: 2, support: null, top: ['A', 'B'], bestIds: ['A', 'B'], rows: [['A', 1, 2, [0, 1, 1, 0, 1, 0]], ['B', 1, 2, [0, 1, 1, 0, 1, 0]], ['C', 3, 1, [0, 3, 0, 0, 0, 0]]] }, ballots: [{ A: 4, B: 2, C: 1 }, { A: 2, B: 4, C: 1 }, { A: 1, B: 1, C: 1 }] },
  { key: 'm8', privacy: 'nominative', title: 'Traiteur du concert', verdict: 'selected', voters: 3, labels: ['La Cantine', 'Food Truck Mimi', 'Pizza Nomade'], tally: { voters: 3, best: 2, support: 2, top: ['A'], bestIds: ['A'], rows: [['A', 1, 2, [0, 1, 2, 0, 0, 0]], ['B', 2, 1, [0, 2, 0, 0, 0, 1]], ['C', 3, 0, [3, 0, 0, 0, 0, 0]]] }, ballots: [{ A: 2, B: 1, C: 0 }, { A: 2, B: 1, C: 0 }, { A: 1, B: 5, C: 0 }] },
  { key: 'm9', privacy: 'nominative', title: 'Première partie de juin', verdict: 'rejected', voters: 3, labels: ['Les Ombres', 'Velvet Dock', 'Radio Mammouth'], tally: { voters: 3, best: 1, support: null, top: [], bestIds: ['A', 'B'], rows: [['A', 1, 1, [0, 2, 0, 0, 1, 0]], ['B', 1, 1, [0, 2, 0, 0, 1, 0]], ['C', 3, 0, [3, 0, 0, 0, 0, 0]]] }, ballots: [{ A: 1, B: 4, C: 0 }, { A: 1, B: 1, C: 0 }, { A: 4, B: 1, C: 0 }] },
  { key: 'anonM1', privacy: 'anonymous', title: 'Graphiste de la pochette', verdict: 'selected', voters: 5, labels: ['Atelier Gris', 'Studio Brume', 'Collectif Papier'], tally: { voters: 5, best: 4, support: 3, top: ['B'], bestIds: ['B'], rows: [['B', 1, 4, [0, 1, 0, 1, 1, 2]], ['A', 2, 4, [1, 0, 1, 0, 2, 1]], ['C', 3, 3, [0, 0, 2, 2, 1, 0]]] } },
]
const LOT6_RANKING: readonly Lot6Closed<RankingCompact>[] = [
  { key: 'c1', privacy: 'nominative', title: 'Setlist de la release', verdict: 'selected', voters: 5, labels: ['Minuit Pile', 'Rivière Sauvage', 'Néon Bleu', 'Marée Basse'], tally: { voters: 5, max: 15, tiebreak: false, top: ['A'], rows: [['A', 1, 11, 2], ['B', 2, 10, 2], ['C', 3, 8, 1], ['D', 4, 1, 0]] }, ballots: [['A', 'B', 'C', 'D'], ['A', 'C', 'B', 'D'], ['B', 'A', 'D', 'C'], ['C', 'A', 'B', 'D'], ['B', 'C', 'A', 'D']] },
  { key: 'c2', privacy: 'nominative', title: 'Ordre des rappels', verdict: 'selected', voters: 4, labels: ['Minuit Pile', 'Le Dernier Train', 'Sans Retour'], tally: { voters: 4, max: 8, tiebreak: true, top: ['A'], rows: [['A', 1, 4, 2], ['B', 2, 4, 1], ['C', 2, 4, 1]] }, ballots: [['A', 'B', 'C'], ['A', 'C', 'B'], ['B', 'C', 'A'], ['C', 'B', 'A']] },
  { key: 'c3', privacy: 'nominative', title: 'Couleur du merch', verdict: 'tie', voters: 3, labels: ['Noir', 'Bordeaux', 'Vert sapin'], tally: { voters: 3, max: 6, tiebreak: false, top: ['A', 'B', 'C'], rows: [['A', 1, 3, 1], ['B', 1, 3, 1], ['C', 1, 3, 1]] }, ballots: [['A', 'B', 'C'], ['B', 'C', 'A'], ['C', 'A', 'B']] },
  { key: 'c5', privacy: 'nominative', title: 'Ordre des balances', verdict: 'selected', voters: 2, labels: ['Batterie', 'Basse', 'Guitares', 'Chant'], tally: { voters: 2, max: 6, tiebreak: false, top: ['A'], rows: [['A', 1, 6, 2], ['B', 2, 3, 0], ['C', 2, 3, 0], ['D', 4, 0, 0]] }, ballots: [['A', 'B', 'C', 'D'], ['A', 'C', 'B', 'D']] },
  { key: 'anonC1', privacy: 'anonymous', title: 'Ordre des morceaux du live', verdict: 'selected', voters: 5, labels: ['Minuit Pile', 'Rivière Sauvage', 'Néon Bleu', 'Marée Basse'], tally: { voters: 5, max: 15, tiebreak: false, top: ['A'], rows: [['A', 1, 11, null], ['B', 2, 10, null], ['C', 3, 8, null], ['D', 4, 1, null]] } },
  { key: 'anonC2', privacy: 'anonymous', title: 'Ordre des invités', verdict: 'selected', voters: 4, labels: ['Le quatuor à cordes', 'La chorale', 'Le DJ'], tally: { voters: 4, max: 8, tiebreak: true, top: ['A'], rows: [['A', 1, 4, 2], ['B', 2, 4, 1], ['C', 2, 4, 1]] } },
  { key: 'anonWithheld', privacy: 'anonymous', title: 'Ordre de passage des groupes', verdict: 'withheld', voters: 2, labels: ['Nous', 'Les Voisins', 'Le Duo', 'Le Collectif'] },
  { key: 'noVote', privacy: 'nominative', title: 'Ordre des interviews', verdict: 'no_result', voters: 0, labels: ['Radio', 'Webzine', 'Presse locale', 'Télé régionale'] },
]
const LOT6_ELIMINATION: readonly Lot6Closed<EliminationCompact>[] = [
  { key: 'e1', privacy: 'nominative', title: 'Titre du premier album', verdict: 'selected', voters: 5, labels: ['Lignes de fuite', 'Contre-jour', 'Après la pluie', 'Nuits blanches'], tally: { voters: 5, top: ['A'], finalRound: 3, finalDuel: ['A', 'B', 3, 2], rounds: [['fewest_points', [['A', 11], ['B', 10], ['C', 8], ['D', 1]], ['D'], null], ['fewest_points', [['A', 6], ['B', 5], ['C', 4]], ['C'], null], ['final_duel', [['A', 3], ['B', 2]], ['B'], null]] }, ballots: [['A', 'B', 'C', 'D'], ['A', 'C', 'B', 'D'], ['B', 'A', 'D', 'C'], ['C', 'A', 'B', 'D'], ['B', 'C', 'A', 'D']] },
  { key: 'e3', privacy: 'nominative', title: 'Nom du fan-club', verdict: 'selected', voters: 3, labels: ['Les Fidèles', 'La Meute', 'Le Premier Rang'], tally: { voters: 3, top: ['A'], finalRound: 2, finalDuel: ['A', 'B', 3, 0], rounds: [['lost_duel', [['A', 5], ['B', 2], ['C', 2]], ['C'], [['B', 2], ['C', 1]]], ['final_duel', [['A', 3], ['B', 0]], ['B'], null]] }, ballots: [['A', 'B', 'C'], ['A', 'B', 'C'], ['C', 'A', 'B']] },
  { key: 'e4', privacy: 'nominative', title: 'Mascotte du groupe', verdict: 'selected', voters: 4, labels: ['Le Renard', 'Le Hibou', 'Le Chat Noir'], tally: { voters: 4, top: ['B'], finalRound: 1, finalDuel: null, rounds: [['tied_duel', [['A', 3], ['B', 6], ['C', 3]], ['A', 'C'], [['A', 2], ['C', 2]]]] }, ballots: [['B', 'A', 'C'], ['C', 'A', 'B'], ['B', 'C', 'A'], ['B', 'A', 'C']] },
  { key: 'e8', privacy: 'nominative', title: 'Ville de la résidence', verdict: 'tie', voters: 4, labels: ['Rennes', 'Lyon', 'Lille'], tally: { voters: 4, top: ['A', 'B'], finalRound: 2, finalDuel: null, rounds: [['fewest_points', [['A', 6], ['B', 6], ['C', 0]], ['C'], null], ['tie', [['A', 2], ['B', 2]], [], null]] }, ballots: [['A', 'B', 'C'], ['A', 'B', 'C'], ['B', 'A', 'C'], ['B', 'A', 'C']] },
  { key: 'anonE1', privacy: 'anonymous', title: 'Nom de l’association', verdict: 'selected', voters: 5, labels: ['Les Amis du Bruit', 'Son Libre', 'Écho Commun', 'Larsen & Co'], tally: { voters: 5, top: ['A'], finalRound: 3, finalDuel: ['A', 'B', 3, 2], rounds: [['fewest_points', [['A', 11], ['B', 10], ['C', 8], ['D', 1]], ['D'], null], ['fewest_points', [['A', 6], ['B', 5], ['C', 4]], ['C'], null], ['final_duel', [['A', 3], ['B', 2]], ['B'], null]] } },
  { key: 'anonE9', privacy: 'anonymous', title: 'Morceau titre de l’EP', verdict: 'selected', voters: 3, labels: ['Minuit Pile', 'Rivière Sauvage', 'Néon Bleu', 'Marée Basse', 'Le Dernier Train', 'Sans Retour', 'Contre-jour', 'Nuits blanches', 'Lignes de fuite', 'Après la pluie'], tally: { voters: 3, top: ['A'], finalRound: 9, finalDuel: ['A', 'B', 2, 1], rounds: [['fewest_points', [['A', 26], ['B', 24], ['C', 22], ['D', 18], ['E', 15], ['F', 12], ['G', 9], ['H', 6], ['I', 3], ['J', 0]], ['J'], null], ['fewest_points', [['A', 23], ['B', 21], ['C', 19], ['D', 15], ['E', 12], ['F', 9], ['G', 6], ['H', 3], ['I', 0]], ['I'], null], ['fewest_points', [['A', 20], ['B', 18], ['C', 16], ['D', 12], ['E', 9], ['F', 6], ['G', 3], ['H', 0]], ['H'], null], ['fewest_points', [['A', 17], ['B', 15], ['C', 13], ['D', 9], ['E', 6], ['F', 3], ['G', 0]], ['G'], null], ['fewest_points', [['A', 14], ['B', 12], ['C', 10], ['D', 6], ['E', 3], ['F', 0]], ['F'], null], ['fewest_points', [['A', 11], ['B', 9], ['C', 7], ['D', 3], ['E', 0]], ['E'], null], ['fewest_points', [['A', 8], ['B', 6], ['C', 4], ['D', 0]], ['D'], null], ['fewest_points', [['A', 5], ['B', 3], ['C', 1]], ['C'], null], ['final_duel', [['A', 2], ['B', 1]], ['B'], null]] } },
]

const LETTERS = 'ABCDEFGHIJ'

/** Option amorcée désignée par une lettre de vecteur (A = 1re option). */
function letterOf(opts: readonly DecisionOption[]) {
  return (letter: string): DecisionOption => {
    const option = opts[LETTERS.indexOf(letter)]
    if (!option) throw new Error(`Harnais E2E : option ${letter} absente`)
    return option
  }
}

/** Option recopiée à la clôture, comme la base (BAR-168 §6). */
function frozenOf(o: DecisionOption) {
  return { option_id: o.id, position: o.position, label: o.label, date_at: o.date_at }
}

function mentionsTally(opts: readonly DecisionOption[], t: MentionsCompact) {
  const at = letterOf(opts)
  return {
    system: 'majority_judgment',
    voters: t.voters,
    best_mention: t.best,
    winner_support: t.support,
    top_option_ids: t.top.map((l) => at(l).id),
    best_option_ids: t.bestIds.map((l) => at(l).id),
    options: t.rows.map(([l, rank, majority, profile]) => ({ ...frozenOf(at(l)), rank, majority_mention: majority, profile })),
  }
}

function rankingTally(opts: readonly DecisionOption[], t: RankingCompact) {
  const at = letterOf(opts)
  return {
    system: 'ranking',
    voters: t.voters,
    max_points: t.max,
    first_places_tiebreak: t.tiebreak,
    top_option_ids: t.top.map((l) => at(l).id),
    options: t.rows.map(([l, rank, points, firstPlaces]) => ({ ...frozenOf(at(l)), rank, points, first_places: firstPlaces })),
  }
}

function eliminationTally(opts: readonly DecisionOption[], t: EliminationCompact) {
  const at = letterOf(opts)
  return {
    system: 'elimination',
    voters: t.voters,
    top_option_ids: t.top.map((l) => at(l).id),
    final_round: t.finalRound,
    final_duel: t.finalDuel && {
      option_id: at(t.finalDuel[0]).id,
      opponent_option_id: at(t.finalDuel[1]).id,
      for: t.finalDuel[2],
      against: t.finalDuel[3],
    },
    rounds: t.rounds.map(([reason, points, eliminated, duel], k) => ({
      round: k + 1,
      points: points.map(([l, p]) => ({ option_id: at(l).id, points: p })),
      eliminated_option_ids: eliminated.map((l) => at(l).id),
      reason,
      duel: duel && duel.map(([l, votes]) => ({ option_id: at(l).id, votes })),
    })),
    options: opts.map(frozenOf),
  }
}

/** Décompte d'une clôture sans votant, tel que la base le fige (`no_result`, B6). */
function emptyLot6Tally(system: Lot6System, opts: readonly DecisionOption[]) {
  if (system === 'majority_judgment') {
    return {
      system,
      voters: 0,
      best_mention: null,
      winner_support: null,
      top_option_ids: [],
      best_option_ids: [],
      options: opts.map((o) => ({ ...frozenOf(o), rank: null, majority_mention: null, profile: [0, 0, 0, 0, 0, 0] })),
    }
  }
  if (system === 'ranking') {
    return {
      system,
      voters: 0,
      max_points: 0,
      first_places_tiebreak: false,
      top_option_ids: [],
      options: opts.map((o) => ({ ...frozenOf(o), rank: null, points: 0, first_places: 0 })),
    }
  }
  return { system, voters: 0, top_option_ids: [], final_round: null, final_duel: null, rounds: [], options: opts.map(frozenOf) }
}

/** Votants des décisions amorcées, dans l'ordre des bulletins : les 4 autres membres, puis le membre connecté. */
function lot6Voters(): string[] {
  return [LEO, MAX, NINA, SAM, getE2EUser().email ?? 'e2e@example.com']
}

/** Identifiant de compte stable d'un autre membre du harnais (bulletins nominatifs amorcés). */
function memberUserId(email: string): string {
  if (email === getE2EUser().email) return getE2EUser().id
  const i = E2E_OTHER_MEMBERS.findIndex((m) => m.email === email)
  return `00000000-0000-0000-0000-0000000001${String(i + 1).padStart(2, '0')}`
}

/** Bulletin nominatif amorcé (même forme que `cast_decision_ballot`). */
function lot6Vote(decisionId: string, email: string, choice: Json, i: number): DecisionVote {
  const at = `2026-12-0${2 + (i % 7)}T09:00:00.000Z`
  return {
    id: `${decisionId}-vote-${i + 1}`,
    decision_id: decisionId,
    version_id: `${decisionId}-v1`,
    user_id: memberUserId(email),
    voter_email: email,
    vote: null,
    choice,
    created_at: at,
    updated_at: at,
  }
}

/** Bulletin compact (lettres) → `choice` de la base : `{ mentions }` ou `{ ranking }`. */
function lot6Choice(system: Lot6System, opts: readonly DecisionOption[], ballot: Record<string, number> | string[]): Json {
  const at = letterOf(opts)
  if (system === 'majority_judgment') {
    return { mentions: Object.fromEntries(Object.entries(ballot as Record<string, number>).map(([l, v]) => [at(l).id, v])) }
  }
  return { ranking: (ballot as string[]).map((l) => at(l).id) }
}

/** Mentions complètes pour des options, à partir d'une suite de valeurs (bulletins des décisions ouvertes). */
function mentionsOf(opts: readonly DecisionOption[], values: number[]): Json {
  return { mentions: Object.fromEntries(opts.map((o, i) => [o.id, values[i % values.length]])) }
}

function rankingOf(opts: readonly DecisionOption[], order: number[]): Json {
  return { ranking: order.map((i) => opts[i].id) }
}

function seedLot6(add: (d: Decision, o: DecisionOption[], r?: DecisionResult) => void, db: E2EDecisionsDb) {
  const ids = E2E_LOT6_IDS
  const me = getE2EUser().email ?? 'e2e@example.com'
  const nominative = (id: string, title: string, system: Lot6System) => e2eDecisionRow(id, title, system)
  const anonymous = (id: string, title: string, system: Lot6System) => e2eDecisionRow(id, title, system, { privacy: 'anonymous' })
  const labels = (list: string[]) => list.map((label) => ({ label }))
  const parts: DecisionParticipationRow[] = []

  // Ouvertes, nominatives.
  const venues = ['Le Ferrailleur', 'La Cave à Musique', 'Le Petit Bain', 'Le Trabendo', 'L’Usine', 'La Sirène', 'Le Rocher de Palmer', 'La Laiterie', 'Le Grillen', 'L’Aéronef']
  const songs = ['Minuit Pile', 'Rivière Sauvage', 'Néon Bleu', 'Marée Basse', 'Le Dernier Train', 'Sans Retour', 'Contre-jour', 'Les lumières de la ville s’éteignent tôt']
  const mentionsOpen = options(ids.mentionsOpen, labels(venues.slice(0, 4)))
  add(nominative(ids.mentionsOpen, 'Salle de la release', 'majority_judgment'), mentionsOpen)
  db.votes.push(lot6Vote(ids.mentionsOpen, LEO, mentionsOf(mentionsOpen, [5, 4, 2, 3]), 0))
  db.votes.push(lot6Vote(ids.mentionsOpen, MAX, mentionsOf(mentionsOpen, [3, 5, 4, 1]), 1))
  add(nominative(ids.mentionsOpen10, 'Salle de la tournée d’automne', 'majority_judgment'), options(ids.mentionsOpen10, labels(venues)))
  const mentionsVoted = options(ids.mentionsVoted, labels(['Le Trabendo', 'L’Usine', 'La Sirène']))
  add(nominative(ids.mentionsVoted, 'Salle de la soirée de lancement', 'majority_judgment'), mentionsVoted)
  db.votes.push(lot6Vote(ids.mentionsVoted, MAX, mentionsOf(mentionsVoted, [2, 4, 5]), 0))
  db.votes.push(lot6Vote(ids.mentionsVoted, me, mentionsOf(mentionsVoted, [4, 5, 3]), 1))
  const rankingOpen = options(ids.rankingOpen, labels(songs.slice(0, 4)))
  add(nominative(ids.rankingOpen, 'Ordre du rappel', 'ranking'), rankingOpen)
  db.votes.push(lot6Vote(ids.rankingOpen, LEO, rankingOf(rankingOpen, [2, 0, 3, 1]), 0))
  add(nominative(ids.rankingOpen8, 'Setlist du festival', 'ranking'), options(ids.rankingOpen8, labels(songs)))
  const rankingVoted = options(ids.rankingVoted, labels(songs.slice(2, 6)))
  add(nominative(ids.rankingVoted, 'Ordre de la setlist acoustique', 'ranking'), rankingVoted)
  db.votes.push(lot6Vote(ids.rankingVoted, LEO, rankingOf(rankingVoted, [0, 1, 2, 3]), 0))
  db.votes.push(lot6Vote(ids.rankingVoted, me, rankingOf(rankingVoted, [1, 0, 3, 2]), 1))
  const eliminationOpen = options(ids.eliminationOpen, labels(['Lignes de fuite', 'Contre-jour', 'Après la pluie', 'Nuits blanches']))
  add(nominative(ids.eliminationOpen, 'Nom de l’album', 'elimination'), eliminationOpen)
  db.votes.push(lot6Vote(ids.eliminationOpen, NINA, rankingOf(eliminationOpen, [3, 1, 0, 2]), 0))

  // Ouvertes, anonymes.
  add(
    anonymous(ids.anonMentionsOpen, 'Studio pour l’EP', 'majority_judgment'),
    options(ids.anonMentionsOpen, labels(['Studio Pigalle', 'La Frette', 'Studio Ferber', 'Le Garage']))
  )
  parts.push(...participations(ids.anonMentionsOpen, [LEO]))
  add(
    anonymous(ids.anonRankingOpen, 'Ordre de passage au tremplin', 'ranking'),
    options(ids.anonRankingOpen, labels(['Nous', 'Les Voisins', 'Le Duo', 'Le Collectif', 'Les Invités']))
  )
  add(
    anonymous(ids.anonEliminationOpen, 'Nom du nouveau morceau', 'elimination'),
    options(ids.anonEliminationOpen, labels(['Sans Retour', 'Le Dernier Train', 'Minuit Pile', 'Néon Bleu']))
  )
  parts.push(...participations(ids.anonEliminationOpen, [LEO, NINA]))

  // Closes : décomptes réels de la base.
  const voters = lot6Voters()
  const active = 1 + E2E_OTHER_MEMBERS.length
  const closed = <T,>(system: Lot6System, list: readonly Lot6Closed<T>[], build: (opts: DecisionOption[], t: T) => unknown) => {
    for (const f of list) {
      const id = E2E_LOT6_IDS[f.key]
      const row = f.privacy === 'anonymous' ? anonymous(id, f.title, system) : nominative(id, f.title, system)
      const opts = options(id, labels(f.labels))
      const tally =
        f.verdict === 'withheld'
          ? { system, voters: f.voters }
          : f.tally === undefined
            ? emptyLot6Tally(system, opts)
            : build(opts, f.tally)
      add(
        { ...row, status: 'closed' },
        opts,
        result(id, system, f.verdict, tally, {
          voters_count: f.voters,
          active_members_count: active,
          non_voters_count: active - f.voters,
          privacy: f.privacy,
        })
      )
      if (f.privacy === 'anonymous') parts.push(...participations(id, voters.slice(0, f.voters)))
      else (f.ballots ?? []).forEach((b, i) => db.votes.push(lot6Vote(id, voters[i], lot6Choice(system, opts, b), i)))
    }
  }
  closed('majority_judgment', LOT6_MENTIONS, mentionsTally)
  closed('ranking', LOT6_RANKING, rankingTally)
  closed('elimination', LOT6_ELIMINATION, eliminationTally)
  db.participations = [...(db.participations ?? []), ...parts]
}

export function seedE2EDecisions(): E2EDecisionsDb {
  const db: E2EDecisionsDb = { decisions: [], versions: [], options: [], votes: [], results: [], participations: [] }
  const add = (d: Decision, o: DecisionOption[], r?: DecisionResult) => {
    db.decisions.push(d)
    db.versions.push(e2eVersionRow(d.id))
    db.options.push(...o)
    if (r) db.results.push(r)
  }

  add(
    e2eDecisionRow(E2E_NOMINATIVE_OPEN_ID, 'On achète un nouvel ampli ?', 'approve_reject', {
      subject: 'question',
      template_type: 'binary',
    }),
    []
  )
  add(
    e2eDecisionRow('e2e-dispo', 'Date de la répétition générale', 'availability'),
    options('e2e-dispo', E2E_AVAILABILITY_DATES.map((date_at) => ({ date_at })))
  )
  add(
    e2eDecisionRow('e2e-choix', 'Morceau d’ouverture', 'choice'),
    options('e2e-choix', [{ label: 'Blue Hour' }, { label: 'Rivière' }, { label: 'Néons' }])
  )
  add(
    e2eDecisionRow('e2e-choix-multi', 'Merch à commander', 'choice', { allow_multiple: true }),
    options('e2e-choix-multi', [{ label: 'T-shirts' }, { label: 'Tote bags' }, { label: 'Badges' }])
  )
  add(
    e2eDecisionRow('e2e-note', 'Visuels de l’affiche', 'rating'),
    options('e2e-note', [{ label: 'Visuel A' }, { label: 'Visuel B' }])
  )

  // Décisions closes, verdict figé (forme de `decision_results.tally`, contrat BAR-168 §6).
  const dispoClose = options('e2e-dispo-close', [{ date_at: '2026-12-18T19:00:00.000Z' }, { date_at: '2026-12-19T19:00:00.000Z' }])
  add(
    e2eDecisionRow('e2e-dispo-close', 'Date du concert de Noël', 'availability', { status: 'closed', subject: 'date' }),
    dispoClose,
    result('e2e-dispo-close', 'availability', 'selected', {
      options: [
        { option_id: dispoClose[0].id, date_at: dispoClose[0].date_at, position: 1, yes: 1, maybe: 0, no: 0, available: 1 },
        { option_id: dispoClose[1].id, date_at: dispoClose[1].date_at, position: 2, yes: 0, maybe: 0, no: 1, available: 0 },
      ],
      top_option_ids: [dispoClose[0].id],
      voters: 1,
    })
  )
  const choixClose = options('e2e-choix-close', [{ label: 'Rouge' }, { label: 'Bleu' }])
  add(
    e2eDecisionRow('e2e-choix-close', 'Couleur du logo', 'choice', { status: 'closed' }),
    choixClose,
    result('e2e-choix-close', 'choice', 'tie', {
      options: [
        { option_id: choixClose[0].id, label: 'Rouge', position: 1, votes: 1 },
        { option_id: choixClose[1].id, label: 'Bleu', position: 2, votes: 1 },
      ],
      top_option_ids: [choixClose[0].id, choixClose[1].id],
      voters: 2,
    })
  )
  const noteClose = options('e2e-note-close', [{ label: 'Pochette 1' }, { label: 'Pochette 2' }])
  add(
    e2eDecisionRow('e2e-note-close', 'Pochette du single', 'rating', { status: 'closed' }),
    noteClose,
    result('e2e-note-close', 'rating', 'selected', {
      options: [
        { option_id: noteClose[0].id, label: 'Pochette 1', position: 1, average: 4.5, ratings: 2, fives: 1 },
        { option_id: noteClose[1].id, label: 'Pochette 2', position: 2, average: 3, ratings: 2, fives: 0 },
      ],
      top_option_ids: [noteClose[0].id],
      voters: 2,
    })
  )
  seedAnonymous(add, db)
  // Lot 6 (BAR-879) : Mentions, Classer, Élimination, ouvertes et closes. Hors du bundle de
  // production : au build, `MODE` vaut « production », Rollup retire l'appel et les décomptes
  // amorcés (≈ 16 Ko minifiés). Vitest (`test`) et le serveur de développement les amorcent.
  if (import.meta.env.MODE !== 'production') seedLot6(add, db)
  // Lot 4 (BAR-214) : publications validées élément par élément.
  const pubs = seedE2EPublications()
  db.decisions.push(...pubs.decisions)
  db.versions.push(...pubs.versions)
  Object.assign(db, pubs.pubs)
  return db
}

export function readE2EDecisions(): E2EDecisionsDb {
  const db = e2eStorageGet<E2EDecisionsDb | null>(E2E_DECISIONS_KEY, null)
  if (db) return db
  const seeded = seedE2EDecisions()
  e2eStorageSet(E2E_DECISIONS_KEY, seeded)
  return seeded
}

export function writeE2EDecisions(db: E2EDecisionsDb) {
  e2eStorageSet(E2E_DECISIONS_KEY, db)
}

/**
 * Bornes B4 du lot 6, comme `add_decision_version` (donc `create_decision`, BAR-877) : de 3 à
 * 10 options, chacune avec un libellé ; sinon le code de refus de la base.
 */
function lot6OptionsError(system: Decision['vote_system'], drafts: readonly DecisionOptionDraft[] | undefined): string | null {
  if (!isLot6System(system)) return null
  const list = drafts ?? []
  if (list.length > 10) return 'decision_options_bounds'
  if (list.some((o) => !('label' in o) || !o.label.trim())) return 'decision_options_invalid'
  return list.length < 3 ? 'decision_options_bounds' : null
}

export function e2eCreateDecision(draft: DecisionDraftInput, versions: DecisionVersionDraft[]): Decision {
  for (const v of versions) {
    const refusal = lot6OptionsError(draft.vote_system ?? 'approve_reject', v.options)
    if (refusal) throw pgError('22023', refusal)
  }
  const db = readE2EDecisions()
  const now = new Date().toISOString()
  const d: Decision = {
    ...e2eDecisionRow(e2eUuid(), draft.title, draft.vote_system ?? 'approve_reject'),
    description: draft.description,
    template_type: draft.template_type,
    subject: draft.subject ?? 'question',
    privacy: draft.privacy ?? 'nominative',
    auto_close_when_all_voted: draft.auto_close_when_all_voted ?? false,
    allow_multiple: draft.allow_multiple ?? false,
    client_request_id: draft.client_request_id ?? null,
    created_by: getE2EUser().id,
    deadline: draft.deadline,
    created_at: now,
    updated_at: now,
  }
  db.decisions.unshift(d)
  versions.forEach((v, i) => {
    const { options: drafts, ...content } = v
    const row = { ...e2eVersionRow(d.id, i + 1), ...content, created_by: d.created_by, created_at: now }
    db.versions.push(row)
    db.options.push(...options(d.id, drafts ?? [], row.id))
  })
  writeE2EDecisions(db)
  return d
}

/** Bulletin du membre connecté : une ligne par décision, créée au premier vote puis remplacée. */
function upsertOwnVote(decisionId: string, versionId: string, ballot: Pick<DecisionVote, 'vote' | 'choice'>) {
  const db = readE2EDecisions()
  const userId = getE2EUser().id
  const now = new Date().toISOString()
  const existing = db.votes.find((v) => v.decision_id === decisionId && v.user_id === userId)
  if (existing) Object.assign(existing, { version_id: versionId, ...ballot, updated_at: now })
  else {
    db.votes.push({
      id: e2eUuid(),
      decision_id: decisionId,
      version_id: versionId,
      user_id: userId,
      voter_email: getE2EUser().email ?? null,
      ...ballot,
      created_at: now,
      updated_at: now,
    })
  }
  writeE2EDecisions(db)
}

/** RPC `cast_decision_ballot` du harnais (lots 3 et 6) : bulletin entier, sans valeur Pour / Contre. */
export function e2eCastBallot(decisionId: string, versionId: string, choice: Json) {
  const db = readE2EDecisions()
  // Lot 6 : bulletin complet, contrôlé comme la base (`decision_choice_error`, BAR-877).
  const decision = db.decisions.find((x) => x.id === decisionId)
  if (decision && isLot6System(decision.vote_system)) {
    const optionIds = db.options.filter((o) => o.version_id === versionId).map((o) => o.id)
    const refusal = preferenceBallotError(decision.vote_system, optionIds, choice)
    if (refusal) throw pgError('22023', refusal)
  }
  // Comme cast_decision_ballot : un bulletin n'a jamais de valeur `vote` (BAR-954).
  upsertOwnVote(decisionId, versionId, { vote: null, choice })
}

/**
 * RPC `cast_decision_vote` du harnais (Pour / Contre nominatif, BAR-1003) : vote ou changement
 * de vote. Comme `e2eCastBallot`, ne simule aucun refus de la base (décision close, échéance
 * passée, version dépassée).
 */
export function e2eCastNominativeVote(decisionId: string, versionId: string, vote: DecisionVoteValue) {
  upsertOwnVote(decisionId, versionId, { vote, choice: null })
}

/**
 * RPC `decision_voters` du harnais (lot 6) : e-mails des votants de la dernière version, sans
 * aucun contenu de bulletin.
 */
export function e2eListVoters(decisionId: string): string[] {
  if (typeof window !== 'undefined' && window.__e2eVotersFault) throw networkError()
  const db = readE2EDecisions()
  const latest = db.versions
    .filter((v) => v.decision_id === decisionId)
    .reduce<DecisionVersion | null>((a, v) => (!a || v.version_number > a.version_number ? v : a), null)
  return db.votes
    .filter((v) => v.decision_id === decisionId && (!latest || v.version_id === latest.id) && v.voter_email)
    .map((v) => v.voter_email as string)
    .sort()
}

/**
 * Bulletins lisibles par le membre connecté, comme la policy de lecture de `decision_votes`
 * (`decision_ballots_hidden`, BAR-877, L6-9) : pour Mentions, Classer et Élimination, tant que
 * la décision n'est pas close, **son seul bulletin** ; sinon tous. Sans `decisionId` : toutes
 * les décisions (lecture de la liste).
 */
export function e2eReadableVotes(decisionId?: string): DecisionVote[] {
  const db = readE2EDecisions()
  const me = getE2EUser().email
  const hidden = new Set(db.decisions.filter((d) => isLot6System(d.vote_system) && d.status !== 'closed').map((d) => d.id))
  return db.votes.filter(
    (v) => (!decisionId || v.decision_id === decisionId) && (!hidden.has(v.decision_id) || (!!me && v.voter_email === me))
  )
}

export function e2eRetractVote(decisionId: string) {
  const db = readE2EDecisions()
  const userId = getE2EUser().id
  db.votes = db.votes.filter((v) => !(v.decision_id === decisionId && v.user_id === userId))
  writeE2EDecisions(db)
}

// --- Vote anonyme (lot 5, BAR-413) ---

function pgError(code: string, message: string) {
  return Object.assign(new Error(message), { code, details: null, hint: null })
}

/** Échec réseau tel que le renvoie supabase-js quand `fetch` échoue. */
function networkError() {
  return new TypeError('Failed to fetch')
}

// `lost_response_offline` : la relecture qui suit l'envoi échoue elle aussi, une fois.
let failNextParticipationRead = false

function isRecord(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x)
}

/** Même contrôle que la base (BAR-410 §3.1), pour que les specs repèrent un bulletin mal formé. */
function anonymousBallotValid(d: Decision, optionIds: readonly string[], ballot: Json): boolean {
  if (!isRecord(ballot) || Object.keys(ballot).length !== 1) return false
  const known = new Set(optionIds)
  if (d.vote_system === 'approve_reject') return ['approve', 'reject', 'abstain'].includes(ballot.vote as string)
  if (d.vote_system === 'availability') {
    const answers = ballot.availability
    if (!isRecord(answers)) return false
    const entries = Object.entries(answers)
    return entries.length >= 1 && entries.every(([id, v]) => known.has(id) && ['yes', 'maybe', 'no'].includes(v as string))
  }
  if (d.vote_system === 'choice') {
    const chosen = ballot.options
    if (!Array.isArray(chosen) || chosen.length < 1 || new Set(chosen).size !== chosen.length) return false
    if (!d.allow_multiple && chosen.length !== 1) return false
    return chosen.every((id) => typeof id === 'string' && known.has(id))
  }
  if (d.vote_system === 'rating') {
    const ratings = ballot.ratings
    if (!isRecord(ratings)) return false
    const entries = Object.entries(ratings)
    // Noter en anonyme : bulletin complet obligatoire (condition S3 de Charles).
    return (
      entries.length === known.size &&
      entries.every(([id, v]) => known.has(id) && Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5)
    )
  }
  // Lot 6 : mêmes contrôles qu'en nominatif ; la base répond par un refus générique (C9).
  if (isLot6System(d.vote_system)) return preferenceBallotError(d.vote_system, optionIds, ballot) === null
  return false
}

/**
 * Contrôle d'un bulletin du lot 6, comme `decision_choice_error` (BAR-877), dans le même ordre :
 * code de refus de la base, ou `null`. Mentions : une mention entière de 0 à 5 pour **chaque**
 * option. Classer et Élimination : un classement de **toutes** les options, chacune une fois (B2, B3).
 */
function preferenceBallotError(system: Lot6System, optionIds: readonly string[], ballot: Json): string | null {
  if (!isRecord(ballot)) return 'decision_choice_required'
  const known = new Set(optionIds)
  if (known.size === 0) return 'decision_options_missing'
  if (known.size < 3 || known.size > 10) return 'decision_options_invalid'
  const keys = Object.keys(ballot)
  if (system === 'majority_judgment') {
    const mentions = ballot.mentions
    if (keys.length !== 1 || !isRecord(mentions)) return 'decision_choice_invalid'
    const entries = Object.entries(mentions)
    if (entries.some(([id]) => !known.has(id))) return 'decision_choice_unknown_option'
    if (entries.some(([, v]) => !Number.isInteger(v) || (v as number) < 0 || (v as number) > 5)) return 'decision_mention_out_of_range'
    if (entries.length === 0) return 'decision_choice_required'
    return entries.length === known.size ? null : 'decision_choice_incomplete'
  }
  const ranking = ballot.ranking
  if (keys.length !== 1 || !Array.isArray(ranking) || ranking.some((id) => typeof id !== 'string')) return 'decision_choice_invalid'
  if (ranking.some((id) => !known.has(id as string))) return 'decision_choice_unknown_option'
  if (ranking.length === 0) return 'decision_choice_required'
  if (new Set(ranking).size !== ranking.length) return 'decision_ranking_duplicate'
  return ranking.length === known.size ? null : 'decision_choice_incomplete'
}

export function e2eListParticipations(decisionId?: string): DecisionParticipationRow[] {
  if (failNextParticipationRead) {
    failNextParticipationRead = false
    throw networkError()
  }
  const rows = readE2EDecisions().participations ?? []
  return rows.filter((p) => !decisionId || p.decision_id === decisionId).map((p) => ({ ...p }))
}

/**
 * RPC `cast_anonymous_ballot` du harnais. Comme la base : une participation par membre et par
 * décision, et **aucune trace du choix** — le bulletin est contrôlé puis oublié (pas de
 * compteur ici : le harnais ne calcule jamais de résultat, ceux des décisions closes sont amorcés).
 */
export function e2eCastAnonymousBallot(decisionId: string, versionId: string, ballot: Json): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw networkError()
  // Membre plus actif : comme la base, refus avant tout autre contrôle ; la panne sert une fois.
  if (typeof window !== 'undefined' && window.__e2eAnonymousFault === 'not_member') {
    window.__e2eAnonymousFault = undefined
    throw pgError('42501', 'decision_vote_not_member')
  }
  const db = readE2EDecisions()
  const d = db.decisions.find((x) => x.id === decisionId)
  if (!d || d.status === 'draft') throw pgError('P0002', 'decision_not_found')
  if (d.privacy !== 'anonymous') throw pgError('22023', 'decision_not_anonymous')
  if (d.status !== 'open') throw pgError('P0001', 'decision_closed')
  if (d.deadline && Date.now() > new Date(d.deadline).getTime()) throw pgError('P0001', 'decision_deadline_passed')
  const latest = db.versions
    .filter((v) => v.decision_id === decisionId)
    .reduce<DecisionVersion | null>((a, v) => (!a || v.version_number > a.version_number ? v : a), null)
  if (!latest || latest.id !== versionId) throw pgError('P0001', 'decision_version_outdated')
  const optionIds = db.options.filter((o) => o.version_id === versionId).map((o) => o.id)
  if (!anonymousBallotValid(d, optionIds, ballot)) throw pgError('22023', 'decision_ballot_invalid')

  const email = getE2EUser().email ?? 'e2e@example.com'
  const rows = db.participations ?? []
  if (rows.some((p) => p.decision_id === decisionId && p.voter_email === email)) {
    throw pgError('P0001', 'decision_already_voted')
  }
  db.participations = [...rows, { decision_id: decisionId, voter_email: email, created_at: new Date().toISOString() }]
  writeE2EDecisions(db)
  // Les pannes de réponse ne servent qu'une fois, et seulement sur un envoi enregistré :
  // un envoi refusé avant (bulletin invalide, version périmée…) ne les consomme pas.
  const fault = typeof window !== 'undefined' ? window.__e2eAnonymousFault : undefined
  if (typeof window !== 'undefined') window.__e2eAnonymousFault = undefined
  if (fault === 'already_voted') throw pgError('P0001', 'decision_already_voted')
  if (fault === 'lost_response' || fault === 'lost_response_offline') {
    failNextParticipationRead = fault === 'lost_response_offline'
    throw networkError()
  }
}

/**
 * RPC `add_decision_version` du harnais : refusée après le 1er vote d'une décision anonyme
 * (un seul tour, A10), comme la base.
 */
export function e2eAddVersion(decisionId: string, version: DecisionVersionDraft): DecisionVersion {
  const db = readE2EDecisions()
  const d = db.decisions.find((x) => x.id === decisionId)
  if (!d) throw pgError('P0002', 'decision_not_found')
  if (d.status !== 'open') throw pgError('P0001', 'decision_closed')
  if (d.privacy === 'anonymous' && (db.participations ?? []).some((p) => p.decision_id === decisionId)) {
    throw pgError('P0001', 'decision_anonymous_version_locked')
  }
  const refusal = lot6OptionsError(d.vote_system, version.options)
  if (refusal) throw pgError('22023', refusal)
  const n = Math.max(0, ...db.versions.filter((v) => v.decision_id === decisionId).map((v) => v.version_number)) + 1
  const { options: drafts, ...content } = version
  const row: DecisionVersion = {
    ...e2eVersionRow(decisionId, n),
    ...content,
    is_active: false,
    created_by: getE2EUser().id,
    created_at: new Date().toISOString(),
  }
  db.versions.push(row)
  db.options.push(...options(decisionId, drafts ?? [], row.id))
  writeE2EDecisions(db)
  return row
}

/**
 * RPC `close_decision` du harnais pour un vote anonyme (BAR-412, E2E 11) : **sous le seuil
 * seulement**. Comme la base, la décision passe à `closed` et le résultat est `withheld`, avec
 * le seul nombre de votants. À 3 votants ou plus, le harnais ne sait pas calculer de verdict
 * (il oublie les bulletins, comme la base oublie le lien membre–choix) : il refuse plutôt que
 * d'inventer un résultat. Le verdict est couvert par les tests SQL (C6, C7) et la recette.
 */
export function e2eCloseAnonymous(decisionId: string): DecisionResult {
  const db = readE2EDecisions()
  const d = db.decisions.find((x) => x.id === decisionId)
  if (!d) throw pgError('P0002', 'decision_not_found')
  if (d.status !== 'open') throw pgError('P0001', 'decision_closed')
  const voters = (db.participations ?? []).filter((p) => p.decision_id === decisionId).length
  if (voters >= ANONYMOUS_RESULT_THRESHOLD) {
    throw new Error(`Harnais E2E : verdict anonyme non simulé (${voters} votants). Partir d'une décision close amorcée.`)
  }
  const latest = db.versions
    .filter((v) => v.decision_id === decisionId)
    .reduce<DecisionVersion | null>((a, v) => (!a || v.version_number > a.version_number ? v : a), null)
  const active = 1 + E2E_OTHER_MEMBERS.length
  const closedAt = new Date().toISOString()
  const row = result(
    decisionId,
    d.vote_system,
    'withheld',
    { system: d.vote_system, voters },
    {
      version_id: latest?.id ?? `${decisionId}-v1`,
      version_number: latest?.version_number ?? 1,
      voters_count: voters,
      active_members_count: active,
      non_voters_count: active - voters,
      close_reason: 'manual',
      closed_by: getE2EUser().id,
      closed_at: closedAt,
      created_at: closedAt,
      privacy: 'anonymous',
    }
  )
  d.status = 'closed'
  db.results = [...db.results.filter((r) => r.decision_id !== decisionId), row]
  writeE2EDecisions(db)
  return row
}

/**
 * RPC `close_decision` du harnais pour une décision **nominative** du lot 6. Sans votant, la
 * décision est close sans résultat (`no_result`, décompte vide comme celui de la base, B6). Avec
 * des votants, le harnais ne calcule aucun verdict : il refuse plutôt que d'en inventer un, comme
 * `e2eCloseAnonymous`. Pour un verdict, partir d'une décision close amorcée (`E2E_LOT6_IDS`, dont
 * les décomptes sont ceux de la base). En anonyme, `e2eCloseAnonymous` s'applique (`withheld`).
 */
export function e2eClosePreference(decisionId: string): DecisionResult {
  const db = readE2EDecisions()
  const d = db.decisions.find((x) => x.id === decisionId)
  if (!d) throw pgError('P0002', 'decision_not_found')
  if (d.status !== 'open') throw pgError('P0001', 'decision_closed')
  if (!isLot6System(d.vote_system)) throw new Error(`Harnais E2E : ${d.vote_system} n'est pas un système du lot 6.`)
  const latest = db.versions
    .filter((v) => v.decision_id === decisionId)
    .reduce<DecisionVersion | null>((a, v) => (!a || v.version_number > a.version_number ? v : a), null)
  const voters = db.votes.filter((v) => v.decision_id === decisionId && (!latest || v.version_id === latest.id)).length
  if (voters > 0) {
    throw new Error(`Harnais E2E : verdict du lot 6 non simulé (${voters} votants). Partir d'une décision close amorcée (E2E_LOT6_IDS).`)
  }
  const opts = db.options.filter((o) => o.version_id === latest?.id).sort((a, b) => a.position - b.position)
  const active = 1 + E2E_OTHER_MEMBERS.length
  const closedAt = new Date().toISOString()
  const row = result(decisionId, d.vote_system, 'no_result', emptyLot6Tally(d.vote_system, opts), {
    version_id: latest?.id ?? `${decisionId}-v1`,
    version_number: latest?.version_number ?? 1,
    voters_count: 0,
    active_members_count: active,
    non_voters_count: active,
    close_reason: 'manual',
    closed_by: getE2EUser().id,
    closed_at: closedAt,
    created_at: closedAt,
    privacy: d.privacy,
  })
  d.status = 'closed'
  db.results = [...db.results.filter((r) => r.decision_id !== decisionId), row]
  writeE2EDecisions(db)
  return row
}

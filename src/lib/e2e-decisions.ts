/**
 * Harnais `?__e2e` des décisions (BAR-200) : une petite base en localStorage, amorcée avec
 * une décision Pour / Contre nominative ouverte (BAR-1003), des décisions du lot 3
 * (Disponibilités, Choisir, Noter), ouvertes et closes, et des votes anonymes du lot 5 (BAR-413).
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

export function e2eCreateDecision(draft: DecisionDraftInput, versions: DecisionVersionDraft[]): Decision {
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

/** RPC `cast_decision_ballot` du harnais (lot 3) : bulletin entier, sans valeur Pour / Contre. */
export function e2eCastBallot(decisionId: string, versionId: string, choice: Json) {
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
  return false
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

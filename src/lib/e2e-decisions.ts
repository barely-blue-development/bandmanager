/**
 * Harnais `?__e2e` des décisions (BAR-200) : une petite base en localStorage, amorcée avec
 * des décisions du lot 3 (Disponibilités, Choisir, Noter), ouvertes et closes.
 *
 * Utilisé uniquement en mode E2E (`isE2EMode()`, donc jamais en production). Il ne
 * recalcule **aucun** verdict : les résultats des décisions closes sont figés dans les
 * données d'amorce, comme la base le ferait. Un bulletin envoyé ne clôt pas la décision.
 */
import { e2eStorageGet, e2eStorageSet, e2eUuid, getE2EUser } from '@/lib/e2e'
import { seedE2EPublications, type E2EPublicationsDb } from '@/lib/e2e-publications'
import type { Json } from '@/types/supabase'
import type { DecisionOption, DecisionOptionDraft } from '@/lib/decision-systems'
import type {
  Decision,
  DecisionDraftInput,
  DecisionResult,
  DecisionVersion,
  DecisionVersionDraft,
  DecisionVote,
} from '@/lib/decisions'

export const E2E_DECISIONS_KEY = 'bm_e2e_decisions'

export interface E2EDecisionsDb extends Partial<E2EPublicationsDb> {
  decisions: Decision[]
  versions: DecisionVersion[]
  options: DecisionOption[]
  votes: DecisionVote[]
  results: DecisionResult[]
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
  return drafts.map((d, i) => ({
    id: `${decisionId}-o${i + 1}`,
    decision_id: decisionId,
    version_id: versionId,
    position: i + 1,
    label: 'label' in d ? d.label : null,
    date_at: 'date_at' in d ? d.date_at : null,
  }))
}

function result(decisionId: string, system: Decision['vote_system'], verdict: DecisionResult['verdict'], tally: unknown): DecisionResult {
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

export function seedE2EDecisions(): E2EDecisionsDb {
  const db: E2EDecisionsDb = { decisions: [], versions: [], options: [], votes: [], results: [] }
  const add = (d: Decision, o: DecisionOption[], r?: DecisionResult) => {
    db.decisions.push(d)
    db.versions.push(e2eVersionRow(d.id))
    db.options.push(...o)
    if (r) db.results.push(r)
  }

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

export function e2eCastBallot(decisionId: string, versionId: string, choice: Json) {
  const db = readE2EDecisions()
  const userId = getE2EUser().id
  const now = new Date().toISOString()
  const existing = db.votes.find((v) => v.decision_id === decisionId && v.user_id === userId)
  if (existing) Object.assign(existing, { version_id: versionId, choice, updated_at: now })
  else {
    db.votes.push({
      id: e2eUuid(),
      decision_id: decisionId,
      version_id: versionId,
      user_id: userId,
      voter_email: getE2EUser().email ?? null,
      vote: null as unknown as DecisionVote['vote'],
      choice,
      created_at: now,
      updated_at: now,
    })
  }
  writeE2EDecisions(db)
}

export function e2eRetractVote(decisionId: string) {
  const db = readE2EDecisions()
  const userId = getE2EUser().id
  db.votes = db.votes.filter((v) => !(v.decision_id === decisionId && v.user_id === userId))
  writeE2EDecisions(db)
}

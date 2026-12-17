/**
 * Vote anonyme (lot 5, BAR-410 / BAR-413) : participation et envoi du bulletin.
 *
 * La base ne garde jamais le choix d'un membre à côté de son identité : le bulletin part en
 * **un seul appel** (RPC `cast_anonymous_ballot`, en POST) et ne laisse qu'une participation
 * (« Léo a voté »), lisible par tous les membres actifs. Côté écran, le choix ne vit que dans
 * l'état React du bulletin jusqu'à la réponse du serveur (C9) : rien dans ce fichier ne le
 * garde, ne le journalise ni ne le met en file.
 */
import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'
import { e2eCastAnonymousBallot, e2eListParticipations } from '@/lib/e2e-decisions'
import {
  ballotProgress,
  emptyBallot,
  encodeBallot,
  isMissingSchema,
  type Ballot,
  type VoteSystem,
} from '@/lib/decision-systems'
import type { DecisionVoteValue } from '@/lib/decisions'
import type { Json } from '@/types/supabase'

/**
 * Seuil de publication d'un résultat anonyme (BAR-410 §6) : en dessous, la base clôt avec le
 * verdict `withheld`. L'écran ne s'en sert que pour prévenir (encadré, confirmation de clôture).
 */
export const ANONYMOUS_RESULT_THRESHOLD = 3

/** Ligne de `decision_participations` : qui a voté, jamais quoi. */
export interface DecisionParticipationRow {
  decision_id: string
  /** Membre qui a voté (identité de membre, BAR-181). */
  voter_email: string
  created_at: string
}

export type DecisionParticipationSummary = Pick<DecisionParticipationRow, 'decision_id' | 'voter_email'>

/**
 * Participations à une décision anonyme. Renvoie `[]` sur une base sans la migration du
 * lot 5 (aucune décision ne peut alors être anonyme).
 */
export async function listDecisionParticipations(decisionId: string): Promise<DecisionParticipationRow[]> {
  if (isE2EMode()) return e2eListParticipations(decisionId)
  const { data, error } = await supabase
    .from('decision_participations')
    .select('decision_id, voter_email, created_at')
    .eq('decision_id', decisionId)
  if (error) {
    if (isMissingSchema(error)) return []
    throw error
  }
  return data ?? []
}

/** Toutes les participations visibles : sert à la liste (« Tu as voté », « 3/5 ont voté »). */
export async function listAllDecisionParticipations(): Promise<DecisionParticipationSummary[]> {
  if (isE2EMode()) return e2eListParticipations()
  const { data, error } = await supabase.from('decision_participations').select('decision_id, voter_email')
  if (error) {
    if (isMissingSchema(error)) return []
    throw error
  }
  return data ?? []
}

/** « Tu as voté » : la ligne du membre connecté existe (son e-mail de membre, BAR-181). */
export function hasParticipated(
  rows: readonly Pick<DecisionParticipationRow, 'voter_email'>[],
  memberEmail: string | null | undefined
): boolean {
  return !!memberEmail && rows.some((r) => r.voter_email === memberEmail)
}

/**
 * Heure (ms) de la dernière participation d'un membre actif. Quand tous ont voté, c'est
 * l'instant à partir duquel la clôture « tous ont voté » est attendue (BAR-410 §5.3 et §5.4).
 * `null` sans participation datée d'un membre actif.
 */
export function lastParticipationAt(
  rows: readonly Pick<DecisionParticipationRow, 'voter_email' | 'created_at'>[],
  memberEmails: readonly string[]
): number | null {
  const members = new Set(memberEmails)
  let last: number | null = null
  for (const row of rows) {
    if (!members.has(row.voter_email)) continue
    const time = new Date(row.created_at).getTime()
    if (!Number.isNaN(time) && (last === null || time > last)) last = time
  }
  return last
}

/**
 * Participations → lignes au format attendu par `computeParticipation` : un membre « a voté »,
 * sans valeur (`vote: null`), rattaché par son e-mail de membre.
 */
export function participationsAsVotes(
  rows: readonly Pick<DecisionParticipationRow, 'voter_email'>[]
): { user_id: string; voter_email: string; vote: null }[] {
  return rows.map((r) => ({ user_id: '', voter_email: r.voter_email, vote: null }))
}

/** Bulletin anonyme : Pour / Contre, ou l'un des bulletins à options du lot 3. */
export type AnonymousBallot = { system: 'approve_reject'; vote: DecisionVoteValue } | Ballot

/** Bulletin en cours de saisie : Pour / Contre peut ne pas être encore choisi. */
export type AnonymousDraft = { system: 'approve_reject'; vote: DecisionVoteValue | null } | Ballot

export function emptyAnonymousDraft(system: VoteSystem): AnonymousDraft {
  return system === 'approve_reject' ? { system, vote: null } : emptyBallot(system)
}

export interface AnonymousProgress {
  /** « Valider mon vote » actif (sinon `aria-disabled`). */
  complete: boolean
  /** Compteur affiché dans la barre (`ballot-progress`) ; `null` en Pour / Contre. */
  label: string | null
}

/**
 * Bulletin prêt à envoyer (BAR-410 §3.1). Pour / Contre : un choix. Disponibilités : au moins
 * une date, un bulletin partiel est accepté. Choisir : comme au lot 3. Noter : **toutes** les
 * options notées (S3 de Charles), sinon la base répond `decision_ballot_invalid`.
 */
export function anonymousProgress(
  draft: AnonymousDraft,
  optionIds: readonly string[],
  allowMultiple: boolean
): AnonymousProgress {
  if (draft.system === 'approve_reject') return { complete: draft.vote !== null, label: null }
  const progress = ballotProgress(draft, optionIds, allowMultiple)
  if (draft.system === 'availability') return { complete: progress.answered >= 1, label: progress.label }
  if (draft.system === 'rating') {
    return { complete: progress.total > 0 && progress.answered === progress.total, label: progress.label }
  }
  return { complete: progress.complete, label: progress.label }
}

/** Saisie → bulletin envoyable, ou `null` s'il manque le choix Pour / Contre. */
export function toAnonymousBallot(draft: AnonymousDraft): AnonymousBallot | null {
  if (draft.system !== 'approve_reject') return draft
  return draft.vote ? { system: 'approve_reject', vote: draft.vote } : null
}

/** Bulletin → `p_ballot` (BAR-410 §3.1) : une seule clé de premier niveau. */
export function encodeAnonymousBallot(ballot: AnonymousBallot): Json {
  if (ballot.system === 'approve_reject') return { vote: ballot.vote }
  return encodeBallot(ballot)
}

/**
 * Envoie le bulletin complet, une fois (RPC `cast_anonymous_ballot`). Toujours en POST : les
 * arguments ne doivent jamais passer dans l'URL (`{ get: true }` interdit, C9). Réponse `null`
 * en cas de succès ; refus : codes de BAR-410 §3.1 (`anonymousSendOutcome`, decision-errors.ts).
 */
export async function castAnonymousBallot(decisionId: string, versionId: string, ballot: AnonymousBallot): Promise<void> {
  const p_ballot = encodeAnonymousBallot(ballot)
  if (isE2EMode()) return e2eCastAnonymousBallot(decisionId, versionId, p_ballot)
  const { error } = await supabase.rpc('cast_anonymous_ballot', {
    p_decision_id: decisionId,
    p_version_id: versionId,
    p_ballot,
  })
  if (error) throw error
}

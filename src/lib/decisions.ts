import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'
import {
  e2eAddVersion,
  e2eCastNominativeVote,
  e2eCloseAnonymous,
  e2eClosePreference,
  e2eCreateDecision,
  e2eListVoters,
  e2eReadableVotes,
  e2eRetractVote,
  readE2EDecisions,
} from '@/lib/e2e-decisions'
import { e2eSetDeadline, e2eWithdraw } from '@/lib/e2e-publications'
import type { ActiveMember } from '@/lib/app-users'
import { CODE_REFUS_SILENCIEUX } from '@/lib/decision-errors'
import type { Json } from '@/types/supabase'
import { isPreferenceSystem, type DecisionOptionDraft, type VoteSystem } from '@/lib/decision-systems'

export type DecisionTemplateType = 'story' | 'post' | 'reel' | 'date' | 'binary' | 'google_drive'
/** `draft` : publication jamais envoyée (lot 4), visible de son auteur seul. */
export type DecisionStatus = 'open' | 'closed' | 'draft'
export type DecisionVoteValue = 'approve' | 'reject' | 'abstain'
// BAR-140 (lot 2) : trois réglages indépendants, verrouillés dès le premier vote.
export type DecisionSubject = 'question' | 'date' | 'options' | 'social_post' | 'document'
/** Lot 3 (BAR-168 / BAR-169) : Disponibilités, Choisir une option, Noter. */
export type DecisionVoteSystem = VoteSystem | 'element_review'
/**
 * Lot 5 (BAR-410 / BAR-413) : `anonymous` pour Pour / Contre, Disponibilités, Choisir une
 * option et Noter. Fixé dès le premier vote ; jamais de retour à `nominative`.
 */
export type DecisionPrivacy = 'nominative' | 'anonymous'
/** Mode de clôture : manuelle (créateur / admin), à l'échéance, ou quand tous les membres actifs ont voté. */
export type DecisionCloseReason = 'manual' | 'auto_deadline' | 'auto_all_voted'
/**
 * `adopted` / `rejected` : Pour / Contre. `selected` / `tie` / `no_result` : systèmes à
 * options (lot 3) — option retenue, égalité en tête (aucun gagnant), aucun résultat.
 * Lot 4 : `published` / `withdrawn` (publication marquée publiée / retirée avant publication).
 * Lot 5 : `withheld` — vote anonyme clos avec moins de 3 votants, aucun résultat publié :
 * décidé par la base (`decision_results_anonymat`), jamais déduit par l'écran.
 */
export type DecisionVerdict =
  | 'adopted'
  | 'rejected'
  | 'selected'
  | 'tie'
  | 'no_result'
  | 'published'
  | 'withdrawn'
  | 'withheld'

export interface Decision {
  id: string
  title: string
  description: string | null
  /**
   * Ancien gabarit, gardé en lecture pendant la transition. NULL pour une décision créée
   * par sujet seul (BAR-140 / BAR-168, ex. `options`) : l'écran se replie alors sur
   * `subject` (`decisionKindBadge`, BAR-198).
   */
  template_type: DecisionTemplateType | null
  subject: DecisionSubject
  vote_system: DecisionVoteSystem
  privacy: DecisionPrivacy
  auto_close_when_all_voted: boolean
  /**
   * Choisir une option : plusieurs réponses possibles (lot 3). Absent sur une base sans
   * la migration du lot 3 : lu comme `false`.
   */
  allow_multiple?: boolean
  client_request_id: string | null
  status: DecisionStatus
  created_by: string | null
  deadline: string | null
  created_at: string
  updated_at: string
}

/** Décompte du système approve_reject (forme de `decision_results.tally`). */
export interface ApproveRejectTally {
  approve: number
  reject: number
  abstain: number
}

/**
 * Résultat figé d'une décision close (table decision_results, BAR-140). Calculé
 * uniquement par la base ; l'écran ne recalcule jamais le verdict.
 */
export interface DecisionResult {
  decision_id: string
  version_id: string | null
  version_number: number | null
  vote_system: DecisionVoteSystem
  verdict: DecisionVerdict
  /**
   * Pour / Contre : ApproveRejectTally. Systèmes à options : décompte par option, lu par
   * parseOptionsTally (decision-systems.ts).
   */
  tally: ApproveRejectTally
  /** Votants sur la version (anciens membres compris). */
  voters_count: number
  active_members_count: number
  /** Membres actifs sans vote sur la version concernée. */
  non_voters_count: number
  closed_at: string
  close_reason: DecisionCloseReason
  /** auth.uid() de l'auteur d'une clôture manuelle ; null pour une clôture automatique ou une reprise. */
  closed_by: string | null
  /** Décision close avant le lot 2 : résultat calculé par la reprise. */
  migrated: boolean
  /**
   * Lot 5 : mode de la décision, recopié par la base. Anonyme : le `tally` ne contient que
   * l'agrégat publié (BAR-410 §6), et rien du tout sous le seuil (`withheld`).
   */
  privacy?: DecisionPrivacy
  created_at: string
}

export interface DecisionVersion {
  id: string
  decision_id: string
  version_number: number
  title: string | null
  description: string | null
  media_url: string | null
  google_drive_url: string | null
  date_option: string | null
  drive_file_id: string | null
  drive_file_name: string | null
  drive_mime_type: string | null
  publication_date: string | null
  content_urls: { drive_file_id: string; drive_file_name: string; drive_mime_type: string }[] | null
  content_text: string | null
  music: string | null
  tags: string[] | null
  is_active: boolean
  created_by: string | null
  created_at: string
}

export interface DecisionVote {
  id: string
  decision_id: string
  /** Version votée. Seuls les votes de la dernière version comptent (BAR-140). */
  version_id: string
  /** Compte qui a déposé le bulletin (le dernier compte de la personne qui l'a modifié). */
  user_id: string
  /**
   * Personne du bulletin (e-mail membre, fixé par la base, BAR-181) : un bulletin par
   * membre et par version, quel que soit le compte. Null : ancien membre sans identité.
   */
  voter_email: string | null
  /**
   * Pour / Contre / Abstention : `approve_reject` seulement. Toujours null pour un bulletin
   * (cast_decision_ballot), dont le choix est dans `choice` : pour savoir si quelqu'un a voté,
   * tester la présence de la ligne, jamais cette valeur (BAR-954).
   */
  vote: DecisionVoteValue | null
  /** Choix des systèmes à bulletin (lot 3) ; null pour approve_reject. */
  choice: Json | null
  created_at: string
  updated_at: string
}

export interface DecisionComment {
  id: string
  decision_id: string
  version_id: string | null
  user_id: string
  content: string
  created_at: string
  updated_at: string
}

export interface TemplateConfig {
  label: string
  description: string
  color: string
}

export const TEMPLATE_CONFIG: Record<DecisionTemplateType, TemplateConfig> = {
  story:        { label: 'Story',          description: "Validation d'une story Instagram / TikTok", color: 'bg-pink-500' },
  post:         { label: 'Post',           description: "Validation d'un post Instagram / Facebook", color: 'bg-blue-500' },
  reel:         { label: 'Reel',           description: "Validation d'un reel Instagram",            color: 'bg-purple-500' },
  date:         { label: 'Choix de date',  description: "Validation d'un choix de date",             color: 'bg-green-500' },
  binary:       { label: 'Oui / Non',      description: 'Validation binaire (oui ou non)',           color: 'bg-amber-500' },
  google_drive: { label: 'Google Drive',   description: "Validation d'un document Google Drive",     color: 'bg-teal-500' },
}

export const VOTE_CONFIG: Record<DecisionVoteValue, { label: string; color: string }> = {
  approve: { label: 'Approuver', color: 'text-emerald-500' },
  reject:  { label: 'Refuser',   color: 'text-red-500' },
  abstain: { label: "S'abstenir", color: 'text-muted-foreground' },
}

// --- Decisions ---

export async function listDecisions(): Promise<Decision[]> {
  if (isE2EMode()) return readE2EDecisions().decisions
  const { data, error } = await supabase
    .from('decisions')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as Decision[]
}

export async function getDecision(id: string): Promise<Decision | null> {
  if (isE2EMode()) return readE2EDecisions().decisions.find((d) => d.id === id) ?? null
  const { data, error } = await supabase.from('decisions').select('*').eq('id', id).single()
  if (error) throw error
  return data as Decision | null
}

// La RLS ne lève pas d'erreur quand un update ou un delete ne touche aucune
// ligne (BAR-107 : non-créateur, décision supprimée entre-temps) : on demande
// les lignes touchées et on transforme « zéro » en refus explicite.
export class DecisionRefusError extends Error {
  readonly code = CODE_REFUS_SILENCIEUX
  constructor() {
    super(CODE_REFUS_SILENCIEUX)
    this.name = 'DecisionRefusError'
  }
}

function exigerUneLigne(rows: unknown[] | null): void {
  if (!rows || rows.length === 0) throw new DecisionRefusError()
}

/** Contenu d'une version, tel qu'attendu par les RPC create_decision / add_decision_version. */
export type DecisionVersionDraft = Partial<
  Pick<
    DecisionVersion,
    | 'title' | 'description' | 'media_url' | 'google_drive_url' | 'date_option'
    | 'drive_file_id' | 'drive_file_name' | 'drive_mime_type' | 'publication_date'
    | 'content_urls' | 'content_text' | 'music' | 'tags' | 'is_active'
  >
> & {
  /** Systèmes à options (lot 3, contrat BAR-168 §4) : dates ou options de la version. */
  options?: DecisionOptionDraft[]
}

export interface DecisionDraftInput {
  title: string
  description: string | null
  template_type: DecisionTemplateType
  deadline: string | null
  /** Déduit de template_type par la base s'il est absent. */
  subject?: DecisionSubject
  vote_system?: DecisionVoteSystem
  privacy?: DecisionPrivacy
  auto_close_when_all_voted?: boolean
  /** Choisir une option : plusieurs réponses possibles (lot 3). */
  allow_multiple?: boolean
  /** Clé d'idempotence (ex. crypto.randomUUID() gardé avec le brouillon) : un renvoi ne crée pas de doublon. */
  client_request_id?: string
}

/**
 * Crée la décision et ses versions en une seule transaction (RPC create_decision,
 * BAR-107). Le créateur, le statut et les numéros de version sont fixés par la base.
 */
export async function createDecision(
  draft: DecisionDraftInput,
  versions: DecisionVersionDraft[]
): Promise<Decision> {
  if (isE2EMode()) return e2eCreateDecision(draft, versions)
  // `p_allow_multiple` n'est envoyé que pour un système à options : sur une base sans la
  // migration du lot 3, Pour / Contre reste créable (compatibilité, BAR-166).
  const lot3 =
    draft.vote_system && draft.vote_system !== 'approve_reject' ? { p_allow_multiple: draft.allow_multiple ?? false } : {}
  const { data, error } = await supabase.rpc('create_decision', {
    ...lot3,
    p_title: draft.title,
    p_template_type: draft.template_type,
    p_description: draft.description ?? undefined,
    p_deadline: draft.deadline ?? undefined,
    p_versions: versions as unknown as Json,
    p_subject: draft.subject,
    // Types générés d'avant le lot 3 : l'enum s'élargit avec la migration de Karim (BAR-168).
    p_vote_system: draft.vote_system as 'approve_reject' | undefined,
    p_privacy: draft.privacy,
    p_auto_close_when_all_voted: draft.auto_close_when_all_voted,
    p_client_request_id: draft.client_request_id,
  })
  if (error) throw error
  return data as Decision
}

/**
 * Modifie titre, description ou échéance. Le statut ne se modifie plus
 * directement (BAR-140) : `status: 'closed'` passe par closeDecision ; la
 * réouverture est refusée par la base (decision_closed_final).
 */
export async function updateDecision(
  id: string,
  patch: Partial<Pick<Decision, 'title' | 'description' | 'status' | 'deadline'>>
): Promise<void> {
  const { status, ...reste } = patch
  if (isE2EMode()) {
    // Harnais E2E (BAR-214) : seul le décalage d'échéance d'une publication est simulé.
    if ('deadline' in reste) e2eSetDeadline(id, reste.deadline ?? null)
    return
  }
  if (Object.keys(reste).length > 0) {
    const { data, error } = await supabase.from('decisions').update(reste).eq('id', id).select('id')
    if (error) throw error
    exigerUneLigne(data)
  }
  if (status === 'closed') await closeDecision(id)
  else if (status === 'open') throw new Error('decision_closed_final')
}

/**
 * Clôture manuelle (RPC close_decision, créateur ou admin). Calcule et fige le
 * résultat ; idempotente (renvoie le résultat déjà figé si la décision est close).
 */
export async function closeDecision(id: string): Promise<DecisionResult> {
  if (isE2EMode()) {
    // Harnais E2E : vote anonyme sous le seuil (BAR-412, E2E 11), lot 6 nominatif sans vote
    // (`no_result`, même décompte vide que la base), sinon clôture d'une publication.
    const decision = readE2EDecisions().decisions.find((d) => d.id === id)
    if (decision?.privacy === 'anonymous') return e2eCloseAnonymous(id)
    if (decision && isPreferenceSystem(decision.vote_system)) return e2eClosePreference(id)
    e2eWithdraw(id)
    return readE2EDecisions().results.find((r) => r.decision_id === id) as DecisionResult
  }
  const { data, error } = await supabase.rpc('close_decision', { p_decision_id: id })
  if (error) throw error
  return data as unknown as DecisionResult
}

/** Résultat figé d'une décision (null tant qu'elle est ouverte). */
export async function getDecisionResult(decisionId: string): Promise<DecisionResult | null> {
  if (isE2EMode()) return readE2EDecisions().results.find((r) => r.decision_id === decisionId) ?? null
  const { data, error } = await supabase
    .from('decision_results')
    .select('*')
    .eq('decision_id', decisionId)
    .maybeSingle()
  if (error) throw error
  return data as unknown as DecisionResult | null
}

/** Tous les résultats figés visibles — sert à la liste (verdict des décisions closes). */
export async function listDecisionResults(): Promise<DecisionResult[]> {
  if (isE2EMode()) return readE2EDecisions().results
  const { data, error } = await supabase.from('decision_results').select('*')
  if (error) throw error
  return (data ?? []) as unknown as DecisionResult[]
}

export async function deleteDecision(id: string): Promise<void> {
  const { data, error } = await supabase.from('decisions').delete().eq('id', id).select('id')
  if (error) throw error
  exigerUneLigne(data)
}

// --- Versions ---

export async function listDecisionVersions(decisionId: string): Promise<DecisionVersion[]> {
  if (isE2EMode()) return readE2EDecisions().versions.filter((v) => v.decision_id === decisionId)
  const { data, error } = await supabase
    .from('decision_versions')
    .select('*')
    .eq('decision_id', decisionId)
    .order('version_number', { ascending: true })
  if (error) throw error
  return (data ?? []) as DecisionVersion[]
}

/**
 * Ajoute une version (RPC add_decision_version, BAR-107) : le numéro et l'auteur
 * sont attribués par la base, sans collision entre deux ajouts simultanés. Vote anonyme :
 * refusée dès le 1er vote (`decision_anonymous_version_locked`, un seul tour, A10).
 */
export async function addDecisionVersion(
  decisionId: string,
  version: DecisionVersionDraft
): Promise<DecisionVersion> {
  if (isE2EMode()) return e2eAddVersion(decisionId, version)
  const { data, error } = await supabase.rpc('add_decision_version', {
    p_decision_id: decisionId,
    p_version: version as unknown as Json,
  })
  if (error) throw error
  return data as unknown as DecisionVersion
}

export async function updateDecisionVersion(
  id: string,
  patch: Partial<Pick<DecisionVersion, 'title' | 'description' | 'media_url' | 'google_drive_url' | 'date_option' | 'drive_file_id' | 'drive_file_name' | 'drive_mime_type' | 'publication_date' | 'content_urls' | 'content_text' | 'music' | 'tags' | 'is_active'>>
): Promise<void> {
  const { data, error } = await supabase.from('decision_versions').update(patch).eq('id', id).select('id')
  if (error) throw error
  exigerUneLigne(data)
}

export async function deleteDecisionVersion(id: string): Promise<void> {
  const { data, error } = await supabase.from('decision_versions').delete().eq('id', id).select('id')
  if (error) throw error
  exigerUneLigne(data)
}

// --- Votes ---

/** Votes qui comptent : ceux de la dernière version (vue decision_current_votes, BAR-140). */
export async function listDecisionVotes(decisionId: string): Promise<DecisionVote[]> {
  if (isE2EMode()) return e2eReadableVotes(decisionId)
  const { data, error } = await supabase
    .from('decision_current_votes')
    .select('*')
    .eq('decision_id', decisionId)
  if (error) throw error
  return (data ?? []) as DecisionVote[]
}

/**
 * Lot 6 (BAR-877 §3, L6-9) : e-mails des membres qui ont un bulletin sur la dernière version,
 * **sans le contenu**. Pour Mentions, Classer et Élimination, la base ne rend à chacun que son
 * propre bulletin tant que la décision est ouverte (B7) : « x/5 ont voté » et « A voté »
 * viennent donc de cette RPC, et non de `listDecisionVotes`.
 */
export async function listDecisionVoters(decisionId: string): Promise<string[]> {
  if (isE2EMode()) return e2eListVoters(decisionId)
  const { data, error } = await supabase.rpc('decision_voters', { p_decision_id: decisionId })
  if (error) throw error
  return (data ?? []).map((row) => row.voter_email).filter((email): email is string => typeof email === 'string')
}

/**
 * Décision du lot 6 en nominatif, pas encore close : sa participation ne se lit que par
 * `listDecisionVoters` (L6-9, B7). Si cette liste n'a pas pu être lue, la participation est
 * **inconnue** : on ne la remplace jamais par les bulletins lisibles, qui se réduisent au tien
 * (« 1/5 ont voté » au lieu de 5/5, BAR-940).
 */
export function needsVoterList(d: Pick<Decision, 'privacy' | 'status' | 'vote_system'> | null | undefined): boolean {
  return !!d && d.privacy !== 'anonymous' && d.status !== 'closed' && isPreferenceSystem(d.vote_system)
}

/**
 * Tous les votes de la décision, toutes versions (historique, lecture seule) :
 * ex. « Vous aviez voté Pour sur la v2 ».
 */
export async function listDecisionVoteHistory(decisionId: string): Promise<DecisionVote[]> {
  if (isE2EMode()) return e2eReadableVotes(decisionId)
  const { data, error } = await supabase
    .from('decision_votes')
    .select('*')
    .eq('decision_id', decisionId)
  if (error) throw error
  return (data ?? []) as DecisionVote[]
}

/**
 * Décisions sur lesquelles l'utilisateur a voté, toutes versions confondues (table
 * decision_votes) : sert à repérer les décisions « À revoter » dans la liste (BAR-141).
 */
export async function listMyDecisionVoteHistory(
  userId: string,
  /** E-mail membre : compte aussi les bulletins déposés depuis un ancien compte (BAR-185). */
  memberEmail?: string | null
): Promise<Pick<DecisionVote, 'decision_id' | 'version_id'>[]> {
  if (isE2EMode()) {
    return readE2EDecisions()
      .votes.filter((v) => isOwnVote(v, userId, memberEmail))
      .map(({ decision_id, version_id }) => ({ decision_id, version_id }))
  }
  const query = supabase.from('decision_votes').select('decision_id, version_id, user_id, voter_email')
  const { data, error } = memberEmail
    ? await query.or(`user_id.eq.${userId},voter_email.eq."${memberEmail.replace(/["\\]/g, '')}"`)
    : await query.eq('user_id', userId)
  if (error) throw error
  return ((data ?? []) as Pick<DecisionVote, 'decision_id' | 'version_id' | 'user_id' | 'voter_email'>[])
    .filter((v) => isOwnVote(v, userId, memberEmail))
    .map(({ decision_id, version_id }) => ({ decision_id, version_id }))
}

export type DecisionVoteSummary = Pick<DecisionVote, 'decision_id' | 'user_id' | 'voter_email' | 'vote'>

/**
 * BAR-185 : bulletin de l'utilisateur connecté — déposé par ce compte, ou par un autre
 * compte de la même personne (même e-mail membre).
 */
export function isOwnVote(
  vote: Pick<DecisionVote, 'user_id' | 'voter_email'>,
  userId: string | null | undefined,
  memberEmail: string | null | undefined
): boolean {
  // L'e-mail fait foi quand les deux côtés le connaissent : un compte rattaché depuis à un
  // autre membre ne « possède » pas le bulletin déposé au nom de l'ancien (revue PR #86).
  if (vote.voter_email && memberEmail) return vote.voter_email === memberEmail
  return !!userId && vote.user_id === userId
}

/** Votes qui comptent (dernière version), une ligne par votant et par décision — sert à la liste. */
export async function listAllDecisionVotes(): Promise<DecisionVoteSummary[]> {
  // Harnais E2E : comme la base, un bulletin du lot 6 reste privé tant que la décision est ouverte (L6-9).
  if (isE2EMode()) return e2eReadableVotes()
  const { data, error } = await supabase.from('decision_current_votes').select('decision_id, user_id, voter_email, vote')
  if (error) throw error
  return (data ?? []) as DecisionVoteSummary[]
}

/**
 * Vote (ou change son vote) sur une version (RPC cast_decision_vote, BAR-140).
 * Le votant est l'utilisateur connecté (auth.uid()) : `_userId` n'est plus envoyé.
 * `versionId` (la version affichée) est obligatoire : null est refusé par la base
 * (decision_version_required). Codes de refus : voir DECISION_VOTE_REFUS
 * (decision-errors.ts). En `?__e2e`, le vote va dans le harnais (BAR-1003).
 */
export async function upsertDecisionVote(
  decisionId: string,
  _userId: string,
  vote: DecisionVoteValue,
  versionId: string | null
): Promise<void> {
  if (isE2EMode()) return e2eCastNominativeVote(decisionId, versionId as string, vote)
  const { error } = await supabase.rpc('cast_decision_vote', {
    p_decision_id: decisionId,
    p_vote: vote,
    p_version_id: versionId as string,
  })
  if (error) throw error
}

/**
 * Retire son vote sur la version affichée (RPC retract_decision_vote, BAR-140).
 * Mêmes codes de refus que le vote.
 */
export async function deleteDecisionVote(
  decisionId: string,
  _userId: string,
  versionId: string | null
): Promise<void> {
  if (isE2EMode()) return e2eRetractVote(decisionId)
  const { error } = await supabase.rpc('retract_decision_vote', {
    p_decision_id: decisionId,
    p_version_id: versionId as string,
  })
  if (error) throw error
}

// --- Comments ---

export async function listDecisionComments(decisionId: string): Promise<DecisionComment[]> {
  if (isE2EMode()) return []
  const { data, error } = await supabase
    .from('decision_comments')
    .select('*')
    .eq('decision_id', decisionId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as DecisionComment[]
}

export async function createDecisionComment(
  draft: Pick<DecisionComment, 'decision_id' | 'user_id' | 'content' | 'version_id'>
): Promise<DecisionComment> {
  const { data, error } = await supabase.from('decision_comments').insert(draft).select().single()
  if (error) throw error
  return data as DecisionComment
}

export async function deleteDecisionComment(id: string): Promise<void> {
  const { error } = await supabase.from('decision_comments').delete().eq('id', id)
  if (error) throw error
}

// --- Participation & regroupement (fonctions pures, testées) ---

export type MemberVoteStatus = 'voted' | 'pending' | 'unknown'

export interface MemberParticipation {
  member: ActiveMember
  status: MemberVoteStatus
  vote: DecisionVoteValue | null
}

export interface DecisionParticipation {
  /** Nombre de membres actifs ayant voté (x de « x/y ont voté »). */
  voted: number
  /** Nombre de membres actifs (y). */
  total: number
  /** Ordre : en attente d'abord, puis inconnus, puis votants ; alphabétique à l'intérieur. */
  members: MemberParticipation[]
  /** Prénoms des membres dont on sait qu'ils n'ont pas voté. */
  pendingNames: string[]
  /** `false` si l'on ne peut pas identifier tous les votants (droits de lecture limités). */
  complete: boolean
}

const STATUS_ORDER: Record<MemberVoteStatus, number> = { pending: 0, unknown: 1, voted: 2 }

/**
 * Participation à une décision : le dénominateur est le nombre de **membres actifs**,
 * pas le nombre de votes. Les votes de personnes qui ne sont plus membres actifs sont ignorés
 * quand la correspondance est complète.
 */
export function computeParticipation(
  members: ActiveMember[],
  /** `vote` nul pour les systèmes à options (lot 3) : seule la participation compte. */
  votes: { user_id: string; voter_email?: string | null; vote: DecisionVoteValue | null }[],
  identitiesComplete: boolean
): DecisionParticipation {
  // BAR-185 : le bulletin est rattaché au membre par son e-mail (voter_email), même s'il a
  // été déposé par un ancien compte ; à défaut (ancien client, ligne sans e-mail), par le compte.
  const voteByEmail = new Map(votes.filter((v) => !!v.voter_email).map((v) => [v.voter_email as string, v.vote]))
  // Secours par compte réservé aux bulletins sans e-mail : sinon un compte rattaché depuis à
  // un autre membre ferait compter le même bulletin pour deux personnes (revue PR #86).
  const voteByUid = new Map(votes.filter((v) => !v.voter_email).map((v) => [v.user_id, v.vote]))
  const rows: MemberParticipation[] = members.map((member) => {
    if (voteByEmail.has(member.email)) return { member, status: 'voted', vote: voteByEmail.get(member.email) ?? null }
    const uid = member.authUids.find((u) => voteByUid.has(u))
    if (uid) return { member, status: 'voted', vote: voteByUid.get(uid) ?? null }
    if (identitiesComplete || member.authUids.length > 0) return { member, status: 'pending', vote: null }
    return { member, status: 'unknown', vote: null }
  })
  rows.sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.member.name.localeCompare(b.member.name, 'fr')
  )
  const total = members.length
  const voted = identitiesComplete
    ? rows.filter((r) => r.status === 'voted').length
    : Math.min(new Set(votes.map((v) => v.voter_email ?? v.user_id)).size, total)
  return {
    voted,
    total,
    members: rows,
    pendingNames: identitiesComplete ? rows.filter((r) => r.status === 'pending').map((r) => r.member.name) : [],
    complete: identitiesComplete,
  }
}

/**
 * Échéance atteinte (comparaison d'instants, comme la base : `now() > deadline`). La base
 * refuse alors tout vote, même si la clôture automatique (toutes les minutes) n'est pas passée.
 */
export function isDecisionDeadlineReached(deadline: string | null, now: Date = new Date()): boolean {
  if (!deadline) return false
  const time = new Date(deadline).getTime()
  return !Number.isNaN(time) && now.getTime() > time
}

/**
 * Délai laissé à la clôture automatique avant de signaler son échec (BAR-410 §5.4). La tâche
 * planifiée passe chaque minute : au-delà de 5 min, elle n'a pas abouti.
 */
export const AUTO_CLOSE_GRACE_MS = 5 * 60 * 1000

/**
 * Clôture automatique d'un vote anonyme en retard (BAR-410 §5.4) : décision encore ouverte
 * plus de 5 min après son échéance, ou après la dernière participation quand tous les membres
 * actifs ont voté (`allVotedAt`, en ms ; `null` tant que quelqu'un n'a pas voté).
 *
 * Calcul fait à l'écran avec des données déjà publiques (échéance, heure des participations),
 * sans aucune valeur de bulletin. Jamais en nominatif, ni une fois la décision close.
 */
export function isAutoCloseOverdue(
  decision: Pick<Decision, 'status' | 'privacy' | 'deadline'>,
  allVotedAt: number | null,
  now: Date = new Date()
): boolean {
  if (decision.status !== 'open' || decision.privacy !== 'anonymous') return false
  const since = [decision.deadline ? new Date(decision.deadline).getTime() : NaN, allVotedAt ?? NaN].filter(
    (t) => !Number.isNaN(t)
  )
  // Le plus ancien des deux : la clôture était attendue dès le premier.
  return since.length > 0 && now.getTime() - Math.min(...since) > AUTO_CLOSE_GRACE_MS
}

export interface GroupedDecisions<T extends Decision = Decision> {
  /** Ouvertes, échéance non atteinte, sans vote de l'utilisateur sur la dernière version. */
  toVote: T[]
  /** Ouvertes, avec un vote sur la dernière version — ou échéance atteinte, clôture en cours. */
  inProgress: T[]
  closed: T[]
}

/**
 * Regroupe les décisions pour la liste : « À toi de voter », « En cours », « Clôturées ».
 * `votes` doit ne contenir que les votes qui comptent (dernière version, vue
 * decision_current_votes) : une nouvelle version renvoie donc la décision dans
 * « À toi de voter » (BAR-141).
 */
export function groupDecisionsForUser<T extends Decision>(
  decisions: T[],
  votes: (Pick<DecisionVote, 'decision_id' | 'user_id'> & { voter_email?: string | null })[],
  userId: string | null | undefined,
  {
    now = new Date(),
    memberEmail,
  }: {
    now?: Date
    /** E-mail membre de l'utilisateur : son bulletin déposé depuis un autre compte compte aussi (BAR-185). */
    memberEmail?: string | null
  } = {}
): GroupedDecisions<T> {
  const mine = new Set(
    votes.filter((v) => isOwnVote({ voter_email: null, ...v }, userId, memberEmail)).map((v) => v.decision_id)
  )
  const result: GroupedDecisions<T> = { toVote: [], inProgress: [], closed: [] }
  for (const d of decisions) {
    if (d.status === 'closed') result.closed.push(d)
    else if (mine.has(d.id) || isDecisionDeadlineReached(d.deadline, now)) result.inProgress.push(d)
    else result.toVote.push(d)
  }
  return result
}

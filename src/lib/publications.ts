// Décisions lot 4 (BAR-214) : publication réseaux sociaux validée élément par
// élément. Contrat de base : BAR-213 (20261212200100_decisions_lot4_publication)
// et BAR-222 (20261212200150_decisions_lot4_brouillons_durcissement).
//
// Règle d'or : l'écran affiche les états calculés par le serveur
// (decision_element_states, decision_publication_states) ; il ne les recalcule
// jamais. Les seules fonctions de calcul ici servent à l'affichage (clés
// stables, libellés, échéance *proposée* avant envoi, différences de texte).
import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'
import { checkDriveFiles } from '@/lib/drive-media'
import {
  e2eApproveRemaining,
  e2eCastElementVote,
  e2eGetPublicationState,
  e2eListElementStates,
  e2eListElementVotes,
  e2eListPublicationElements,
  e2eMarkPublished,
  e2eSavePublication,
  e2eSubmitPublication,
} from '@/lib/e2e-publications'
import { parisInputToIso, isoToParisInput } from '@/lib/paris-time'
import type { Database, Json } from '@/types/supabase'

type Enums = Database['public']['Enums']

export type PublicationFormat = Enums['publication_format']
export type ElementKind = Enums['decision_element_kind']
export type ElementVoteValue = Enums['decision_element_vote_value']
export type PublicationMediaType = 'photo' | 'video'

export const PUBLICATION_FORMATS: PublicationFormat[] = ['post', 'story', 'reel']
export const FORMAT_LABELS: Record<PublicationFormat, { label: string; ratio: '4:5' | '9:16' }> = {
  post: { label: 'Post', ratio: '4:5' },
  story: { label: 'Story', ratio: '9:16' },
  reel: { label: 'Reel', ratio: '9:16' },
}

/** Ordre d'affichage des éléments (ordre de l'enum en base). */
export const ELEMENT_KIND_ORDER: ElementKind[] = ['media', 'caption', 'tags', 'music', 'publication_date']

/** Limites (contrôlées aussi par la base, publication_content_error). */
export const CAPTION_LIMIT = 2200
export const MEDIA_LIMIT = 10
export const HASHTAG_LIMIT = 30
export const TAG_LIMIT = 60

/** Ligne de decision_elements (le champ calculé decision_element_fingerprint n'est pas lu par `select('*')`). */
export type PublicationElement = Omit<
  Database['public']['Tables']['decision_elements']['Row'],
  'decision_element_fingerprint'
>
export type ElementVote = Database['public']['Tables']['decision_element_votes']['Row']

/** État serveur d'un élément (vue decision_element_states). */
/** content_changed (BAR-224) : média modifié dans Drive depuis son envoi au vote. */
export type ServerElementStatus =
  | 'pending'
  | 'changes_requested'
  | 'validated'
  | 'blocked'
  | 'content_changed'

export interface ElementState {
  element_id: string
  version_id: string
  version_number: number
  kind: ElementKind
  position: number
  ok: number
  change: number
  veto: number
  voters_expected: number
  pending: number
  status: ServerElementStatus
  my_vote: ElementVoteValue | null
}

/** État serveur d'une publication (vue decision_publication_states). */
export type PublicationStateValue =
  | 'draft'
  | 'in_review'
  | 'blocked'
  | 'content_changed'
  | 'changes_requested'
  | 'ready'
  | 'deadline_passed'
  | 'published'
  | 'withdrawn'

export interface PublicationState {
  decision_id: string
  created_by: string | null
  state: PublicationStateValue
  version_id: string | null
  version_number: number | null
  elements_count: number
  validated_count: number
  changes_count: number
  blocked_count: number
  pending_count: number
  voters_expected: number | null
  my_remaining_count: number | null
  deadline: string | null
  deadline_passed: boolean
  draft_version_id: string | null
  closed_at: string | null
  published_url: string | null
  published_at: string | null
  /** BAR-224 : médias de la dernière version dont le fichier Drive a changé depuis l'envoi. */
  content_changed_count: number
}

// --- Clés stables (contrat data-testid BAR-214) ---

/** `media-1` … `media-n`, `caption`, `tags`, `music`, `publication_date`. */
export function elementKey(el: Pick<PublicationElement, 'kind' | 'position'>): string {
  return el.kind === 'media' ? `media-${el.position}` : el.kind
}

export function sortElements<T extends Pick<PublicationElement, 'kind' | 'position'>>(elements: T[]): T[] {
  return [...elements].sort(
    (a, b) =>
      ELEMENT_KIND_ORDER.indexOf(a.kind) - ELEMENT_KIND_ORDER.indexOf(b.kind) || a.position - b.position
  )
}

export function elementLabel(el: Pick<PublicationElement, 'kind' | 'position' | 'media_type'>): string {
  switch (el.kind) {
    case 'media':
      return `Média ${el.position}${el.media_type === 'video' ? ' — vidéo' : ''}`
    case 'caption':
      return 'Légende'
    case 'tags':
      return 'Tags'
    case 'music':
      return 'Musique'
    case 'publication_date':
      return 'Date de publication'
  }
}

/**
 * État affiché d'un élément (attribut `data-state`). Traduction directe de l'état
 * serveur ; seule nuance : un élément en attente sur lequel *vous* n'avez pas encore
 * voté est « À voter » (votant, votes ouverts), sinon « En cours ».
 * `content_changed` (BAR-465) : fichier Drive modifié depuis l'envoi, distinct de « À modifier ».
 */
export type ElementDisplayState =
  | 'to_vote'
  | 'in_progress'
  | 'validated'
  | 'to_revise'
  | 'content_changed'
  | 'blocked'
  | 'removed'

export function elementDisplayState(
  state: Pick<ElementState, 'status' | 'my_vote'> | undefined,
  { canVote }: { canVote: boolean }
): ElementDisplayState {
  switch (state?.status) {
    case 'blocked':
      return 'blocked'
    case 'content_changed':
      return 'content_changed'
    case 'changes_requested':
      return 'to_revise'
    case 'validated':
      return 'validated'
    default:
      return canVote && !state?.my_vote ? 'to_vote' : 'in_progress'
  }
}

/** Ids Drive des médias d'une version (anciens liens exclus), pour drive-media/check. */
export function mediaDriveFileIds(elements: Pick<PublicationElement, 'kind' | 'drive_file_id'>[]): string[] {
  return elements.flatMap((e) => (e.kind === 'media' && e.drive_file_id ? [e.drive_file_id] : []))
}

/** « 4 OK · 1 à modifier · 0 veto — 5/6 ont voté » */
export function tallyLabel(
  s: Pick<ElementState, 'ok' | 'change' | 'veto' | 'voters_expected' | 'pending'>
): string {
  const voted = Math.max(s.voters_expected - s.pending, 0)
  return `${s.ok} OK · ${s.change} à modifier · ${s.veto} veto — ${voted}/${s.voters_expected} ont voté`
}

// --- Contenu de l'assistant ---

export interface PublicationMediaDraft {
  /** Id Drive (validé par la base) ; absent pour un ancien lien repris. */
  drive_file_id?: string
  legacy_element_id?: string
  name: string
  mime_type: string
  media_type: PublicationMediaType
  /** Résultat de drive-media/check ; `undefined` = pas encore vérifié. */
  shared?: boolean
}

export interface PublicationContentDraft {
  title: string
  format: PublicationFormat
  media: PublicationMediaDraft[]
  caption: string
  tags: string[]
  music: { title: string; artist: string; url: string }
  /** Date calendaire de publication (AAAA-MM-JJ, heure de Paris). */
  date: string
  /** Heure de publication (HH:MM, heure de Paris). */
  time: string
  /** Échéance choisie à la main (valeur datetime-local, Paris) ; vide = proposée. */
  deadline: string
}

export function emptyPublicationContent(title = ''): PublicationContentDraft {
  return {
    title,
    format: 'post',
    media: [],
    caption: '',
    tags: [],
    music: { title: '', artist: '', url: '' },
    date: '',
    time: '18:00',
    deadline: '',
  }
}

export function mediaTypeFromMime(mime: string): PublicationMediaType {
  return mime.startsWith('video/') ? 'video' : 'photo'
}

/** Instant ISO de la date de publication, ou null si incomplète ou illisible. */
export function publicationDateIso(c: Pick<PublicationContentDraft, 'date' | 'time'>): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date) || !/^\d{2}:\d{2}$/.test(c.time)) return null
  try {
    return parisInputToIso(`${c.date}T${c.time}`)
  } catch {
    return null
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const TWO_HOURS_MS = 2 * 60 * 60 * 1000

/**
 * Échéance *proposée* avant envoi, même règle que publication_default_deadline :
 * la veille à 18:00 (heure de Paris), ou 2 h avant si la publication a lieu dans
 * moins de 24 h. Calcul sur la date calendaire de Paris (pas de soustraction de
 * 24 h, qui se trompe la nuit du changement d'heure). La base refait le calcul à
 * l'envoi si l'auteur ne l'a pas modifiée.
 */
export function suggestedDeadlineIso(publicationIso: string | null, now: Date = new Date()): string | null {
  if (!publicationIso) return null
  const pub = new Date(publicationIso)
  if (Number.isNaN(pub.getTime())) return null
  if (pub.getTime() - now.getTime() < DAY_MS) return new Date(pub.getTime() - TWO_HOURS_MS).toISOString()
  const day = isoToParisInput(publicationIso).slice(0, 10)
  const [y, m, d] = day.split('-').map(Number)
  const prev = new Date(Date.UTC(y, m - 1, d - 1))
  const prevDay = prev.toISOString().slice(0, 10)
  return parisInputToIso(`${prevDay}T18:00`)
}

/** Normalise un tag saisi (« live », « #live ») ; null s'il est vide ou invalide. */
export function normalizeTag(raw: string): string | null {
  const t = raw.trim().replace(/\s+/g, '')
  if (!t || t.length > 100) return null
  return t.startsWith('#') || t.startsWith('@') ? t : `#${t}`
}

/** Ajoute des tags (doublons refusés sans tenir compte de la casse, comme la base). */
export function addTags(current: string[], raw: string): string[] {
  const next = [...current]
  for (const part of raw.split(/[,\s]+/)) {
    const tag = normalizeTag(part)
    if (tag && !next.some((t) => t.toLowerCase() === tag.toLowerCase())) next.push(tag)
  }
  return next.slice(0, TAG_LIMIT)
}

export function hashtagCount(tags: string[]): number {
  return tags.filter((t) => t.startsWith('#')).length
}

export interface StepIssue {
  step: 1 | 2 | 3
  message: string
}

export const REEL_ERROR = 'Un Reel contient une seule vidéo : garde une vidéo ou choisis Post/Story.'

/** Un Reel contient une seule vidéo (publication_version_error). */
export function reelError(c: Pick<PublicationContentDraft, 'format' | 'media'>): string | null {
  return c.format === 'reel' && (c.media.length !== 1 || c.media[0].media_type !== 'video')
    ? REEL_ERROR
    : null
}

/** Erreur bloquante d'une étape (null = on peut avancer), règles de publication_version_error. */
export function publicationStepError(
  c: PublicationContentDraft,
  step: 1 | 2 | 3,
  now: Date = new Date()
): string | null {
  if (step === 1) {
    if (!c.title.trim()) return 'Donne un titre à la publication.'
    if (c.media.length === 0) return 'Ajoute au moins un média.'
    if (c.media.length > MEDIA_LIMIT) return `${MEDIA_LIMIT} médias au maximum.`
    if (c.media.some((m) => m.shared === false))
      return 'Un média n’est pas partagé avec le groupe : les autres membres ne pourraient pas le voir.'
    // Vérifiée là où on choisit le format (parcours-lot4 §1, BAR-276), pas seulement à l'envoi.
    return reelError(c)
  }
  if (step === 2) {
    if (c.caption.length > CAPTION_LIMIT)
      return `La légende fait ${CAPTION_LIMIT.toLocaleString('fr-FR')} caractères au plus.`
    if (hashtagCount(c.tags) > HASHTAG_LIMIT) return `${HASHTAG_LIMIT} hashtags au maximum.`
    if ((c.music.artist.trim() || c.music.url.trim()) && !c.music.title.trim())
      return 'Indique le titre de la musique.'
    if (c.music.url.trim() && !/^https:\/\/\S+$/.test(c.music.url.trim()))
      return 'Le lien de la musique commence par https://.'
    return null
  }
  const iso = publicationDateIso(c)
  if (!iso) return 'Choisis la date et l’heure de publication.'
  if (new Date(iso).getTime() <= now.getTime()) return 'La date de publication doit être dans le futur.'
  if (c.deadline) {
    let deadline: string | null = null
    try {
      deadline = parisInputToIso(c.deadline)
    } catch {
      deadline = null
    }
    if (!deadline) return 'Échéance de validation invalide.'
    if (new Date(deadline).getTime() <= now.getTime())
      return 'L’échéance de validation doit être dans le futur.'
    if (new Date(deadline).getTime() > new Date(iso).getTime())
      return 'L’échéance de validation doit précéder la date de publication.'
  }
  return null
}

/**
 * Erreur qui bloque l'envoi, avec l'étape où la corriger (null = envoi possible).
 * Filet de sécurité de l'étape 3 : un brouillon repris ou une version préremplie
 * peut contenir une erreur d'une étape précédente (BAR-276).
 */
export function publicationSendIssue(c: PublicationContentDraft, now: Date = new Date()): StepIssue | null {
  for (const step of [1, 2, 3] as const) {
    const message = publicationStepError(c, step, now)
    if (message) return { step, message }
  }
  return null
}

/** Contenu envoyé à save_publication (aucune URL de média : un id Drive). */
export function toSavePayload(c: PublicationContentDraft): Json {
  const media = c.media.map((m) =>
    m.legacy_element_id
      ? { legacy_element_id: m.legacy_element_id, format: c.format }
      : {
          drive_file_id: m.drive_file_id ?? '',
          name: m.name || null,
          mime_type: m.mime_type || null,
          media_type: m.media_type,
          format: c.format,
        }
  )
  const music = c.music.title.trim()
    ? { title: c.music.title.trim(), artist: c.music.artist.trim() || null, url: c.music.url.trim() || null }
    : null
  return {
    media,
    caption: c.caption.trim() ? c.caption : null,
    tags: c.tags.length ? c.tags : null,
    music,
    publication_date: publicationDateIso(c),
  } as Json
}

/** Contenu d'une version envoyée → assistant prérempli (nouvelle version). */
export function contentFromElements(title: string, elements: PublicationElement[]): PublicationContentDraft {
  const c = emptyPublicationContent(title)
  for (const el of sortElements(elements)) {
    if (el.kind === 'media') {
      c.format = el.format ?? c.format
      c.media.push(
        el.drive_file_id
          ? {
              drive_file_id: el.drive_file_id,
              name: el.file_name ?? '',
              mime_type: el.mime_type ?? '',
              media_type: (el.media_type as PublicationMediaType) ?? 'photo',
            }
          : {
              legacy_element_id: el.id,
              name: el.file_name ?? 'Ancien lien',
              mime_type: el.mime_type ?? '',
              media_type: (el.media_type as PublicationMediaType) ?? 'photo',
            }
      )
    } else if (el.kind === 'caption') c.caption = el.caption ?? ''
    else if (el.kind === 'tags') c.tags = el.tags ?? []
    else if (el.kind === 'music')
      c.music = { title: el.music_title ?? '', artist: el.music_artist ?? '', url: el.music_url ?? '' }
    else if (el.kind === 'publication_date' && el.publication_date) {
      const local = isoToParisInput(el.publication_date)
      c.date = local.slice(0, 10)
      c.time = local.slice(11, 16)
    }
  }
  return c
}

// --- Différences de texte (légende d'une nouvelle version) ---

export type DiffPart = { type: 'same' | 'added' | 'removed'; text: string }

/**
 * Différences mot à mot (plus longue sous-suite commune). Les espaces font partie
 * des jetons, pour que la concaténation des parties redonne exactement les textes.
 */
export function diffWords(before: string, after: string): DiffPart[] {
  const a = before.match(/\s+|[^\s]+/g) ?? []
  const b = after.match(/\s+|[^\s]+/g) ?? []
  const n = a.length
  const m = b.length
  // Légendes ≤ 2 200 caractères : la table reste petite.
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  const parts: DiffPart[] = []
  const push = (type: DiffPart['type'], text: string) => {
    const last = parts[parts.length - 1]
    if (last && last.type === type) last.text += text
    else parts.push({ type, text })
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('same', a[i])
      i++
      j++
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) push('removed', a[i++])
    else push('added', b[j++])
  }
  while (i < n) push('removed', a[i++])
  while (j < m) push('added', b[j++])
  return parts
}

// --- Accès à la base ---

function toElementState(row: Database['public']['Views']['decision_element_states']['Row']): ElementState {
  return {
    element_id: row.element_id ?? '',
    version_id: row.version_id ?? '',
    version_number: row.version_number ?? 0,
    kind: (row.kind ?? 'media') as ElementKind,
    position: row.position ?? 1,
    ok: row.ok ?? 0,
    change: row.change ?? 0,
    veto: row.veto ?? 0,
    voters_expected: row.voters_expected ?? 0,
    pending: row.pending ?? 0,
    status: (row.status ?? 'pending') as ServerElementStatus,
    my_vote: row.my_vote,
  }
}

export async function getPublicationState(decisionId: string): Promise<PublicationState | null> {
  if (isE2EMode()) return e2eGetPublicationState(decisionId)
  const { data, error } = await supabase
    .from('decision_publication_states')
    .select('*')
    .eq('decision_id', decisionId)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  return {
    decision_id: data.decision_id ?? decisionId,
    created_by: data.created_by,
    state: (data.state ?? 'in_review') as PublicationStateValue,
    version_id: data.version_id,
    version_number: data.version_number,
    elements_count: data.elements_count ?? 0,
    validated_count: data.validated_count ?? 0,
    changes_count: data.changes_count ?? 0,
    blocked_count: data.blocked_count ?? 0,
    pending_count: data.pending_count ?? 0,
    voters_expected: data.voters_expected,
    my_remaining_count: data.my_remaining_count,
    deadline: data.deadline,
    deadline_passed: data.deadline_passed ?? false,
    draft_version_id: data.draft_version_id,
    closed_at: data.closed_at,
    published_url: data.published_url,
    published_at: data.published_at,
    content_changed_count: data.content_changed_count ?? 0,
  }
}

/** Éléments de toutes les versions visibles (le brouillon d'un autre est filtré par la RLS). */
export async function listPublicationElements(decisionId: string): Promise<PublicationElement[]> {
  if (isE2EMode()) return sortElements(e2eListPublicationElements(decisionId))
  const { data, error } = await supabase.from('decision_elements').select('*').eq('decision_id', decisionId)
  if (error) throw error
  return sortElements(data ?? [])
}

export async function listElementStates(versionId: string): Promise<ElementState[]> {
  if (isE2EMode()) return e2eListElementStates(versionId)
  const { data, error } = await supabase
    .from('decision_element_states')
    .select('*')
    .eq('version_id', versionId)
  if (error) throw error
  return (data ?? []).map(toElementState)
}

/** Bulletins d'une version (fil des commentaires et « Voir qui » : mode nominatif). */
export async function listElementVotes(versionId: string): Promise<ElementVote[]> {
  if (isE2EMode()) return e2eListElementVotes(versionId)
  const { data, error } = await supabase
    .from('decision_element_votes')
    .select('*')
    .eq('version_id', versionId)
    .order('updated_at', { ascending: true })
  if (error) throw error
  return data ?? []
}

export async function castElementVote(args: {
  decisionId: string
  versionId: string
  elementId: string
  value: ElementVoteValue
  comment?: string | null
}): Promise<ElementVote> {
  if (isE2EMode()) {
    e2eCastElementVote(args.decisionId, args.versionId, args.elementId, args.value, args.comment)
    return e2eListElementVotes(args.versionId).find((v) => v.element_id === args.elementId) as ElementVote
  }
  const { data, error } = await supabase.rpc('cast_element_vote', {
    p_decision_id: args.decisionId,
    p_version_id: args.versionId,
    p_element_id: args.elementId,
    p_value: args.value,
    p_comment: args.value === 'ok' ? undefined : (args.comment ?? undefined),
  })
  if (error) throw error
  return data as ElementVote
}

/** « Tout est OK » : OK sur les éléments encore sans vote du membre (une instruction). */
export async function approveRemainingElements(decisionId: string, versionId: string): Promise<number> {
  if (isE2EMode()) return e2eApproveRemaining(decisionId, versionId)
  const { data, error } = await supabase.rpc('approve_remaining_elements', {
    p_decision_id: decisionId,
    p_version_id: versionId,
  })
  if (error) throw error
  return data ?? 0
}

/**
 * Délai maximal de la relecture des médias Drive avant l'envoi au vote ou « Marquer publiée »
 * (BAR-465 et BAR-490). Au-delà, la requête est abandonnée et l'action part quand même ;
 * sans lui, le bouton attendrait jusqu'au délai global des requêtes (20 s).
 */
export const DRIVE_CHECK_TIMEOUT_MS = 8000

/**
 * BAR-465 : relit les médias Drive (drive-media/check) juste avant l'envoi au vote ou le
 * marquage « publiée », pour que la base compare avec leur révision courante et connaisse
 * leur type (BAR-490), enregistrés par le serveur. Au mieux : si Drive ou la fonction ne répondent pas, ou pas dans les
 * `DRIVE_CHECK_TIMEOUT_MS`, rien n'est levé, l'action part quand même et la base tranche
 * avec ce qu'elle connaît.
 * Rend les ids dont Google ne donne pas de révision (`revision: 'indisponible'`) : un
 * changement de ces fichiers ne pourra pas être détecté.
 */
export async function refreshDriveRevisions(driveFileIds: readonly string[]): Promise<string[]> {
  if (driveFileIds.length === 0) return []
  try {
    const results = await checkDriveFiles([...driveFileIds], { timeoutMs: DRIVE_CHECK_TIMEOUT_MS })
    return results.filter((r) => r.revision === 'indisponible').map((r) => r.id)
  } catch {
    return []
  }
}

/**
 * Marque la publication comme publiée. Les médias Drive de la version sont relus juste avant
 * (drive-media/check, qui enregistre type et révision), pour que la base voie :
 * - un fichier modifié depuis la validation, qu'elle refuse avec `publication_media_changed`
 *   (BAR-465) ;
 * - le type de chaque média : elle refuse un média Drive dont elle n'a jamais lu le type
 *   (`publication_media_unverified`, BAR-490).
 * Au mieux : si Drive ne répond pas ou dépasse `DRIVE_CHECK_TIMEOUT_MS`, l'appel part quand
 * même et la base tranche.
 */
export async function markPublicationPublished(
  decisionId: string,
  publishedUrl?: string | null,
  driveFileIds: readonly string[] = []
): Promise<void> {
  if (isE2EMode()) return e2eMarkPublished(decisionId, publishedUrl?.trim() || null)
  await refreshDriveRevisions(driveFileIds)
  const { error } = await supabase.rpc('mark_publication_published', {
    p_decision_id: decisionId,
    p_published_url: publishedUrl?.trim() || undefined,
  })
  if (error) throw error
}

export interface SavePublicationResult {
  decision_id: string
  version_id: string
  version_number: number
  status: string
}

/** Enregistre le brouillon côté serveur (création idempotente par clientRequestId). */
export async function savePublication(args: {
  decisionId: string | null
  clientRequestId: string
  content: PublicationContentDraft
}): Promise<SavePublicationResult> {
  if (isE2EMode())
    return e2eSavePublication(
      args.decisionId,
      args.content.title.trim(),
      toSavePayload(args.content) as Parameters<typeof e2eSavePublication>[2],
      args.clientRequestId
    )
  const { data, error } = await supabase.rpc('save_publication', {
    p_decision_id: args.decisionId ?? undefined,
    p_title: args.content.title.trim() || undefined,
    p_content: toSavePayload(args.content),
    p_client_request_id: args.decisionId ? undefined : args.clientRequestId,
  })
  if (error) throw error
  return data as unknown as SavePublicationResult
}

export async function submitPublication(args: {
  decisionId: string
  versionId: string
  deadlineIso: string | null
}): Promise<{ decision_id: string; version_id: string; version_number: number; deadline: string }> {
  if (isE2EMode()) return e2eSubmitPublication(args.decisionId, args.versionId, args.deadlineIso) as never
  const { data, error } = await supabase.rpc('submit_publication', {
    p_decision_id: args.decisionId,
    p_version_id: args.versionId,
    p_deadline: args.deadlineIso ?? undefined,
  })
  if (error) throw error
  return data as unknown as {
    decision_id: string
    version_id: string
    version_number: number
    deadline: string
  }
}

// --- Nouvelle version : ce qui repart à zéro ---

/** Identité d'un élément d'une version à l'autre (même règle que publication_diff). */
function elementIdentity(el: Pick<PublicationElement, 'kind' | 'drive_file_id' | 'legacy_url'>): string {
  return el.kind === 'media' ? `media:${el.drive_file_id ?? `legacy:${el.legacy_url}`}` : el.kind
}

export interface VersionComparison {
  /** Par id d'élément de la version courante. */
  status: Map<string, 'changed' | 'unchanged'>
  /** Éléments de la version précédente absents de la version courante. */
  removed: PublicationElement[]
  /** Élément précédent de même identité (légende précédente pour le diff). */
  previousOf: Map<string, PublicationElement>
}

/**
 * Compare deux versions avec l'empreinte calculée par la base (`fingerprint`) : même
 * empreinte = votes conservés (report fait par submit_publication), sinon remis à zéro.
 */
export function compareVersions(
  current: PublicationElement[],
  previous: PublicationElement[]
): VersionComparison {
  const prevFingerprints = new Set(previous.map((e) => e.fingerprint))
  const prevByIdentity = new Map(previous.map((e) => [elementIdentity(e), e]))
  const currentIdentities = new Set(current.map(elementIdentity))
  const status = new Map<string, 'changed' | 'unchanged'>()
  const previousOf = new Map<string, PublicationElement>()
  for (const el of current) {
    status.set(el.id, prevFingerprints.has(el.fingerprint) ? 'unchanged' : 'changed')
    const prev = prevByIdentity.get(elementIdentity(el))
    if (prev) previousOf.set(el.id, prev)
  }
  const removed = sortElements(previous.filter((e) => !currentIdentities.has(elementIdentity(e))))
  return { status, removed, previousOf }
}

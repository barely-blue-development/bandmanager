/**
 * Brouillon de création d'une décision (BAR-141, parcours lot 2 §1.3).
 *
 * Arbitrage Hugo : le brouillon reste sur le téléphone (localStorage), un seul à la fois
 * par utilisateur, aucune table en base. Il fonctionne hors ligne et est effacé après une
 * publication réussie. Les dates y sont gardées telles que saisies (heure murale de Paris,
 * format `datetime-local`) : la conversion en instant UTC ne se fait qu'à la publication
 * (BAR-35).
 */
import type { DecisionPrivacy, DecisionTemplateType } from '@/lib/decisions'
import {
  isAnonymousSystem,
  isOptionSystem,
  isPreferenceSystem,
  MAX_OPTIONS,
  MIN_OPTIONS,
  minOptions,
  parisDateToIso,
  type BallotSystem,
  type DecisionOptionDraft,
  type VoteSystem,
} from '@/lib/decision-systems'
import { isoToParisInput, parisInputToIso } from '@/lib/paris-time'

export const DECISION_DRAFT_PREFIX = 'bm:decision-draft:'
const DRAFT_VERSION = 1

export interface DraftDriveFile {
  id: string
  name: string
  mimeType: string
}

export interface DecisionDraftVersionFields {
  title: string
  description: string
  google_drive_url: string
  date_option: string
  drive_file: DraftDriveFile | null
  publication_date: string
  content_files: DraftDriveFile[]
  content_text: string
  music: string
  tags: string
}

/** Date proposée (Disponibilités) : date calendaire `YYYY-MM-DD` + heure de Paris `HH:mm` facultative. */
export interface DraftDateOption {
  date: string
  time: string
}

export interface DecisionDraft {
  /** Format du stockage, pour pouvoir le faire évoluer sans casser un ancien brouillon. */
  v: typeof DRAFT_VERSION
  /**
   * Identifiant de la demande de création (uuid), gardé tant que le brouillon existe :
   * un renvoi après coupure réseau ou un double toucher ne crée qu'une décision
   * (création idempotente, BAR-137 point 1).
   */
  clientRequestId: string
  template: DecisionTemplateType | null
  title: string
  description: string
  /** Heure murale de Paris, `YYYY-MM-DDTHH:mm`, ou chaîne vide. */
  deadline: string
  version: DecisionDraftVersionFields
  /**
   * Lot 3 (BAR-169). `null` tant que le membre n'a touché aucune carte : le système est
   * alors proposé d'après le sujet (Date → Disponibilités). Champs absents d'un brouillon
   * du lot 2 : relus avec leur valeur par défaut, sans changer le format (`v` = 1).
   */
  system: VoteSystem | null
  /** Choisir une option : plusieurs réponses possibles. */
  allowMultiple: boolean
  /** Choisir une option / Noter / Mentions / Classer / Élimination : libellés saisis. */
  options: string[]
  /** Disponibilités : dates saisies. */
  dates: DraftDateOption[]
  /**
   * Lot 5 (BAR-413) : « Qui voit les votes ? ». C'est un réglage, pas un vote : il se garde
   * dans le brouillon comme les autres champs. Absent d'un brouillon plus ancien : nominatif.
   */
  privacy: DecisionPrivacy
  /** Instant ISO de la dernière modification. */
  updatedAt: string
}

/** Systèmes relus d'un brouillon : ceux des lots 1 à 3, puis ceux du lot 6 (BAR-879). */
const SYSTEMS: readonly VoteSystem[] = [
  'approve_reject',
  'availability',
  'choice',
  'rating',
  'majority_judgment',
  'ranking',
  'elimination',
]

function draftOptions(x: unknown): string[] {
  const list = Array.isArray(x) ? x.map(str) : []
  return list.length >= MIN_OPTIONS ? list : [...list, '', ''].slice(0, Math.max(MIN_OPTIONS, list.length))
}

function draftDates(x: unknown): DraftDateOption[] {
  const list = (Array.isArray(x) ? x : [])
    .filter((d): d is Record<string, unknown> => !!d && typeof d === 'object')
    .map((d) => ({ date: /^\d{4}-\d{2}-\d{2}$/.test(str(d.date)) ? str(d.date) : '', time: /^\d{2}:\d{2}$/.test(str(d.time)) ? str(d.time) : '' }))
  while (list.length < MIN_OPTIONS) list.push({ date: '', time: '' })
  return list
}

const TEMPLATES: readonly DecisionTemplateType[] = ['story', 'post', 'reel', 'date', 'binary', 'google_drive']

export function draftKey(userId: string): string {
  return `${DECISION_DRAFT_PREFIX}${userId}`
}

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Repli (contexte non sécurisé) : uuid v4 à partir de Math.random.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

export function emptyDraft(now: Date = new Date()): DecisionDraft {
  return {
    v: DRAFT_VERSION,
    clientRequestId: newRequestId(),
    template: null,
    title: '',
    description: '',
    deadline: '',
    version: {
      title: '',
      description: '',
      google_drive_url: '',
      date_option: '',
      drive_file: null,
      publication_date: '',
      content_files: [],
      content_text: '',
      music: '',
      tags: '',
    },
    system: null,
    allowMultiple: false,
    options: ['', ''],
    dates: [
      { date: '', time: '' },
      { date: '', time: '' },
    ],
    privacy: 'nominative',
    updatedAt: now.toISOString(),
  }
}

/** Rien de saisi : on n'enregistre pas et on n'affiche aucun indicateur. */
export function isDraftEmpty(d: DecisionDraft): boolean {
  const v = d.version
  return (
    d.template === null &&
    !d.title.trim() &&
    !d.description.trim() &&
    !d.deadline &&
    !v.title.trim() &&
    !v.description.trim() &&
    !v.google_drive_url.trim() &&
    !v.date_option &&
    !v.drive_file &&
    !v.publication_date &&
    v.content_files.length === 0 &&
    !v.content_text.trim() &&
    !v.music.trim() &&
    !v.tags.trim() &&
    d.options.every((o) => !o.trim()) &&
    d.dates.every((x) => !x.date && !x.time)
  )
}

const str = (x: unknown): string => (typeof x === 'string' ? x : '')

function driveFile(x: unknown): DraftDriveFile | null {
  if (!x || typeof x !== 'object') return null
  const f = x as Record<string, unknown>
  if (typeof f.id !== 'string' || !f.id) return null
  return { id: f.id, name: str(f.name), mimeType: str(f.mimeType) }
}

/**
 * Relit un brouillon stocké. Tout contenu illisible (JSON cassé, ancien format, valeur
 * modifiée à la main) donne `null` plutôt qu'un formulaire incohérent.
 */
export function parseDraft(raw: string | null): DecisionDraft | null {
  if (!raw) return null
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  if (d.v !== DRAFT_VERSION || typeof d.clientRequestId !== 'string' || !d.clientRequestId) return null
  const v = (d.version && typeof d.version === 'object' ? d.version : {}) as Record<string, unknown>
  const template = TEMPLATES.includes(d.template as DecisionTemplateType) ? (d.template as DecisionTemplateType) : null
  return {
    v: DRAFT_VERSION,
    clientRequestId: d.clientRequestId,
    template,
    title: str(d.title),
    description: str(d.description),
    deadline: str(d.deadline),
    version: {
      title: str(v.title),
      description: str(v.description),
      google_drive_url: str(v.google_drive_url),
      date_option: str(v.date_option),
      drive_file: driveFile(v.drive_file),
      publication_date: str(v.publication_date),
      content_files: Array.isArray(v.content_files)
        ? v.content_files.map(driveFile).filter((f): f is DraftDriveFile => f !== null)
        : [],
      content_text: str(v.content_text),
      music: str(v.music),
      tags: str(v.tags),
    },
    system: SYSTEMS.includes(d.system as VoteSystem) ? (d.system as VoteSystem) : null,
    allowMultiple: d.allowMultiple === true,
    options: draftOptions(d.options),
    dates: draftDates(d.dates),
    privacy: d.privacy === 'anonymous' ? 'anonymous' : 'nominative',
    updatedAt: str(d.updatedAt) || new Date(0).toISOString(),
  }
}

export function loadDraft(userId: string, storage: Storage = window.localStorage): DecisionDraft | null {
  try {
    const draft = parseDraft(storage.getItem(draftKey(userId)))
    return draft && !isDraftEmpty(draft) ? draft : null
  } catch {
    return null
  }
}

/**
 * Enregistre le brouillon. Renvoie `false` si le stockage refuse (quota plein, navigation
 * privée stricte) : l'écran affiche alors « Non enregistré ». Un brouillon vide efface la clé.
 */
export function saveDraft(userId: string, draft: DecisionDraft, storage: Storage = window.localStorage): boolean {
  try {
    if (isDraftEmpty(draft)) storage.removeItem(draftKey(userId))
    else storage.setItem(draftKey(userId), JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

export function clearDraft(userId: string, storage: Storage = window.localStorage): void {
  try {
    storage.removeItem(draftKey(userId))
  } catch {
    // Stockage indisponible : rien à effacer.
  }
}

/**
 * Échéance saisie déjà passée (brouillon repris plus tard) : la publication est bloquée
 * tant qu'elle n'est pas corrigée ou vidée. Comparaison d'instants, comme la base.
 */
export function isDraftDeadlinePast(deadline: string, now: Date = new Date()): boolean {
  if (!deadline) return false
  try {
    const iso = parisInputToIso(deadline)
    return iso !== null && new Date(iso).getTime() <= now.getTime()
  } catch {
    return false
  }
}

/**
 * Échéance proposée pour décaler un vote (BAR-271) : demain, même heure ronde, heure de Paris
 * (valeur `datetime-local`). Calcul calendaire sur la date murale de Paris, jamais « +24 h »,
 * pour rester à la même heure un jour de changement d'heure.
 */
export function suggestedDeadlineInput(now: Date = new Date()): string {
  const today = isoToParisInput(now.toISOString())
  const [y, m, d] = today.slice(0, 10).split('-').map(Number)
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
  return `${tomorrow}T${today.slice(11, 13)}:00`
}

/**
 * Lot 6 (parcours de Zoé BAR-875 §1.1, point 4) : un titre qui parle d'ordre propose Classer.
 * Mot entier seulement (« désordre » ne compte pas), majuscules ou non.
 */
const RANKING_TITLE = /(?:^|[^\p{L}\p{N}])(?:ordres?|classer|classements?|set[- ]?lists?)(?![\p{L}\p{N}])/iu

/**
 * Système proposé (maquettes BAR-167 §1) : sujet Date → Disponibilités ; sinon, avec les
 * systèmes du lot 6, un titre qui contient « ordre », « classer », « classement » ou
 * « setlist » → Classer (Mentions et Élimination ne sont jamais proposés par le titre) ;
 * sinon Pour / Contre.
 */
export function suggestedSystem(template: DecisionTemplateType | null, title = '', preferenceSystems = false): VoteSystem {
  if (template === 'date') return 'availability'
  if (preferenceSystems && RANKING_TITLE.test(title)) return 'ranking'
  return 'approve_reject'
}

/**
 * Système retenu pour le brouillon : celui de la carte touchée, sinon celui proposé.
 * `optionSystems = false` (base sans la migration du lot 3) ramène à Pour / Contre ;
 * `preferenceSystems = false` (base sans la migration du lot 6) écarte Mentions, Classer et
 * Élimination au profit du système proposé par le sujet.
 */
export function draftSystem(
  draft: Pick<DecisionDraft, 'system' | 'template'> & { title?: string },
  optionSystems = true,
  preferenceSystems = true
): VoteSystem {
  const lot6 = optionSystems && preferenceSystems
  const system = draft.system ?? suggestedSystem(draft.template, draft.title ?? '', lot6)
  if (!optionSystems && (isOptionSystem(system) || isPreferenceSystem(system))) return 'approve_reject'
  if (!lot6 && isPreferenceSystem(system)) return suggestedSystem(draft.template)
  return system
}

/** Système à options (lots 3 et 6) : les options voyagent avec la version. */
function hasOptions(system: VoteSystem): system is BallotSystem {
  return isOptionSystem(system) || isPreferenceSystem(system)
}

/**
 * Mode de vote envoyé à la création (lot 5) : anonyme seulement pour un système qui l'accepte
 * (`ANONYMOUS_SYSTEMS` : Pour / Contre, Disponibilités, Choisir une option, Noter, et depuis le
 * lot 6 Mentions, Classer, Élimination), jamais sinon (parcours de Zoé §1.1, plan de test
 * BAR-880 §5.6 point 5). La base le refuse aussi (`decision_privacy_system_unavailable`).
 */
export function draftPrivacy(draft: Pick<DecisionDraft, 'privacy'>, system: VoteSystem): DecisionPrivacy {
  return draft.privacy === 'anonymous' && isAnonymousSystem(system) ? 'anonymous' : 'nominative'
}

/** Options (ou dates) remplies du brouillon, au format de create_decision. */
export function draftOptionInputs(draft: DecisionDraft, system: VoteSystem): DecisionOptionDraft[] {
  if (system === 'availability') {
    // Date + heure facultative à l'heure de Paris → instant (00:00 Paris sans heure).
    return draft.dates
      .map((d) => parisDateToIso(d.date, d.time))
      .filter((iso): iso is string => iso !== null)
      .map((date_at) => ({ date_at }))
  }
  // Choisir, Noter et le lot 6 : des libellés (le lot 6 n'accepte pas de date seule, BAR-877 §1).
  if (system === 'choice' || system === 'rating' || isPreferenceSystem(system)) {
    return draft.options.map((o) => o.trim()).filter(Boolean).map((label) => ({ label }))
  }
  return []
}

/**
 * Le seul champ obligatoire est le titre ; le sujet (modèle) doit aussi être choisi. Systèmes à
 * options : 2 options (ou dates) distinctes, 3 à 10 pour Mentions, Classer et Élimination (B4,
 * textes du parcours de Zoé BAR-875 §1.1).
 */
export function draftBlocker(
  draft: DecisionDraft,
  now: Date = new Date(),
  optionSystems = true,
  preferenceSystems = true
): string | null {
  if (!draft.template) return 'Choisis un sujet pour publier'
  if (!draft.title.trim()) return 'Ajoute un titre pour publier'
  const system = draftSystem(draft, optionSystems, preferenceSystems)
  if (hasOptions(system)) {
    const filled = draftOptionInputs(draft, system)
    if (filled.length < minOptions(system)) {
      if (isPreferenceSystem(system)) return 'Ajoute au moins 3 options pour ce système.'
      return system === 'availability' ? 'Ajoute au moins 2 dates pour publier' : 'Ajoute au moins 2 options pour publier'
    }
    if (isPreferenceSystem(system) && filled.length > MAX_OPTIONS) return '10 options au plus pour ce système.'
    const keys = filled.map((o) => ('label' in o ? o.label.toLocaleLowerCase('fr') : o.date_at))
    if (new Set(keys).size !== keys.length) {
      return system === 'availability' ? 'Deux dates sont identiques : corrige-les pour publier' : 'Deux options sont identiques : corrige-les pour publier'
    }
  }
  if (isDraftDeadlinePast(draft.deadline, now)) return "L'échéance est passée : corrige-la ou vide-la pour publier"
  return null
}

/** Brouillon → arguments de `createDecision` (heure de Paris → instant UTC, BAR-35). */
export function draftToCreateInput(draft: DecisionDraft, optionSystems = true, preferenceSystems = true) {
  if (!draft.template) throw new Error('decision_template_required')
  const v = draft.version
  const system = draftSystem(draft, optionSystems, preferenceSystems)
  const withOptions = hasOptions(system)
  // Pour / Contre : rien de nouveau n'est envoyé (base avec ou sans la migration du lot 3).
  // « Plusieurs réponses » ne vaut que pour Choisir (contrainte decisions_allow_multiple_choice).
  const lot3 = withOptions ? { vote_system: system, allow_multiple: system === 'choice' && draft.allowMultiple } : {}
  // Nominatif : rien de nouveau n'est envoyé, la base applique son défaut (comme avant le lot 5).
  // Base sans le lot 3 : elle n'a pas non plus le lot 5, le choix n'est pas proposé.
  const lot5 = optionSystems && draftPrivacy(draft, system) === 'anonymous' ? { privacy: 'anonymous' as const } : {}
  const trimOrNull = (s: string) => s.trim() || null
  return {
    decision: {
      title: draft.title.trim(),
      description: trimOrNull(draft.description),
      template_type: draft.template,
      deadline: parisInputToIso(draft.deadline),
      // Clé d'idempotence (BAR-140) : un renvoi du même brouillon ne crée pas de doublon.
      client_request_id: draft.clientRequestId,
      ...lot3,
      ...lot5,
    },
    version: {
      title: trimOrNull(v.title),
      description: trimOrNull(v.description),
      media_url: null,
      google_drive_url: trimOrNull(v.google_drive_url),
      // Disponibilités : les dates sont des options ; l'ancienne date unique n'est pas envoyée.
      date_option: system === 'availability' ? null : parisInputToIso(v.date_option),
      drive_file_id: v.drive_file?.id ?? null,
      drive_file_name: v.drive_file?.name ?? null,
      drive_mime_type: v.drive_file?.mimeType ?? null,
      publication_date: parisInputToIso(v.publication_date),
      content_urls: v.content_files.length
        ? v.content_files.map((f) => ({ drive_file_id: f.id, drive_file_name: f.name, drive_mime_type: f.mimeType }))
        : null,
      content_text: trimOrNull(v.content_text),
      music: trimOrNull(v.music),
      tags: v.tags.trim() ? v.tags.split(',').map((t) => t.trim()).filter(Boolean) : null,
      is_active: true,
      // Contrat BAR-168 §4 : les options voyagent avec la version.
      ...(withOptions ? { options: draftOptionInputs(draft, system) } : {}),
    },
  }
}

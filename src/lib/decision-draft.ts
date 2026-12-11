/**
 * Brouillon de création d'une décision (BAR-141, parcours lot 2 §1.3).
 *
 * Arbitrage Hugo : le brouillon reste sur le téléphone (localStorage), un seul à la fois
 * par utilisateur, aucune table en base. Il fonctionne hors ligne et est effacé après une
 * publication réussie. Les dates y sont gardées telles que saisies (heure murale de Paris,
 * format `datetime-local`) : la conversion en instant UTC ne se fait qu'à la publication
 * (BAR-35).
 */
import type { DecisionTemplateType } from '@/lib/decisions'
import { parisInputToIso } from '@/lib/paris-time'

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
  /** Instant ISO de la dernière modification. */
  updatedAt: string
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
    !v.tags.trim()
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

/** Le seul champ obligatoire est le titre ; le sujet (modèle) doit aussi être choisi. */
export function draftBlocker(draft: DecisionDraft, now: Date = new Date()): string | null {
  if (!draft.template) return 'Choisis un sujet pour publier'
  if (!draft.title.trim()) return 'Ajoute un titre pour publier'
  if (isDraftDeadlinePast(draft.deadline, now)) return "L'échéance est passée : corrige-la ou vide-la pour publier"
  return null
}

/** Brouillon → arguments de `createDecision` (heure de Paris → instant UTC, BAR-35). */
export function draftToCreateInput(draft: DecisionDraft) {
  if (!draft.template) throw new Error('decision_template_required')
  const v = draft.version
  const trimOrNull = (s: string) => s.trim() || null
  return {
    decision: {
      title: draft.title.trim(),
      description: trimOrNull(draft.description),
      template_type: draft.template,
      deadline: parisInputToIso(draft.deadline),
      // Clé d'idempotence (BAR-140) : un renvoi du même brouillon ne crée pas de doublon.
      client_request_id: draft.clientRequestId,
    },
    version: {
      title: trimOrNull(v.title),
      description: trimOrNull(v.description),
      media_url: null,
      google_drive_url: trimOrNull(v.google_drive_url),
      date_option: parisInputToIso(v.date_option),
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
    },
  }
}

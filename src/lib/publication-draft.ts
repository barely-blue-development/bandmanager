// Brouillon de l'assistant de publication (BAR-214), gardé sur le téléphone
// (localStorage) pour fonctionner hors ligne, comme le brouillon du lot 2
// (decision-draft.ts). La copie serveur (save_publication) est faite à chaque
// « Suivant » quand le réseau est là ; ses ids sont gardés ici pour la reprise.
import {
  emptyPublicationContent,
  PUBLICATION_FORMATS,
  type PublicationContentDraft,
  type PublicationMediaDraft,
} from '@/lib/publications'

export interface PublicationDraft {
  content: PublicationContentDraft
  step: 1 | 2 | 3
  /** Publication côté serveur (après le premier enregistrement). */
  decisionId: string | null
  versionId: string | null
  /** Rend la création idempotente (save_publication). */
  clientRequestId: string
  updatedAt: string
}

/** Un brouillon par utilisateur et par publication (`new` = nouvelle publication). */
export function publicationDraftKey(userId: string, scope: string): string {
  return `bm_publication_draft:${userId}:${scope}`
}

export function newClientRequestId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
        (Number(c) ^ (Math.floor(Math.random() * 16) >> (Number(c) / 4))).toString(16)
      )
}

export function emptyPublicationDraft(title = ''): PublicationDraft {
  return {
    content: emptyPublicationContent(title),
    step: 1,
    decisionId: null,
    versionId: null,
    clientRequestId: newClientRequestId(),
    updatedAt: new Date().toISOString(),
  }
}

export function isPublicationDraftEmpty(d: PublicationDraft): boolean {
  const c = d.content
  return (
    !d.decisionId &&
    c.media.length === 0 &&
    !c.caption.trim() &&
    c.tags.length === 0 &&
    !c.music.title.trim() &&
    !c.date
  )
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)

function parseMedia(v: unknown): PublicationMediaDraft | null {
  if (!v || typeof v !== 'object') return null
  const m = v as Record<string, unknown>
  if (typeof m.drive_file_id !== 'string' && typeof m.legacy_element_id !== 'string') return null
  return {
    drive_file_id: typeof m.drive_file_id === 'string' ? m.drive_file_id : undefined,
    legacy_element_id: typeof m.legacy_element_id === 'string' ? m.legacy_element_id : undefined,
    name: str(m.name),
    mime_type: str(m.mime_type),
    media_type: m.media_type === 'video' ? 'video' : 'photo',
    shared: typeof m.shared === 'boolean' ? m.shared : undefined,
  }
}

/** Lecture tolérante : un brouillon abîmé ou d'une autre forme est ignoré champ par champ. */
export function parsePublicationDraft(raw: string | null): PublicationDraft | null {
  if (!raw) return null
  let o: Record<string, unknown>
  try {
    o = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return null
  }
  if (!o || typeof o !== 'object' || !o.content || typeof o.content !== 'object') return null
  const c = o.content as Record<string, unknown>
  const base = emptyPublicationContent()
  const music = (c.music && typeof c.music === 'object' ? c.music : {}) as Record<string, unknown>
  const format = PUBLICATION_FORMATS.includes(c.format as never)
    ? (c.format as PublicationContentDraft['format'])
    : base.format
  return {
    content: {
      title: str(c.title),
      format,
      media: Array.isArray(c.media)
        ? c.media.map(parseMedia).filter((m): m is PublicationMediaDraft => !!m)
        : [],
      caption: str(c.caption),
      tags: Array.isArray(c.tags) ? c.tags.filter((t): t is string => typeof t === 'string') : [],
      music: { title: str(music.title), artist: str(music.artist), url: str(music.url) },
      date: str(c.date),
      time: str(c.time, base.time),
      deadline: str(c.deadline),
    },
    step: o.step === 2 || o.step === 3 ? o.step : 1,
    decisionId: typeof o.decisionId === 'string' ? o.decisionId : null,
    versionId: typeof o.versionId === 'string' ? o.versionId : null,
    clientRequestId: str(o.clientRequestId) || newClientRequestId(),
    updatedAt: str(o.updatedAt, new Date().toISOString()),
  }
}

export function loadPublicationDraft(
  key: string,
  storage: Storage = window.localStorage
): PublicationDraft | null {
  try {
    const d = parsePublicationDraft(storage.getItem(key))
    return d && !isPublicationDraftEmpty(d) ? d : null
  } catch {
    return null
  }
}

/** `false` si l'appareil refuse l'écriture (stockage plein, navigation privée). */
export function savePublicationDraft(
  key: string,
  draft: PublicationDraft,
  storage: Storage = window.localStorage
): boolean {
  try {
    if (isPublicationDraftEmpty(draft)) storage.removeItem(key)
    else storage.setItem(key, JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

export function clearPublicationDraft(key: string, storage: Storage = window.localStorage): void {
  try {
    storage.removeItem(key)
  } catch {
    // Stockage indisponible : rien à effacer.
  }
}

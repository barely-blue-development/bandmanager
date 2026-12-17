import type { DecisionVersionDraft } from '@/lib/decisions'
import { parisInputToIso } from '@/lib/paris-time'
import type { VersionDraft } from '../AddVersionDialog'

/**
 * Saisie « Ajouter une version » → `add_decision_version`. Numéro et auteur sont attribués par
 * la base (BAR-107) ; les dates saisies sont des heures de Paris.
 */
export function versionDraftToInput(draft: VersionDraft): DecisionVersionDraft {
  return {
    title: draft.title || null,
    description: draft.description || null,
    media_url: draft.media_url || null,
    google_drive_url: draft.google_drive_url || null,
    date_option: parisInputToIso(draft.date_option),
    drive_file_id: draft.drive_file_id || null,
    drive_file_name: draft.drive_file_name || null,
    drive_mime_type: draft.drive_mime_type || null,
    publication_date: parisInputToIso(draft.publication_date),
    content_urls: draft.content_files.length
      ? draft.content_files.map((f) => ({ drive_file_id: f.id, drive_file_name: f.name, drive_mime_type: f.mimeType }))
      : null,
    content_text: draft.content_text || null,
    music: draft.music || null,
    tags: draft.tags ? draft.tags.split(',').map((t) => t.trim()).filter(Boolean) : null,
    is_active: false,
    ...(draft.options ? { options: draft.options } : {}),
  }
}

// Client de la fonction edge drive-media (BAR-211) : miniatures Drive lues
// côté serveur par le compte de service du groupe. Le lecteur n'a aucune
// connexion Google à faire, ce qui règle les aperçus vides sur Safari iOS et
// en PWA (cookies tiers bloqués).
//
// Avis sécurité BAR-212 :
// - B2 : le JWT part dans l'en-tête Authorization, jamais dans l'URL ; une
//   balise <img> ne pouvant pas l'envoyer, on passe par fetch + URL blob:.
// - B8 : le lien « Ouvrir dans Drive » est construit à partir de l'id validé,
//   jamais à partir d'une URL fournie.
import { supabase } from './supabase'
import { isE2EMode } from './e2e'
import { isE2EPrivateFile, isE2EVideoWithoutThumbnail } from './e2e-publications'

/** Harnais E2E : miniature générée (aucun appel réseau). */
function e2eThumbnail(fileId: string): Blob {
  const hue = [...fileId].reduce((n, c) => n + c.charCodeAt(0), 0) % 360
  return new Blob(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="hsl(${hue} 45% 45%)"/></svg>`,
    ],
    { type: 'image/svg+xml' }
  )
}

/** Même expression que la fonction edge (_shared/security.ts) et la base (BAR-213). */
export const DRIVE_FILE_ID_PATTERN = /^[A-Za-z0-9_-]{10,128}$/

export type DriveThumbSize = 's220' | 's400' | 's800' | 's1600'

export function isValidDriveFileId(value: unknown): value is string {
  return typeof value === 'string' && DRIVE_FILE_ID_PATTERN.test(value)
}

/** Lien « Ouvrir dans Drive » ; null si l'id n'est pas valide (aucun lien affiché). */
export function driveViewUrl(fileId: unknown): string | null {
  return isValidDriveFileId(fileId)
    ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`
    : null
}

/**
 * Id Drive contenu dans une URL (`/d/<id>` ou `?id=<id>`) : même expression que
 * la reprise des anciennes publications (20261212200200). null si absent ou invalide.
 */
export function driveFileIdFromUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null
  const match = /(?:\/d\/|[?&]id=)([A-Za-z0-9_-]{10,128})(?![A-Za-z0-9_-])/.exec(url)
  return match && isValidDriveFileId(match[1]) ? match[1] : null
}

/** URL externe affichable en lien : https: uniquement (ni http:, ni javascript:, ni data:). */
export function safeHttpsUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null
  const trimmed = url.trim()
  try {
    return new URL(trimmed).protocol === 'https:' ? trimmed : null
  } catch {
    return null
  }
}

/**
 * - not_shared : le compte du groupe ne lit pas le fichier (non partagé OU
 *   supprimé : Google ne permet pas de les distinguer) ;
 * - processing : Drive n'a pas encore produit la miniature (vidéo récente) ;
 * - unavailable : Google ou le service indisponible, réessayer plus tard ;
 * - error : autre échec (session expirée, id invalide…).
 */
export type DriveThumbnailErrorKind = 'not_shared' | 'processing' | 'unavailable' | 'error'

// « Non partagé » ne doit ni affirmer que le fichier n'existe pas, ni conseiller
// de le partager à tout le monde : il renvoie au dossier du groupe (avis BAR-212).
export const DRIVE_THUMBNAIL_MESSAGES: Record<DriveThumbnailErrorKind, string> = {
  not_shared:
    'Le groupe ne voit pas ce fichier. Vérifie qu’il est bien dans le dossier Drive partagé du groupe.',
  processing: 'Google Drive prépare encore l’aperçu. Réessaie dans quelques minutes.',
  unavailable: 'Aperçu indisponible pour le moment. Réessaie plus tard.',
  error: 'Impossible d’afficher l’aperçu.',
}

export class DriveThumbnailError extends Error {
  readonly kind: DriveThumbnailErrorKind
  constructor(kind: DriveThumbnailErrorKind) {
    super(`drive-media: ${kind}`)
    this.name = 'DriveThumbnailError'
    this.kind = kind
  }
}

function functionsBaseUrl(): string {
  return `${String(import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')}/functions/v1/drive-media`
}

function publicApiKey(): string {
  return String(
    import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_API_KEY || ''
  )
}

export async function errorKindFromResponse(res: Response): Promise<DriveThumbnailErrorKind> {
  let code: unknown
  try {
    code = ((await res.json()) as { error?: unknown }).error
  } catch {
    code = undefined
  }
  if (res.status === 404 && (code === 'not_shared' || code === 'not_found')) return 'not_shared'
  if (res.status === 404 && code === 'no_thumbnail') return 'processing'
  if (res.status === 503 || res.status === 502 || res.status === 429) return 'unavailable'
  return 'error'
}

// Échec connu par fichier, partagé par toutes les miniatures de la page (BAR-275) :
// l'aperçu et la vignette du bulletin d'un même fichier affichent le même état
// (non partagé, indisponible…), même si la vignette n'a pas encore été chargée.
// L'échec ne dépend pas de la taille demandée. Il ne vit que tant qu'une miniature
// du fichier est affichée (BAR-279) : en quittant la fiche, il est oublié, et un
// fichier partagé entre-temps se recharge au retour. Pendant la consultation, il
// évite une rafale de requêtes ; plafonné à 2 min, ou relancé via « Réessayer ».
const FAILURE_TTL_MS = 2 * 60 * 1000
const knownFailures = new Map<string, { kind: DriveThumbnailErrorKind; at: number }>()
const mountedThumbnails = new Map<string, number>()
const failureListeners = new Set<(fileId: string) => void>()

/** Échec récent connu pour ce fichier, sinon null. */
export function knownThumbnailFailure(fileId: string, now = Date.now()): DriveThumbnailErrorKind | null {
  const entry = knownFailures.get(fileId)
  if (!entry) return null
  if (now - entry.at > FAILURE_TTL_MS) {
    knownFailures.delete(fileId)
    return null
  }
  return entry.kind
}

export function recordThumbnailFailure(fileId: string, kind: DriveThumbnailErrorKind): void {
  knownFailures.set(fileId, { kind, at: Date.now() })
  failureListeners.forEach((fn) => fn(fileId))
}

/** « Réessayer » : oublie l'échec pour que toutes les miniatures du fichier relancent. */
export function clearThumbnailFailure(fileId: string): boolean {
  if (!knownFailures.delete(fileId)) return false
  failureListeners.forEach((fn) => fn(fileId))
  return true
}

export function subscribeThumbnailFailures(fn: (fileId: string) => void): () => void {
  failureListeners.add(fn)
  return () => {
    failureListeners.delete(fn)
  }
}

/**
 * Déclare une miniature affichée pour ce fichier ; la fonction renvoyée la retire.
 * Quand la dernière miniature du fichier disparaît (sortie de la fiche), l'échec
 * mémorisé est oublié : le prochain affichage refait une tentative (BAR-279).
 */
export function retainThumbnailFailure(fileId: string): () => void {
  mountedThumbnails.set(fileId, (mountedThumbnails.get(fileId) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (mountedThumbnails.get(fileId) ?? 1) - 1
    if (left > 0) {
      mountedThumbnails.set(fileId, left)
      return
    }
    mountedThumbnails.delete(fileId)
    knownFailures.delete(fileId)
  }
}

/** Tests uniquement. */
export function resetThumbnailFailures(): void {
  knownFailures.clear()
  mountedThumbnails.clear()
}

/** Télécharge la miniature avec la session de l'utilisateur. */
export async function fetchDriveThumbnail(
  fileId: string,
  size: DriveThumbSize = 's400',
  signal?: AbortSignal
): Promise<Blob> {
  if (!isValidDriveFileId(fileId)) throw new DriveThumbnailError('error')
  if (isE2EMode()) {
    if (isE2EPrivateFile(fileId)) throw new DriveThumbnailError('not_shared')
    if (isE2EVideoWithoutThumbnail(fileId)) throw new DriveThumbnailError('processing')
    return e2eThumbnail(fileId)
  }
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new DriveThumbnailError('error')

  const url = `${functionsBaseUrl()}?file=${encodeURIComponent(fileId)}&size=${size}`
  let res: Response
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, apikey: publicApiKey() },
      signal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new DriveThumbnailError('unavailable')
  }
  if (!res.ok) throw new DriveThumbnailError(await errorKindFromResponse(res))
  return res.blob()
}

export type DriveCheckStatus = 'ok' | 'traitement_en_cours' | 'introuvable' | 'non_partage' | 'indisponible'

export type DriveCheckResult = {
  id: string
  status: DriveCheckStatus
  kind?: 'image' | 'video' | 'autre'
  mimeType?: string
  width?: number
  height?: number
  durationMs?: number
  /**
   * BAR-224 : révision du fichier enregistrée par le serveur (jamais envoyée par
   * le client). indisponible = Google n'en donne pas ; non_enregistree = échec
   * de la base (les votes de ce média ne seront pas reportés).
   */
  revision?: 'enregistree' | 'indisponible' | 'non_enregistree'
}

/**
 * État de partage de 1 à 25 fichiers (alerte à l'auteur, BAR-214).
 * `timeoutMs` : délai maximal de l'appel ; au-delà, la requête est abandonnée et
 * la fonction échoue comme si Drive était indisponible (BAR-490).
 */
export async function checkDriveFiles(
  fileIds: string[],
  options: { timeoutMs?: number } = {}
): Promise<DriveCheckResult[]> {
  const ids = [...new Set(fileIds)].filter(isValidDriveFileId)
  if (ids.length === 0) return []
  if (ids.length > 25) throw new Error('drive-media: 25 fichiers au maximum')
  if (isE2EMode()) return ids.map((id) => ({ id, status: isE2EPrivateFile(id) ? 'non_partage' : 'ok' }))
  const { data, error } = await supabase.functions.invoke<{ results: DriveCheckResult[] }>(
    'drive-media/check',
    options.timeoutMs ? { body: ids, timeout: options.timeoutMs } : { body: ids }
  )
  if (error || !data) throw new DriveThumbnailError('unavailable')
  return data.results
}

// Cœur de la fonction edge drive-media (BAR-211) : miniature Drive relayée
// (GET) et état de partage (POST …/check). Module pur, dépendances injectées
// (contrôle d'accès, jeton Google, fetch) : testé sous vitest avec Google simulé.
//
// Avis sécurité appliqué : BAR-212, document « avis-securite », B2 à B8 et §9.
// - B2 : authenticate() (requireMember) passe avant toute lecture d'entrée
//   utile et avant tout appel Google.
// - B3 : id validé par liste blanche avant d'entrer dans l'URL ; taille dans
//   une liste fermée ; aucune URL acceptée en entrée.
// - B4 : thumbnailLink revalidé (https, hôte lhN.googleusercontent.com, ni
//   port ni identifiants) avant ET après le changement de taille ; redirections
//   refusées ; délai et taille maximale ; `fields=` minimal. BAR-231 : motif
//   d'hôte strict (relevé sur la base de test) au lieu de tout sous-domaine.
// - B5 : check plafonné à 25 ids, concurrence 4, délai global ; quota ou panne
//   Google → `indisponible`, jamais `non_partage`.
// - B6 : en-têtes imposés, aucun en-tête amont recopié.
// - B7 : journaux limités à requestId, route, statut, durée (jamais d'id, de
//   lien, de jeton ni de message d'erreur réseau, qui peut citer l'URL).
//   Seule exception (BAR-231) : le NOM D'HÔTE d'un thumbnailLink refusé par
//   le motif strict, sans chemin ni requête, pour repérer un nouvel hôte Google.
// - Jamais de files.list ni de recherche (§9, question 1).
//
// BAR-224 : révision du fichier (headRevisionId, à défaut md5Checksum) lue
// ici, côté serveur, et enregistrée en base (drive_media_record_revisions,
// service_role) après le contrôle du membre. Le client ne la fournit jamais ;
// /check lui dit seulement si elle a été enregistrée (revision : enregistree,
// indisponible, non_enregistree). Jamais journalisée (ni id ni révision).
//
// BAR-466 : le type MIME lu chez Google est enregistré avec la révision. La
// base refuse ainsi, sans croire le client, un fichier qui n'est ni une image
// ni une vidéo (Google Docs natif…) dans une publication.

import { createRequestId } from './errors.ts'
import { type TokenProvider } from './googleServiceAccount.ts'
import { buildCorsHeaders, isSafeDriveFileId, parseDriveThumbSize, type DriveThumbSize } from './security.ts'

export const DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files/'
/** Champs minimaux : ni owners, ni permissions, ni nom de fichier (B4). */
export const DRIVE_FILE_FIELDS =
  'id,mimeType,trashed,hasThumbnail,thumbnailLink,headRevisionId,md5Checksum,imageMediaMetadata(width,height,rotation),videoMediaMetadata(width,height,durationMillis)'
/** Hôtes de miniature acceptés (BAR-231), comparés à `new URL(lien).hostname`. */
export const THUMB_HOST_PATTERN = /^lh[0-9]{1,2}\.googleusercontent\.com$/
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

export const GOOGLE_CALL_TIMEOUT_MS = 10_000
export const CHECK_DEADLINE_MS = 25_000
export const MAX_THUMB_BYTES = 2 * 1024 * 1024
export const MAX_CHECK_IDS = 25
export const MAX_CHECK_BODY_BYTES = 8 * 1024
export const CHECK_CONCURRENCY = 4

export const THUMB_CACHE_CONTROL = 'private, max-age=600'
export const THUMB_CSP = "default-src 'none'; sandbox"

// ─── Validation du lien de miniature (B4) ─────────────────────────────────────

/** Lien de miniature renvoyé par Google, traité comme non fiable. */
export function parseAllowedThumbnailUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return null
  // Motif ancré des deux côtés : ni sous-domaine tiers, ni suffixe ajouté.
  if (!THUMB_HOST_PATTERN.test(url.hostname)) return null
  return url
}

/**
 * Nom d'hôte d'un lien https refusé par le motif strict, pour le journal
 * (BAR-231) ; null si le lien est accepté, illisible ou non https. Jamais le
 * chemin, la requête ni le fragment (le chemin identifie le fichier). Le nom
 * est borné et réduit aux caractères d'un nom d'hôte normalisé.
 */
export function rejectedThumbnailHost(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 4096) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || THUMB_HOST_PATTERN.test(url.hostname)) return null
  const host = url.hostname
  return host.length <= 253 && /^[a-z0-9.\-[\]:]+$/.test(host) ? host : 'invalide'
}

/**
 * Remplace le suffixe de taille (`=s220`, ancré en fin d'URL) par la taille
 * validée, puis revalide l'URL finale juste avant le fetch.
 */
export function buildThumbnailUrl(link: unknown, size: DriveThumbSize): string | null {
  if (!parseAllowedThumbnailUrl(link)) return null
  const resized = (link as string).replace(/=s\d{1,4}$/, `=${size}`)
  const final = parseAllowedThumbnailUrl(resized)
  return final ? final.href : null
}

// ─── Classement des réponses Google (B5) ──────────────────────────────────────

export type DriveCheckStatus = 'ok' | 'traitement_en_cours' | 'introuvable' | 'non_partage' | 'indisponible'

/** Raisons 403 qui signifient « pas d'accès au fichier ». Toute autre → indisponible. */
const NO_ACCESS_REASONS = new Set([
  'insufficientFilePermissions',
  'appNotAuthorizedToFile',
  'forbidden',
  'domainPolicy',
  'cannotDownloadFile',
])

/**
 * 404 → non_partage (Google ne distingue pas « inexistant » de « non partagé »).
 * 403 d'accès → non_partage. Quota (rateLimitExceeded…), 401, 429, 5xx, raison
 * inconnue → indisponible : on ne dit jamais à tort « non partagé », ce qui
 * pousserait l'auteur à ouvrir le fichier à tout le monde.
 */
export function classifyDriveError(status: number, reason: string | null): 'non_partage' | 'indisponible' {
  if (status === 404) return 'non_partage'
  if (status === 403 && reason !== null && NO_ACCESS_REASONS.has(reason)) return 'non_partage'
  return 'indisponible'
}

async function googleErrorReason(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: { errors?: { reason?: unknown }[] } }
    const reason = body?.error?.errors?.[0]?.reason
    return typeof reason === 'string' ? reason : null
  } catch {
    return null
  }
}

export type DriveFileMeta = {
  mimeType?: string
  headRevisionId?: string
  md5Checksum?: string
  trashed?: boolean
  hasThumbnail?: boolean
  thumbnailLink?: string
  imageMediaMetadata?: { width?: number; height?: number; rotation?: number }
  videoMediaMetadata?: { width?: number; height?: number; durationMillis?: string | number }
}

/**
 * BAR-224 : état de la révision d'un fichier lu (statut ok ou
 * traitement_en_cours). enregistree : connue et enregistrée en base ;
 * indisponible : Google n'en donne pas (fichier Google Docs natif, raccourci…),
 * l'observation est enregistrée sans révision ; non_enregistree : la base n'a
 * pas pu l'enregistrer.
 */
export type DriveRevisionState = 'enregistree' | 'indisponible' | 'non_enregistree'

export type DriveCheckResult = {
  id: string
  status: DriveCheckStatus
  revision?: DriveRevisionState
  kind?: 'image' | 'video' | 'autre'
  mimeType?: string
  width?: number
  height?: number
  durationMs?: number
}

/** Révision enregistrée en base, comme la contrainte de drive_file_revisions. */
export const REVISION_PATTERN = /^[hm]:[A-Za-z0-9._+/=-]{1,200}$/

/**
 * Révision lue chez Google, traitée comme non fiable : 'h:' + headRevisionId,
 * à défaut 'm:' + md5Checksum (32 hex), sinon null (révision indisponible).
 */
export function driveRevision(file: DriveFileMeta): string | null {
  const head = typeof file.headRevisionId === 'string' ? `h:${file.headRevisionId}` : null
  if (head && REVISION_PATTERN.test(head)) return head
  const md5 = typeof file.md5Checksum === 'string' ? file.md5Checksum.toLowerCase() : null
  if (md5 && /^[0-9a-f]{32}$/.test(md5)) return `m:${md5}`
  return null
}

/** BAR-466 : type MIME enregistré en base, comme la contrainte de drive_file_revisions. */
export const MIME_TYPE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/

/** Type MIME lu chez Google, traité comme non fiable : en minuscules, sinon null. */
export function driveMimeType(file: DriveFileMeta): string | null {
  if (typeof file.mimeType !== 'string') return null
  const mime = file.mimeType.toLowerCase()
  return MIME_TYPE_PATTERN.test(mime) ? mime : null
}

/** Observation enregistrée par drive_media_record_revisions (clés de p_items). */
export type DriveRevisionRecord = { id: string; revision: string | null; mime_type: string | null }

/** Ce que la base retient d'un fichier lu : révision et type, jamais rien d'autre. */
export function driveObservation(id: string, file: DriveFileMeta): DriveRevisionRecord {
  return { id, revision: driveRevision(file), mime_type: driveMimeType(file) }
}

function positiveInt(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined
}

/** Métadonnées utiles à l'aperçu, sans thumbnailLink ni nom (B5). */
export function toCheckResult(id: string, file: DriveFileMeta): DriveCheckResult {
  if (file.trashed === true) return { id, status: 'introuvable' }
  const mimeType =
    typeof file.mimeType === 'string' && file.mimeType.length <= 255 ? file.mimeType : undefined
  const kind = mimeType?.startsWith('image/') ? 'image' : mimeType?.startsWith('video/') ? 'video' : 'autre'
  if (kind === 'video' && !file.thumbnailLink) return { id, status: 'traitement_en_cours', kind, mimeType }

  let width: number | undefined
  let height: number | undefined
  let durationMs: number | undefined
  if (kind === 'image' && file.imageMediaMetadata) {
    width = positiveInt(file.imageMediaMetadata.width)
    height = positiveInt(file.imageMediaMetadata.height)
    // Rotation en quarts de tour : 90° ou 270° inversent le ratio affiché.
    if ((file.imageMediaMetadata.rotation ?? 0) % 2 === 1) [width, height] = [height, width]
  } else if (kind === 'video' && file.videoMediaMetadata) {
    width = positiveInt(file.videoMediaMetadata.width)
    height = positiveInt(file.videoMediaMetadata.height)
    durationMs = positiveInt(file.videoMediaMetadata.durationMillis)
  }
  const result: DriveCheckResult = { id, status: 'ok', kind, mimeType }
  if (width !== undefined) result.width = width
  if (height !== undefined) result.height = height
  if (durationMs !== undefined) result.durationMs = durationMs
  return result
}

// ─── Utilitaires réseau ───────────────────────────────────────────────────────

/** Signal qui s'arrête au délai OU quand le signal parent s'arrête. */
function timeoutSignal(ms: number, parent?: AbortSignal): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  const onAbort = () => controller.abort()
  if (parent) {
    if (parent.aborted) controller.abort()
    else parent.addEventListener('abort', onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer)
      parent?.removeEventListener('abort', onAbort)
    },
  }
}

/** Lit un flux sans dépasser maxBytes ; null au-delà (le flux est annulé). */
export async function readLimited(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!stream) return new Uint8Array(0)
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/** Exécute fn sur chaque élément avec au plus `limit` appels simultanés, ordre conservé. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

type MetaResult =
  | { ok: true; file: DriveFileMeta; token: string }
  | { ok: false; state: 'non_partage' | 'indisponible' }

async function fetchFileMeta(
  fetchImpl: typeof fetch,
  token: string,
  id: string,
  parent?: AbortSignal
): Promise<MetaResult | 'unauthorized'> {
  // id déjà validé par isSafeDriveFileId ; encodage par principe.
  const url =
    `${DRIVE_FILES_ENDPOINT}${encodeURIComponent(id)}` +
    `?fields=${encodeURIComponent(DRIVE_FILE_FIELDS)}&supportsAllDrives=true`
  const t = timeoutSignal(GOOGLE_CALL_TIMEOUT_MS, parent)
  try {
    const res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'manual',
      signal: t.signal,
    })
    if (res.status === 200) {
      const file = (await res.json()) as DriveFileMeta
      return { ok: true, file: file && typeof file === 'object' ? file : {}, token }
    }
    if (res.status === 401) {
      await res.body?.cancel().catch(() => {})
      return 'unauthorized'
    }
    return { ok: false, state: classifyDriveError(res.status, await googleErrorReason(res)) }
  } catch {
    // Délai dépassé, réseau, JSON illisible : indisponible, sans journaliser le message.
    return { ok: false, state: 'indisponible' }
  } finally {
    t.done()
  }
}

/**
 * files.get avec un seul nouvel essai après un 401 Google (jeton révoqué ou
 * expiré avant l'heure) : le jeton en cache est invalidé, un nouveau est
 * demandé, puis l'appel est rejoué une fois. Un second 401 → indisponible.
 * Le jeton renvoyé est celui qui a réussi (à réutiliser pour la miniature).
 */
async function getFileMeta(
  fetchImpl: typeof fetch,
  tokens: TokenProvider,
  token: string,
  id: string,
  parent?: AbortSignal
): Promise<MetaResult> {
  const first = await fetchFileMeta(fetchImpl, token, id, parent)
  if (first !== 'unauthorized') return first
  tokens.invalidate()
  if (parent?.aborted) return { ok: false, state: 'indisponible' }
  let fresh: string
  try {
    fresh = await tokens.getToken()
  } catch {
    return { ok: false, state: 'indisponible' }
  }
  const second = await fetchFileMeta(fetchImpl, fresh, id, parent)
  if (second !== 'unauthorized') return second
  tokens.invalidate()
  return { ok: false, state: 'indisponible' }
}

// ─── Gestionnaire HTTP ────────────────────────────────────────────────────────

export type DriveMediaLogEntry = {
  requestId: string
  route: 'thumbnail' | 'check' | 'preflight' | 'other'
  status: number
  ms: number
  /** Nom de l'exception seulement (jamais son message). */
  error?: string
  /** Nom d'hôte seul d'un thumbnailLink refusé (BAR-231), jamais le chemin. */
  rejectedHost?: string
  /** BAR-224 : la base n'a pas enregistré la révision (jamais l'id ni la révision). */
  revisionRecord?: 'echec'
}

export type DriveMediaDeps = {
  allowedOrigins: readonly string[]
  /** null = membre actif ; sinon la réponse 401/403 à renvoyer telle quelle. */
  authenticate: (req: Request) => Promise<Response | null>
  /** null = secret absent ou illisible → 503. */
  tokens: TokenProvider | null
  fetchImpl: typeof fetch
  /**
   * BAR-224 : enregistre les révisions lues (service_role, appelé seulement
   * après authenticate). Lève une erreur en cas d'échec. Absent → non_enregistree.
   */
  recordRevisions?: (items: DriveRevisionRecord[]) => Promise<void>
  log?: (entry: DriveMediaLogEntry) => void
  now?: () => number
}

function defaultLog(entry: DriveMediaLogEntry) {
  console.log(JSON.stringify({ fn: 'drive-media', ...entry }))
}

export function createDriveMediaHandler(deps: DriveMediaDeps): (req: Request) => Promise<Response> {
  const log = deps.log ?? defaultLog
  const now = deps.now ?? Date.now

  return async (req: Request) => {
    const started = now()
    const requestId = createRequestId()
    const cors = buildCorsHeaders(req.headers.get('Origin'), deps.allowedOrigins, 'GET, POST, OPTIONS')
    const common: Record<string, string> = {
      ...cors,
      Vary: 'Origin, Authorization',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    }
    const json = (body: unknown, status: number) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...common, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })

    let route: DriveMediaLogEntry['route'] = 'other'
    let rejectedHost: string | null = null
    let revisionFailed = false
    const finish = (res: Response, error?: string) => {
      log({
        requestId,
        route,
        status: res.status,
        ms: now() - started,
        ...(error ? { error } : {}),
        ...(rejectedHost ? { rejectedHost } : {}),
        ...(revisionFailed ? { revisionRecord: 'echec' as const } : {}),
      })
      return res
    }

    /** Enregistre les révisions lues ; false (et journal) si la base refuse. */
    async function record(items: DriveRevisionRecord[]): Promise<boolean> {
      if (items.length === 0) return true
      if (!deps.recordRevisions) {
        revisionFailed = true
        return false
      }
      try {
        await deps.recordRevisions(items)
        return true
      } catch {
        revisionFailed = true
        return false
      }
    }

    try {
      if (req.method === 'OPTIONS') {
        route = 'preflight'
        return finish(
          new Response(null, { status: 204, headers: { ...common, 'Access-Control-Max-Age': '600' } })
        )
      }

      const url = new URL(req.url)
      const isCheckPath = /\/check\/?$/.test(url.pathname)
      if (req.method === 'GET' && !isCheckPath) route = 'thumbnail'
      else if (req.method === 'POST' && isCheckPath) route = 'check'
      else return finish(json({ error: 'not_allowed' }, 405))

      // B2 : membre actif obligatoire, avant tout appel Google.
      const denied = await deps.authenticate(req)
      if (denied) return finish(denied)

      return finish(route === 'thumbnail' ? await thumbnail(url) : await check(req))
    } catch (err) {
      // B7 : jamais le message (une erreur réseau peut citer le thumbnailLink).
      const name = err instanceof Error ? err.name : 'Error'
      return finish(json({ error: 'internal_error', requestId }, 500), name)
    }

    async function tokenOr503(): Promise<string | Response> {
      if (!deps.tokens) return json({ error: 'drive_not_configured' }, 503)
      try {
        return await deps.tokens.getToken()
      } catch {
        return json({ error: 'drive_unavailable' }, 503)
      }
    }

    async function thumbnail(url: URL): Promise<Response> {
      const files = url.searchParams.getAll('file')
      if (files.length !== 1 || !isSafeDriveFileId(files[0])) return json({ error: 'invalid_file_id' }, 400)
      const sizes = url.searchParams.getAll('size')
      const size = sizes.length > 1 ? null : parseDriveThumbSize(sizes[0])
      if (!size) return json({ error: 'invalid_size' }, 400)
      const fileId = files[0]

      const token = await tokenOr503()
      if (token instanceof Response) return token
      const tokens = deps.tokens as TokenProvider

      const meta = await getFileMeta(deps.fetchImpl, tokens, token, fileId)
      if (!meta.ok) {
        return meta.state === 'non_partage'
          ? json({ error: 'not_shared' }, 404)
          : json({ error: 'unavailable' }, 503)
      }
      if (meta.file.trashed === true) return json({ error: 'not_found' }, 404)
      // BAR-224 : chaque affichage d'une miniature fait voir à la base une
      // éventuelle nouvelle révision. Au mieux : un échec n'empêche pas l'image.
      await record([driveObservation(fileId, meta.file)])
      if (!meta.file.thumbnailLink) return json({ error: 'no_thumbnail' }, 404)

      const thumbUrl = buildThumbnailUrl(meta.file.thumbnailLink, size)
      if (!thumbUrl) {
        rejectedHost = rejectedThumbnailHost(meta.file.thumbnailLink)
        return json({ error: 'bad_upstream' }, 502)
      }

      const t = timeoutSignal(GOOGLE_CALL_TIMEOUT_MS)
      try {
        let upstream: Response
        try {
          // Jeton envoyé uniquement à un hôte lhN.googleusercontent.com vérifié.
          upstream = await deps.fetchImpl(thumbUrl, {
            headers: { Authorization: `Bearer ${meta.token}` },
            redirect: 'manual',
            signal: t.signal,
          })
        } catch {
          return json({ error: 'unavailable' }, 503)
        }
        // Redirection (y compris opaqueredirect) : jamais suivie.
        if (upstream.type === 'opaqueredirect' || (upstream.status >= 300 && upstream.status < 400)) {
          await upstream.body?.cancel().catch(() => {})
          return json({ error: 'bad_upstream' }, 502)
        }
        if (upstream.status !== 200) {
          await upstream.body?.cancel().catch(() => {})
          return json({ error: 'bad_upstream' }, 502)
        }
        const contentType = (upstream.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase()
        if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(contentType)) {
          await upstream.body?.cancel().catch(() => {})
          return json({ error: 'bad_upstream' }, 502)
        }
        const declared = Number(upstream.headers.get('Content-Length') ?? '')
        if (Number.isFinite(declared) && declared > MAX_THUMB_BYTES) {
          await upstream.body?.cancel().catch(() => {})
          return json({ error: 'bad_upstream' }, 502)
        }
        let bytes: Uint8Array<ArrayBuffer> | null
        try {
          bytes = await readLimited(upstream.body, MAX_THUMB_BYTES)
        } catch {
          return json({ error: 'unavailable' }, 503)
        }
        if (!bytes) return json({ error: 'bad_upstream' }, 502)

        // B6 : en-têtes imposés par nous, rien recopié depuis Google.
        return new Response(bytes, {
          status: 200,
          headers: {
            ...common,
            'Content-Type': contentType,
            'Content-Length': String(bytes.byteLength),
            'Cache-Control': THUMB_CACHE_CONTROL,
            'Content-Security-Policy': THUMB_CSP,
            'Content-Disposition': 'inline',
          },
        })
      } finally {
        t.done()
      }
    }

    async function check(request: Request): Promise<Response> {
      const declared = Number(request.headers.get('Content-Length') ?? '')
      if (Number.isFinite(declared) && declared > MAX_CHECK_BODY_BYTES)
        return json({ error: 'invalid_body' }, 400)
      const raw = await readLimited(request.body, MAX_CHECK_BODY_BYTES)
      if (!raw) return json({ error: 'invalid_body' }, 400)
      let parsed: unknown
      try {
        parsed = JSON.parse(new TextDecoder().decode(raw))
      } catch {
        return json({ error: 'invalid_body' }, 400)
      }
      if (!Array.isArray(parsed) || parsed.length === 0) return json({ error: 'invalid_body' }, 400)
      if (parsed.length > MAX_CHECK_IDS) return json({ error: 'too_many_ids' }, 400)
      // Requête entière refusée si un seul id est invalide (pas de traitement partiel).
      if (!parsed.every(isSafeDriveFileId)) return json({ error: 'invalid_file_id' }, 400)
      const ids = [...new Set(parsed as string[])]

      const token = await tokenOr503()
      if (token instanceof Response) return token
      const tokens = deps.tokens as TokenProvider

      const deadline = timeoutSignal(CHECK_DEADLINE_MS)
      try {
        const observed = new Map<string, DriveRevisionRecord>()
        const results = await mapWithConcurrency(
          ids,
          CHECK_CONCURRENCY,
          async (id): Promise<DriveCheckResult> => {
            if (deadline.signal.aborted) return { id, status: 'indisponible' }
            const meta = await getFileMeta(deps.fetchImpl, tokens, token, id, deadline.signal)
            if (!meta.ok) return { id, status: meta.state }
            const result = toCheckResult(id, meta.file)
            if (result.status === 'ok' || result.status === 'traitement_en_cours')
              observed.set(id, driveObservation(id, meta.file))
            return result
          }
        )
        // BAR-224 : un seul appel à la base pour tous les fichiers lus.
        const recorded = await record([...observed.values()])
        for (const r of results) {
          const o = observed.get(r.id)
          if (!o) continue
          r.revision = !recorded ? 'non_enregistree' : o.revision ? 'enregistree' : 'indisponible'
        }
        return json({ results }, 200)
      } finally {
        deadline.done()
      }
    }
  }
}

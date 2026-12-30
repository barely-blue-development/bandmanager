// @vitest-environment node
// BAR-211 : drive-media avec Google simulé. Les cas reprennent les tentatives
// du §7 de l'avis sécurité (BAR-212) : B2 à B7.
import { afterEach, describe, expect, it, vi } from 'vitest'

import driveMediaSrc from './driveMedia.ts?raw'
import serviceAccountSrc from './googleServiceAccount.ts?raw'
import indexSrc from '../drive-media/index.ts?raw'
import {
  CHECK_CONCURRENCY,
  DRIVE_FILES_ENDPOINT,
  MAX_THUMB_BYTES,
  buildThumbnailUrl,
  classifyDriveError,
  createDriveMediaHandler,
  mapWithConcurrency,
  parseAllowedThumbnailUrl,
  readLimited,
  rejectedThumbnailHost,
  driveMimeType,
  driveRevision,
  toCheckResult,
  type DriveMediaCaller,
  type DriveMediaLogEntry,
  type DriveRevisionRecord,
} from './driveMedia'
import type { TokenProvider } from './googleServiceAccount'
import { isSafeDriveFileId, parseDriveThumbSize } from './security'

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'
const ID2 = '1ZyXwVuTsRqPoNmLkJiHgFeDcBa987654'
const SA_TOKEN = 'sa-access-token-test'
const ORIGIN = 'https://band-manager.org'
const THUMB = 'https://lh3.googleusercontent.com/drive-storage/AbC123=s220'
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

type Call = { url: string; auth: string | null; redirect?: RequestRedirect }

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function googleError(status: number, reason: string) {
  return jsonRes(
    { error: { code: status, errors: [{ reason, message: 'File not found: secret-name.jpg' }] } },
    status
  )
}

function imageRes(bytes: Uint8Array = JPEG, type = 'image/jpeg', extra: Record<string, string> = {}) {
  return new Response(bytes, { status: 200, headers: { 'Content-Type': type, ...extra } })
}

type Setup = {
  meta?: (id: string) => Response | Promise<Response>
  thumb?: (url: string) => Response | Promise<Response>
  tokens?: TokenProvider | null
  /** BAR-224 : null = dépendance absente ; défaut = enregistrement réussi. */
  record?: ((items: DriveRevisionRecord[]) => Promise<void>) | null
  /** BAR-1172 (G16) : racines connues de la base ; défaut = ROOT, racine du groupe. */
  roots?: ((folderIds: string[]) => Promise<Map<string, boolean>>) | null
}

/**
 * BAR-1172 (G16) : dossier racine du groupe de l'appelant. Un fichier simulé
 * sans `parents` est rangé dessous ; la lecture du dossier n'est pas comptée
 * dans `calls` (les cas ci-dessous comptent les appels sur le fichier).
 */
const ROOT = 'dossierRacineGroupeA_0001'

/** Ajoute `parents: [ROOT]` à une réponse JSON 200 qui n'en a pas. */
async function underRoot(res: Response): Promise<Response> {
  if (res.status !== 200 || !(res.headers.get('Content-Type') ?? '').includes('json')) return res
  const body = await res.clone().json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body) || 'parents' in body) return res
  return jsonRes({ ...body, parents: [ROOT] }, 200)
}

function setup(opts: Setup = {}) {
  const calls: Call[] = []
  const folderCalls: string[] = []
  const logs: DriveMediaLogEntry[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const auth = new Headers(init?.headers).get('Authorization')
    if (url.startsWith(DRIVE_FILES_ENDPOINT)) {
      const id = decodeURIComponent(url.slice(DRIVE_FILES_ENDPOINT.length).split('?')[0])
      if (id === ROOT) {
        folderCalls.push(url)
        return jsonRes({ id: ROOT })
      }
      calls.push({ url, auth, redirect: init?.redirect })
      return underRoot(await (opts.meta ? opts.meta(id) : jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB })))
    }
    calls.push({ url, auth, redirect: init?.redirect })
    return opts.thumb ? opts.thumb(url) : imageRes()
  }) as unknown as typeof fetch
  const tokens: TokenProvider =
    opts.tokens === undefined
      ? { getToken: vi.fn(async () => SA_TOKEN), invalidate: vi.fn() }
      : (opts.tokens as TokenProvider)
  const recorded: DriveRevisionRecord[][] = []
  const recordRevisions =
    opts.record === null
      ? undefined
      : vi.fn(async (items: DriveRevisionRecord[]) => {
          recorded.push(items)
          if (opts.record) await opts.record(items)
        })
  const rootOwners = vi.fn(
    opts.roots ?? (async (ids: string[]) => new Map(ids.filter((id) => id === ROOT).map((id) => [id, true])))
  )
  const caller: DriveMediaCaller = { rootOwners, ...(recordRevisions ? { recordRevisions } : {}) }
  const authenticate = vi.fn(async (req: Request): Promise<Response | DriveMediaCaller> => {
    const h = req.headers.get('Authorization')
    if (h === 'Bearer membre') return caller
    if (h === 'Bearer inactif' || h === 'Bearer non-confirme') return jsonRes({ error: 'Forbidden' }, 403)
    return jsonRes({ error: 'Unauthorized' }, 401)
  })
  const handler = createDriveMediaHandler({
    allowedOrigins: [ORIGIN],
    authenticate,
    tokens: opts.tokens === null ? null : tokens,
    fetchImpl,
    log: (e) => logs.push(e),
  })
  return { handler, calls, folderCalls, logs, tokens, fetchImpl, authenticate, recorded, recordRevisions, rootOwners }
}

/** Appelant minimal pour les gestionnaires construits à la main. */
const CALLER: DriveMediaCaller = {
  rootOwners: async (ids) => new Map(ids.filter((id) => id === ROOT).map((id) => [id, true])),
}

function get(query: string, token: string | null = 'membre', origin = ORIGIN) {
  const headers: Record<string, string> = { Origin: origin }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request(`http://edge.test/drive-media${query}`, { method: 'GET', headers })
}

function post(body: string, token: string | null = 'membre', path = '/drive-media/check') {
  const headers: Record<string, string> = { Origin: ORIGIN, 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request(`http://edge.test${path}`, { method: 'POST', headers, body })
}

afterEach(() => {
  vi.useRealTimers()
})

// ─── Fonctions pures ──────────────────────────────────────────────────────────

describe('isSafeDriveFileId / parseDriveThumbSize (B3)', () => {
  it.each([ID, '0B-abc_DEF12', 'a'.repeat(128)])('accepte %s', (id) => {
    expect(isSafeDriveFileId(id)).toBe(true)
  })

  it.each([
    '../files',
    '..%2F..%2Ffiles%3Fq%3D',
    'https://evil.example/x',
    'abcde',
    'a'.repeat(300),
    'a'.repeat(129),
    `${ID}?alt=media`,
    `${ID}/permissions`,
    `${ID} `,
    '',
    null,
    42,
  ])('refuse %s', (id) => {
    expect(isSafeDriveFileId(id)).toBe(false)
  })

  it('taille : liste fermée, défaut s400', () => {
    expect(parseDriveThumbSize(null)).toBe('s400')
    expect(parseDriveThumbSize('s1600')).toBe('s1600')
    expect(parseDriveThumbSize('w99999')).toBeNull()
    expect(parseDriveThumbSize('s401')).toBeNull()
    expect(parseDriveThumbSize('s400-c')).toBeNull()
  })
})

describe('parseAllowedThumbnailUrl / buildThumbnailUrl (B4)', () => {
  it.each([
    'https://evil.example/x=s220',
    'http://lh3.googleusercontent.com/a=s220',
    'https://evilgoogleusercontent.com/a=s220',
    'https://googleusercontent.com/a=s220',
    'https://lh3.googleusercontent.com.evil.example/a=s220',
    'https://lh3.googleusercontent.com:8443/a=s220',
    'https://user:pass@lh3.googleusercontent.com/a=s220',
    'https://lh3.googleusercontent.com./a=s220',
    'javascript:alert(1)//.googleusercontent.com',
    'pas une url',
    null,
  ])('refuse %s', (link) => {
    expect(parseAllowedThumbnailUrl(link)).toBeNull()
    expect(buildThumbnailUrl(link, 's400')).toBeNull()
  })

  // BAR-231 : motif d'hôte strict au lieu de tout *.googleusercontent.com.
  it.each([
    'https://xlh3.googleusercontent.com/a=s220',
    'https://foo.googleusercontent.com/a=s220',
    'https://lh.googleusercontent.com/a=s220',
    'https://lh3-rt.googleusercontent.com/a=s220',
    'https://lh123.googleusercontent.com/a=s220',
    'https://a.lh3.googleusercontent.com/a=s220',
    'https://lh3.googleusercontent.com.evil.example/a=s220',
    'https://lh3.googleusercontent.co/a=s220',
    'https://lh3.googleusercontentxcom/a=s220',
  ])('BAR-231 : hôte hors motif refusé %s', (link) => {
    expect(parseAllowedThumbnailUrl(link)).toBeNull()
    expect(buildThumbnailUrl(link, 's400')).toBeNull()
  })

  it.each([
    'https://lh3.googleusercontent.com/a=s220',
    'https://lh6.googleusercontent.com/a=s220',
    'https://LH3.GoogleUserContent.com/a=s220',
  ])('BAR-231 : hôte conforme accepté %s', (link) => {
    expect(parseAllowedThumbnailUrl(link)).not.toBeNull()
    expect(buildThumbnailUrl(link, 's400')).toMatch(/^https:\/\/lh\d\.googleusercontent\.com\/a=s400$/)
  })

  it('BAR-231 : rejectedThumbnailHost ne rend que le nom d’hôte refusé', () => {
    expect(rejectedThumbnailHost(THUMB)).toBeNull()
    expect(rejectedThumbnailHost('https://foo.googleusercontent.com/drive-storage/SECRET?id=X#y')).toBe(
      'foo.googleusercontent.com'
    )
    expect(rejectedThumbnailHost('https://user:pw@evil.example:8443/p')).toBe('evil.example')
    expect(rejectedThumbnailHost('http://evil.example/p')).toBeNull()
    expect(rejectedThumbnailHost('pas une url')).toBeNull()
    expect(rejectedThumbnailHost(null)).toBeNull()
  })

  it('remplace le suffixe de taille ancré en fin d’URL', () => {
    expect(buildThumbnailUrl(THUMB, 's800')).toBe(
      'https://lh3.googleusercontent.com/drive-storage/AbC123=s800'
    )
    // Un « =s220 » au milieu n'est pas touché.
    expect(buildThumbnailUrl('https://lh3.googleusercontent.com/a=s220/b', 's800')).toBe(
      'https://lh3.googleusercontent.com/a=s220/b'
    )
  })
})

describe('classifyDriveError (B5)', () => {
  it('404 et 403 d’accès → non_partage', () => {
    expect(classifyDriveError(404, 'notFound')).toBe('non_partage')
    expect(classifyDriveError(404, null)).toBe('non_partage')
    expect(classifyDriveError(403, 'insufficientFilePermissions')).toBe('non_partage')
  })

  it.each([
    [403, 'rateLimitExceeded'],
    [403, 'userRateLimitExceeded'],
    [403, 'dailyLimitExceeded'],
    [403, null],
    [403, 'accessNotConfigured'],
    [429, null],
    [500, null],
    [503, 'backendError'],
    [401, 'authError'],
  ])('%s %s → indisponible, jamais non_partage', (status, reason) => {
    expect(classifyDriveError(status, reason)).toBe('indisponible')
  })
})

describe('toCheckResult', () => {
  it('image : ratio corrigé par la rotation', () => {
    expect(
      toCheckResult(ID, {
        mimeType: 'image/jpeg',
        thumbnailLink: THUMB,
        imageMediaMetadata: { width: 4000, height: 3000, rotation: 1 },
      })
    ).toEqual({ id: ID, status: 'ok', kind: 'image', mimeType: 'image/jpeg', width: 3000, height: 4000 })
  })

  it('vidéo traitée : durée et dimensions', () => {
    expect(
      toCheckResult(ID, {
        mimeType: 'video/mp4',
        thumbnailLink: THUMB,
        videoMediaMetadata: { width: 1920, height: 1080, durationMillis: '12345' },
      })
    ).toEqual({
      id: ID,
      status: 'ok',
      kind: 'video',
      mimeType: 'video/mp4',
      width: 1920,
      height: 1080,
      durationMs: 12345,
    })
  })

  it('vidéo sans miniature → traitement_en_cours ; corbeille → introuvable', () => {
    expect(toCheckResult(ID, { mimeType: 'video/mp4' }).status).toBe('traitement_en_cours')
    expect(toCheckResult(ID, { mimeType: 'image/png', trashed: true })).toEqual({
      id: ID,
      status: 'introuvable',
    })
  })
})

describe('readLimited / mapWithConcurrency', () => {
  it('coupe un flux qui dépasse la limite', async () => {
    expect(await readLimited(new Response(new Uint8Array(11)).body, 10)).toBeNull()
    expect((await readLimited(new Response(new Uint8Array(10)).body, 10))?.byteLength).toBe(10)
  })

  it('ne dépasse jamais la concurrence demandée et garde l’ordre', async () => {
    let inFlight = 0
    let max = 0
    const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (n) => {
      inFlight++
      max = Math.max(max, inFlight)
      await new Promise((r) => setTimeout(r, 1))
      inFlight--
      return n * 2
    })
    expect(max).toBe(4)
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18])
  })
})

// ─── B2 : contrôle d'accès avant tout appel Google ────────────────────────────

describe('B2 : membre actif obligatoire', () => {
  it.each([
    [null, 401],
    ['anon-key', 401],
    ['non-confirme', 403],
    ['inactif', 403],
  ])('GET avec %s → %s, aucun appel Google ni jeton', async (token, status) => {
    const s = setup()
    const res = await s.handler(get(`?file=${ID}`, token))
    expect(res.status).toBe(status)
    expect(s.fetchImpl).not.toHaveBeenCalled()
    expect(s.tokens.getToken).not.toHaveBeenCalled()
  })

  it.each([
    [null, 401],
    ['inactif', 403],
  ])('check avec %s → %s, aucun appel Google', async (token, status) => {
    const s = setup()
    const res = await s.handler(post(JSON.stringify([ID]), token))
    expect(res.status).toBe(status)
    expect(s.fetchImpl).not.toHaveBeenCalled()
  })

  it('méthodes et chemins hors contrat → 405', async () => {
    const s = setup()
    expect((await s.handler(new Request('http://edge.test/drive-media', { method: 'PUT' }))).status).toBe(405)
    expect((await s.handler(post('[]', 'membre', '/drive-media'))).status).toBe(405)
    expect((await s.handler(get('/check'))).status).toBe(405)
    expect(s.fetchImpl).not.toHaveBeenCalled()
  })

  it('préflight : CORS limité aux origines autorisées', async () => {
    const s = setup()
    const ok = await s.handler(
      new Request('http://edge.test/drive-media', { method: 'OPTIONS', headers: { Origin: ORIGIN } })
    )
    expect(ok.status).toBe(204)
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
    expect(ok.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, OPTIONS')
    const ko = await s.handler(
      new Request('http://edge.test/drive-media', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      })
    )
    expect(ko.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})

// ─── B3 : entrées ─────────────────────────────────────────────────────────────

describe('B3 : id et taille validés avant tout appel Google', () => {
  it.each([
    '?file=../files',
    '?file=..%2F..%2Ffiles%3Fq%3D',
    '?file=https://evil.example/x',
    '?file=abcde',
    `?file=${'a'.repeat(300)}`,
    `?file=${ID}&size=w99999`,
    `?file=${ID}&file=${ID2}`,
    `?file=${ID}&size=s400&size=s800`,
    '',
  ])('%s → 400', async (query) => {
    const s = setup()
    const res = await s.handler(get(query))
    expect(res.status).toBe(400)
    expect(s.fetchImpl).not.toHaveBeenCalled()
  })
})

// ─── GET : miniature relayée ──────────────────────────────────────────────────

describe('GET : miniature', () => {
  it('relaie l’image avec des en-têtes imposés (B6) et un files.get minimal (B4)', async () => {
    const s = setup({
      thumb: () =>
        imageRes(JPEG, 'image/jpeg; charset=binary', {
          'Set-Cookie': 'sid=1',
          'X-Goog-Hash': 'x',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400',
        }),
    })
    const res = await s.handler(get(`?file=${ID}&size=s800`))
    expect(res.status).toBe(200)
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG)
    expect(res.headers.get('Content-Type')).toBe('image/jpeg')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=600')
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox")
    expect(res.headers.get('Content-Disposition')).toBe('inline')
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN)
    expect(res.headers.get('Set-Cookie')).toBeNull()
    expect(res.headers.get('X-Goog-Hash')).toBeNull()

    expect(s.calls).toHaveLength(2)
    const meta = new URL(s.calls[0].url)
    expect(meta.pathname).toBe(`/drive/v3/files/${ID}`)
    expect(meta.searchParams.get('supportsAllDrives')).toBe('true')
    const fields = meta.searchParams.get('fields') ?? ''
    for (const forbidden of [
      'owners',
      'permissions',
      'name',
      'webContentLink',
      'sharingUser',
      'lastModifyingUser',
    ]) {
      expect(fields).not.toMatch(new RegExp(`(^|[,(])${forbidden}([,()]|$)`))
    }
    expect(s.calls[1].url).toBe('https://lh3.googleusercontent.com/drive-storage/AbC123=s800')
    expect(s.calls.every((c) => c.auth === `Bearer ${SA_TOKEN}` && c.redirect === 'manual')).toBe(true)
  })

  it('origine non autorisée : pas d’Access-Control-Allow-Origin, jamais « * »', async () => {
    const s = setup()
    const res = await s.handler(get(`?file=${ID}`, 'membre', 'https://evil.example'))
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it.each([
    ['https://evil.example/x=s220'],
    ['http://lh3.googleusercontent.com/a=s220'],
    ['https://evilgoogleusercontent.com/a=s220'],
    ['https://lh3.googleusercontent.com:8443/a=s220'],
  ])('B4 : thumbnailLink %s → 502, jeton jamais envoyé hors liste', async (link) => {
    const s = setup({ meta: (id) => jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: link }) })
    const res = await s.handler(get(`?file=${ID}`))
    expect(res.status).toBe(502)
    expect(s.calls).toHaveLength(1)
    expect(s.calls[0].url.startsWith(DRIVE_FILES_ENDPOINT)).toBe(true)
  })

  it.each([
    [
      'https://lh3.googleusercontent.com.evil.example/drive-storage/AbC=s220',
      'lh3.googleusercontent.com.evil.example',
    ],
    ['https://xlh3.googleusercontent.com/drive-storage/AbC=s220', 'xlh3.googleusercontent.com'],
    ['https://foo.googleusercontent.com/drive-storage/AbC=s220', 'foo.googleusercontent.com'],
    ['https://googleusercontent.com/drive-storage/AbC=s220', 'googleusercontent.com'],
  ])(
    'BAR-231 : thumbnailLink %s → 502, aucun appel portant le jeton, hôte seul journalisé',
    async (link, host) => {
      const s = setup({ meta: (id) => jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: link }) })
      const res = await s.handler(get(`?file=${ID}`))
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'bad_upstream' })
      // Seul files.get (googleapis.com) a reçu le jeton ; jamais l'hôte refusé.
      expect(s.calls).toHaveLength(1)
      expect(s.calls[0].url.startsWith(DRIVE_FILES_ENDPOINT)).toBe(true)
      expect(s.calls.filter((c) => !c.url.startsWith(DRIVE_FILES_ENDPOINT))).toEqual([])
      expect(s.logs).toHaveLength(1)
      expect(s.logs[0].rejectedHost).toBe(host)
      const logged = JSON.stringify(s.logs)
      for (const leak of [ID, SA_TOKEN, 'drive-storage', 'AbC', 's220']) expect(logged).not.toContain(leak)
    }
  )

  it('BAR-231 : hôte conforme → miniature servie, aucun rejectedHost journalisé', async () => {
    const s = setup({
      meta: (id) =>
        jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: 'https://lh5.googleusercontent.com/x=s220' }),
    })
    const res = await s.handler(get(`?file=${ID}&size=s400`))
    expect(res.status).toBe(200)
    expect(s.calls[1].url).toBe('https://lh5.googleusercontent.com/x=s400')
    expect(s.logs[0].rejectedHost).toBeUndefined()
  })

  it('B4 : redirection 302 vers un tiers → 502, jamais suivie', async () => {
    const s = setup({
      thumb: () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/steal' } }),
    })
    const res = await s.handler(get(`?file=${ID}`))
    expect(res.status).toBe(502)
    expect(res.headers.get('Location')).toBeNull()
    expect(s.calls.map((c) => c.url)).not.toContain('https://evil.example/steal')
  })

  it.each(['text/html', 'image/svg+xml', 'application/octet-stream', ''])(
    'B6 : type amont « %s » → 502',
    async (type) => {
      const s = setup({
        thumb: () =>
          new Response('<svg onload=alert(1)>', {
            status: 200,
            headers: type ? { 'Content-Type': type } : {},
          }),
      })
      const res = await s.handler(get(`?file=${ID}`))
      expect(res.status).toBe(502)
      expect(await res.text()).not.toContain('svg')
    }
  )

  it('B4 : image de plus de 2 Mo → 502 (taille annoncée ou lue en flux)', async () => {
    const big = new Uint8Array(MAX_THUMB_BYTES + 1)
    const announced = setup({ thumb: () => imageRes(big) })
    expect((await announced.handler(get(`?file=${ID}`))).status).toBe(502)

    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(MAX_THUMB_BYTES))
        c.enqueue(new Uint8Array(10))
        c.close()
      },
    })
    const streamed = setup({
      thumb: () => new Response(stream, { status: 200, headers: { 'Content-Type': 'image/png' } }),
    })
    expect((await streamed.handler(get(`?file=${ID}`))).status).toBe(502)
  })

  it('non partagé (404, 403 d’accès) → 404 not_shared, sans le message Google', async () => {
    for (const r of [googleError(404, 'notFound'), googleError(403, 'insufficientFilePermissions')]) {
      const s = setup({ meta: () => r })
      const res = await s.handler(get(`?file=${ID}`))
      expect(res.status).toBe(404)
      const text = await res.text()
      expect(JSON.parse(text).error).toBe('not_shared')
      expect(text).not.toContain('secret-name')
    }
  })

  it('quota ou panne Google → 503 unavailable, pas not_shared', async () => {
    for (const r of [
      googleError(403, 'rateLimitExceeded'),
      new Response('', { status: 429 }),
      new Response('', { status: 500 }),
    ]) {
      const s = setup({ meta: () => r })
      const res = await s.handler(get(`?file=${ID}`))
      expect(res.status).toBe(503)
      expect((await res.json()).error).toBe('unavailable')
    }
  })

  it('401 Google puis succès : jeton invalidé, un seul nouvel essai, miniature avec le nouveau jeton', async () => {
    let n = 0
    const tokens = {
      getToken: vi.fn(async () => (n === 0 ? SA_TOKEN : 'jeton-neuf')),
      invalidate: vi.fn(() => void n++),
    }
    let metaCalls = 0
    const s = setup({
      tokens,
      meta: (id) =>
        ++metaCalls === 1
          ? new Response('', { status: 401 })
          : jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB }),
    })
    const res = await s.handler(get(`?file=${ID}`))
    expect(res.status).toBe(200)
    expect(tokens.invalidate).toHaveBeenCalledTimes(1)
    expect(metaCalls).toBe(2)
    expect(s.calls.map((c) => c.auth)).toEqual([
      `Bearer ${SA_TOKEN}`,
      'Bearer jeton-neuf',
      'Bearer jeton-neuf',
    ])
  })

  it('401 Google deux fois → 503 unavailable, pas de troisième appel', async () => {
    const s = setup({ meta: () => new Response('', { status: 401 }) })
    const res = await s.handler(get(`?file=${ID}`))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe('unavailable')
    expect(s.calls).toHaveLength(2)
    expect(s.tokens.invalidate).toHaveBeenCalledTimes(2)
  })

  it('401 Google puis échec du renouvellement du jeton → 503, message jamais renvoyé', async () => {
    let first = true
    const tokens = {
      getToken: vi.fn(async () => {
        if (first) {
          first = false
          return SA_TOKEN
        }
        throw new Error('PRIVATE KEY fragment')
      }),
      invalidate: vi.fn(),
    }
    const s = setup({ tokens, meta: () => new Response('', { status: 401 }) })
    const res = await s.handler(get(`?file=${ID}`))
    expect(res.status).toBe(503)
    expect(await res.text()).not.toContain('PRIVATE')
    expect(s.calls).toHaveLength(1)
  })

  it('check : 401 puis succès → ok', async () => {
    let metaCalls = 0
    const s = setup({
      meta: (id) =>
        ++metaCalls === 1
          ? new Response('', { status: 401 })
          : jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB }),
    })
    const body = await (await s.handler(post(JSON.stringify([ID])))).json()
    expect(body.results).toEqual([expect.objectContaining({ id: ID, status: 'ok' })])
    expect(s.tokens.invalidate).toHaveBeenCalledTimes(1)
  })

  it('corbeille → 404 not_found ; vidéo en traitement → 404 no_thumbnail', async () => {
    const trashed = setup({
      meta: (id) => jsonRes({ id, mimeType: 'image/jpeg', trashed: true, thumbnailLink: THUMB }),
    })
    expect(await (await trashed.handler(get(`?file=${ID}`))).json()).toEqual({ error: 'not_found' })
    const video = setup({ meta: (id) => jsonRes({ id, mimeType: 'video/mp4' }) })
    const res = await video.handler(get(`?file=${ID}`))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'no_thumbnail' })
    expect(video.calls).toHaveLength(1)
  })

  it('secret absent ou jeton indisponible → 503, aucun appel Drive', async () => {
    const missing = setup({ tokens: null })
    const res = await missing.handler(get(`?file=${ID}`))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'drive_not_configured' })
    expect(missing.fetchImpl).not.toHaveBeenCalled()

    const broken = setup({
      tokens: {
        getToken: async () => Promise.reject(new Error('PRIVATE KEY fragment')),
        invalidate: () => {},
      },
    })
    const res2 = await broken.handler(get(`?file=${ID}`))
    expect(res2.status).toBe(503)
    expect(await res2.text()).not.toContain('PRIVATE')
  })

  it('délai dépassé sur Google → 503', async () => {
    vi.useFakeTimers()
    const s = setup({
      meta: () => new Promise<Response>(() => {}),
    })
    // fetch simulé qui ne répond jamais mais respecte l'annulation.
    const hanging = vi.fn(
      (_: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        )
    ) as unknown as typeof fetch
    const handler = createDriveMediaHandler({
      allowedOrigins: [ORIGIN],
      authenticate: async () => CALLER,
      tokens: s.tokens,
      fetchImpl: hanging,
      log: () => {},
    })
    const pending = handler(get(`?file=${ID}`))
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await pending).status).toBe(503)
  })
})

// ─── POST /check ──────────────────────────────────────────────────────────────

describe('POST /check (B5)', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `file_${String(i).padStart(6, '0')}`)

  it.each([
    ['26 ids', JSON.stringify(ids(26))],
    ['id invalide dans la liste', JSON.stringify([ID, '../files'])],
    ['URL dans la liste', JSON.stringify([ID, 'https://evil.example/x'])],
    ['corps non JSON', 'pas du json'],
    ['objet au lieu d’un tableau', JSON.stringify({ ids: [ID] })],
    ['liste vide', '[]'],
    ['corps de plus de 8 Ko', JSON.stringify([ID, 'x'.repeat(9000)])],
  ])('%s → 400, aucun appel Google', async (_label, body) => {
    const s = setup()
    const res = await s.handler(post(body))
    expect(res.status).toBe(400)
    expect(s.fetchImpl).not.toHaveBeenCalled()
  })

  it('25 ids acceptés, dédoublonnés, concurrence bornée à 4', async () => {
    let inFlight = 0
    let max = 0
    const s = setup({
      meta: async (id) => {
        inFlight++
        max = Math.max(max, inFlight)
        await new Promise((r) => setTimeout(r, 2))
        inFlight--
        return jsonRes({ id, mimeType: 'image/png', thumbnailLink: THUMB })
      },
    })
    const list = [...ids(24), ids(1)[0]]
    const res = await s.handler(post(JSON.stringify(list)))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.results).toHaveLength(24)
    expect(s.calls).toHaveLength(24)
    expect(max).toBe(CHECK_CONCURRENCY)
  })

  it('états par fichier, sans thumbnailLink, nom ni propriétaire', async () => {
    const VIDEO = 'video_processing_01'
    const TRASH = 'trashed_file_0001'
    const QUOTA = 'quota_exceeded_01'
    const s = setup({
      meta: (id) => {
        if (id === ID)
          return jsonRes({
            id,
            name: 'secret-name.jpg',
            owners: [{ emailAddress: 'proprio@exemple.test' }],
            mimeType: 'image/jpeg',
            thumbnailLink: THUMB,
            imageMediaMetadata: { width: 800, height: 600 },
          })
        if (id === ID2) return googleError(404, 'notFound')
        if (id === VIDEO) return jsonRes({ id, mimeType: 'video/quicktime' })
        if (id === TRASH) return jsonRes({ id, mimeType: 'image/jpeg', trashed: true })
        return googleError(403, 'userRateLimitExceeded')
      },
    })
    const res = await s.handler(post(JSON.stringify([ID, ID2, VIDEO, TRASH, QUOTA])))
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const text = await res.text()
    expect(JSON.parse(text).results).toEqual([
      {
        id: ID,
        status: 'ok',
        kind: 'image',
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        revision: 'indisponible',
      },
      { id: ID2, status: 'non_partage' },
      {
        id: VIDEO,
        status: 'traitement_en_cours',
        kind: 'video',
        mimeType: 'video/quicktime',
        revision: 'indisponible',
      },
      { id: TRASH, status: 'introuvable' },
      { id: QUOTA, status: 'indisponible' },
    ])
    for (const leak of ['thumbnailLink', 'googleusercontent', 'secret-name', 'owners', 'proprio']) {
      expect(text).not.toContain(leak)
    }
    // Aucun appel autre que files.get (pas de files.list ni de miniature).
    expect(
      s.calls.every((c) => new URL(c.url).pathname.startsWith('/drive/v3/files/') && !c.url.includes('q='))
    ).toBe(true)
  })

  it('délai global : les fichiers restants passent en indisponible', async () => {
    vi.useFakeTimers()
    const hanging = vi.fn(
      (_: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        )
    ) as unknown as typeof fetch
    const handler = createDriveMediaHandler({
      allowedOrigins: [ORIGIN],
      authenticate: async () => CALLER,
      tokens: { getToken: async () => SA_TOKEN, invalidate: () => {} },
      fetchImpl: hanging,
      log: () => {},
    })
    const pending = handler(post(JSON.stringify(ids(20))))
    await vi.advanceTimersByTimeAsync(30_000)
    const body = await (await pending).json()
    expect(body.results).toHaveLength(20)
    expect(body.results.every((r: { status: string }) => r.status === 'indisponible')).toBe(true)
    // 4 en parallèle, 10 s par appel : vagues à 0, 10 et 20 s ; après 25 s, plus aucun appel.
    expect((hanging as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(12)
  })
})

// ─── B7 : journaux ────────────────────────────────────────────────────────────

describe('B7 : journaux sans donnée sensible', () => {
  it('une entrée par requête : requestId, route, statut, durée seulement', async () => {
    const s = setup()
    await s.handler(get(`?file=${ID}`))
    await s.handler(post(JSON.stringify([ID2])))
    expect(s.logs).toHaveLength(2)
    for (const entry of s.logs) {
      expect(Object.keys(entry).sort()).toEqual(['ms', 'requestId', 'route', 'status'])
    }
    const all = JSON.stringify(s.logs)
    for (const leak of [ID, ID2, SA_TOKEN, 'googleusercontent', 'membre']) expect(all).not.toContain(leak)
  })

  it('exception inattendue : 500 générique, seul le nom de l’erreur est journalisé', async () => {
    const logs: DriveMediaLogEntry[] = []
    const handler = createDriveMediaHandler({
      allowedOrigins: [ORIGIN],
      authenticate: async () => {
        throw new TypeError(`error sending request for url (${THUMB}) token=${SA_TOKEN}`)
      },
      tokens: null,
      fetchImpl: vi.fn() as unknown as typeof fetch,
      log: (e) => logs.push(e),
    })
    const res = await handler(get(`?file=${ID}`))
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(text).not.toContain(SA_TOKEN)
    expect(logs[0].error).toBe('TypeError')
    expect(JSON.stringify(logs)).not.toContain(SA_TOKEN)
    expect(JSON.stringify(logs)).not.toContain('googleusercontent')
  })

  it('code source : un seul console.* (le journal structuré), aucun dans le compte de service ni index.ts', () => {
    expect(driveMediaSrc.match(/console\.\w+\(/g)).toEqual(['console.log('])
    expect(driveMediaSrc).toMatch(/console\.log\(JSON\.stringify\(\{ fn: 'drive-media', \.\.\.entry \}\)\)/)
    expect(serviceAccountSrc).not.toMatch(/console\.\w+\(/)
    expect(indexSrc).not.toMatch(/console\.\w+\(/)
  })

  it('jamais de files.list ni de recherche dans le code', () => {
    expect(driveMediaSrc).not.toMatch(/[?&]q=|files\?|corpora|includeItemsFromAllDrives/)
  })
})

// ─── BAR-224 : révision du fichier ────────────────────────────────────────────

describe('BAR-224 : révision lue côté serveur et enregistrée en base', () => {
  const HEAD = '0B1aBcDeFgHiJkLmNoPqRsTuVwXyZ'
  const MD5 = '0123456789ABCDEF0123456789abcdef'

  it('driveRevision : headRevisionId, à défaut md5Checksum, sinon null ; valeurs hors format rejetées', () => {
    expect(driveRevision({ headRevisionId: HEAD, md5Checksum: MD5 })).toBe(`h:${HEAD}`)
    expect(driveRevision({ md5Checksum: MD5 })).toBe(`m:${MD5.toLowerCase()}`)
    // Fichier Google Docs natif ou raccourci : ni l'un ni l'autre.
    expect(driveRevision({ mimeType: 'application/vnd.google-apps.document' })).toBeNull()
    expect(driveRevision({ headRevisionId: 'a b<script>', md5Checksum: 'pas-un-md5' })).toBeNull()
    expect(driveRevision({ headRevisionId: 'x'.repeat(201), md5Checksum: MD5 })).toBe(
      `m:${MD5.toLowerCase()}`
    )
    expect(driveRevision({ headRevisionId: 42 as unknown as string })).toBeNull()
  })

  it('files.get demande headRevisionId et md5Checksum, sans autre champ ajouté', async () => {
    const s = setup()
    await s.handler(post(JSON.stringify([ID])))
    const fields = new URL(s.calls[0].url).searchParams.get('fields')!
    expect(fields).toContain('headRevisionId')
    expect(fields).toContain('md5Checksum')
    for (const extra of ['owners', 'permissions', 'name', 'webContentLink', 'revisions']) {
      expect(fields.split(/[,()]/)).not.toContain(extra)
    }
  })

  it('/check : un seul enregistrement pour les fichiers lus ; ni non partagés, ni corbeille, ni indisponibles', async () => {
    const DOC = 'google_doc_native_01'
    const TRASH = 'trashed_file_0001'
    const VIDEO = 'video_processing_01'
    const s = setup({
      meta: (id) => {
        if (id === ID)
          return jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB, headRevisionId: HEAD })
        if (id === VIDEO) return jsonRes({ id, mimeType: 'video/mp4', md5Checksum: MD5 })
        if (id === DOC)
          return jsonRes({ id, mimeType: 'application/vnd.google-apps.document', thumbnailLink: THUMB })
        if (id === TRASH) return jsonRes({ id, mimeType: 'image/jpeg', trashed: true, headRevisionId: HEAD })
        if (id === ID2) return googleError(403, 'insufficientFilePermissions')
        return googleError(503, 'backendError')
      },
    })
    const res = await s.handler(post(JSON.stringify([ID, VIDEO, DOC, TRASH, ID2, 'panne_google_0001'])))
    const { results } = await res.json()
    expect(
      results.map((r: { id: string; status: string; revision?: string }) => [r.id, r.status, r.revision])
    ).toEqual([
      [ID, 'ok', 'enregistree'],
      [VIDEO, 'traitement_en_cours', 'enregistree'],
      [DOC, 'ok', 'indisponible'],
      [TRASH, 'introuvable', undefined],
      [ID2, 'non_partage', undefined],
      ['panne_google_0001', 'indisponible', undefined],
    ])
    expect(s.recorded).toEqual([
      [
        { id: ID, revision: `h:${HEAD}`, mime_type: 'image/jpeg' },
        { id: VIDEO, revision: `m:${MD5.toLowerCase()}`, mime_type: 'video/mp4' },
        // BAR-466 : le type d'un Google Doc est enregistré, la base refusera le fichier.
        { id: DOC, revision: null, mime_type: 'application/vnd.google-apps.document' },
      ],
    ])
    // La révision n'est jamais renvoyée au client (il n'en a pas besoin et ne la fournit pas).
    expect(JSON.stringify(results)).not.toContain(HEAD)
  })

  it('/check : échec de la base → revision non_enregistree, journalisé sans id ni révision', async () => {
    const s = setup({
      meta: (id) => jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB, headRevisionId: HEAD }),
      record: async () => {
        throw new Error(`rpc failed for ${ID} h:${HEAD}`)
      },
    })
    const res = await s.handler(post(JSON.stringify([ID])))
    expect(res.status).toBe(200)
    expect((await res.json()).results[0]).toMatchObject({ id: ID, status: 'ok', revision: 'non_enregistree' })
    expect(s.logs[0].revisionRecord).toBe('echec')
    const all = JSON.stringify(s.logs)
    expect(all).not.toContain(ID)
    expect(all).not.toContain(HEAD)
  })

  it('/check : dépendance absente → non_enregistree (jamais un succès silencieux)', async () => {
    const s = setup({ record: null })
    const { results } = await (await s.handler(post(JSON.stringify([ID])))).json()
    expect(results[0].revision).toBe('non_enregistree')
    expect(s.logs[0].revisionRecord).toBe('echec')
  })

  it('/check : aucun fichier lu → aucun appel à la base', async () => {
    const s = setup({ meta: () => googleError(404, 'notFound') })
    await s.handler(post(JSON.stringify([ID, ID2])))
    expect(s.recordRevisions).not.toHaveBeenCalled()
    expect(s.logs[0].revisionRecord).toBeUndefined()
  })

  it('miniature : la révision lue est enregistrée ; un échec de la base n’empêche pas l’image', async () => {
    const ok = setup({
      meta: (id) => jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB, headRevisionId: HEAD }),
    })
    expect((await ok.handler(get(`?file=${ID}`))).status).toBe(200)
    expect(ok.recorded).toEqual([[{ id: ID, revision: `h:${HEAD}`, mime_type: 'image/jpeg' }]])

    const ko = setup({
      meta: (id) => jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB, headRevisionId: HEAD }),
      record: async () => {
        throw new Error('db down')
      },
    })
    const res = await ko.handler(get(`?file=${ID}`))
    expect(res.status).toBe(200)
    expect(ko.logs[0]).toMatchObject({ route: 'thumbnail', status: 200, revisionRecord: 'echec' })
  })

  it('miniature : non partagé ou corbeille → rien enregistré', async () => {
    const s = setup({ meta: () => googleError(404, 'notFound') })
    await s.handler(get(`?file=${ID}`))
    const t = setup({ meta: (id) => jsonRes({ id, trashed: true, headRevisionId: HEAD }) })
    await t.handler(get(`?file=${ID}`))
    expect(s.recordRevisions).not.toHaveBeenCalled()
    expect(t.recordRevisions).not.toHaveBeenCalled()
  })

  it('non membre : refusé avant Google et avant la base', async () => {
    const s = setup()
    expect((await s.handler(post(JSON.stringify([ID]), null))).status).toBe(401)
    expect((await s.handler(get(`?file=${ID}`, 'inactif'))).status).toBe(403)
    expect(s.calls).toHaveLength(0)
    expect(s.recordRevisions).not.toHaveBeenCalled()
  })
})

// ─── BAR-466 : type MIME lu côté serveur ──────────────────────────────────────

describe('BAR-466 : type MIME lu côté serveur et enregistré avec la révision', () => {
  it('driveMimeType : minuscules ; absent, trop long ou hors format → null', () => {
    expect(driveMimeType({ mimeType: 'image/JPEG' })).toBe('image/jpeg')
    expect(driveMimeType({ mimeType: 'video/quicktime' })).toBe('video/quicktime')
    expect(driveMimeType({ mimeType: 'application/vnd.google-apps.document' })).toBe(
      'application/vnd.google-apps.document'
    )
    expect(driveMimeType({})).toBeNull()
    expect(driveMimeType({ mimeType: 42 as unknown as string })).toBeNull()
    expect(driveMimeType({ mimeType: 'image' })).toBeNull()
    expect(driveMimeType({ mimeType: 'image/jpeg; charset=x' })).toBeNull()
    expect(driveMimeType({ mimeType: '<script>/x' })).toBeNull()
    expect(driveMimeType({ mimeType: `image/${'a'.repeat(127)}` })).toBe(`image/${'a'.repeat(127)}`)
    expect(driveMimeType({ mimeType: `image/${'a'.repeat(128)}` })).toBeNull()
  })

  it('miniature d’une vidéo : type enregistré même sans révision lisible', async () => {
    const s = setup({
      meta: (id) => jsonRes({ id, mimeType: 'Video/MP4', thumbnailLink: THUMB }),
    })
    await s.handler(get(`?file=${ID}`))
    expect(s.recorded).toEqual([[{ id: ID, revision: null, mime_type: 'video/mp4' }]])
  })

  it('le type n’est jamais déduit de la requête du client', async () => {
    const s = setup({ meta: (id) => jsonRes({ id, thumbnailLink: THUMB }) })
    await s.handler(post(JSON.stringify([ID])))
    expect(s.recorded).toEqual([[{ id: ID, revision: null, mime_type: null }]])
  })
})

// ─── BAR-1172 (G16) : périmètre du groupe ─────────────────────────────────────

describe('BAR-1172 (G16) : un fichier hors des dossiers du groupe = non partagé', () => {
  const ROOT_B = 'dossierRacineGroupeB_0001'
  const SOUS = 'sousDossierPartage_0001'
  const MON_DRIVE = 'monDriveInvisible_0001'

  /** Fichier rangé sous `parents`, dossiers simulés selon `folders` (absent = invisible). */
  function inTree(parents: string[], folders: Record<string, Response | string[]> = {}) {
    return (id: string) => {
      if (id === ID || id === ID2) return jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB, headRevisionId: 'r1', parents })
      const f = folders[id]
      if (f instanceof Response) return f
      return f ? jsonRes({ id, parents: f }) : googleError(404, 'notFound')
    }
  }
  const ownersAB = async (ids: string[]) =>
    new Map(ids.filter((id) => id === ROOT || id === ROOT_B).map((id) => [id, id === ROOT]))

  it('sous-dossier de la racine du groupe → servi', async () => {
    const s = setup({ meta: inTree([SOUS], { [SOUS]: [ROOT] }), roots: ownersAB })
    expect((await s.handler(get(`?file=${ID}`))).status).toBe(200)
    expect(s.rootOwners).toHaveBeenCalledWith([SOUS, ROOT])
  })

  it.each([
    ['sous la racine d’un autre groupe', [SOUS], { [SOUS]: [ROOT_B] }],
    ['partagé un à un (parent invisible)', [MON_DRIVE], {}],
    ['sans parent lisible', ['../x'], {}],
    ['sous les deux racines (échec fermé)', [ROOT, ROOT_B], {}],
  ])('%s → miniature : même réponse que non partagé, rien lu ni enregistré', async (_l, parents, folders) => {
    const s = setup({ meta: inTree(parents as string[], folders as Record<string, string[]>), roots: ownersAB })
    const res = await s.handler(get(`?file=${ID}`))
    const ref = await setup({ meta: () => googleError(404, 'notFound') }).handler(get(`?file=${ID}`))
    expect(res.status).toBe(ref.status)
    expect(await res.json()).toEqual(await ref.json())
    expect(s.calls.some((c) => !c.url.startsWith(DRIVE_FILES_ENDPOINT))).toBe(false)
    expect(s.recordRevisions).not.toHaveBeenCalled()
  })

  it('hors périmètre → /check : non_partage, sans révision ni enregistrement ; le reste est servi', async () => {
    const s = setup({
      meta: (id) =>
        id === ID
          ? jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB, headRevisionId: 'r1', parents: [ROOT_B] })
          : jsonRes({ id, mimeType: 'image/jpeg', thumbnailLink: THUMB, headRevisionId: 'r2' }),
      roots: ownersAB,
    })
    const { results } = await (await s.handler(post(JSON.stringify([ID, ID2])))).json()
    expect(results).toEqual([
      { id: ID, status: 'non_partage' },
      expect.objectContaining({ id: ID2, status: 'ok', revision: 'enregistree' }),
    ])
    expect(s.recorded).toEqual([[expect.objectContaining({ id: ID2 })]])
    // Un seul appel à la base pour le périmètre de tous les fichiers.
    expect(s.rootOwners).toHaveBeenCalledTimes(1)
  })

  it('dossier hors périmètre en corbeille : non partagé (pas « introuvable »)', async () => {
    const s = setup({ meta: (id) => jsonRes({ id, trashed: true, parents: [ROOT_B] }), roots: ownersAB })
    const res = await s.handler(get(`?file=${ID}`))
    expect(await res.json()).toEqual({ error: 'not_shared' })
  })

  it('base en panne pour le périmètre → indisponible, jamais servi', async () => {
    const roots = async () => {
      throw new Error('db down')
    }
    const s = setup({ roots })
    expect((await s.handler(get(`?file=${ID}`))).status).toBe(503)
    const { results } = await (await s.handler(post(JSON.stringify([ID])))).json()
    expect(results).toEqual([{ id: ID, status: 'indisponible' }])
    expect(s.recordRevisions).not.toHaveBeenCalled()
  })

  it('Google en panne sur un dossier parent → indisponible', async () => {
    const s = setup({ meta: inTree([SOUS], { [SOUS]: googleError(500, 'backendError') }) })
    expect((await s.handler(get(`?file=${ID}`))).status).toBe(503)
  })

  it('chaîne trop profonde → hors périmètre, nombre de lectures borné', async () => {
    const chain = Array.from({ length: 20 }, (_, i) => `profond_${String(i).padStart(6, '0')}`)
    const folders = Object.fromEntries(chain.map((id, i) => [id, i + 1 < chain.length ? [chain[i + 1]] : [ROOT]]))
    const s = setup({ meta: inTree([chain[0]], folders) })
    expect((await s.handler(get(`?file=${ID}`))).status).toBe(404)
    // 1 lecture du fichier + 12 dossiers au plus.
    expect(s.calls).toHaveLength(13)
  })

  it('dossiers parents en cache entre deux requêtes', async () => {
    const s = setup({ meta: inTree([SOUS], { [SOUS]: [ROOT] }) })
    await s.handler(get(`?file=${ID}`))
    const first = s.calls.length
    await s.handler(get(`?file=${ID}`))
    // Deuxième requête : fichier relu (+ miniature), dossiers non relus.
    expect(s.calls.length - first).toBe(2)
    expect(s.folderCalls).toHaveLength(1)
  })

  it('lecture d’un dossier : champs minimaux seulement', async () => {
    const s = setup({ meta: inTree([SOUS], { [SOUS]: [ROOT] }) })
    await s.handler(get(`?file=${ID}`))
    const folderUrl = s.calls.find((c) => c.url.includes(SOUS))?.url ?? ''
    expect(new URL(folderUrl).searchParams.get('fields')).toBe('id,parents,driveId')
  })
})

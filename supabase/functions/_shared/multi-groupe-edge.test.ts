// @vitest-environment node
// BAR-1172 (critère 4, G12 à G17) : pour chaque fonction edge, un appelant du
// groupe A n'obtient ni ne modifie rien du groupe B (et inversement).
//
// On exécute le vrai index.ts de chaque fonction (Deno.serve et Deno.env
// simulés), sur une base simulée à deux groupes qui applique les contraintes
// de la base (test-support/fakeSupabase.ts) : band_id obligatoire, clés
// composites, unicités. Google (Gmail, Drive), Web Push et Slack sont simulés.
import { generateKeyPairSync } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { installFakeSupabase, type FakeDb, type Row } from './test-support/fakeSupabase'
import {
  ADMIN_A,
  ADMIN_B,
  BAND_A,
  BAND_B,
  CONCERT_A,
  CONCERT_B,
  ENDPOINT_A,
  ENDPOINT_B,
  MEMBRE_A,
  MEMBRE_B,
  USERS,
  deuxGroupesDb,
  rowsOf,
} from './test-support/deuxGroupes'

const web = vi.hoisted(() => ({ sent: [] as string[] }))

vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}))
vi.mock('https://esm.sh/@supabase/supabase-js@2.47.0', () => import('./test-support/fakeSupabase'))
vi.mock('npm:web-push@3.6.7', () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }) => {
      web.sent.push(sub.endpoint)
    },
  },
}))

const ORIGIN = 'https://band-manager.org'
const REDIRECT = `${ORIGIN}/settings/gmail-callback`
const SLACK_URL = 'https://hooks.slack.test/services/bar1172'
const CRON = 'cron-secret-de-test-bar1172'

const { privateKey: SA_PRIVATE_KEY } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
})

const ENV: Record<string, string> = {
  SUPABASE_URL: 'http://supabase.test',
  SUPABASE_ANON_KEY: 'anon-key-test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-test',
  GMAIL_CLIENT_ID: 'gmail-client-id-test',
  GMAIL_CLIENT_SECRET: 'gmail-client-secret-test',
  OAUTH_STATE_SECRET: 'oauth-state-secret-test-0123456789',
  WEB_PUSH_PUBLIC_KEY: 'vapid-public-test',
  WEB_PUSH_PRIVATE_KEY: 'vapid-private-test',
  CRON_SECRET: CRON,
  SLACK_WEBHOOK_URL: SLACK_URL,
  GOOGLE_DRIVE_SA_KEY: JSON.stringify({ client_email: 'drive-media@projet.test', private_key: SA_PRIVATE_KEY }),
}

const FUNCTIONS = {
  'gmail-auth': () => import('../gmail-auth/index.ts'),
  'gmail-sync': () => import('../gmail-sync/index.ts'),
  'gmail-thread': () => import('../gmail-thread/index.ts'),
  'push-notifications': () => import('../push-notifications/index.ts'),
  'concert-preparation-members': () => import('../concert-preparation-members/index.ts'),
  'concert-notifications': () => import('../concert-notifications/index.ts'),
  'concert-preparation-reminders': () => import('../concert-preparation-reminders/index.ts'),
  'drive-media': () => import('../drive-media/index.ts'),
}
type FunctionName = keyof typeof FUNCTIONS
type Handler = (req: Request) => Promise<Response>

// ─── Google simulé ────────────────────────────────────────────────────────────

/** Boîtes Gmail : jeton du groupe → fils. Un fil « commun » a le même id dans les deux. */
const THREAD_A = 'a1a1a1a1a1a1a1a1'
const THREAD_B = 'b2b2b2b2b2b2b2b2'
const THREAD_COMMUN = 'c3c3c3c3c3c3c3c3'
const MAILBOXES: Record<string, string[]> = {
  'jeton-gmail-a': [THREAD_A, THREAD_COMMUN],
  'jeton-gmail-b': [THREAD_B, THREAD_COMMUN],
}

const ROOT_A = 'racineDriveGroupeA_01'
const ROOT_B = 'racineDriveGroupeB_01'
const FILE_A = 'fichierDriveGroupeA_01'
const FILE_B = 'fichierDriveGroupeB_01'
const FILE_SEUL = 'fichierPartageSeul_01'
const DRIVE_TREE: Record<string, string[]> = {
  [FILE_A]: [ROOT_A],
  [FILE_B]: [ROOT_B],
  [FILE_SEUL]: ['monDriveInvisible_01'],
  [ROOT_A]: [],
  [ROOT_B]: [],
}

type Sent = { url: string; auth: string | null; body: string | null }
let sent: Sent[] = []

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  const auth = new Headers(init?.headers).get('Authorization')
  sent.push({ url, auth, body: typeof init?.body === 'string' ? init.body : init?.body ? String(init.body) : null })
  const u = new URL(url)

  if (url === 'https://oauth2.googleapis.com/token') {
    const body = new URLSearchParams(String(init?.body ?? ''))
    if (body.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
      return jsonRes({ access_token: 'jeton-compte-de-service', expires_in: 3600 })
    }
    return jsonRes({ access_token: 'jeton-gmail-nouveau', refresh_token: 'refresh-nouveau', expires_in: 3600 })
  }

  if (u.hostname === 'gmail.googleapis.com') {
    const mailbox = MAILBOXES[(auth ?? '').replace(/^Bearer /, '')]
    if (!mailbox) return jsonRes({ error: { code: 401 } }, 401)
    const m = u.pathname.match(/\/users\/me\/threads(?:\/([^/]+))?$/)
    if (m && !m[1]) return jsonRes({ threads: mailbox.map((id) => ({ id })) })
    if (m && m[1]) {
      const id = decodeURIComponent(m[1])
      if (!mailbox.includes(id)) return jsonRes({ error: { code: 404, message: 'Requested entity was not found.' } }, 404)
      const owner = (auth ?? '').endsWith('-a') ? 'A' : 'B'
      return jsonRes({
        id,
        snippet: `aperçu ${owner}`,
        messages: [
          {
            id: `${id}m1`,
            internalDate: '1766500000000',
            payload: { mimeType: 'text/plain', headers: [{ name: 'Subject', value: `Sujet ${owner}` }, { name: 'From', value: `contact-${owner}@salle.test` }], body: { data: btoa(`corps ${owner}`) } },
          },
        ],
      })
    }
    return jsonRes({ error: { code: 404 } }, 404)
  }

  if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
    const id = decodeURIComponent(u.pathname.split('/').pop() ?? '')
    const parents = DRIVE_TREE[id]
    if (!parents) return jsonRes({ error: { code: 404, errors: [{ reason: 'notFound' }] } }, 404)
    return jsonRes({
      id,
      parents,
      mimeType: id.startsWith('fichier') ? 'image/jpeg' : 'application/vnd.google-apps.folder',
      thumbnailLink: 'https://lh3.googleusercontent.com/drive-storage/miniature=s220',
      headRevisionId: `rev-${id}`,
    })
  }

  if (u.hostname === 'lh3.googleusercontent.com') {
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]), { status: 200, headers: { 'Content-Type': 'image/jpeg' } })
  }

  if (url === SLACK_URL) return new Response('ok')
  return new Response('unexpected', { status: 599 })
})

// ─── Base simulée : fonctions SQL utilisées par drive-media ──────────────────

function db(): FakeDb {
  const d = deuxGroupesDb({
    rpc: {
      // Même contrat que public.drive_media_root_owners (migration 20261230180000).
      drive_media_root_owners: (args, self) => {
        const ids = (args.p_folder_ids as string[]) ?? []
        const roots = self.rows('band_drive_roots').filter((r) => ids.includes(r.folder_id as string))
        const owners = new Map<string, boolean>()
        for (const r of roots) {
          const own = r.band_id === args.p_band_id
          owners.set(r.folder_id as string, (owners.get(r.folder_id as string) ?? true) && own)
        }
        return { data: [...owners].map(([folder_id, own]) => ({ folder_id, own })), error: null }
      },
      drive_media_record_revisions: (args, self) => {
        for (const item of (args.p_items as Row[]) ?? []) {
          self.rows('drive_file_revisions').push({
            band_id: args.p_band_id,
            drive_file_id: item.id,
            revision: item.revision,
            mime_type: item.mime_type,
          })
        }
        return { data: ((args.p_items as Row[]) ?? []).length, error: null }
      },
    },
  })
  d.rows('band_drive_roots').push(
    { band_id: BAND_A, folder_id: ROOT_A, label: 'Recette A' },
    { band_id: BAND_B, folder_id: ROOT_B, label: 'Recette B' }
  )
  return d
}

let base: FakeDb

async function load(name: FunctionName): Promise<Handler> {
  vi.resetModules()
  let handler: Handler | null = null
  ;(globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (k: string) => ENV[k] },
    serve: (h: Handler) => {
      handler = h
    },
  }
  await FUNCTIONS[name]()
  if (!handler) throw new Error(`${name} n'a pas appelé Deno.serve`)
  return handler
}

function call(handler: Handler, token: string, body?: unknown, init: { method?: string; path?: string } = {}) {
  const headers: Record<string, string> = { Origin: ORIGIN, Authorization: `Bearer ${token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return handler(
    new Request(`http://edge.test${init.path ?? '/'}`, {
      method: init.method ?? 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  )
}

/** Lignes du groupe B dans les tables qu'une fonction peut écrire. */
function snapshotB(d: FakeDb): string {
  const tables = [
    'integration_tokens',
    'gmail_threads',
    'push_subscriptions',
    'concert_preparation',
    'concert_preparation_member_statuses',
    'drive_file_revisions',
    'concerts',
    'app_users',
  ]
  return JSON.stringify(tables.map((t) => rowsOf(d, t, BAND_B)))
}

beforeEach(() => {
  base = db()
  installFakeSupabase(base, USERS)
  sent = []
  web.sent = []
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (globalThis as { Deno?: unknown }).Deno
})

/** Contrôle commun : chaque requête de la fonction porte le groupe attendu. */
function expectOnlyBand(d: FakeDb, band: string) {
  for (const q of d.log) {
    if (q.table === 'app_users' && q.filters.some((f) => f.col === 'email') && !q.filters.some((f) => f.col === 'band_id')) {
      continue // requireMember : la fiche de l'appelant (seule lecture hors groupe, G13).
    }
    if (q.table === 'bands') continue // liste des groupes d'une tâche planifiée.
    const payloadBands = (Array.isArray(q.payload) ? q.payload : [q.payload])
      .filter((p): p is Row => Boolean(p) && typeof p === 'object')
      .map((p) => p.band_id)
      .filter((b) => b !== undefined)
    const filterBand = q.filters.find((f) => f.col === 'band_id')?.value
    expect({ table: q.table, op: q.op, band: filterBand ?? payloadBands[0] }).toEqual({ table: q.table, op: q.op, band })
    for (const b of payloadBands) expect(b).toBe(band)
  }
  for (const r of d.rpcCalls) expect(r.args.p_band_id).toBe(band)
}

// ─── gmail-auth (G14, G15) ────────────────────────────────────────────────────

describe('gmail-auth', () => {
  it('checkStatus : chaque groupe voit son jeton seulement', async () => {
    base.tables.integration_tokens = base.rows('integration_tokens').filter((r) => r.band_id === BAND_A)
    const h = await load('gmail-auth')
    expect(await (await call(h, 'tok-membre-a', { action: 'checkStatus' })).json()).toMatchObject({ connected: true })
    expect(await (await call(h, 'tok-membre-b', { action: 'checkStatus' })).json()).toMatchObject({ connected: false })
  })

  it('listThreads / getThread : jeton Gmail du groupe de l’appelant seulement', async () => {
    const h = await load('gmail-auth')
    const a = await (await call(h, 'tok-membre-a', { action: 'listThreads' })).json()
    expect(a.threads.map((t: { id: string }) => t.id)).toEqual([THREAD_A, THREAD_COMMUN])
    const b = await (await call(h, 'tok-membre-b', { action: 'listThreads' })).json()
    expect(b.threads.map((t: { id: string }) => t.id)).toEqual([THREAD_B, THREAD_COMMUN])
    const gmailAuths = sent.filter((s) => s.url.includes('gmail.googleapis.com')).map((s) => s.auth)
    expect(gmailAuths).toEqual(['Bearer jeton-gmail-a', 'Bearer jeton-gmail-b'])
  })

  it('getThread d’un fil de l’autre groupe : même réponse qu’un fil inexistant', async () => {
    const h = await load('gmail-auth')
    const autre = await call(h, 'tok-membre-a', { action: 'getThread', threadId: THREAD_B })
    const inconnu = await call(h, 'tok-membre-a', { action: 'getThread', threadId: 'ffffffffffffffff' })
    expect(autre.status).toBe(404)
    expect(inconnu.status).toBe(autre.status)
    const strip = ({ requestId: _r, ...rest }: Record<string, unknown>) => rest
    expect(strip(await autre.json())).toEqual(strip(await inconnu.json()))
  })

  it('getThread / getAttachment : jamais le jeton d’un autre groupe', async () => {
    const h = await load('gmail-auth')
    await call(h, 'tok-membre-b', { action: 'getThread', threadId: THREAD_COMMUN })
    await call(h, 'tok-membre-b', { action: 'getAttachment', messageId: 'm1', attachmentId: 'att1' })
    expect(sent.filter((s) => s.url.includes('gmail.googleapis.com')).every((s) => s.auth === 'Bearer jeton-gmail-b')).toBe(true)
  })

  it('exchange : state émis pour le groupe A refusé pour un admin du groupe B ; jetons inchangés', async () => {
    const h = await load('gmail-auth')
    const { state } = await (await call(h, 'tok-admin-a', { action: 'auth_url', redirect_uri: REDIRECT })).json()
    const before = base.snapshot()
    const res = await call(h, 'tok-admin-b', { action: 'exchange', code: 'code-google', state, redirect_uri: REDIRECT })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Invalid OAuth state')
    expect(base.snapshot()).toBe(before)
    expect(sent.some((s) => s.url === 'https://oauth2.googleapis.com/token')).toBe(false)
  })

  it('exchange : jeton rangé sous le groupe de l’admin, celui de l’autre groupe intact', async () => {
    const h = await load('gmail-auth')
    const { state } = await (await call(h, 'tok-admin-b', { action: 'auth_url', redirect_uri: REDIRECT })).json()
    const tokenA = JSON.stringify(rowsOf(base, 'integration_tokens', BAND_A))
    const res = await call(h, 'tok-admin-b', { action: 'exchange', code: 'code-google', state, redirect_uri: REDIRECT })
    expect(res.status).toBe(200)
    expect(rowsOf(base, 'integration_tokens', BAND_B)).toEqual([
      expect.objectContaining({ service: 'gmail', access_token: 'jeton-gmail-nouveau', refresh_token: 'refresh-nouveau' }),
    ])
    expect(JSON.stringify(rowsOf(base, 'integration_tokens', BAND_A))).toBe(tokenA)
  })

  it('exchange : réservé aux admins (membre → 403, rien écrit)', async () => {
    const h = await load('gmail-auth')
    const before = base.snapshot()
    const res = await call(h, 'tok-membre-a', { action: 'exchange', code: 'c', state: 'x', redirect_uri: REDIRECT })
    expect(res.status).toBe(403)
    expect(base.snapshot()).toBe(before)
  })

  it('une fiche active sans groupe lisible → 403 avant toute lecture', async () => {
    const fiche = base.rows('app_users').find((u) => u.email === MEMBRE_A) as Row
    fiche.band_id = null
    const h = await load('gmail-auth')
    const res = await call(h, 'tok-membre-a', { action: 'listThreads' })
    expect(res.status).toBe(403)
    expect(sent).toEqual([])
  })
})

// ─── gmail-sync, gmail-thread (G14) ───────────────────────────────────────────

describe('gmail-sync', () => {
  it('chaque groupe synchronise sa boîte dans ses lignes ; un fil de même id ne mélange rien', async () => {
    base.rows('gmail_threads').push({
      id: 'ligne-b-commun',
      band_id: BAND_B,
      thread_id: THREAD_COMMUN,
      contact_email: 'contact-b@salle.test',
      is_processed: true,
    })
    const h = await load('gmail-sync')
    const res = await call(h, 'tok-membre-a', {})
    expect(res.status).toBe(200)
    expectOnlyBand(base, BAND_A)

    expect(rowsOf(base, 'gmail_threads', BAND_A).map((r) => r.thread_id).sort()).toEqual([THREAD_A, THREAD_COMMUN].sort())
    // La ligne du groupe B (même thread_id) n'a pas été réécrite.
    expect(rowsOf(base, 'gmail_threads', BAND_B)).toEqual([
      expect.objectContaining({ thread_id: THREAD_COMMUN, contact_email: 'contact-b@salle.test', is_processed: true }),
    ])
    expect(rowsOf(base, 'gmail_threads', BAND_A).find((r) => r.thread_id === THREAD_COMMUN)).toMatchObject({
      contact_email: null,
      is_processed: false,
      subject: 'Sujet A',
    })
  })

  it('groupe sans jeton Gmail : 409, jamais le jeton d’un autre groupe', async () => {
    base.tables.integration_tokens = base.rows('integration_tokens').filter((r) => r.band_id === BAND_A)
    const h = await load('gmail-sync')
    const res = await call(h, 'tok-membre-b', {})
    expect(res.status).toBe(409)
    expect(sent.filter((s) => s.url.includes('gmail.googleapis.com'))).toEqual([])
  })
})

describe('gmail-thread', () => {
  it('fil de l’autre groupe : même réponse qu’un fil inexistant ; jeton du groupe seulement', async () => {
    const h = await load('gmail-thread')
    const ok = await call(h, 'tok-membre-a', { threadId: THREAD_A })
    expect(ok.status).toBe(200)
    expect((await ok.json()).messages[0]).toMatchObject({ subject: 'Sujet A' })
    const autre = await call(h, 'tok-membre-a', { threadId: THREAD_B })
    const inconnu = await call(h, 'tok-membre-a', { threadId: 'ffffffffffffffff' })
    expect(autre.status).toBe(inconnu.status)
    const strip = ({ requestId: _r, ...rest }: Record<string, unknown>) => rest
    expect(strip(await autre.json())).toEqual(strip(await inconnu.json()))
    expect(sent.every((s) => s.auth === 'Bearer jeton-gmail-a')).toBe(true)
  })

  it('le même id de fil lu par B passe par la boîte de B', async () => {
    const h = await load('gmail-thread')
    const res = await call(h, 'tok-membre-b', { threadId: THREAD_COMMUN })
    expect((await res.json()).messages[0]).toMatchObject({ subject: 'Sujet B' })
  })
})

// ─── push-notifications (G13) ─────────────────────────────────────────────────

describe('push-notifications', () => {
  const subscription = (endpoint: string) => ({
    endpoint,
    expirationTime: null,
    keys: { p256dh: `B${'Pq3_-x'.repeat(14)}Ab`, auth: 'kL9_-mN2pQ4rS6tU8vW0xY' },
  })

  it('status : seuls les abonnements du groupe de l’appelant', async () => {
    const h = await load('push-notifications')
    const res = await call(h, 'tok-membre-a', { action: 'status', endpoint: ENDPOINT_B })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(JSON.stringify(body)).not.toContain('membre-b')
    expectOnlyBand(base, BAND_A)
  })

  it('subscribe avec l’endpoint d’un membre de B : ligne créée dans A, celle de B intacte', async () => {
    const h = await load('push-notifications')
    const before = snapshotB(base)
    const res = await call(h, 'tok-membre-a', { action: 'subscribe', subscription: subscription(ENDPOINT_B) })
    expect(res.status).toBe(200)
    expect(snapshotB(base)).toBe(before)
    expect(rowsOf(base, 'push_subscriptions', BAND_A).map((r) => r.endpoint).sort()).toEqual([ENDPOINT_A, ENDPOINT_B].sort())
    expectOnlyBand(base, BAND_A)
  })

  it('unsubscribe d’un endpoint de B : rien supprimé chez B', async () => {
    const h = await load('push-notifications')
    const before = snapshotB(base)
    await call(h, 'tok-membre-a', { action: 'unsubscribe', endpoint: ENDPOINT_B })
    await call(h, 'tok-membre-a', { action: 'unsubscribe' })
    expect(snapshotB(base)).toBe(before)
    expect(rowsOf(base, 'push_subscriptions', BAND_A)).toEqual([])
  })
})

// ─── concert-preparation-members (G13) ────────────────────────────────────────

describe('concert-preparation-members', () => {
  const inexistant = '00000000-0000-4000-8000-0000000000ff'

  it('concert de l’autre groupe : même réponse qu’un concert inexistant, rien lu ni écrit', async () => {
    const h = await load('concert-preparation-members')
    const before = snapshotB(base)
    for (const action of [{ action: 'list' }, { action: 'set-completed', isCompleted: true }]) {
      const autre = await call(h, 'tok-membre-a', { ...action, concertId: CONCERT_B })
      const absent = await call(h, 'tok-membre-a', { ...action, concertId: inexistant })
      expect(autre.status).toBe(404)
      expect([absent.status, await absent.json()]).toEqual([autre.status, await autre.json()])
    }
    expect(snapshotB(base)).toBe(before)
    expectOnlyBand(base, BAND_A)
  })

  it('list : membres du groupe seulement ; set-completed : ligne du groupe', async () => {
    const h = await load('concert-preparation-members')
    const list = await (await call(h, 'tok-membre-b', { action: 'list', concertId: CONCERT_B })).json()
    expect(JSON.stringify(list)).not.toMatch(/groupe-a/)
    expect(JSON.stringify(list)).toContain(MEMBRE_B)
    const res = await call(h, 'tok-membre-b', { action: 'set-completed', concertId: CONCERT_B, isCompleted: true })
    expect(res.status).toBe(200)
    expect(rowsOf(base, 'concert_preparation_member_statuses', BAND_B)).toEqual([
      expect.objectContaining({ concert_id: CONCERT_B, member_email: MEMBRE_B }),
    ])
    expect(rowsOf(base, 'concert_preparation_member_statuses', BAND_A)).toEqual([])
    expectOnlyBand(base, BAND_B)
  })
})

// ─── concert-notifications (G17) ──────────────────────────────────────────────

describe('concert-notifications', () => {
  it('concert de l’autre groupe → 404 « Concert not found », aucun envoi', async () => {
    const h = await load('concert-notifications')
    const res = await call(h, 'tok-admin-a', { action: 'concert-created', concertId: CONCERT_B })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Concert not found' })
    expect(web.sent).toEqual([])
  })

  it('concert du groupe : seuls les membres actifs du groupe reçoivent la notification', async () => {
    const h = await load('concert-notifications')
    const res = await call(h, 'tok-admin-a', { action: 'concert-created', concertId: CONCERT_A })
    expect(res.status).toBe(200)
    expect(web.sent).toEqual([ENDPOINT_A])
    expectOnlyBand(base, BAND_A)
  })
})

// ─── concert-preparation-reminders (G17) ──────────────────────────────────────

describe('concert-preparation-reminders', () => {
  function cron(handler: Handler, secret: string | null = CRON) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (secret) headers['x-cron-secret'] = secret
    return handler(new Request('http://edge.test/', { method: 'POST', headers, body: '{}' }))
  }

  beforeEach(() => {
    // Concerts des deux groupes le 31/12 : le 17/12 est leur J-14.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-17T08:00:00Z'))
  })

  it('groupe par groupe : chacun ses membres ; Slack pour Barely Blue seulement', async () => {
    const h = await load('concert-preparation-reminders')
    const res = await cron(h)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, bands: 2, failedBands: 0, concerts: 2, notifiedMembers: 2, devices: 2 })
    expect(web.sent.sort()).toEqual([ENDPOINT_A, ENDPOINT_B].sort())
    expect(rowsOf(base, 'concert_preparation_member_statuses', BAND_A)).toEqual([
      expect.objectContaining({ concert_id: CONCERT_A, member_email: MEMBRE_A }),
    ])
    expect(rowsOf(base, 'concert_preparation_member_statuses', BAND_B)).toEqual([
      expect.objectContaining({ concert_id: CONCERT_B, member_email: MEMBRE_B }),
    ])
    const slack = sent.filter((s) => s.url === SLACK_URL)
    expect(slack).toHaveLength(1)
    // Le message Slack de Barely Blue ne parle que de son concert (1 membre).
    expect(slack[0].body).toContain('1 membre(s)')
  })

  it('sans secret partagé → 401, rien lu', async () => {
    const h = await load('concert-preparation-reminders')
    expect((await cron(h, null)).status).toBe(401)
    expect((await cron(h, 'mauvais-secret')).status).toBe(401)
    expect(base.log).toEqual([])
  })

  it('panne dans un groupe : les autres groupes sont traités, réponse 500', async () => {
    let concertsReads = 0
    base.failOn = (table, op) => {
      if (table !== 'concerts' || op !== 'select') return null
      concertsReads += 1
      // Groupes traités par slug : barely-blue puis demo.
      return concertsReads === 2 ? { code: '57014', message: 'timeout' } : null
    }
    const h = await load('concert-preparation-reminders')
    const res = await cron(h)
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ ok: false, bands: 2, failedBands: 1, notifiedMembers: 1 })
    expect(web.sent).toEqual([ENDPOINT_A])
  })
})

// ─── drive-media (G16) ────────────────────────────────────────────────────────

describe('drive-media', () => {
  const thumb = (h: Handler, token: string, file: string) =>
    h(
      new Request(`http://edge.test/drive-media?file=${file}&size=s220`, {
        headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` },
      })
    )

  it('miniature : fichier du groupe servi ; fichier de l’autre groupe = non partagé', async () => {
    const h = await load('drive-media')
    expect((await thumb(h, 'tok-membre-a', FILE_A)).status).toBe(200)
    const autre = await thumb(h, 'tok-membre-a', FILE_B)
    const seul = await thumb(h, 'tok-membre-a', FILE_SEUL)
    const absent = await thumb(h, 'tok-membre-a', 'fichierInexistant_01')
    expect(autre.status).toBe(404)
    const body = await autre.json()
    expect(await seul.json()).toEqual(body)
    expect(await absent.json()).toEqual(body)
    expect((await thumb(h, 'tok-membre-b', FILE_A)).status).toBe(404)
    expect((await thumb(h, 'tok-membre-b', FILE_B)).status).toBe(200)
  })

  it('/check : périmètre et révisions du groupe de l’appelant seulement', async () => {
    const h = await load('drive-media')
    const res = await h(
      new Request('http://edge.test/drive-media/check', {
        method: 'POST',
        headers: { Origin: ORIGIN, Authorization: 'Bearer tok-membre-a', 'Content-Type': 'application/json' },
        body: JSON.stringify([FILE_A, FILE_B, FILE_SEUL]),
      })
    )
    const { results } = await res.json()
    expect(results.map((r: { id: string; status: string }) => [r.id, r.status])).toEqual([
      [FILE_A, 'ok'],
      [FILE_B, 'non_partage'],
      [FILE_SEUL, 'non_partage'],
    ])
    expect(rowsOf(base, 'drive_file_revisions', BAND_A).map((r) => r.drive_file_id)).toEqual([FILE_A])
    expect(rowsOf(base, 'drive_file_revisions', BAND_B)).toEqual([])
    expectOnlyBand(base, BAND_A)
  })

  it('groupe sans dossier racine enregistré : rien n’est servi', async () => {
    base.tables.band_drive_roots = base.rows('band_drive_roots').filter((r) => r.band_id === BAND_A)
    const h = await load('drive-media')
    expect((await thumb(h, 'tok-membre-b', FILE_B)).status).toBe(404)
  })
})

describe('contrôle croisé', () => {
  it('chaque fonction exige un membre : la fiche d’un autre groupe ne change rien au refus', async () => {
    for (const name of ['gmail-auth', 'gmail-sync', 'gmail-thread', 'push-notifications', 'concert-preparation-members', 'concert-notifications'] as const) {
      const h = await load(name)
      const res = await call(h, 'tok-sans-fiche', { action: 'status' })
      expect([name, res.status]).toEqual([name, 403])
    }
    expect(base.log.every((q) => q.table === 'app_users')).toBe(true)
    expect(ADMIN_A).not.toBe(ADMIN_B)
  })
})

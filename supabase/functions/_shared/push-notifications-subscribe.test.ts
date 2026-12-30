// @vitest-environment node
// BAR-858 : gardes d'entrée et messages d'erreur fixes (BAR-21) de push-notifications.
// - corps qui n'est pas un objet JSON → 400, sans lecture ni écriture ;
// - subscribe : endpoint d'un service push de navigateur uniquement (https, hôte
//   autorisé), clés de la bonne longueur, champs de type chaîne ; sinon 400 ;
// - subscribe / unsubscribe : une erreur Postgres (qui cite l'endpoint et l'e-mail)
//   donne un 500 au message fixe, sans fuite dans la réponse ni dans console.*.
// On exécute le vrai push-notifications/index.ts : Deno.serve et Deno.env sont
// simulés et le client Supabase est remplacé par un faux client en mémoire.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Op = 'select' | 'upsert' | 'delete'

// BAR-1172 : chaque ligne porte son groupe (un seul groupe ici).
const BAND = 'b1ae0b1e-0000-4000-8000-000000000001'
const ALICE = 'alice@groupe.test'
const BOB = 'bob@groupe.test'
const FCM = 'https://fcm.googleapis.com/fcm/send/alice-telephone:APA91bH-abc_DEF'
const FIREFOX = 'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABnAbC-dEf_123'
const BOB_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/bob-ordinateur'
const P256DH = `B${'Pq3_-x'.repeat(14)}Ab`
const AUTH = 'kL9_-mN2pQ4rS6tU8vW0xY'

const state = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  users: {} as Record<string, { id: string; email: string; email_confirmed_at: string | null }>,
  queries: [] as { table: string; op: string; filters: [string, unknown][]; payload: Record<string, unknown> | null }[],
  failOn: null as null | 'select' | 'upsert' | 'delete',
}))

vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}))

vi.mock('https://esm.sh/@supabase/supabase-js@2.47.0', () => {
  class Query {
    private filters: [string, unknown][] = []
    private op: Op = 'select'
    private payload: Row | null = null
    private conflict: string[] = []
    private headCount = false
    constructor(private table: string) {}
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      this.headCount = Boolean(opts?.head)
      return this
    }
    eq(col: string, value: unknown) {
      this.filters.push([col, value])
      return this
    }
    upsert(payload: Row, opts?: { onConflict?: string }) {
      this.op = 'upsert'
      this.payload = payload
      this.conflict = (opts?.onConflict ?? '').split(',').filter(Boolean)
      return this
    }
    delete() {
      this.op = 'delete'
      return this
    }
    private exec() {
      state.queries.push({ table: this.table, op: this.op, filters: [...this.filters], payload: this.payload })
      const rows = (state.db[this.table] ??= [])
      if (this.table === 'push_subscriptions' && state.failOn === this.op) {
        // Erreur Postgres qui cite les valeurs (comme une violation de contrainte) :
        // elle ne doit sortir ni dans la réponse ni dans les journaux.
        const values = [...this.filters.map(([, v]) => v), ...Object.values(this.payload ?? {})].join(', ')
        return {
          data: null,
          count: null,
          error: { message: `boom: Key (app_user_email, endpoint)=(${values})`, code: '23505', details: values },
        }
      }
      const matches = (r: Row) => this.filters.every(([c, v]) => r[c] === v)
      if (this.op === 'select') {
        const data = rows.filter(matches)
        return { data: this.headCount ? null : data, count: data.length, error: null }
      }
      if (this.op === 'upsert' && this.payload) {
        const existing = rows.find((r) => this.conflict.every((c) => r[c] === this.payload![c]))
        if (existing) Object.assign(existing, this.payload)
        else rows.push({ id: `sub-${rows.length + 1}`, ...this.payload })
      } else if (this.op === 'delete') {
        state.db[this.table] = rows.filter((r) => !matches(r))
      }
      return { data: null, error: null }
    }
    async maybeSingle() {
      const res = this.exec()
      return { data: Array.isArray(res.data) ? (res.data[0] ?? null) : null, error: null }
    }
    then<T>(resolve: (v: ReturnType<Query['exec']>) => T, reject?: (e: unknown) => T) {
      return Promise.resolve(this.exec()).then(resolve, reject)
    }
  }

  return {
    createClient: () => ({
      auth: {
        getUser: async (token: string) => {
          const user = state.users[token]
          return user ? { data: { user }, error: null } : { data: { user: null }, error: new Error('invalid JWT') }
        },
      },
      from: (table: string) => new Query(table),
    }),
  }
})

type Handler = (req: Request) => Promise<Response>
let handler: Handler

const env: Record<string, string> = {
  SUPABASE_URL: 'http://supabase.test',
  SUPABASE_ANON_KEY: 'anon-key-test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-test',
}

/** Appel avec un corps brut (texte JSON tel quel). */
function callRaw(token: string, raw: string, headers: Record<string, string> = {}) {
  return handler(
    new Request('http://edge.test/fn', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://band-manager.org',
        Authorization: `Bearer ${token}`,
        ...headers,
      },
      body: raw,
    })
  )
}

function call(token: string, body: unknown, headers: Record<string, string> = {}) {
  return callRaw(token, JSON.stringify(body), headers)
}

function subscribeBody(subscription: unknown) {
  return { action: 'subscribe', subscription }
}

const VALID = { endpoint: FCM, expirationTime: null, keys: { p256dh: P256DH, auth: AUTH } }

/** Requêtes sur push_subscriptions (hors contrôle d'accès, qui lit app_users). */
function subscriptionQueries() {
  return state.queries.filter((q) => q.table === 'push_subscriptions')
}

function silenceConsole() {
  return (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {})
  )
}

beforeEach(async () => {
  state.db = {
    app_users: [
      { email: ALICE, name: 'Alice', role: 'member', is_active: true, band_id: BAND },
      { email: BOB, name: 'Bob', role: 'member', is_active: true, band_id: BAND },
    ],
    push_subscriptions: [
      { id: 'sub-bob', app_user_email: BOB, endpoint: BOB_ENDPOINT, p256dh: P256DH, auth: AUTH, band_id: BAND },
    ],
  }
  state.users = {
    'tok-alice': { id: 'uid-alice', email: ALICE, email_confirmed_at: '2026-01-01T00:00:00Z' },
    'tok-bob': { id: 'uid-bob', email: BOB, email_confirmed_at: '2026-01-01T00:00:00Z' },
  }
  state.queries = []
  state.failOn = null

  vi.resetModules()
  ;(globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (k: string) => env[k] },
    serve: (h: Handler) => {
      handler = h
    },
  }
  await import('../push-notifications/index.ts')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('push-notifications : corps de la requête (BAR-858)', () => {
  it.each([
    ['null', 'null'],
    ['nombre', '42'],
    ['booléen', 'true'],
    ['chaîne', '"subscribe"'],
    ['tableau vide', '[]'],
    ['tableau d’objets', '[{"action":"subscribe"}]'],
  ])('corps JSON %s → 400 sans lecture ni écriture', async (_label, raw) => {
    const res = await callRaw('tok-alice', raw)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid request body' })
    expect(subscriptionQueries()).toEqual([])
  })

  it('JSON mal formé → 400 (inchangé)', async () => {
    const res = await callRaw('tok-alice', '{"action":')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid JSON body' })
    expect(subscriptionQueries()).toEqual([])
  })

  it('corps vide → status (comportement inchangé)', async () => {
    const res = await callRaw('tok-alice', '')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ subscribed: false, subscriptionCount: 0 })
  })

  it('action inconnue ou qui n’est pas une chaîne → 400 sans lecture ni écriture', async () => {
    for (const action of ['purge', 42, null, ['subscribe']]) {
      const res = await call('tok-alice', { action })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Unsupported action' })
    }
    expect(subscriptionQueries()).toEqual([])
  })
})

describe('push-notifications subscribe : endpoint d’un service push de navigateur (BAR-858)', () => {
  it('URL acceptée (FCM) → 200, ligne enregistrée au nom de l’appelant', async () => {
    const res = await call('tok-alice', subscribeBody({ ...VALID, endpoint: `  ${FCM}  ` }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ subscribed: true })
    const [write] = subscriptionQueries()
    expect(write.op).toBe('upsert')
    expect(write.payload).toMatchObject({ app_user_email: ALICE, endpoint: FCM, p256dh: P256DH, auth: AUTH, band_id: BAND })
    expect(state.db.push_subscriptions.filter((r) => r.app_user_email === ALICE)).toHaveLength(1)
  })

  it('URL acceptée (Firefox) avec expirationTime → date ISO enregistrée', async () => {
    const res = await call('tok-alice', subscribeBody({ ...VALID, endpoint: FIREFOX, expirationTime: Date.UTC(2027, 0, 1) }))
    expect(res.status).toBe(200)
    expect(subscriptionQueries()[0].payload).toMatchObject({ endpoint: FIREFOX, expiration_time: '2027-01-01T00:00:00.000Z' })
  })

  it.each([
    ['http: refusé', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['hôte inconnu refusé', 'https://evil.example/collect'],
    ['hôte interne refusé', 'https://169.254.169.254/latest/meta-data'],
    ['URL invalide refusée', 'pas une url'],
    ['identifiants refusés', 'https://evil.example@fcm.googleapis.com/fcm/send/abc'],
    ['port explicite refusé', 'https://fcm.googleapis.com:8443/fcm/send/abc'],
    ['hôte hors libellés DNS refusé (Windows)', 'https://a!b.notify.windows.com/w'],
    ['hôte hors libellés DNS refusé (Mozilla)', "https://a'.push.services.mozilla.com/w"],
  ])('%s → 400 au message fixe, sans écriture', async (_label, endpoint) => {
    const res = await call('tok-alice', subscribeBody({ ...VALID, endpoint }))
    expect(res.status).toBe(400)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: 'Invalid push endpoint' })
    expect(text).not.toContain(endpoint)
    expect(subscriptionQueries()).toEqual([])
  })

  it.each([
    ['p256dh trop courte', { p256dh: 'x', auth: AUTH }],
    ['p256dh trop longue', { p256dh: `${P256DH}AAAA`, auth: AUTH }],
    ['auth trop courte', { p256dh: P256DH, auth: 'y' }],
    ['auth trop longue', { p256dh: P256DH, auth: 'a'.repeat(5000) }],
  ])('clés : %s → 400 sans écriture', async (_label, keys) => {
    const res = await call('tok-alice', subscribeBody({ ...VALID, keys }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid push subscription keys' })
    expect(subscriptionQueries()).toEqual([])
  })

  it.each([
    ['subscription absent', undefined, 'Missing push subscription payload'],
    ['subscription null', null, 'Missing push subscription payload'],
    ['endpoint vide', { ...VALID, endpoint: '  ' }, 'Missing push subscription payload'],
    ['subscription nombre', 42, 'Invalid push subscription'],
    ['subscription tableau', [VALID], 'Invalid push subscription'],
    ['subscription chaîne', FCM, 'Invalid push subscription'],
    ['endpoint nombre', { ...VALID, endpoint: 42 }, 'Invalid push subscription'],
    ['endpoint objet', { ...VALID, endpoint: { toString: FCM } }, 'Invalid push subscription'],
    ['keys chaîne', { ...VALID, keys: 'k' }, 'Invalid push subscription'],
    ['p256dh nombre', { ...VALID, keys: { p256dh: 7, auth: AUTH } }, 'Invalid push subscription'],
    ['auth tableau', { ...VALID, keys: { p256dh: P256DH, auth: [AUTH] } }, 'Invalid push subscription'],
    ['expirationTime hors plage', { ...VALID, expirationTime: 1e20 }, 'Invalid push subscription'],
  ])('%s → 400 sans lecture ni écriture', async (_label, subscription, error) => {
    const res = await call('tok-alice', subscribeBody(subscription))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error })
    expect(subscriptionQueries()).toEqual([])
  })

  it('User-Agent enregistré tronqué à 512 caractères', async () => {
    await call('tok-alice', subscribeBody(VALID), { 'User-Agent': 'U'.repeat(5000) })
    expect(subscriptionQueries()[0].payload?.user_agent).toBe('U'.repeat(512))
  })

  it('erreur Postgres à l’écriture → 500 au message fixe, sans endpoint ni détail, rien de journalisé', async () => {
    state.failOn = 'upsert'
    const spies = silenceConsole()
    const res = await call('tok-alice', subscribeBody(VALID))
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: 'Push subscription unavailable' })
    for (const leak of [FCM, ALICE, P256DH, AUTH, 'boom', '23505']) expect(text).not.toContain(leak)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })
})

describe('push-notifications unsubscribe (BAR-858)', () => {
  it('endpoint de l’appelant → suppression filtrée par son e-mail et l’endpoint', async () => {
    state.db.push_subscriptions.push({ id: 'sub-alice', app_user_email: ALICE, endpoint: FCM, band_id: BAND })
    const res = await call('tok-alice', { action: 'unsubscribe', endpoint: ` ${FCM} ` })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ subscribed: false })
    expect(subscriptionQueries()).toEqual([
      expect.objectContaining({
        op: 'delete',
        // BAR-1172 (G13) : groupe de l'appelant d'abord (client borné), puis son e-mail et l'endpoint.
        filters: [['band_id', BAND], ['app_user_email', ALICE], ['endpoint', FCM]],
      }),
    ])
    // La ligne de Bob reste intacte.
    expect(state.db.push_subscriptions.map((r) => r.id)).toEqual(['sub-bob'])
  })

  it('l’endpoint d’un autre membre ne supprime rien chez lui', async () => {
    await call('tok-alice', { action: 'unsubscribe', endpoint: BOB_ENDPOINT })
    expect(state.db.push_subscriptions.map((r) => r.id)).toEqual(['sub-bob'])
  })

  it.each([
    ['nombre', 42],
    ['booléen', true],
    ['objet', { endpoint: FCM }],
    ['tableau', [FCM]],
  ])('endpoint qui n’est pas une chaîne (%s) → 400 sans suppression', async (_label, endpoint) => {
    const res = await call('tok-alice', { action: 'unsubscribe', endpoint })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid endpoint' })
    expect(subscriptionQueries()).toEqual([])
    expect(state.db.push_subscriptions).toHaveLength(1)
  })

  it('erreur Postgres à la suppression → 500 au message fixe, sans endpoint ni détail, rien de journalisé', async () => {
    state.failOn = 'delete'
    const spies = silenceConsole()
    const res = await call('tok-alice', { action: 'unsubscribe', endpoint: FCM })
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: 'Push unsubscription unavailable' })
    for (const leak of [FCM, ALICE, 'boom', '23505']) expect(text).not.toContain(leak)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })
})

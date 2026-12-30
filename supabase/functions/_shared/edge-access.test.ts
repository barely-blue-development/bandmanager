// BAR-24 : contrôle d'accès des fonctions edge hors Gmail, avec plusieurs utilisateurs.
// On exécute le vrai index.ts de chaque fonction : Deno.serve et Deno.env sont
// simulés et le client Supabase est remplacé par un faux client en mémoire.
// Scénario principal : un tiers inscrit avec l'adresse d'un membre actif, sans
// avoir confirmé l'e-mail, doit recevoir 403 sans qu'aucun client service-role
// ne soit créé ni qu'aucune donnée ne soit lue ou modifiée.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SERVICE_KEY = 'service-role-key-test'
const ANON_KEY = 'anon-key-test'
const MEMBER_EMAIL = 'membre@groupe.test'
const OTHER_EMAIL = 'autre@groupe.test'
// BAR-858 : concert_id est un uuid ; subscribe n'accepte qu'un endpoint de service
// push de navigateur et des clés de la bonne longueur (65 et 16 octets en base64url).
const CONCERT_ID = '3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b'
// BAR-1172 : chaque ligne porte son groupe (un seul groupe ici ; les cas à deux
// groupes sont dans multi-groupe-edge.test.ts).
const BAND = 'b1ae0b1e-0000-4000-8000-000000000001'
const P256DH = `B${'Pq3_-x'.repeat(14)}Ab`
const AUTH = 'kL9_-mN2pQ4rS6tU8vW0xY'

type Row = Record<string, unknown>
type AuthUser = { id: string; email: string; email_confirmed_at: string | null }

const state = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  users: {} as Record<string, { id: string; email: string; email_confirmed_at: string | null }>,
  clientKeys: [] as string[],
  writes: [] as string[],
  reads: [] as string[],
  sent: [] as string[],
}))

vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}))

vi.mock('npm:web-push@3.6.7', () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }) => {
      state.sent.push(sub.endpoint)
    },
  },
}))

vi.mock('https://esm.sh/@supabase/supabase-js@2.47.0', () => {
  class Query {
    private filters: [string, unknown][] = []
    private op: 'select' | 'upsert' | 'delete' | 'update' = 'select'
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
    order() {
      return this
    }
    upsert(payload: Row, opts?: { onConflict?: string }) {
      this.op = 'upsert'
      this.payload = payload
      this.conflict = (opts?.onConflict ?? '').split(',').filter(Boolean)
      return this
    }
    update(payload: Row) {
      this.op = 'update'
      this.payload = payload
      return this
    }
    delete() {
      this.op = 'delete'
      return this
    }
    private matches(row: Row) {
      return this.filters.every(([c, v]) => this.column(row, c) === v)
    }
    // Filtre sur une ressource embarquée (BAR-847 : concert-notifications,
    // `app_users!…!inner(is_active)` + `app_users.is_active`) : on suit la clé
    // étrangère push_subscriptions.app_user_email → app_users.email.
    private column(row: Row, col: string) {
      if (this.table === 'push_subscriptions' && col.startsWith('app_users.')) {
        const member = (state.db.app_users ?? []).find((u) => u.email === row.app_user_email)
        return member?.[col.slice('app_users.'.length)]
      }
      return row[col]
    }
    private exec() {
      const rows = (state.db[this.table] ??= [])
      if (this.op === 'select') {
        state.reads.push(this.table)
        const data = rows.filter((r) => this.matches(r))
        return { data: this.headCount ? null : data, count: data.length, error: null }
      }
      state.writes.push(`${this.op}:${this.table}`)
      if (this.op === 'upsert' && this.payload) {
        const existing = rows.find((r) => this.conflict.every((c) => r[c] === this.payload![c]))
        if (existing) Object.assign(existing, this.payload)
        else rows.push({ id: `id-${rows.length + 1}`, ...this.payload })
      } else if (this.op === 'update' && this.payload) {
        rows.filter((r) => this.matches(r)).forEach((r) => Object.assign(r, this.payload))
      } else if (this.op === 'delete') {
        state.db[this.table] = rows.filter((r) => !this.matches(r))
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
    createClient: (_url: string, key: string) => {
      state.clientKeys.push(key)
      return {
        auth: {
          getUser: async (token: string) => {
            const user = state.users[token]
            return user ? { data: { user }, error: null } : { data: { user: null }, error: new Error('invalid JWT') }
          },
        },
        from: (table: string) => new Query(table),
      }
    },
  }
})

type Handler = (req: Request) => Promise<Response>
let handler: Handler

const env: Record<string, string> = {
  SUPABASE_URL: 'http://supabase.test',
  SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  WEB_PUSH_PUBLIC_KEY: 'vapid-public',
  WEB_PUSH_PRIVATE_KEY: 'vapid-private',
}

async function loadFunction(name: string) {
  vi.resetModules()
  ;(globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (k: string) => env[k] },
    serve: (h: Handler) => {
      handler = h
    },
  }
  await import(`../${name}/index.ts`)
  state.clientKeys.length = 0
}

function call(token: string | null, body: unknown, origin = 'https://band-manager.org') {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: origin }
  if (token) headers.Authorization = `Bearer ${token}`
  return handler(
    new Request('http://edge.test/fn', { method: 'POST', headers, body: JSON.stringify(body) })
  )
}

function user(id: string, email: string, confirmed: boolean): AuthUser {
  return { id, email, email_confirmed_at: confirmed ? '2026-01-01T00:00:00Z' : null }
}

function snapshot() {
  return JSON.stringify(state.db)
}

beforeEach(() => {
  state.db = {
    app_users: [
      { email: MEMBER_EMAIL, name: 'Membre', role: 'member', is_active: true, created_at: '1', band_id: BAND },
      { email: OTHER_EMAIL, name: 'Autre', role: 'member', is_active: true, created_at: '2', band_id: BAND },
      { email: 'ancien@groupe.test', name: 'Ancien', role: 'member', is_active: false, created_at: '3', band_id: BAND },
    ],
    push_subscriptions: [
      { id: 'sub-1', app_user_email: MEMBER_EMAIL, endpoint: 'https://push.test/victime', p256dh: 'k', auth: 'a', band_id: BAND },
    ],
    concert_preparation_member_statuses: [],
    concerts: [
      { id: CONCERT_ID, date_start: '2026-12-31T20:00:00Z', venue_id: null, venues: { name: 'Salle' }, band_id: BAND },
    ],
  }
  state.users = {
    // Tiers inscrit avec l'adresse du membre, e-mail jamais confirmé.
    'tok-usurpateur': user('uid-usurpateur', MEMBER_EMAIL, false),
    'tok-membre': user('uid-membre', MEMBER_EMAIL, true),
    'tok-externe': user('uid-externe', 'externe@ailleurs.test', true),
    'tok-inactif': user('uid-inactif', 'ancien@groupe.test', true),
  }
  state.writes = []
  state.reads = []
  state.sent = []
})

afterEach(() => {
  delete (globalThis as { Deno?: unknown }).Deno
})

const FUNCTIONS: { name: string; bodies: unknown[] }[] = [
  {
    name: 'push-notifications',
    bodies: [
      { action: 'status' },
      { action: 'status', endpoint: 'https://push.test/victime' },
      {
        action: 'subscribe',
        subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/pirate', keys: { p256dh: P256DH, auth: AUTH } },
      },
      { action: 'unsubscribe' },
    ],
  },
  {
    name: 'concert-preparation-members',
    bodies: [
      { action: 'list', concertId: CONCERT_ID },
      { action: 'set-completed', concertId: CONCERT_ID, isCompleted: true },
    ],
  },
  {
    name: 'concert-notifications',
    bodies: [{ action: 'concert-created', concertId: CONCERT_ID }],
  },
]

describe.each(FUNCTIONS)('$name : contrôle d’accès', ({ name, bodies }) => {
  beforeEach(async () => {
    await loadFunction(name)
  })

  it.each(bodies)('e-mail non confirmé (adresse d’un membre actif) → 403 sans service-role : %j', async (body) => {
    const before = snapshot()
    const res = await call('tok-usurpateur', body)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Email not confirmed' })
    expect(state.clientKeys).not.toContain(SERVICE_KEY)
    expect(state.reads).toEqual([])
    expect(state.writes).toEqual([])
    expect(state.sent).toEqual([])
    expect(snapshot()).toBe(before)
  })

  it('sans jeton → 401 ; jeton invalide ou clé anon → 401', async () => {
    expect((await call(null, bodies[0])).status).toBe(401)
    expect((await call('jeton-bidon', bodies[0])).status).toBe(401)
    expect((await call(ANON_KEY, bodies[0])).status).toBe(401)
    expect(state.clientKeys).not.toContain(SERVICE_KEY)
    expect(state.writes).toEqual([])
  })

  it('utilisateur confirmé mais non membre, ou membre inactif → 403', async () => {
    for (const token of ['tok-externe', 'tok-inactif']) {
      const res = await call(token, bodies[bodies.length - 1])
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'Forbidden' })
    }
    expect(state.writes).toEqual([])
    expect(state.sent).toEqual([])
  })

  it('CORS : jamais *, origine reflétée seulement si autorisée', async () => {
    const ok = await call('tok-membre', bodies[0])
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://band-manager.org')
    const evil = await handler(
      new Request('http://edge.test/fn', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } })
    )
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBeNull()
    const denied = await call(null, bodies[0], 'https://evil.example')
    expect(denied.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('méthode autre que POST → 405', async () => {
    const res = await handler(new Request('http://edge.test/fn', { method: 'GET' }))
    expect(res.status).toBe(405)
  })
})

describe('membres confirmés : fonctionnement normal, limité à leurs propres données', () => {
  it('push-notifications : abonne et désabonne uniquement l’appelant', async () => {
    await loadFunction('push-notifications')
    state.users['tok-autre'] = user('uid-autre', OTHER_EMAIL, true)

    const status = await call('tok-membre', { action: 'status' })
    expect(await status.json()).toEqual({ subscribed: true, subscriptionCount: 1 })

    const sub = await call('tok-autre', {
      action: 'subscribe',
      subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/autre', keys: { p256dh: P256DH, auth: AUTH } },
    })
    expect(sub.status).toBe(200)

    const unsub = await call('tok-autre', { action: 'unsubscribe' })
    expect(unsub.status).toBe(200)
    // L'abonnement de l'autre membre est supprimé, celui du membre reste intact.
    expect(state.db.push_subscriptions.map((r) => r.app_user_email)).toEqual([MEMBER_EMAIL])
  })

  it('concert-preparation-members : coche au nom de l’appelant uniquement', async () => {
    await loadFunction('concert-preparation-members')
    const res = await call('tok-membre', { action: 'set-completed', concertId: CONCERT_ID, isCompleted: true })
    expect(res.status).toBe(200)
    const { status } = await res.json()
    expect(status).toMatchObject({ memberEmail: MEMBER_EMAIL, memberName: 'Membre', isCompleted: true })
    expect(state.db.concert_preparation_member_statuses).toHaveLength(1)
    expect(state.db.concert_preparation_member_statuses[0].member_email).toBe(MEMBER_EMAIL)

    const list = await (await call('tok-membre', { action: 'list', concertId: CONCERT_ID })).json()
    expect(list.statuses.map((s: { memberEmail: string }) => s.memberEmail)).toEqual([MEMBER_EMAIL, OTHER_EMAIL])
  })

  it('concert-notifications : un membre confirmé déclenche l’envoi', async () => {
    await loadFunction('concert-notifications')
    // BAR-847 : l'abonnement d'un membre désactivé ne reçoit rien et n'est pas compté.
    state.db.push_subscriptions.push({
      id: 'sub-ancien',
      app_user_email: 'ancien@groupe.test',
      endpoint: 'https://push.test/ancien',
      p256dh: 'k',
      auth: 'a',
      band_id: BAND,
    })
    const res = await call('tok-membre', { action: 'concert-created', concertId: CONCERT_ID })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, delivered: 1 })
    expect(state.sent).toEqual(['https://push.test/victime'])
  })
})

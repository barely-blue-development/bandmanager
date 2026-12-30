// @vitest-environment node
// BAR-849 (suite de BAR-847) : l'action `status` de push-notifications accepte
// l'`endpoint` de l'appareil. Avec un endpoint, `subscribed` dit si la base a la
// ligne de CET appareil pour le membre appelant ; sans endpoint, la réponse ne
// change pas (le membre a au moins une ligne, tous appareils confondus).
// On exécute le vrai push-notifications/index.ts : Deno.serve et Deno.env sont
// simulés et le client Supabase est remplacé par un faux client qui enregistre
// chaque requête et ses filtres.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

// BAR-1172 : chaque ligne porte son groupe (un seul groupe ici).
const BAND = 'b1ae0b1e-0000-4000-8000-000000000001'
const ALICE = 'alice@groupe.test' // appelante, deux appareils (téléphone, ordinateur)
const BOB = 'bob@groupe.test' // partage le navigateur de l'ordinateur d'Alice
const PHONE = 'https://push.test/alice-telephone'
const LAPTOP = 'https://push.test/ordinateur-partage'
const TABLET = 'https://push.test/alice-tablette' // ligne purgée (BAR-847) ou expirée (404/410)

const state = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  users: {} as Record<string, { id: string; email: string; email_confirmed_at: string | null }>,
  queries: [] as { table: string; op: string; filters: [string, unknown][] }[],
  failOn: null as null | ((filters: [string, unknown][]) => boolean),
}))

vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}))

vi.mock('https://esm.sh/@supabase/supabase-js@2.47.0', () => {
  class Query {
    private filters: [string, unknown][] = []
    private op: 'select' | 'upsert' | 'delete' = 'select'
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
    upsert() {
      this.op = 'upsert'
      return this
    }
    delete() {
      this.op = 'delete'
      return this
    }
    private exec() {
      state.queries.push({ table: this.table, op: this.op, filters: [...this.filters] })
      if (this.op !== 'select') return { data: null, error: null }
      if (this.table === 'push_subscriptions' && state.failOn?.(this.filters)) {
        // Erreur PostgREST dont le message reprend la valeur filtrée : elle ne doit pas sortir.
        const value = this.filters.map(([, v]) => String(v)).join(' ')
        return { data: null, count: null, error: { message: `boom ${value}`, code: 'XX000' } }
      }
      const rows = (state.db[this.table] ?? []).filter((r: Row) =>
        this.filters.every(([c, v]) => r[c] === v)
      )
      return { data: this.headCount ? null : rows, count: rows.length, error: null }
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

function call(token: string, body: unknown) {
  return handler(
    new Request('http://edge.test/fn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://band-manager.org', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
  )
}

async function status(token: string, extra: Record<string, unknown> = {}) {
  const res = await call(token, { action: 'status', ...extra })
  return { status: res.status, body: await res.json() }
}

/** Requêtes de lecture sur push_subscriptions (hors contrôle d'accès). */
function subscriptionReads() {
  return state.queries.filter((q) => q.table === 'push_subscriptions')
}

beforeEach(async () => {
  state.db = {
    app_users: [
      { email: ALICE, name: 'Alice', role: 'member', is_active: true, band_id: BAND },
      { email: BOB, name: 'Bob', role: 'member', is_active: true, band_id: BAND },
    ],
    push_subscriptions: [
      { id: 'sub-1', app_user_email: ALICE, endpoint: PHONE, band_id: BAND },
      { id: 'sub-2', app_user_email: ALICE, endpoint: LAPTOP, band_id: BAND },
      // Bob n'a plus de ligne pour l'ordinateur partagé (purgée), Alice si.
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

describe('push-notifications status : état de CET appareil (BAR-849)', () => {
  it('endpoint de cet appareil présent pour l’appelant → abonné', async () => {
    const res = await status('tok-alice', { endpoint: PHONE })
    expect(res).toEqual({ status: 200, body: { subscribed: true, subscriptionCount: 2 } })
  })

  it('ligne de cet appareil purgée alors qu’un autre appareil du membre a la sienne → non abonné', async () => {
    // Le cas de BAR-847 : avant BAR-849, la réponse était `subscribed: true`.
    const res = await status('tok-alice', { endpoint: TABLET })
    expect(res).toEqual({ status: 200, body: { subscribed: false, subscriptionCount: 2 } })
  })

  it('navigateur partagé : la ligne d’un autre membre pour cet endpoint ne compte pas', async () => {
    const res = await status('tok-bob', { endpoint: LAPTOP })
    expect(res).toEqual({ status: 200, body: { subscribed: false, subscriptionCount: 0 } })
    // Et inversement : Alice voit bien sa propre ligne pour le même endpoint.
    expect((await status('tok-alice', { endpoint: LAPTOP })).body.subscribed).toBe(true)
  })

  it('chaque lecture de push_subscriptions est filtrée par le groupe et l’e-mail de l’appelant, jamais par l’endpoint seul', async () => {
    await status('tok-bob', { endpoint: LAPTOP })
    const reads = subscriptionReads()
    expect(reads).toHaveLength(2)
    for (const q of reads) {
      expect(q.op).toBe('select')
      // BAR-1172 (G13) : le groupe d'abord (client borné), puis l'appelant.
      expect(q.filters[0]).toEqual(['band_id', BAND])
      expect(q.filters).toContainEqual(['app_user_email', BOB])
    }
    expect(reads.map((q) => q.filters)).toContainEqual([
      ['band_id', BAND],
      ['app_user_email', BOB],
      ['endpoint', LAPTOP],
    ])
  })

  it('endpoint entouré d’espaces → comparé après trim()', async () => {
    const res = await status('tok-alice', { endpoint: `  ${PHONE}\n` })
    expect(res.body.subscribed).toBe(true)
    expect(subscriptionReads().flatMap((q) => q.filters)).toContainEqual(['endpoint', PHONE])
  })

  it.each([
    ['absent', {}],
    ['null', { endpoint: null }],
    ['vide', { endpoint: '' }],
    ['blanc', { endpoint: '   ' }],
  ])('endpoint %s → réponse inchangée (au moins une ligne du membre)', async (_label, extra) => {
    expect(await status('tok-alice', extra)).toEqual({ status: 200, body: { subscribed: true, subscriptionCount: 2 } })
    expect(await status('tok-bob', extra)).toEqual({ status: 200, body: { subscribed: false, subscriptionCount: 0 } })
    // Une seule lecture par appel, sans filtre sur l'endpoint.
    expect(subscriptionReads()).toHaveLength(2)
    expect(subscriptionReads().flatMap((q) => q.filters.map(([c]) => c))).not.toContain('endpoint')
  })

  it.each([
    ['nombre', 42],
    ['booléen', true],
    ['objet', { endpoint: PHONE }],
    ['tableau', [PHONE]],
  ])('endpoint qui n’est pas une chaîne (%s) → 400 sans lecture', async (_label, endpoint) => {
    const res = await status('tok-alice', { endpoint })
    expect(res).toEqual({ status: 400, body: { error: 'Invalid endpoint' } })
    expect(subscriptionReads()).toEqual([])
  })

  it.each([
    ['lecture de l’appareil', (f: [string, unknown][]) => f.some(([c]) => c === 'endpoint')],
    ['compte du membre', (f: [string, unknown][]) => !f.some(([c]) => c === 'endpoint')],
  ])('erreur base (%s) → 500 avec message fixe, sans endpoint ni détail, rien de journalisé', async (_label, failOn) => {
    state.failOn = failOn
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {})
    )
    const res = await call('tok-alice', { action: 'status', endpoint: PHONE })
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: 'Push status unavailable' })
    expect(text).not.toContain(PHONE)
    expect(text).not.toContain('boom')
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it('aucune écriture : status ne modifie ni ne recrée de ligne', async () => {
    const before = JSON.stringify(state.db)
    await status('tok-alice', { endpoint: TABLET })
    await status('tok-bob', { endpoint: LAPTOP })
    expect(subscriptionReads().every((q) => q.op === 'select')).toBe(true)
    expect(JSON.stringify(state.db)).toBe(before)
  })
})

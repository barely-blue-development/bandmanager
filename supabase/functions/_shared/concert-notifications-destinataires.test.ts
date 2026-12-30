// @vitest-environment node
// BAR-847 (constat BAR-846) : concert-notifications n'envoie « Nouveau concert
// ajouté » (salle et date) qu'aux abonnements de membres actifs.
// On exécute le vrai concert-notifications/index.ts : Deno.serve et Deno.env
// sont simulés, web-push est espionné et le client Supabase est remplacé par un
// faux client qui reproduit la jointure interne PostgREST
// (`app_users!<clé étrangère>!inner(…)` + filtre `app_users.is_active`). La
// syntaxe exacte de la requête a été validée sur le PostgREST de la base de test
// (200 avec la vraie clé étrangère, PGRST200 avec une clé inconnue).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

// BAR-1172 : un seul groupe ici (les cas à deux groupes sont dans multi-groupe-edge.test.ts).
const BAND = 'b1ae0b1e-0000-4000-8000-000000000001'
const CONCERT = '3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b'
const ALICE = 'alice@groupe.test' // membre actif, deux appareils (appelante)
const BOB = 'bob@groupe.test' // membre actif, un appareil
const CARL = 'carl@groupe.test' // membre désactivé, deux appareils
const DAN = 'dan@groupe.test' // is_active null (inactif pour is_active_user())

const state = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  users: {} as Record<string, { id: string; email: string; email_confirmed_at: string | null }>,
  queries: [] as { table: string; op: string; select: string; filters: [string, unknown][] }[],
  returned: {} as Record<string, Record<string, unknown>[]>,
  sent: [] as string[],
  failures: {} as Record<string, number>,
  subscriptionsError: null as null | { message: string },
}))

vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}))

vi.mock('npm:web-push@3.6.7', () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }) => {
      const status = state.failures[sub.endpoint]
      if (status) throw Object.assign(new Error(`push ${status}`), { statusCode: status })
      state.sent.push(sub.endpoint)
    },
  },
}))

vi.mock('https://esm.sh/@supabase/supabase-js@2.47.0', () => {
  // Relations connues (clés étrangères du schéma) : table → embed → [colonne locale, colonne distante].
  const RELATIONS: Record<string, Record<string, { fk: string; local: string; remote: string }>> = {
    push_subscriptions: {
      app_users: { fk: 'push_subscriptions_app_user_email_fkey', local: 'app_user_email', remote: 'email' },
    },
    concerts: {
      venues: { fk: 'concerts_venue_id_fkey', local: 'venue_id', remote: 'id' },
    },
  }
  type Embed = { table: string; inner: boolean; columns: string[] }
  const splitColumns = (text: string) =>
    text
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean)

  // Analyse minimale d'un select PostgREST : colonnes simples et ressources
  // embarquées `table[!hint][!inner](col,…)`. Un indice inconnu échoue comme
  // PostgREST (PGRST200).
  function parseSelect(table: string, select: string): { columns: string[]; embeds: Embed[] } {
    const embeds: Embed[] = []
    const rest = select.replace(
      /(\w+)((?:!\w+)*)\(([^)]*)\)/g,
      (_m, name: string, params: string, cols: string) => {
        const rel = RELATIONS[table]?.[name]
        const flags = params.split('!').filter(Boolean)
        const hints = flags.filter((f) => f !== 'inner' && f !== 'left')
        if (!rel || hints.some((h) => h !== rel.fk)) throw new Error(`PGRST200 ${table} → ${name}`)
        embeds.push({ table: name, inner: flags.includes('inner'), columns: splitColumns(cols) })
        return ''
      }
    )
    return { columns: splitColumns(rest), embeds }
  }

  class Query {
    private filters: [string, unknown][] = []
    private op: 'select' | 'update' | 'delete' = 'select'
    private selectText = '*'
    private payload: Row | null = null
    constructor(private table: string) {}
    select(cols = '*') {
      this.selectText = cols
      return this
    }
    eq(col: string, value: unknown) {
      this.filters.push([col, value])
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
    private exec() {
      state.queries.push({
        table: this.table,
        op: this.op,
        select: this.selectText,
        filters: [...this.filters],
      })
      const rows = (state.db[this.table] ??= [])
      if (this.op !== 'select') {
        const hit = (r: Row) => this.filters.every(([c, v]) => r[c] === v)
        if (this.op === 'update') rows.filter(hit).forEach((r) => Object.assign(r, this.payload))
        else state.db[this.table] = rows.filter((r) => !hit(r))
        return { data: null, error: null }
      }
      if (this.table === 'push_subscriptions' && state.subscriptionsError) {
        return { data: null, error: state.subscriptionsError }
      }
      const { columns, embeds } = parseSelect(this.table, this.selectText)
      const out: Row[] = []
      for (const row of rows) {
        const result: Row = {}
        for (const c of columns) result[c] = row[c]
        let keep = true
        for (const embed of embeds) {
          const rel = RELATIONS[this.table][embed.table]
          const related = (state.db[embed.table] ?? []).find((r) => r[rel.remote] === row[rel.local])
          const embedFilters = this.filters.filter(([c]) => c.startsWith(`${embed.table}.`))
          const ok = related && embedFilters.every(([c, v]) => related[c.slice(embed.table.length + 1)] === v)
          if (!ok && embed.inner) keep = false
          result[embed.table] = ok ? Object.fromEntries(embed.columns.map((c) => [c, related![c]])) : null
        }
        const ownFilters = this.filters.filter(([c]) => !c.includes('.'))
        for (const [c] of this.filters) {
          if (c.includes('.') && !embeds.some((e) => c.startsWith(`${e.table}.`))) {
            throw new Error(`filtre ${c} sans ressource embarquée`)
          }
        }
        if (keep && ownFilters.every(([c, v]) => row[c] === v)) out.push(result)
      }
      state.returned[this.table] = out
      return { data: out, error: null }
    }
    async maybeSingle() {
      const res = this.exec()
      return { data: Array.isArray(res.data) ? (res.data[0] ?? null) : null, error: res.error }
    }
    then<T>(resolve: (v: ReturnType<Query['exec']>) => T, reject?: (e: unknown) => T) {
      return Promise.resolve()
        .then(() => this.exec())
        .then(resolve, reject)
    }
  }

  return {
    createClient: () => ({
      auth: {
        getUser: async (token: string) => {
          const user = state.users[token]
          return user
            ? { data: { user }, error: null }
            : { data: { user: null }, error: new Error('invalid JWT') }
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
  WEB_PUSH_PUBLIC_KEY: 'vapid-public',
  WEB_PUSH_PRIVATE_KEY: 'vapid-private',
}

async function load() {
  vi.resetModules()
  ;(globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (k: string) => env[k] },
    serve: (h: Handler) => {
      handler = h
    },
  }
  await import('../concert-notifications/index.ts')
}

function notify(token = 'tok-alice') {
  return handler(
    new Request('http://edge.test/concert-notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://band-manager.org',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action: 'concert-created', concertId: CONCERT }),
    })
  )
}

const sub = (id: string, email: string) => ({
  id,
  band_id: BAND,
  app_user_email: email,
  endpoint: `https://push.test/${id}`,
  p256dh: 'k',
  auth: 'a',
  expiration_time: null,
  last_success_at: null,
})

const INACTIVE_ENDPOINTS = ['https://push.test/carl-1', 'https://push.test/carl-2', 'https://push.test/dan-1']

beforeEach(async () => {
  state.db = {
    app_users: [
      { email: ALICE, name: 'Alice', role: 'member', is_active: true, band_id: BAND },
      { email: BOB, name: 'Bob', role: 'admin', is_active: true, band_id: BAND },
      { email: CARL, name: 'Carl', role: 'member', is_active: false, band_id: BAND },
      { email: DAN, name: 'Dan', role: 'member', is_active: null, band_id: BAND },
    ],
    push_subscriptions: [
      sub('alice-1', ALICE),
      sub('carl-1', CARL),
      sub('alice-2', ALICE),
      sub('dan-1', DAN),
      sub('bob-1', BOB),
      sub('carl-2', CARL),
    ],
    concerts: [{ id: CONCERT, date_start: '2027-03-12T20:00:00Z', venue_id: 'v1', band_id: BAND }],
    venues: [{ id: 'v1', name: 'La Cigale', band_id: BAND }],
  }
  state.users = {
    'tok-alice': { id: 'uid-alice', email: ALICE, email_confirmed_at: '2026-01-01T00:00:00Z' },
  }
  state.queries = []
  state.returned = {}
  state.sent = []
  state.failures = {}
  state.subscriptionsError = null
  await load()
})

afterEach(() => {
  delete (globalThis as { Deno?: unknown }).Deno
})

const subscriptionReads = () =>
  state.queries.filter((q) => q.table === 'push_subscriptions' && q.op === 'select')

describe('concert-notifications : destinataires limités aux membres actifs (BAR-847)', () => {
  it('envoie aux seuls abonnements des membres actifs ; delivered les compte, eux seuls', async () => {
    const res = await notify()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, delivered: 3 })
    expect(state.sent.sort()).toEqual([
      'https://push.test/alice-1',
      'https://push.test/alice-2',
      'https://push.test/bob-1',
    ])
    for (const endpoint of INACTIVE_ENDPOINTS) expect(state.sent).not.toContain(endpoint)
  })

  it('le filtre est fait par la requête : une seule lecture, jointure interne sur app_users actifs', async () => {
    await notify()
    const reads = subscriptionReads()
    expect(reads).toHaveLength(1)
    expect(reads[0].select).toContain('app_users!push_subscriptions_app_user_email_fkey!inner(is_active)')
    // BAR-1172 (G17) : groupe de l'appelant d'abord (client borné), puis membres actifs.
    expect(reads[0].filters).toEqual([
      ['band_id', BAND],
      ['app_users.is_active', true],
    ])
    // La fonction ne reçoit jamais les abonnements (ni les endpoints) d'un membre inactif.
    const emails = state.returned.push_subscriptions.map((r) => r.app_user_email)
    expect(new Set(emails)).toEqual(new Set([ALICE, BOB]))
  })

  it('les abonnements des membres inactifs ne sont ni marqués ni modifiés', async () => {
    const before = state.db.push_subscriptions.filter(
      (r) => r.app_user_email === CARL || r.app_user_email === DAN
    )
    const snapshot = JSON.stringify(before)
    await notify()
    const writes = state.queries.filter((q) => q.table === 'push_subscriptions' && q.op !== 'select')
    const touched = writes.flatMap((q) => q.filters.filter(([c]) => c === 'id').map(([, v]) => v))
    expect(touched.sort()).toEqual(['alice-1', 'alice-2', 'bob-1'])
    expect(
      JSON.stringify(
        state.db.push_subscriptions.filter((r) => r.app_user_email === CARL || r.app_user_email === DAN)
      )
    ).toBe(snapshot)
  })

  it('abonnement expiré (410) d’un membre actif : supprimé, non compté ; les inactifs restent hors envoi', async () => {
    state.failures['https://push.test/alice-2'] = 410
    const res = await notify()
    expect(await res.json()).toEqual({ ok: true, delivered: 2 })
    expect(state.db.push_subscriptions.map((r) => r.id)).not.toContain('alice-2')
    for (const endpoint of INACTIVE_ENDPOINTS) expect(state.sent).not.toContain(endpoint)
  })

  it('aucun abonnement de membre actif : rien n’est envoyé, delivered 0', async () => {
    state.db.push_subscriptions = state.db.push_subscriptions.filter(
      (r) => r.app_user_email === CARL || r.app_user_email === DAN
    )
    const res = await notify()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, delivered: 0 })
    expect(state.sent).toEqual([])
  })

  it('erreur de lecture des abonnements : 500, aucun envoi', async () => {
    state.subscriptionsError = { message: 'boom' }
    const res = await notify()
    expect(res.status).toBe(500)
    expect(state.sent).toEqual([])
  })
})

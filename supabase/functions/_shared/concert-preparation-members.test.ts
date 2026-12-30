// @vitest-environment node
// BAR-858 : gardes d'entrée et messages d'erreur fixes (BAR-21) de
// concert-preparation-members, appelable par tout membre actif.
// - corps qui n'est pas un objet JSON, concertId qui n'est pas un UUID,
//   isCompleted qui n'est pas un booléen → 400, sans lecture ni écriture ;
// - erreur Postgres (qui cite l'identifiant du concert ou un e-mail) → 500 au
//   message fixe, sans fuite dans la réponse ni dans console.*.
// On exécute le vrai concert-preparation-members/index.ts avec un faux client Supabase.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const ALICE = 'alice@groupe.test'
const BOB = 'bob@groupe.test'
const CONCERT_ID = '3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b'
// BAR-1172 : chaque ligne porte son groupe (un seul groupe ici ; les cas à deux
// groupes sont dans multi-groupe-edge.test.ts).
const BAND = 'b1ae0b1e-0000-4000-8000-000000000001'

const state = vi.hoisted(() => ({
  db: {} as Record<string, Record<string, unknown>[]>,
  users: {} as Record<string, { id: string; email: string; email_confirmed_at: string | null }>,
  queries: [] as { table: string; op: string; filters: [string, unknown][] }[],
  failOn: null as null | ((table: string, op: string, filters: [string, unknown][]) => boolean),
}))

vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}))

vi.mock('https://esm.sh/@supabase/supabase-js@2.47.0', () => {
  class Query {
    private filters: [string, unknown][] = []
    private op: 'select' | 'upsert' = 'select'
    private payload: Row | null = null
    private conflict: string[] = []
    constructor(private table: string) {}
    select() {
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
    private exec() {
      state.queries.push({ table: this.table, op: this.op, filters: [...this.filters] })
      const rows = (state.db[this.table] ??= [])
      if (state.failOn?.(this.table, this.op, this.filters)) {
        const values = [...this.filters.map(([, v]) => v), ...Object.values(this.payload ?? {})].join(', ')
        return { data: null, error: { message: `boom: Key (concert_id, member_email)=(${values})`, code: '23503' } }
      }
      if (this.op === 'select') {
        return { data: rows.filter((r) => this.filters.every(([c, v]) => r[c] === v)), error: null }
      }
      const existing = rows.find((r) => this.conflict.every((c) => r[c] === this.payload![c]))
      if (existing) Object.assign(existing, this.payload)
      else rows.push({ id: `row-${rows.length + 1}`, ...this.payload })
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

function callRaw(token: string, raw: string) {
  return handler(
    new Request('http://edge.test/fn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://band-manager.org', Authorization: `Bearer ${token}` },
      body: raw,
    })
  )
}

function call(token: string, body: unknown) {
  return callRaw(token, JSON.stringify(body))
}

/** Requêtes métier (hors contrôle d'accès : requireMember lit app_users par e-mail). */
function dataQueries() {
  return state.queries.filter((q) => !(q.table === 'app_users' && q.filters.some(([c]) => c === 'email')))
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
    concerts: [{ id: CONCERT_ID, band_id: BAND }],
    concert_preparation_member_statuses: [
      { id: 'row-bob', concert_id: CONCERT_ID, member_email: BOB, completed_at: '2026-12-20T10:00:00.000Z', band_id: BAND },
    ],
  }
  state.users = {
    'tok-alice': { id: 'uid-alice', email: ALICE, email_confirmed_at: '2026-01-01T00:00:00Z' },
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
  await import('../concert-preparation-members/index.ts')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('concert-preparation-members : fonctionnement normal', () => {
  it('list → statut de chaque membre actif', async () => {
    const res = await call('tok-alice', { action: 'list', concertId: CONCERT_ID })
    expect(res.status).toBe(200)
    const { statuses } = await res.json()
    expect(statuses).toEqual([
      { memberEmail: ALICE, memberName: 'Alice', isCompleted: false, completedAt: null },
      { memberEmail: BOB, memberName: 'Bob', isCompleted: true, completedAt: '2026-12-20T10:00:00.000Z' },
    ])
  })

  it('set-completed → ligne de l’appelant seulement, concertId nettoyé', async () => {
    const res = await call('tok-alice', { action: 'set-completed', concertId: ` ${CONCERT_ID} `, isCompleted: true })
    expect(res.status).toBe(200)
    expect((await res.json()).status).toMatchObject({ memberEmail: ALICE, isCompleted: true })
    const alice = state.db.concert_preparation_member_statuses.find((r) => r.member_email === ALICE)
    // BAR-1172 : rangée sous le groupe de l'appelant (posé par le client borné).
    expect(alice).toMatchObject({ concert_id: CONCERT_ID, band_id: BAND })
    // La ligne de Bob est intacte.
    expect(state.db.concert_preparation_member_statuses.find((r) => r.member_email === BOB)?.completed_at).toBe(
      '2026-12-20T10:00:00.000Z'
    )
  })
})

describe('concert-preparation-members : gardes d’entrée (BAR-858)', () => {
  it.each([
    ['null', 'null'],
    ['nombre', '42'],
    ['chaîne', '"list"'],
    ['tableau', '[]'],
    ['tableau d’objets', `[{"action":"list","concertId":"${CONCERT_ID}"}]`],
  ])('corps JSON %s → 400 sans lecture ni écriture', async (_label, raw) => {
    const res = await callRaw('tok-alice', raw)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid request body' })
    expect(dataQueries()).toEqual([])
  })

  it('JSON mal formé ou corps vide → 400 (inchangé)', async () => {
    for (const raw of ['{"action":', '']) {
      const res = await callRaw('tok-alice', raw)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'Invalid JSON body' })
    }
    expect(dataQueries()).toEqual([])
  })

  it.each([
    ['absent', undefined, 'Missing concertId'],
    ['vide', '   ', 'Missing concertId'],
    ['null', null, 'Missing concertId'],
    ['nombre', 42, 'Invalid concertId'],
    ['objet', { id: CONCERT_ID }, 'Invalid concertId'],
    ['tableau', [CONCERT_ID], 'Invalid concertId'],
    ['pas un UUID', 'concert-1', 'Invalid concertId'],
    ['UUID suivi de texte', `${CONCERT_ID}' or 1=1`, 'Invalid concertId'],
  ])('concertId %s → 400 sans lecture ni écriture', async (_label, concertId, error) => {
    for (const body of [
      { action: 'list', concertId },
      { action: 'set-completed', concertId, isCompleted: true },
    ]) {
      const res = await call('tok-alice', body)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error })
    }
    expect(dataQueries()).toEqual([])
  })

  it.each([
    ['absent', undefined],
    ['null', null],
    ['chaîne', 'true'],
    ['nombre', 1],
    ['objet', { value: true }],
  ])('isCompleted %s → 400 sans écriture', async (_label, isCompleted) => {
    const res = await call('tok-alice', { action: 'set-completed', concertId: CONCERT_ID, isCompleted })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid isCompleted' })
    expect(dataQueries()).toEqual([])
  })

  it('action inconnue → 400 sans lecture ni écriture', async () => {
    const res = await call('tok-alice', { action: 'purge', concertId: CONCERT_ID })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Unsupported action' })
    expect(dataQueries()).toEqual([])
  })
})

describe('concert-preparation-members : erreurs base au message fixe (BAR-21, BAR-858)', () => {
  it.each([
    ['liste des membres', (t: string, op: string) => t === 'app_users' && op === 'select'],
    ['statuts du concert', (t: string) => t === 'concert_preparation_member_statuses'],
  ])('list : erreur sur %s → 500 fixe, sans détail, rien de journalisé', async (_label, failOn) => {
    // L'erreur ne vise que la requête métier, pas la lecture d'accès (filtrée par e-mail).
    state.failOn = (t, op, filters) => failOn(t, op) && !filters.some(([c]) => c === 'email')
    const spies = silenceConsole()
    const res = await call('tok-alice', { action: 'list', concertId: CONCERT_ID })
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: 'Preparation statuses unavailable' })
    for (const leak of [CONCERT_ID, 'boom', '23503']) expect(text).not.toContain(leak)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })

  it('set-completed : erreur à l’écriture (concert inexistant…) → 500 fixe, sans détail, rien de journalisé', async () => {
    state.failOn = (t, op) => t === 'concert_preparation_member_statuses' && op === 'upsert'
    const spies = silenceConsole()
    const res = await call('tok-alice', { action: 'set-completed', concertId: CONCERT_ID, isCompleted: true })
    expect(res.status).toBe(500)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: 'Preparation status unavailable' })
    for (const leak of [CONCERT_ID, ALICE, 'boom', '23503']) expect(text).not.toContain(leak)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
  })
})

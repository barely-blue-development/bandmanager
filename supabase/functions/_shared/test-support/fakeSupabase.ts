// BAR-1172 : faux client supabase-js en mémoire pour les tests multi-groupe des
// fonctions edge (vitest uniquement ; jamais importé par une fonction déployée).
//
// Il reproduit ce que la base impose et dont dépend l'étanchéité entre groupes :
// - band_id obligatoire sur toute table qui le porte (23502), immuable (42501) ;
// - clés étrangères composites (…, band_id) (23503) ;
// - unicités déclarées ; un upsert doit viser l'une d'elles (42P10) ;
// - jointures embarquées (`venues(name)`, `app_users!fk!inner(is_active)`) par
//   les colonnes de la clé étrangère, donc dans le même groupe.
// L'état vit sur globalThis : il survit à vi.resetModules() (chaque test
// recharge le vrai index.ts de la fonction).

export type Row = Record<string, unknown>
export type FakeError = { message: string; code: string }
export type ForeignKey = { name?: string; table: string; cols: string[]; ref: string; refCols: string[] }

export type FakeDbConfig = {
  /** Tables sans band_id (liste blanche G5). */
  tablesWithoutBand?: string[]
  /** Unicités par table (clé primaire comprise). */
  uniques?: Record<string, string[][]>
  foreignKeys?: ForeignKey[]
  /** Fonctions SQL simulées. */
  rpc?: Record<string, (args: Row, db: FakeDb) => { data: unknown; error: FakeError | null }>
}

type Filter =
  | { kind: 'eq' | 'neq' | 'gte' | 'lte' | 'gt' | 'lt'; col: string; value: unknown }
  | { kind: 'in'; col: string; value: unknown[] }
  | { kind: 'is'; col: string; value: null | boolean }

export type QueryLog = {
  table: string
  op: 'select' | 'insert' | 'upsert' | 'update' | 'delete'
  filters: { col: string; kind: string; value: unknown }[]
  payload: unknown
  onConflict?: string
}

export type FakeAuthUser = { id: string; email: string; email_confirmed_at: string | null }

let idCounter = 0

export class FakeDb {
  tables: Record<string, Row[]>
  readonly log: QueryLog[] = []
  readonly rpcCalls: { fn: string; args: Row }[] = []
  /** Erreur forcée (table, opération) → simule une panne base. */
  failOn: ((table: string, op: QueryLog['op']) => FakeError | null) | null = null

  constructor(
    tables: Record<string, Row[]>,
    readonly config: FakeDbConfig = {}
  ) {
    this.tables = JSON.parse(JSON.stringify(tables))
  }

  rows(table: string): Row[] {
    return (this.tables[table] ??= [])
  }

  hasBand(table: string): boolean {
    return !(this.config.tablesWithoutBand ?? ['bands', 'app_user_identities']).includes(table)
  }

  snapshot(): string {
    return JSON.stringify(this.tables)
  }

  client(): { from: (table: string) => FakeQuery; rpc: (fn: string, args?: Row) => Promise<unknown> } {
    return {
      from: (table: string) => new FakeQuery(this, table),
      rpc: async (fn: string, args: Row = {}) => {
        this.rpcCalls.push({ fn, args: JSON.parse(JSON.stringify(args)) })
        const handler = this.config.rpc?.[fn]
        if (!handler) return { data: null, error: { message: `function ${fn} does not exist`, code: '42883' } }
        return handler(args, this)
      },
    }
  }

  // ─── Contraintes ──────────────────────────────────────────────────────────

  checkRow(table: string, row: Row): FakeError | null {
    if (this.hasBand(table) && (row.band_id === null || row.band_id === undefined)) {
      return { code: '23502', message: `null value in column "band_id" of relation "${table}" violates not-null constraint` }
    }
    for (const fk of this.config.foreignKeys ?? []) {
      if (fk.table !== table) continue
      const values = fk.cols.map((c) => row[c])
      if (values.some((v) => v === null || v === undefined)) continue
      const found = this.rows(fk.ref).some((r) => fk.refCols.every((c, i) => r[c] === values[i]))
      if (!found) {
        return { code: '23503', message: `insert or update on table "${table}" violates foreign key constraint` }
      }
    }
    return null
  }

  findUnique(table: string, row: Row, ignore?: Row): { cols: string[]; existing: Row } | null {
    for (const cols of this.config.uniques?.[table] ?? []) {
      if (cols.some((c) => row[c] === null || row[c] === undefined)) continue
      const existing = this.rows(table).find((r) => r !== ignore && cols.every((c) => r[c] === row[c]))
      if (existing) return { cols, existing }
    }
    return null
  }
}

/** Découpe une liste de colonnes PostgREST au premier niveau (hors parenthèses). */
function splitTopLevel(select: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of select) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

type Embed = { name: string; table: string; fkName: string | null; inner: boolean }

function parseEmbeds(select: string): Embed[] {
  return splitTopLevel(select)
    .filter((item) => item.includes('('))
    .map((item) => {
      const head = item.slice(0, item.indexOf('('))
      const parts = head.split('!')
      return {
        name: parts[0],
        table: parts[0],
        fkName: parts.length > 1 && parts[1] !== 'inner' ? parts[1] : null,
        inner: parts.includes('inner'),
      }
    })
}

export class FakeQuery implements PromiseLike<{ data: unknown; error: FakeError | null; count?: number | null }> {
  private op: QueryLog['op'] = 'select'
  private filters: Filter[] = []
  private payload: Row | Row[] | null = null
  private onConflict: string | undefined
  private ignoreDuplicates = false
  private headCount = false
  private wantCount = false
  private returning = false
  private embeds: Embed[] = []
  private orderBy: { col: string; ascending: boolean } | null = null

  constructor(
    private db: FakeDb,
    private table: string
  ) {}

  select(columns = '*', options?: { count?: string; head?: boolean }) {
    if (this.op === 'select') {
      this.embeds = parseEmbeds(columns)
      this.headCount = Boolean(options?.head)
      this.wantCount = Boolean(options?.count)
    } else {
      this.returning = true
    }
    return this
  }
  insert(rows: Row | Row[]) {
    this.op = 'insert'
    this.payload = rows
    return this
  }
  upsert(rows: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert'
    this.payload = rows
    this.onConflict = options?.onConflict
    this.ignoreDuplicates = Boolean(options?.ignoreDuplicates)
    return this
  }
  update(values: Row) {
    this.op = 'update'
    this.payload = values
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  eq(col: string, value: unknown) {
    this.filters.push({ kind: 'eq', col, value })
    return this
  }
  neq(col: string, value: unknown) {
    this.filters.push({ kind: 'neq', col, value })
    return this
  }
  gte(col: string, value: unknown) {
    this.filters.push({ kind: 'gte', col, value })
    return this
  }
  lte(col: string, value: unknown) {
    this.filters.push({ kind: 'lte', col, value })
    return this
  }
  in(col: string, value: unknown[]) {
    this.filters.push({ kind: 'in', col, value })
    return this
  }
  is(col: string, value: null | boolean) {
    this.filters.push({ kind: 'is', col, value })
    return this
  }
  order(col: string, options?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: options?.ascending !== false }
    return this
  }
  limit() {
    return this
  }

  async maybeSingle() {
    const res = this.exec()
    if (res.error) return { data: null, error: res.error }
    const rows = Array.isArray(res.data) ? res.data : []
    if (rows.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } }
    return { data: rows[0] ?? null, error: null }
  }

  async single() {
    const res = await this.maybeSingle()
    if (!res.error && res.data === null) return { data: null, error: { code: 'PGRST116', message: 'no rows' } }
    return res
  }

  then<T1 = { data: unknown; error: FakeError | null; count?: number | null }, T2 = never>(
    onfulfilled?: ((value: { data: unknown; error: FakeError | null; count?: number | null }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.exec()).then(onfulfilled, onrejected)
  }

  // ─── Exécution ────────────────────────────────────────────────────────────

  private embedOf(row: Row, embed: Embed): Row | null {
    const fk = (this.db.config.foreignKeys ?? []).find(
      (k) => k.table === this.table && k.ref === embed.table && (!embed.fkName || k.name === embed.fkName)
    )
    if (!fk) throw new Error(`fake: no foreign key ${this.table} → ${embed.table}`)
    const values = fk.cols.map((c) => row[c])
    return this.db.rows(fk.ref).find((r) => fk.refCols.every((c, i) => r[c] === values[i])) ?? null
  }

  private withEmbeds(row: Row): Row | null {
    const out: Row = { ...row }
    for (const e of this.embeds) {
      const target = this.embedOf(row, e)
      if (!target && e.inner) return null
      out[e.name] = target ? { ...target } : null
    }
    return out
  }

  private value(row: Row, col: string): unknown {
    if (col.includes('.')) {
      const [embed, field] = col.split('.')
      const target = row[embed] as Row | null | undefined
      return target ? target[field] : undefined
    }
    return row[col]
  }

  private matches(row: Row): boolean {
    return this.filters.every((f) => {
      const v = this.value(row, f.col)
      switch (f.kind) {
        case 'eq':
          return v === f.value
        case 'neq':
          return v !== f.value
        case 'gte':
          return String(v) >= String(f.value)
        case 'lte':
          return String(v) <= String(f.value)
        case 'gt':
          return String(v) > String(f.value)
        case 'lt':
          return String(v) < String(f.value)
        case 'in':
          return f.value.includes(v)
        case 'is':
          return f.value === null ? v === null || v === undefined : v === f.value
      }
    })
  }

  private logEntry() {
    this.db.log.push({
      table: this.table,
      op: this.op,
      filters: this.filters.map((f) => ({ col: f.col, kind: f.kind, value: f.value })),
      payload: this.payload === null ? null : JSON.parse(JSON.stringify(this.payload)),
      ...(this.onConflict !== undefined ? { onConflict: this.onConflict } : {}),
    })
  }

  private exec(): { data: unknown; error: FakeError | null; count?: number | null } {
    this.logEntry()
    const forced = this.db.failOn?.(this.table, this.op)
    if (forced) return { data: null, error: forced, count: null }
    const rows = this.db.rows(this.table)

    if (this.op === 'select') {
      let data = rows
        .map((r) => this.withEmbeds(r))
        .filter((r): r is Row => r !== null)
        .filter((r) => this.matches(r))
      if (this.orderBy) {
        const { col, ascending } = this.orderBy
        data = [...data].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (ascending ? 1 : -1))
      }
      return { data: this.headCount ? null : data, error: null, count: this.wantCount ? data.length : null }
    }

    if (this.op === 'insert' || this.op === 'upsert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload as Row]
      const touched: Row[] = []
      let conflictCols: string[] | null = null
      if (this.op === 'upsert') {
        const target = (this.onConflict ?? '').split(',').map((c) => c.trim()).filter(Boolean)
        const declared = this.db.config.uniques?.[this.table] ?? []
        const match = declared.find((u) => u.length === target.length && u.every((c) => target.includes(c)))
        if (!match) {
          return {
            data: null,
            error: { code: '42P10', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' },
          }
        }
        conflictCols = match
      }
      for (const raw of list) {
        const row: Row = { ...raw }
        if (conflictCols) {
          const existing = rows.find((r) => conflictCols!.every((c) => r[c] === row[c]))
          if (existing) {
            if (this.ignoreDuplicates) continue
            const merged = { ...existing, ...row }
            const err = this.db.checkRow(this.table, merged)
            if (err) return { data: null, error: err }
            Object.assign(existing, row)
            touched.push(existing)
            continue
          }
        }
        const err = this.db.checkRow(this.table, row)
        if (err) return { data: null, error: err }
        const dup = this.db.findUnique(this.table, row)
        if (dup) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
        if (!('id' in row)) row.id = `id-${++idCounter}`
        rows.push(row)
        touched.push(row)
      }
      return { data: this.returning ? touched.map((r) => ({ ...r })) : null, error: null }
    }

    if (this.op === 'update') {
      const values = this.payload as Row
      const target = rows.filter((r) => this.matches(r))
      for (const r of target) {
        if ('band_id' in values && values.band_id !== r.band_id) {
          return { data: null, error: { code: '42501', message: 'band_id_immutable' } }
        }
        const err = this.db.checkRow(this.table, { ...r, ...values })
        if (err) return { data: null, error: err }
      }
      target.forEach((r) => Object.assign(r, values))
      return { data: this.returning ? target.map((r) => ({ ...r })) : null, error: null }
    }

    // delete
    const kept = rows.filter((r) => !this.matches(r))
    const removed = rows.filter((r) => this.matches(r))
    this.db.tables[this.table] = kept
    return { data: this.returning ? removed : null, error: null }
  }
}

// ─── Remplaçant du module https://esm.sh/@supabase/supabase-js ────────────────

type FakeSupabaseState = {
  db: FakeDb
  users: Record<string, FakeAuthUser>
  clientKeys: string[]
}

const KEY = '__bar1172FakeSupabase'

export function installFakeSupabase(db: FakeDb, users: Record<string, FakeAuthUser>): FakeSupabaseState {
  const state: FakeSupabaseState = { db, users, clientKeys: [] }
  ;(globalThis as Record<string, unknown>)[KEY] = state
  return state
}

export function fakeSupabaseState(): FakeSupabaseState {
  const state = (globalThis as Record<string, unknown>)[KEY] as FakeSupabaseState | undefined
  if (!state) throw new Error('installFakeSupabase() not called')
  return state
}

/** Même signature que createClient de supabase-js (utilisée via vi.mock). */
export function createClient(_url: string, key: string) {
  const state = fakeSupabaseState()
  state.clientKeys.push(key)
  return {
    auth: {
      getUser: async (token: string) => {
        const user = fakeSupabaseState().users[token]
        return user ? { data: { user }, error: null } : { data: { user: null }, error: new Error('invalid JWT') }
      },
    },
    from: (table: string) => fakeSupabaseState().db.client().from(table),
    rpc: (fn: string, args?: Row) => fakeSupabaseState().db.client().rpc(fn, args),
  }
}

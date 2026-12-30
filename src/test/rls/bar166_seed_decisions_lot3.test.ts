// @vitest-environment node
// Tests BAR-166 : le seed de démonstration du lot 3 (Choisir, Noter,
// Disponibilités) s'applique sur une base munie de toutes les migrations, se
// rejoue sans doublon, refuse une base qui n'est pas la base de test, et produit
// les verdicts attendus (calculés par la base).
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
const SEED = read('supabase/tests/seed/decisions_lot3.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

let db: PGlite

type Ligne = { n: number; status: string; verdict: string | null; reason: string | null; voters: number | null; options: number; votes: number }

async function etat(): Promise<Ligne[]> {
  const r = await db.query<Ligne>(`
    select right(d.id::text, 2)::int as n, d.status::text, r.verdict::text, r.close_reason::text as reason,
           r.voters_count as voters,
           (select count(*)::int from public.decision_options o where o.decision_id = d.id) as options,
           (select count(*)::int from public.decision_votes v where v.decision_id = d.id) as votes
      from public.decisions d left join public.decision_results r on r.decision_id = d.id
     where d.id::text like 'b0166001-%' order by 1`)
  return r.rows
}

beforeAll(async () => {
  db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(UN_GROUPE)
}, 120_000)

afterAll(async () => {
  await db?.close()
})

describe('BAR-166 seed décisions lot 3', () => {
  it('produit les décisions et verdicts attendus', async () => {
    await db.exec(SEED)
    const e = await etat()
    expect(e).toHaveLength(12)
    const v = Object.fromEntries(e.map((l) => [l.n, l]))
    for (const n of [1, 2, 5, 6, 11]) expect(v[n].status).toBe('open')
    expect(v[3]).toMatchObject({ status: 'closed', verdict: 'selected', reason: 'manual', voters: 5 })
    expect(v[4]).toMatchObject({ verdict: 'tie' })
    expect(v[7]).toMatchObject({ verdict: 'selected', voters: 3 })
    expect(v[8]).toMatchObject({ verdict: 'no_result', voters: 0 })
    expect(v[9]).toMatchObject({ verdict: 'selected', voters: 4 })
    expect(v[10]).toMatchObject({ verdict: 'tie' })
    expect(v[12]).toMatchObject({ verdict: 'selected', reason: 'auto_deadline' })
    const top = await db.query<{ label: string | null; date_at: string | null }>(`
      select o.label, o.date_at::text from public.decision_results r
        join public.decision_options o on o.id = (r.tally -> 'top_option_ids' ->> 0)::uuid
       where r.decision_id in ('b0166001-0000-4000-8000-000000000003', 'b0166001-0000-4000-8000-000000000007')
       order by r.decision_id`)
    expect(top.rows.map((r) => r.label)).toEqual(['Bleu nuit', 'Logo manuscrit'])
  })

  it('se rejoue sans doublon', async () => {
    const avant = await etat()
    await db.exec(SEED)
    expect(await etat()).toEqual(avant)
    const u = await db.query<{ c: number }>(`select count(*)::int as c from public.app_users where email like 'seed-lot3-%'`)
    expect(u.rows[0].c).toBe(6)
  })

  it('refuse une base qui contient un vrai compte', async () => {
    await db.exec(`insert into public.app_users (email, name, role, is_active) values ('quelquun@example.com', 'X', 'member', true)`)
    await expect(db.exec(SEED)).rejects.toThrow(/base de test/)
    await db.exec('rollback')
    await db.exec(`delete from public.app_users where email = 'quelquun@example.com'`)
  })
})

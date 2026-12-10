// @vitest-environment node
// Tests BAR-35 : l'échéance saisie à 18:00 (heure de Paris) est stockée au bon
// instant UTC. Vrai Postgres (PGlite) muni de la coquille Supabase, migrations
// rejouées dans l'ordre de la CLI, session en UTC comme chez Supabase.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { isoToParisInput, parisInputToIso } from '@/lib/paris-time'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const U_MEMBRE = '00000000-0000-0000-0000-000000035a01'

async function commeMembre<T>(db: PGlite, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: U_MEMBRE, role: 'authenticated' }),
  ])
  await db.exec('set role authenticated')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

/** Crée une décision « date » comme le fait l'app, et renvoie ce que la base a stocké (en UTC). */
async function creer(db: PGlite, deadline: string | null, dateOption: string | null, publication: string | null) {
  const id = await commeMembre(db, async () => {
    const r = await db.query<{ id: string }>(
      `select (public.create_decision('BAR-35', 'date', null, $1::timestamptz, $2::jsonb)).id as id`,
      [deadline, JSON.stringify([{ title: 'V1', date_option: dateOption, publication_date: publication }])]
    )
    return r.rows[0].id
  })
  const r = await db.query<{ deadline: string; date_option: string; publication_date: string }>(
    `select to_char(d.deadline at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') as deadline,
            to_char(v.date_option at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') as date_option,
            to_char(v.publication_date at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') as publication_date
       from public.decisions d join public.decision_versions v on v.decision_id = d.id
      where d.id = $1`,
    [id]
  )
  return r.rows[0]
}

describe('BAR-35 : instant stocké pour une saisie à l’heure de Paris', () => {
  let db: PGlite
  beforeAll(async () => {
    db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
    await db.exec(SHELL)
    for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(`
      insert into public.app_users (email, name, role, is_active) values ('membre@bar35.test','Membre','member',true);
      insert into auth.users (id, email, email_confirmed_at) values ('${U_MEMBRE}','membre@bar35.test',now());
      insert into public.app_user_identities (auth_uid, email) values ('${U_MEMBRE}','membre@bar35.test')
        on conflict (auth_uid) do nothing;
      set timezone to 'UTC';`)
  }, 120_000)
  afterAll(() => db.close())

  it('une valeur brute sans fuseau est lue comme de l’UTC par la base (raison du correctif : 18:00Z = 19h00 à Paris)', async () => {
    const r = await creer(db, '2027-12-10T18:00', '2027-12-10T18:00', '2027-12-10T18:00')
    expect(r.deadline).toBe('2027-12-10T18:00Z')
  })

  it('18:00 en hiver → 17:00 UTC (échéance, date proposée, date de publication)', async () => {
    const saisie = '2027-12-10T18:00'
    const r = await creer(db, parisInputToIso(saisie), parisInputToIso(saisie), parisInputToIso(saisie))
    expect(r).toEqual({ deadline: '2027-12-10T17:00Z', date_option: '2027-12-10T17:00Z', publication_date: '2027-12-10T17:00Z' })
    expect(isoToParisInput(r.deadline)).toBe(saisie)
  })

  it('18:00 en été → 16:00 UTC', async () => {
    const saisie = '2027-07-10T18:00'
    const r = await creer(db, parisInputToIso(saisie), parisInputToIso(saisie), parisInputToIso(saisie))
    expect(r).toEqual({ deadline: '2027-07-10T16:00Z', date_option: '2027-07-10T16:00Z', publication_date: '2027-07-10T16:00Z' })
    expect(isoToParisInput(r.deadline)).toBe(saisie)
  })

  it('autour des changements d’heure 2027 (28 mars, 31 octobre)', async () => {
    expect((await creer(db, parisInputToIso('2027-03-27T18:00'), null, null)).deadline).toBe('2027-03-27T17:00Z')
    expect((await creer(db, parisInputToIso('2027-03-28T18:00'), null, null)).deadline).toBe('2027-03-28T16:00Z')
    expect((await creer(db, parisInputToIso('2027-10-30T18:00'), null, null)).deadline).toBe('2027-10-30T16:00Z')
    expect((await creer(db, parisInputToIso('2027-10-31T18:00'), null, null)).deadline).toBe('2027-10-31T17:00Z')
  })
})

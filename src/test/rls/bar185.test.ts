// @vitest-environment node
// Tests BAR-185 (suites de BAR-181) : la vue decision_current_votes expose
// voter_email ; modifier ou retirer un bulletin est réservé à la personne du
// bulletin (voter_email), plus au compte qui l'a déposé ; un second bulletin du
// même compte au nom d'un autre membre est refusé (23505, traduit côté client).
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées dans
// l'ordre de la CLI ; appels sous le rôle authenticated, comme l'app.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { messageErreurDecision } from '@/lib/decision-errors'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui d'une migration plus ancienne.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
const MIGRATION = '20261212160000_decisions_votant_par_email.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const ROLLBACK = read('supabase/rollback/20261212160000_decisions_votant_par_email_rollback.sql')

const uid = (n: number) => `00000000-0000-0000-0000-000000185${String(n).padStart(3, '0')}`
const U_A = uid(1)
const U_B = uid(2)
const U_C = uid(3)
const U_A2 = uid(4) // second compte de A (même e-mail membre)

const MEMBRES = `
  insert into public.app_users (email, name, role, is_active) values
    ('a@bar185.test','A','member',true),
    ('b@bar185.test','B','member',true),
    ('c@bar185.test','C','member',true);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_A}','a@bar185.test',now()),
    ('${U_B}','b@bar185.test',now()),
    ('${U_C}','c@bar185.test',now());`

async function as<T>(db: PGlite, who: string, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: who, role: 'authenticated' }),
  ])
  await db.exec('set role authenticated')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

const val = async <T,>(db: PGlite, sql: string, params: unknown[] = []) =>
  ((await db.query<{ v: T }>(sql, params)).rows[0]?.v ?? null) as T | null

let db: PGlite | null = null
afterEach(async () => {
  await db?.close()
  db = null
})

async function base() {
  const d = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await d.exec(SHELL)
  for (const f of MIGRATIONS) await d.exec(read(`supabase/migrations/${f}`))
  await d.exec(UN_GROUPE)
  await d.exec(MEMBRES)
  db = d
  return d
}

interface Creee {
  id: string
  v: string
}

async function creer(d: PGlite): Promise<Creee> {
  const id = await as(d, U_B, () =>
    val<string>(
      d,
      `select (public.create_decision(p_title => 'D', p_subject => 'question',
               p_versions => '[{"title":"V1"}]'::jsonb, p_vote_system => 'approve_reject',
               p_auto_close_when_all_voted => false)).id as v`,
    ),
  )
  const v = await val<string>(d, `select id as v from public.decision_versions where decision_id = $1`, [id])
  return { id: id!, v: v! }
}

const voter = (d: PGlite, who: string, x: Creee, vote: 'approve' | 'reject' | 'abstain') =>
  as(d, who, () => d.query(`select public.cast_decision_vote($1, $2::public.decision_vote_value, $3)`, [x.id, vote, x.v]))

const lignes = (d: PGlite, x: Creee) =>
  d
    .query<{ user_id: string; voter_email: string | null; vote: string | null }>(
      `select user_id::text, voter_email, vote::text from public.decision_votes where version_id = $1 order by voter_email`,
      [x.v],
    )
    .then((r) => r.rows)

// Le compte U_A change d'adresse : son identité est retirée (handle_new_auth_user) ;
// A recrée un compte U_A2 sur son adresse membre.
async function aChangeDeCompte(d: PGlite) {
  await d.exec(`update auth.users set email = 'autre@bar185.test' where id = '${U_A}'`)
  await d.exec(`insert into auth.users (id, email, email_confirmed_at) values ('${U_A2}','a@bar185.test',now())`)
}

// Le compte U_A est désormais rattaché à un autre membre actif (D) : ses droits
// sont ceux de D, plus ceux de A.
async function uaDevientD(d: PGlite) {
  await d.exec(`insert into public.app_users (email, name, role, is_active) values ('d@bar185.test','D','member',true)`)
  await d.exec(`update auth.users set email = 'd@bar185.test' where id = '${U_A}'`)
  expect(await val<string>(d, `select email as v from public.app_user_identities where auth_uid = '${U_A}'`)).toBe(
    'd@bar185.test',
  )
}

describe('BAR-185 : vue decision_current_votes', () => {
  it('expose voter_email : le bulletin d’un ancien compte reste rattaché au membre', async () => {
    const d = await base()
    const x = await creer(d)
    await voter(d, U_A, x, 'approve')
    await aChangeDeCompte(d)
    const rows = await as(d, U_A2, async () =>
      (
        await d.query<{ user_id: string; voter_email: string }>(
          `select user_id::text, voter_email from public.decision_current_votes where decision_id = $1`,
          [x.id],
        )
      ).rows,
    )
    expect(rows).toEqual([{ user_id: U_A, voter_email: 'a@bar185.test' }])
  }, 60_000) // BAR-1168 : chaque cas rejoue toute la chaîne (multi-groupe compris)

  it('anon ne lit pas la vue', async () => {
    const d = await base()
    await d.exec('set role anon')
    await expect(d.query(`select voter_email from public.decision_current_votes`)).rejects.toThrow(/permission denied/)
    await d.exec('reset role')
  }, 60_000) // BAR-1168 : chaque cas rejoue toute la chaîne (multi-groupe compris)
})

describe('BAR-185 : modifier ou retirer un bulletin = la personne du bulletin', () => {
  it('un compte rattaché depuis à un autre membre ne touche plus au bulletin déposé au nom de l’ancien', async () => {
    const d = await base()
    const x = await creer(d)
    await voter(d, U_A, x, 'approve')
    await uaDevientD(d)
    const n = (sql: string) => as(d, U_A, async () => (await d.query(sql, [x.v])).affectedRows ?? 0)
    expect(await n(`update public.decision_votes set vote = 'reject' where version_id = $1`)).toBe(0)
    expect(await n(`delete from public.decision_votes where version_id = $1`)).toBe(0)
    expect(await as(d, U_A, () => val<boolean>(d, `select public.retract_decision_vote($1, $2) as v`, [x.id, x.v]))).toBe(
      false,
    )
    expect(await lignes(d, x)).toEqual([{ user_id: U_A, voter_email: 'a@bar185.test', vote: 'approve' }])
  }, 60_000) // BAR-1168 : chaque cas rejoue toute la chaîne (multi-groupe compris)

  it('ce compte ne peut pas non plus voter au nom de D sur la même version : 23505, traduit', async () => {
    const d = await base()
    const x = await creer(d)
    await voter(d, U_A, x, 'approve')
    await uaDevientD(d)
    const err = await voter(d, U_A, x, 'reject').then(
      () => null,
      (e: { code?: string; message?: string }) => e,
    )
    expect(err?.code).toBe('23505')
    expect(err?.message).toMatch(/decision_votes_version_id_user_id_key/)
    expect(messageErreurDecision(err)).toMatch(/au nom d’un autre membre/)
    expect(await lignes(d, x)).toEqual([{ user_id: U_A, voter_email: 'a@bar185.test', vote: 'approve' }])
  }, 60_000) // BAR-1168 : chaque cas rejoue toute la chaîne (multi-groupe compris)

  it('la personne garde la main depuis son nouveau compte (modifier, retirer)', async () => {
    const d = await base()
    const x = await creer(d)
    await voter(d, U_A, x, 'approve')
    await aChangeDeCompte(d)
    await voter(d, U_A2, x, 'reject')
    expect(await lignes(d, x)).toEqual([{ user_id: U_A2, voter_email: 'a@bar185.test', vote: 'reject' }])
    expect(
      await as(d, U_A2, () => val<boolean>(d, `select public.retract_decision_vote($1, $2) as v`, [x.id, x.v])),
    ).toBe(true)
    expect(await lignes(d, x)).toEqual([])
  }, 60_000) // BAR-1168 : chaque cas rejoue toute la chaîne (multi-groupe compris)

  it('un autre membre ne modifie ni ne retire le bulletin (inchangé)', async () => {
    const d = await base()
    const x = await creer(d)
    await voter(d, U_A, x, 'approve')
    const n = (sql: string) => as(d, U_C, async () => (await d.query(sql, [x.v])).affectedRows ?? 0)
    expect(await n(`update public.decision_votes set vote = 'reject' where version_id = $1`)).toBe(0)
    expect(await n(`update public.decision_votes set user_id = auth.uid() where version_id = $1`)).toBe(0)
    expect(await n(`delete from public.decision_votes where version_id = $1`)).toBe(0)
    expect(await lignes(d, x)).toEqual([{ user_id: U_A, voter_email: 'a@bar185.test', vote: 'approve' }])
  }, 60_000) // BAR-1168 : chaque cas rejoue toute la chaîne (multi-groupe compris)

  it('un bulletin sans personne (ancien membre) n’est plus modifiable par l’API', async () => {
    const d = await base()
    const x = await creer(d)
    await voter(d, U_A, x, 'approve')
    await d.exec(`alter table public.decision_votes disable trigger decision_votes_votant`)
    await d.query(`update public.decision_votes set voter_email = null where version_id = $1`, [x.v])
    await d.exec(`alter table public.decision_votes enable trigger decision_votes_votant`)
    const n = (sql: string) => as(d, U_A, async () => (await d.query(sql, [x.v])).affectedRows ?? 0)
    expect(await n(`update public.decision_votes set vote = 'reject' where version_id = $1`)).toBe(0)
    expect(await n(`delete from public.decision_votes where version_id = $1`)).toBe(0)
  }, 60_000) // BAR-1168 : chaque cas rejoue toute la chaîne (multi-groupe compris)
})

describe('BAR-185 : retour arrière', () => {
  it('retour arrière puis ré-application : vue sans puis avec voter_email, bulletins conservés', async () => {
    const d = await base()
    const x = await creer(d)
    await voter(d, U_A, x, 'approve')
    const colonne = () =>
      val<number>(
        d,
        `select count(*)::int as v from information_schema.columns
          where table_name = 'decision_current_votes' and column_name = 'voter_email'`,
      )
    await d.exec(ROLLBACK_MULTI_GROUPE)
    await d.exec(ROLLBACK)
    expect(await colonne()).toBe(0)
    expect(await as(d, U_B, () => val<number>(d, `select count(*)::int as v from public.decision_current_votes`))).toBe(1)
    await d.exec(read(`supabase/migrations/${MIGRATION}`))
    expect(await colonne()).toBe(1)
    expect(await lignes(d, x)).toEqual([{ user_id: U_A, voter_email: 'a@bar185.test', vote: 'approve' }])
  }, 60_000) // BAR-1168 : chaque cas rejoue toute la chaîne (multi-groupe compris)
})

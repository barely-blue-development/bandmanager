// @vitest-environment node
// Tests RLS BAR-6 exécutés dans la CI, sans Docker ni Supabase payant :
// un vrai Postgres (PGlite, WASM) reçoit la réplique de l'état prod
// (supabase/tests/harness/bar6_prod_baseline.sql), la migration BAR-6, puis les
// tests pgTAP de supabase/tests/database/bar6_securite_rls.test.sql.
// Limite : ni GoTrue ni PostgREST ; on valide politiques, triggers et fonctions SQL.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const BASELINE = read('supabase/tests/harness/bar6_prod_baseline.sql')
const MIGRATION = read('supabase/migrations_archive/20261204190918_bar6_securite_rls.sql')
const PGTAP = read('supabase/tests/database/bar6_securite_rls.test.sql').replace(
  /^create extension if not exists pgtap.*$/m,
  '',
)

const U_MEMBRE = '00000000-0000-0000-0000-0000000000b1'
const U_ADMIN = '00000000-0000-0000-0000-0000000000a1'
const DECISION = '00000000-0000-0000-0000-00000000de01'

async function baseDb() {
  const db = new PGlite()
  await db.exec(BASELINE)
  if (!process.env.SANS_MIGRATION) await db.exec(MIGRATION)
  return db
}

/** Exécute fn en tant que rôle Supabase, avec les claims JWT demandés. */
async function as<T>(db: PGlite, role: 'anon' | 'authenticated', uid: string | null, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify(uid ? { sub: uid, role } : { role }),
  ])
  await db.exec(`set role ${role}`)
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
  }
}

describe('RLS BAR-6 : suite pgTAP de Karim sur PGlite', () => {
  it('les 28 assertions passent', async () => {
    const db = await baseDb() // migration déjà appliquée ; le fichier pgTAP ne la rejoue pas
    const res = await db.exec(PGTAP)
    const lignes = res.flatMap((r) => r.rows.flatMap((row) => Object.values(row))).filter(
      (v): v is string => typeof v === 'string' && /^(ok|not ok|FIN)/.test(v),
    )
    expect(lignes.filter((l) => l.startsWith('not ok'))).toEqual([])
    expect(lignes.filter((l) => l.startsWith('ok')).length).toBeGreaterThanOrEqual(28)
    await db.close()
  }, 60_000)
})

describe('RLS BAR-6 : profils complémentaires (anonyme, membre, jetons)', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await baseDb()
    await db.exec(`
      insert into public.app_users (email, name, role, is_active) values
        ('admin@t.test','Admin','admin',true), ('membre@t.test','Membre','member',true);
      insert into auth.users (id, email, email_confirmed_at) values
        ('${U_ADMIN}','admin@t.test',now()), ('${U_MEMBRE}','membre@t.test',now());
      insert into public.decisions (id, title, template_type) values ('${DECISION}','D','binary');
      insert into public.decision_votes (decision_id, user_id, vote) values ('${DECISION}','${U_ADMIN}','approve');
      insert into public.integration_tokens (service, refresh_token) values ('gmail','secret');`)
  }, 60_000)
  afterAll(() => db.close())

  it('anonyme : ne lit aucune fiche membre', async () => {
    const r = await as(db, 'anon', null, () => db.query('select * from public.app_users'))
    expect(r.rows).toHaveLength(0)
  })

  it('anonyme : ne lit pas les décisions ni les votes', async () => {
    const d = await as(db, 'anon', null, () => db.query('select * from public.decisions'))
    const v = await as(db, 'anon', null, () => db.query('select * from public.decision_votes'))
    expect(d.rows).toHaveLength(0)
    expect(v.rows).toHaveLength(0)
  })

  it('anonyme : ne peut pas voter', async () => {
    await expect(
      as(db, 'anon', null, () =>
        db.query(`insert into public.decision_votes (decision_id, user_id, vote) values ($1,$2,'approve')`, [DECISION, U_MEMBRE]),
      ),
    ).rejects.toThrow()
  })

  it('anonyme : integration_tokens inaccessible (jetons Gmail)', async () => {
    await expect(as(db, 'anon', null, () => db.query('select * from public.integration_tokens'))).rejects.toThrow(
      /permission denied/,
    )
  })

  it('membre : ne peut pas supprimer le vote d\'un autre', async () => {
    const r = await as(db, 'authenticated', U_MEMBRE, () =>
      db.query(`delete from public.decision_votes where user_id = $1 returning 1`, [U_ADMIN]),
    )
    expect(r.rows).toHaveLength(0)
    const reste = await db.query(`select 1 from public.decision_votes where user_id = $1`, [U_ADMIN])
    expect(reste.rows).toHaveLength(1)
  })

  it('membre : ne peut pas se désactiver / réactiver (is_active protégé)', async () => {
    await expect(
      as(db, 'authenticated', U_MEMBRE, () =>
        db.query(`update public.app_users set is_active = false where email = 'membre@t.test'`),
      ),
    ).rejects.toMatchObject({ code: '42501' })
  })
})

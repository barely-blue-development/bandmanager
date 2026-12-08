// @vitest-environment node
// Tests BAR-68 : garde et dédoublonnage de public.log_sign_out().
// Même principe que bar51.test.ts : vrai Postgres (PGlite) avec la réplique de
// l'état prod, puis les migrations BAR-6, BAR-51 et BAR-68. On rejoue les
// rôles anon / authenticated et les claims JWT (ni GoTrue ni PostgREST).
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const BASELINE = read('supabase/tests/harness/bar6_prod_baseline.sql')
const BAR6 = read('supabase/migrations_archive/20261204190918_bar6_securite_rls.sql')
const BAR51 = read('supabase/migrations/20261207171500_activity_log.sql')
const MIGRATION = read('supabase/migrations/20261208140000_log_sign_out_garde.sql')
const ROLLBACK = read('supabase/rollback/20261208140000_log_sign_out_garde_rollback.sql')

const U_MEMBRE = '00000000-0000-0000-0000-0000000000b1'
const U_AUTRE = '00000000-0000-0000-0000-0000000000c1'
const U_INACTIF = '00000000-0000-0000-0000-0000000000d1'
// Compte Google quelconque : session valide, mais aucun membre associé.
const U_INCONNU = '00000000-0000-0000-0000-0000000000e1'

type Role = 'anon' | 'authenticated'

async function as<T>(db: PGlite, role: Role, uid: string | null, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify(uid ? { sub: uid, role } : { role }),
  ])
  await db.exec(`set role ${role}`)
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

const signOut = (db: PGlite, uid: string | null, role: Role = 'authenticated') =>
  as(db, role, uid, () => db.query('select public.log_sign_out()'))

const logouts = async (db: PGlite, uid?: string) =>
  (
    await db.query<{ actor_uid: string; event_type: string; module: string }>(
      `select actor_uid, event_type, module from public.activity_log
        where event_type = 'logout' and ($1::uuid is null or actor_uid = $1::uuid) order by id`,
      [uid ?? null]
    )
  ).rows

async function nouvelleBase() {
  const db = new PGlite()
  await db.exec(BASELINE)
  await db.exec(BAR6)
  await db.exec(BAR51)
  await db.exec(MIGRATION)
  await db.exec(`
    insert into public.app_users (email, name, role, is_active) values
      ('membre@t.test','Marc Membre','member',true), ('autre@t.test','Olga Autre','member',true),
      ('inactif@t.test','Ines Inactive','member',false);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_MEMBRE}','membre@t.test',now()), ('${U_AUTRE}','autre@t.test',now()),
      ('${U_INACTIF}','inactif@t.test',now());
    -- Le compte inconnu existe dans auth.users (connexion Google réussie) mais
    -- n'a aucune identité applicative : on coupe le trigger d'identité le temps
    -- de l'insertion, comme pour un compte refusé (AccessDeniedPage).
    alter table auth.users disable trigger on_auth_user_created;
    insert into auth.users (id, email, email_confirmed_at) values ('${U_INCONNU}','intrus@gmail.test',now());
    alter table auth.users enable trigger on_auth_user_created;`)
  return db
}

describe('BAR-68 : log_sign_out, garde non-membre et dédoublonnage', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase()
  }, 60_000)
  afterAll(() => db.close())
  beforeEach(async () => {
    await db.exec('truncate public.activity_log')
  })

  it('le compte inconnu n’a bien aucune identité (précondition)', async () => {
    const r = await db.query(`select 1 from public.app_user_identities where auth_uid = $1`, [U_INCONNU])
    expect(r.rows).toHaveLength(0)
  })

  it('cas normal : 1 appel → 1 ligne logout avec le bon actor_uid', async () => {
    await signOut(db, U_MEMBRE)
    expect(await logouts(db)).toEqual([{ actor_uid: U_MEMBRE, event_type: 'logout', module: 'auth' }])
  })

  it('non-membre : 100 appels → 0 ligne, et jamais d’exception', async () => {
    for (let i = 0; i < 100; i++) await expect(signOut(db, U_INCONNU)).resolves.toBeDefined()
    const total = await db.query('select count(*)::int as n from public.activity_log')
    expect(total.rows[0]).toEqual({ n: 0 })
  })

  it('membre : 100 appels en rafale → 1 ligne', async () => {
    for (let i = 0; i < 100; i++) await signOut(db, U_MEMBRE)
    expect(await logouts(db, U_MEMBRE)).toHaveLength(1)
  })

  it('sans session : 42501 (authenticated sans sub) et refus pour anon', async () => {
    await expect(signOut(db, null)).rejects.toMatchObject({ code: '42501' })
    await expect(signOut(db, null, 'anon')).rejects.toThrow(/permission denied/)
    expect(await logouts(db)).toHaveLength(0)
  })

  it('le dédoublonnage est propre à chaque membre', async () => {
    await signOut(db, U_MEMBRE)
    await signOut(db, U_AUTRE)
    await signOut(db, U_MEMBRE)
    expect((await logouts(db)).map((r) => r.actor_uid)).toEqual([U_MEMBRE, U_AUTRE])
  })

  it('après la fenêtre de 10 s, une nouvelle déconnexion est journalisée', async () => {
    await signOut(db, U_MEMBRE)
    await db.exec(`update public.activity_log set occurred_at = now() - interval '11 seconds'`)
    await signOut(db, U_MEMBRE)
    expect(await logouts(db, U_MEMBRE)).toHaveLength(2)
  })

  it('une connexion récente ne bloque pas la déconnexion (seul un logout dédoublonne)', async () => {
    await db.exec(`update auth.users set last_sign_in_at = now() where id = '${U_MEMBRE}'`)
    await signOut(db, U_MEMBRE)
    expect(await logouts(db, U_MEMBRE)).toHaveLength(1)
  })

  // Arbitrage Hugo : membre actif uniquement. Un membre désactivé n'écrit rien,
  // sans erreur pour ne pas bloquer sa déconnexion.
  it('membre désactivé mais lié : aucune ligne, aucune erreur', async () => {
    for (let n = 0; n < 5; n++) await signOut(db, U_INACTIF)
    expect(await logouts(db, U_INACTIF)).toHaveLength(0)
  })

  it('la recherche de dédoublonnage est couverte par activity_log_actor_occurred_idx', async () => {
    await db.exec('set enable_seqscan = off')
    try {
      const plan = await db.query<{ 'QUERY PLAN': string }>(
        `explain select 1 from public.activity_log l
          where l.actor_uid = $1 and l.occurred_at > now() - interval '10 seconds' and l.event_type = 'logout'`,
        [U_MEMBRE]
      )
      expect(plan.rows.map((r) => r['QUERY PLAN']).join('\n')).toContain('activity_log_actor_occurred_idx')
    } finally {
      await db.exec('reset enable_seqscan')
    }
  })

  it('la fonction reste SECURITY DEFINER, search_path vide, non exécutable par anon', async () => {
    const r = await db.query<{ secdef: boolean; cfg: string[]; anon: boolean; auth: boolean }>(`
      select p.prosecdef as secdef, p.proconfig as cfg,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth
        from pg_proc p where p.oid = 'public.log_sign_out()'::regprocedure`)
    expect(r.rows[0]).toMatchObject({ secdef: true, anon: false, auth: true })
    expect(r.rows[0].cfg).toContain('search_path=""')
  })

  it('le retour arrière restaure l’ancien comportement, puis la migration se rejoue', async () => {
    const tmp = await nouvelleBase()
    try {
      await tmp.exec(ROLLBACK)
      for (let i = 0; i < 3; i++) await signOut(tmp, U_MEMBRE)
      expect(await logouts(tmp, U_MEMBRE)).toHaveLength(3)
      await tmp.exec('truncate public.activity_log')
      await tmp.exec(MIGRATION)
      for (let i = 0; i < 3; i++) await signOut(tmp, U_MEMBRE)
      expect(await logouts(tmp, U_MEMBRE)).toHaveLength(1)
    } finally {
      await tmp.close()
    }
  }, 60_000)
})

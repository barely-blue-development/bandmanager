// @vitest-environment node
// Tests BAR-124 : durcissement des versions et des votes des décisions.
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ dans l'ordre de la CLI (comme bar107.test.ts).
// Complète supabase/tests/database/bar124_versions_votes.test.sql (pgTAP),
// rejoué ici sur PGlite.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FICHIER = '20261210100000_decisions_versions_votes_durcissement.sql'
// Lot 0 : on rejoue l'état antérieur au moteur de vote du lot 2 (BAR-140,
// 20261211120000), qui change volontairement ces règles (plus de réouverture,
// vote rattaché à une version, clôture par RPC). Le lot 2 est couvert par
// src/test/rls/bar140.test.ts (scénarios à plusieurs utilisateurs).
const LOT2 = '20261211120000'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql') && f < LOT2)
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261210100000_decisions_versions_votes_durcissement_rollback.sql')
const GARDE = read('supabase/migrations/20261210140000_decision_version_verrouillee_membres.sql')
const GARDE_ROLLBACK = read('supabase/rollback/20261210140000_decision_version_verrouillee_membres_rollback.sql')

const U_CREATEUR = '00000000-0000-0000-0000-000000124b01'
const U_AUTRE = '00000000-0000-0000-0000-000000124c01'
const U_TIERS = '00000000-0000-0000-0000-000000124d01'

const D_A = '00000000-0000-0000-0000-0000001240da'
const D_B = '00000000-0000-0000-0000-0000001240db'
const D_C = '00000000-0000-0000-0000-0000001240dc'
const V_A1 = '00000000-0000-0000-0000-0000001240a1'
const V_B1 = '00000000-0000-0000-0000-0000001240b1'
const V_C1 = '00000000-0000-0000-0000-0000001240c1'

async function as<T>(db: PGlite, uid: string, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: uid, role: 'authenticated' }),
  ])
  await db.exec('set role authenticated')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

// Données posées AVANT la migration, comme en prod : dont un vote sur D_A
// rattaché à une version de D_B (incohérent), sur une décision close (D_C).
const SEED = `
  insert into public.app_users (email, name, role, is_active) values
    ('createur@bar124.test','Créateur','member',true),
    ('autre@bar124.test','Autre','member',true),
    ('tiers@bar124.test','Tiers','member',true);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_CREATEUR}','createur@bar124.test',now()),
    ('${U_AUTRE}','autre@bar124.test',now()),
    ('${U_TIERS}','tiers@bar124.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_CREATEUR}','createur@bar124.test'),
    ('${U_AUTRE}','autre@bar124.test'),
    ('${U_TIERS}','tiers@bar124.test')
  on conflict (auth_uid) do nothing;
  insert into public.decisions (id, title, template_type, status, created_by) values
    ('${D_A}','DA','binary','open','${U_CREATEUR}'),
    ('${D_B}','DB','binary','open','${U_CREATEUR}'),
    ('${D_C}','DC','binary','open','${U_CREATEUR}');
  insert into public.decision_versions (id, decision_id, version_number, title, created_by) values
    ('${V_A1}','${D_A}',1,'A1','${U_CREATEUR}'),
    ('${V_B1}','${D_B}',1,'B1','${U_CREATEUR}'),
    ('${V_C1}','${D_C}',1,'C1','${U_CREATEUR}');
  insert into public.decision_votes (decision_id, version_id, user_id, vote) values
    ('${D_A}','${V_A1}','${U_AUTRE}','approve'),
    ('${D_A}','${V_B1}','${U_TIERS}','approve'),
    ('${D_C}','${V_A1}','${U_AUTRE}','reject');
  update public.decisions set status = 'closed' where id = '${D_C}';`

async function nouvelleBase() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(SEED)
  await db.exec(MIGRATION)
  for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
  return db
}

const val = async <T,>(db: PGlite, sql: string, params: unknown[] = []) =>
  ((await db.query<{ v: T }>(sql, params)).rows[0]?.v ?? null) as T | null

describe('BAR-124 : versions votées verrouillées, votes cohérents', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase()
  }, 120_000)
  afterAll(() => db.close())

  it('données existantes : seuls les votes incohérents sont détachés, décision close comprise', async () => {
    const r = await db.query<{ decision_id: string; user_id: string; version_id: string | null }>(
      `select decision_id, user_id, version_id from public.decision_votes order by decision_id, user_id`,
    )
    expect(r.rows).toEqual([
      { decision_id: D_A, user_id: U_AUTRE, version_id: V_A1 },
      { decision_id: D_A, user_id: U_TIERS, version_id: null },
      { decision_id: D_C, user_id: U_AUTRE, version_id: null },
    ])
  })

  it('le trigger de vote fermé est réactivé après le nettoyage', async () => {
    expect(
      await val(
        db,
        `select tgenabled::text as v from pg_trigger
          where tgname = 'decision_votes_ouverts' and tgrelid = 'public.decision_votes'::regclass`,
      ),
    ).toBe('O')
  })

  it('le créateur ne modifie ni ne supprime une version votée (erreur decision_version_locked)', async () => {
    await as(db, U_CREATEUR, async () => {
      await expect(
        db.query(`update public.decision_versions set title = 'Réécrite' where id = $1`, [V_A1]),
      ).rejects.toThrow('decision_version_locked')
      await expect(db.query(`delete from public.decision_versions where id = $1`, [V_A1])).rejects.toThrow(
        'decision_version_locked',
      )
    })
    expect(await val(db, `select title as v from public.decision_versions where id = $1`, [V_A1])).toBe('A1')
  })

  it('une version d’une décision close est verrouillée même sans vote', async () => {
    await as(db, U_CREATEUR, async () => {
      await expect(
        db.query(`update public.decision_versions set title = 'Réécrite' where id = $1`, [V_C1]),
      ).rejects.toThrow('decision_version_locked')
    })
  })

  it('un vote ne vise pas une version d’une autre décision', async () => {
    await as(db, U_TIERS, async () => {
      await expect(
        db.query(`update public.decision_votes set version_id = $1 where decision_id = $2`, [V_B1, D_A]),
      ).rejects.toThrow(/foreign key/)
      expect(
        (await db.query(`update public.decision_votes set version_id = $1 where decision_id = $2`, [V_A1, D_A]))
          .affectedRows,
      ).toBe(1)
    })
  })

  it('la décision entière se supprime toujours, versions votées comprises', async () => {
    await as(db, U_CREATEUR, async () => {
      expect((await db.query(`delete from public.decisions where id = $1`, [D_A])).affectedRows).toBe(1)
    })
    expect(await val(db, `select count(*)::int as v from public.decision_versions where decision_id = $1`, [D_A])).toBe(0)
    expect(await val(db, `select count(*)::int as v from public.decision_votes where decision_id = $1`, [D_A])).toBe(0)
  })

  it('le retour arrière restaure l’ancien comportement, puis la migration se rejoue', async () => {
    const tmp = await nouvelleBase()
    try {
      await tmp.exec(ROLLBACK)
      await as(tmp, U_CREATEUR, async () => {
        expect(
          (await tmp.query(`update public.decision_versions set title = 'X' where id = $1`, [V_A1])).affectedRows,
        ).toBe(1)
      })
      await tmp.exec(MIGRATION)
      await as(tmp, U_CREATEUR, async () => {
        await expect(
          tmp.query(`update public.decision_versions set title = 'Y' where id = $1`, [V_A1]),
        ).rejects.toThrow('decision_version_locked')
      })
    } finally {
      await tmp.close()
    }
  }, 120_000)
})

// Revue sécurité BAR-33 : decision_version_verrouillee ne répond qu'aux membres actifs.
describe('BAR-124 : decision_version_verrouillee réservée aux membres actifs', () => {
  const U_ANCIEN = '00000000-0000-0000-0000-000000124f01'
  let db: PGlite
  const verrouillee = () =>
    as(db, U_ANCIEN, () => val<boolean>(db, `select public.decision_version_verrouillee($1) as v`, [V_A1]))

  beforeAll(async () => {
    db = await nouvelleBase()
    await db.exec(`
      insert into public.app_users (email, name, role, is_active) values ('ancien@bar124.test','Ancien','member',false);
      insert into auth.users (id, email, email_confirmed_at) values ('${U_ANCIEN}','ancien@bar124.test',now());
      insert into public.app_user_identities (auth_uid, email) values ('${U_ANCIEN}','ancien@bar124.test')
      on conflict (auth_uid) do nothing;`)
  }, 120_000)
  afterAll(() => db.close())

  it('un membre actif voit la version votée verrouillée, un ancien membre obtient false', async () => {
    expect(
      await as(db, U_AUTRE, () => val<boolean>(db, `select public.decision_version_verrouillee($1) as v`, [V_A1])),
    ).toBe(true)
    expect(await verrouillee()).toBe(false)
  })

  it('le retour arrière retire la garde, puis la migration se rejoue', async () => {
    await db.exec(GARDE_ROLLBACK)
    expect(await verrouillee()).toBe(true)
    await db.exec(GARDE)
    expect(await verrouillee()).toBe(false)
  })
})

// Le fichier pgTAP lui-même, exécuté sur PGlite avec le mini-pgTAP de BAR-6
// (supabase/tests/harness/bar6_prod_baseline.sql).
const MINI_PGTAP = /-- Mini pgTAP[\s\S]*?grant execute on all functions in schema extensions to anon, authenticated;/.exec(
  read('supabase/tests/harness/bar6_prod_baseline.sql'),
)![0]
const PGTAP = read('supabase/tests/database/bar124_versions_votes.test.sql').replace(
  /^create extension if not exists pgtap.*$/m,
  '',
)

describe('BAR-124 : suite pgTAP sur PGlite', () => {
  it('toutes les assertions du plan passent', async () => {
    const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
    await db.exec(SHELL)
    for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(MINI_PGTAP)
    const res = await db.exec(PGTAP)
    const lignes = res
      .flatMap((r) => r.rows.flatMap((row) => Object.values(row)))
      .filter((v): v is string => typeof v === 'string' && /^(1\.\.|ok|not ok|FIN)/.test(v))
    const plan = Number(lignes.find((l) => l.startsWith('1..'))?.slice(3))
    expect(lignes.filter((l) => l.startsWith('not ok'))).toEqual([])
    expect(plan).toBeGreaterThan(0)
    expect(lignes.filter((l) => l.startsWith('ok')).length).toBe(plan)
    await db.close()
  }, 120_000)
})

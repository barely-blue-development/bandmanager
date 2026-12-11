// @vitest-environment node
// Tests BAR-107 : décisions — droits imposés par la base, vote fermé après
// clôture ou échéance, création atomique, numéros de version attribués par la base.
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ dans l'ordre de la CLI (comme bar78.test.ts).
// Complète supabase/tests/database/bar107_decisions_droits.test.sql (pgTAP),
// qui ne tourne pas en CI.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FICHIER = '20261209143000_decisions_droits_base.sql'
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
const ROLLBACK = read('supabase/rollback/20261209143000_decisions_droits_base_rollback.sql')

const U_ADMIN = '00000000-0000-0000-0000-000000107a01'
const U_CREATEUR = '00000000-0000-0000-0000-000000107b01'
const U_AUTRE = '00000000-0000-0000-0000-000000107c01'
const U_INACTIF = '00000000-0000-0000-0000-000000107d01'

const D_OUVERTE = '00000000-0000-0000-0000-0000001070d1'
const D_CLOSE = '00000000-0000-0000-0000-0000001070dc'
const D_ECHUE = '00000000-0000-0000-0000-0000001070dd'
const D_A_VENIR = '00000000-0000-0000-0000-0000001070df'
const V_OUVERTE = '00000000-0000-0000-0000-0000001070e1'
const V_CLOSE_1 = '00000000-0000-0000-0000-0000001070e2'
const V_CLOSE_2 = '00000000-0000-0000-0000-0000001070e3'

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

// Données posées AVANT la migration, comme en prod : dont deux versions de
// D_CLOSE portant le même numéro (doublon à renuméroter).
const SEED = `
  insert into public.app_users (email, name, role, is_active) values
    ('admin@bar107.test','Admin','admin',true),
    ('createur@bar107.test','Créateur','member',true),
    ('autre@bar107.test','Autre','member',true),
    ('inactif@bar107.test','Inactif','member',false);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_ADMIN}','admin@bar107.test',now()),
    ('${U_CREATEUR}','createur@bar107.test',now()),
    ('${U_AUTRE}','autre@bar107.test',now()),
    ('${U_INACTIF}','inactif@bar107.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_ADMIN}','admin@bar107.test'),
    ('${U_CREATEUR}','createur@bar107.test'),
    ('${U_AUTRE}','autre@bar107.test'),
    ('${U_INACTIF}','inactif@bar107.test')
  on conflict (auth_uid) do nothing;
  insert into public.decisions (id, title, template_type, status, created_by, deadline) values
    ('${D_OUVERTE}','D1','binary','open','${U_CREATEUR}',null),
    ('${D_CLOSE}','DC','binary','open','${U_CREATEUR}',null),
    ('${D_ECHUE}','DP','binary','open','${U_CREATEUR}',now() - interval '1 hour'),
    ('${D_A_VENIR}','DF','binary','open','${U_CREATEUR}',now() + interval '1 hour');
  insert into public.decision_versions (id, decision_id, version_number, title, created_by, created_at) values
    ('${V_OUVERTE}','${D_OUVERTE}',1,'V1','${U_CREATEUR}',now()),
    ('${V_CLOSE_1}','${D_CLOSE}',1,'V1','${U_CREATEUR}',now() - interval '2 minutes'),
    ('${V_CLOSE_2}','${D_CLOSE}',1,'V2','${U_CREATEUR}',now() - interval '1 minute');
  insert into public.decision_votes (decision_id, version_id, user_id, vote) values
    ('${D_CLOSE}','${V_CLOSE_2}','${U_AUTRE}','approve');
  update public.decisions set status = 'closed' where id = '${D_CLOSE}';`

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

describe('BAR-107 : décisions — droits imposés par la base', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase()
  }, 120_000)
  afterAll(() => db.close())

  it('données existantes : les doublons de numéro sont renumérotés, dans l’ordre', async () => {
    const r = await db.query<{ title: string; version_number: number }>(
      `select title, version_number from public.decision_versions where decision_id = $1 order by version_number`,
      [D_CLOSE]
    )
    expect(r.rows).toEqual([
      { title: 'V1', version_number: 1 },
      { title: 'V2', version_number: 2 },
    ])
    expect(await val(db, `select count(*)::int as v from public.decisions`)).toBe(4)
  })

  it('un membre non créateur ne peut ni modifier, ni clôturer, ni supprimer', async () => {
    await as(db, U_AUTRE, async () => {
      expect((await db.query(`update public.decisions set title = 'X' where id = $1`, [D_OUVERTE])).affectedRows).toBe(0)
      expect((await db.query(`update public.decisions set status = 'closed' where id = $1`, [D_OUVERTE])).affectedRows).toBe(0)
      expect((await db.query(`delete from public.decisions where id = $1`, [D_OUVERTE])).affectedRows).toBe(0)
      expect((await db.query(`update public.decision_versions set title = 'X' where id = $1`, [V_OUVERTE])).affectedRows).toBe(0)
      expect((await db.query(`delete from public.decision_versions where id = $1`, [V_OUVERTE])).affectedRows).toBe(0)
      await expect(
        db.query(`select public.add_decision_version($1, '{"title":"x"}')`, [D_OUVERTE])
      ).rejects.toThrow(/row-level security/)
      await expect(
        db.query(`insert into public.decisions (title, template_type, created_by) values ('U', 'binary', $1)`, [U_CREATEUR])
      ).rejects.toThrow(/row-level security/)
    })
    expect(await val(db, `select title || '/' || status as v from public.decisions where id = $1`, [D_OUVERTE])).toBe('D1/open')
    expect(await val(db, `select count(*)::int as v from public.decision_versions where decision_id = $1`, [D_OUVERTE])).toBe(1)
  })

  it('un membre inactif ne crée rien', async () => {
    await as(db, U_INACTIF, async () => {
      await expect(
        db.query(`select public.create_decision('I', 'binary', null, null, '[{"title":"v"}]')`)
      ).rejects.toThrow(/row-level security/)
    })
  })

  it('le créateur modifie, clôture, rouvre et ajoute une version numérotée par la base', async () => {
    await as(db, U_CREATEUR, async () => {
      expect((await db.query(`update public.decisions set title = 'D1 bis' where id = $1`, [D_OUVERTE])).affectedRows).toBe(1)
      expect((await db.query(`update public.decisions set status = 'closed' where id = $1`, [D_OUVERTE])).affectedRows).toBe(1)
      expect((await db.query(`update public.decisions set status = 'open' where id = $1`, [D_OUVERTE])).affectedRows).toBe(1)
      await expect(
        db.query(`update public.decisions set created_by = $1 where id = $2`, [U_AUTRE, D_OUVERTE])
      ).rejects.toThrow(/decision_created_by_immutable/)
      const v = await db.query<{ version_number: number; created_by: string }>(
        `select version_number, created_by from public.add_decision_version($1, '{"title":"V2"}')`,
        [D_OUVERTE]
      )
      expect(v.rows[0]).toEqual({ version_number: 2, created_by: U_CREATEUR })
      await expect(
        db.query(`update public.decision_versions set version_number = 9 where id = $1`, [V_OUVERTE])
      ).rejects.toThrow(/decision_version_immutable/)
    })
  })

  it('un admin peut agir sur la décision d’un autre', async () => {
    await as(db, U_ADMIN, async () => {
      expect((await db.query(`update public.decisions set title = 'Par admin' where id = $1`, [D_OUVERTE])).affectedRows).toBe(1)
      const v = await db.query<{ id: string; version_number: number }>(
        `select id, version_number from public.add_decision_version($1, '{"title":"V3"}')`,
        [D_OUVERTE]
      )
      expect(v.rows[0].version_number).toBe(3)
      expect((await db.query(`delete from public.decision_versions where id = $1`, [v.rows[0].id])).affectedRows).toBe(1)
    })
  })

  it('vote refusé sur une décision close ou échue, accepté avant l’échéance', async () => {
    await as(db, U_AUTRE, async () => {
      await expect(
        db.query(
          `insert into public.decision_votes (decision_id, user_id, vote) values ($1, $2, 'reject')
           on conflict (decision_id, user_id) do update set vote = excluded.vote`,
          [D_CLOSE, U_AUTRE]
        )
      ).rejects.toThrow(/decision_closed/)
      await expect(db.query(`delete from public.decision_votes where decision_id = $1`, [D_CLOSE])).rejects.toThrow(
        /decision_closed/
      )
      await expect(
        db.query(`insert into public.decision_votes (decision_id, user_id, vote) values ($1, $2, 'approve')`, [D_ECHUE, U_AUTRE])
      ).rejects.toThrow(/decision_deadline_passed/)
      const ok = await db.query(
        `insert into public.decision_votes (decision_id, user_id, vote) values ($1, $2, 'approve')`,
        [D_A_VENIR, U_AUTRE]
      )
      expect(ok.affectedRows).toBe(1)
    })
    expect(await val(db, `select vote::text as v from public.decision_votes where decision_id = $1`, [D_CLOSE])).toBe('approve')
  })

  it('une décision close se supprime entière ; sa version votée, non (BAR-124)', async () => {
    await as(db, U_CREATEUR, async () => {
      await expect(db.query(`delete from public.decision_versions where id = $1`, [V_CLOSE_2])).rejects.toThrow(
        'decision_version_locked',
      )
    })
    expect(await val(db, `select version_id as v from public.decision_votes where decision_id = $1`, [D_CLOSE])).toBe(V_CLOSE_2)
    await as(db, U_CREATEUR, async () => {
      expect((await db.query(`delete from public.decisions where id = $1`, [D_CLOSE])).affectedRows).toBe(1)
    })
    expect(await val(db, `select count(*)::int as v from public.decision_votes where decision_id = $1`, [D_CLOSE])).toBe(0)
  })

  it('create_decision est atomique', async () => {
    await as(db, U_CREATEUR, async () => {
      await db.query(
        `select public.create_decision('Atomique', 'date', null, null,
           '[{"title":"A","is_active":true},{"title":"B","tags":["x","y"]}]')`
      )
      await expect(
        db.query(`select public.create_decision('Ratée', 'date', null, null, '[{"title":"A"},{"date_option":"pas une date"}]')`)
      ).rejects.toThrow()
    })
    const r = await db.query<{ n: number; t: string; a: boolean; by: string }>(
      `select v.version_number as n, v.title as t, v.is_active as a, d.created_by as by
         from public.decision_versions v join public.decisions d on d.id = v.decision_id
        where d.title = 'Atomique' order by 1`
    )
    expect(r.rows).toEqual([
      { n: 1, t: 'A', a: true, by: U_CREATEUR },
      { n: 2, t: 'B', a: false, by: U_CREATEUR },
    ])
    expect(await val(db, `select count(*)::int as v from public.decisions where title = 'Ratée'`)).toBe(0)
  })

  it('le retour arrière restaure l’ancien comportement, puis la migration se rejoue', async () => {
    const tmp = await nouvelleBase()
    try {
      await tmp.exec(ROLLBACK)
      await as(tmp, U_AUTRE, async () => {
        expect((await tmp.query(`update public.decisions set title = 'X' where id = $1`, [D_OUVERTE])).affectedRows).toBe(1)
      })
      await tmp.exec(MIGRATION)
      await as(tmp, U_AUTRE, async () => {
        expect((await tmp.query(`update public.decisions set title = 'Y' where id = $1`, [D_OUVERTE])).affectedRows).toBe(0)
      })
    } finally {
      await tmp.close()
    }
  }, 120_000)
})

// Le fichier pgTAP lui-même, exécuté sur PGlite avec le mini-pgTAP de BAR-6
// (supabase/tests/harness/bar6_prod_baseline.sql) complété de ok() : la suite
// tourne ainsi dans la CI, en plus de `supabase test db`.
const MINI_PGTAP =
  /-- Mini pgTAP[\s\S]*?grant execute on all functions in schema extensions to anon, authenticated;/.exec(
    read('supabase/tests/harness/bar6_prod_baseline.sql'),
  )![0] +
  `
create function extensions.ok(okv boolean, descr text) returns text language sql as $$
  select extensions._tap(okv, descr) $$;
grant execute on function extensions.ok(boolean, text) to anon, authenticated;`
const PGTAP = read('supabase/tests/database/bar107_decisions_droits.test.sql').replace(
  /^create extension if not exists pgtap.*$/m,
  '',
)

describe('BAR-107 : suite pgTAP sur PGlite', () => {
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

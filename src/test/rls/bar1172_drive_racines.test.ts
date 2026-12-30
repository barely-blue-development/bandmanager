// @vitest-environment node
// BAR-1172 (G16) : dossiers Drive racine par groupe (migration 20261230180000).
// - public.band_drive_roots : règles de toute table à band_id, aucun droit pour
//   l'application, lecture seule pour service_role, un dossier = un seul groupe ;
// - public.drive_media_root_owners : service_role seulement, dit pour une chaîne
//   de dossiers lesquels sont des racines du groupe demandé (true) ou d'un autre
//   groupe (false) ;
// - le script d'embarquement supabase/ops/bar1172_drive_racine.sql ;
// - migration rejouable, retour arrière propre.
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées dans
// l'ordre de la CLI.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const MIGRATION = '20261230180000_multi_groupe_drive_racines.sql'
const RB = read('supabase/rollback/20261230180000_multi_groupe_drive_racines_rollback.sql')
const OPS = read('supabase/ops/bar1172_drive_racine.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const BAND_A = 'b1ae0b1e-0000-4000-8000-000000000001' // barely-blue (créé par la migration de base)
const BAND_B = 'de30de30-0000-4000-8000-00000000000b'
const ROOT_A = 'racineDriveGroupeA_01'
const ROOT_B = 'racineDriveGroupeB_01'
const AUTRE = 'dossierQuelconque_01'
const U_A = '00000000-0000-0000-0000-000000117201'

async function base() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
  // Session « SQL Editor » : pas d'utilisateur (current_band_id() = null).
  await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  await db.exec(`
    insert into public.bands (id, slug, name) values ('${BAND_B}', 'demo', 'Démo');
    insert into public.app_users (email, name, role, is_active, band_id) values
      ('admin@groupe-a.test', 'Admin A', 'admin', true, '${BAND_A}');
    insert into auth.users (id, email, email_confirmed_at) values ('${U_A}', 'admin@groupe-a.test', now());
    insert into public.app_user_identities (auth_uid, email) values ('${U_A}', 'admin@groupe-a.test')
      on conflict (auth_uid) do nothing;
    insert into public.band_drive_roots (band_id, folder_id, label) values
      ('${BAND_A}', '${ROOT_A}', 'Recette A'),
      ('${BAND_B}', '${ROOT_B}', 'Recette B');`)
  return db
}

/** Code SQLSTATE et message d'une requête qui doit échouer. */
async function erreur(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p
  } catch (e) {
    const err = e as { code?: string; message: string }
    return { code: err.code, message: err.message }
  }
  throw new Error('la requête aurait dû échouer')
}

/** Requête refusée dans une transaction ouverte : la transaction reste utilisable. */
async function refuse(db: PGlite, sql: string) {
  await db.exec('savepoint essai')
  const e = await erreur(db.query(sql))
  await db.exec('rollback to savepoint essai')
  return e
}

async function enRole<T>(db: PGlite, role: string, fn: () => Promise<T>, sub: string | null = null) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify(sub ? { sub, role } : { role }),
  ])
  await db.exec(`set role ${role}`)
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

/** Chaque scénario dans une transaction annulée. */
async function annule<T>(db: PGlite, fn: () => Promise<T>) {
  await db.exec('begin')
  try {
    return await fn()
  } finally {
    await db.exec('rollback')
  }
}

const owners = (db: PGlite, band: string | null, ids: string[] | null) =>
  enRole(db, 'service_role', async () =>
    (
      await db.query<{ folder_id: string; own: boolean }>(
        `select folder_id, own from public.drive_media_root_owners($1::uuid, $2::text[]) order by folder_id`,
        [band, ids]
      )
    ).rows.map((r) => [r.folder_id, r.own])
  )

describe('BAR-1172 : band_drive_roots', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('RLS, politique restrictive exacte, déclencheurs', async () => {
    const t = await db.query<{ rls: boolean }>(
      `select relrowsecurity as rls from pg_class where oid = 'public.band_drive_roots'::regclass`
    )
    expect(t.rows[0].rls).toBe(true)
    const p = await db.query<{ permissive: string; qual: string; check: string }>(
      `select permissive, qual, with_check as check from pg_policies
        where schemaname = 'public' and tablename = 'band_drive_roots'`
    )
    expect(p.rows).toHaveLength(1)
    expect(p.rows[0].permissive).toBe('RESTRICTIVE')
    expect(p.rows[0].qual.replace(/\s+/g, '')).toBe('(band_id=(SELECTcurrent_band_id()AScurrent_band_id))')
    expect(p.rows[0].check.replace(/\s+/g, '')).toBe('(band_id=(SELECTcurrent_band_id()AScurrent_band_id))')
    const g = await db.query<{ tgname: string }>(
      `select tgname from pg_trigger where tgrelid = 'public.band_drive_roots'::regclass and not tgisinternal order by tgname`
    )
    // Ordre alphabétique = ordre d'exécution : l'immuabilité de band_id passe d'abord.
    expect(g.rows.map((r) => r.tgname)).toEqual(['aa_band_id_immutable', 'band_drive_roots_un_seul_groupe'])
  })

  it('application (anon, authenticated) : ni lecture ni écriture, même pour un admin de son groupe', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const sql of [
        `select * from public.band_drive_roots`,
        `insert into public.band_drive_roots (folder_id) values ('${AUTRE}')`,
        `update public.band_drive_roots set label = 'x'`,
        `delete from public.band_drive_roots`,
      ]) {
        const e = await annule(db, () =>
          enRole(db, role, () => refuse(db, sql), role === 'authenticated' ? U_A : null)
        )
        expect([role, sql, e.message]).toEqual([role, sql, expect.stringMatching(/permission denied/)])
      }
    }
  })

  it('service_role : lecture seule (l’embarquement se fait en SQL, jamais depuis une fonction)', async () => {
    await annule(db, () =>
      enRole(db, 'service_role', async () => {
        const r = await db.query(`select folder_id from public.band_drive_roots order by folder_id`)
        expect(r.rows).toHaveLength(2)
        expect((await refuse(db, `insert into public.band_drive_roots (band_id, folder_id) values ('${BAND_A}', '${AUTRE}')`)).message).toMatch(
          /permission denied/
        )
      })
    )
    await annule(db, () =>
      enRole(db, 'service_role', async () => {
        expect((await refuse(db, `delete from public.band_drive_roots`)).message).toMatch(/permission denied/)
      })
    )
  })

  it('un dossier n’appartient qu’à un seul groupe (23505 drive_root_other_band)', async () => {
    await annule(db, async () => {
      const e = await erreur(db.query(`insert into public.band_drive_roots (band_id, folder_id) values ('${BAND_B}', '${ROOT_A}')`))
      expect(e).toMatchObject({ code: '23505', message: 'drive_root_other_band' })
    })
    await annule(db, async () => {
      const e = await erreur(db.query(`update public.band_drive_roots set folder_id = '${ROOT_A}' where folder_id = '${ROOT_B}'`))
      expect(e).toMatchObject({ code: '23505', message: 'drive_root_other_band' })
    })
  })

  it('band_id obligatoire (23502) et immuable (42501 band_id_immutable)', async () => {
    await annule(db, async () => {
      const e = await erreur(db.query(`insert into public.band_drive_roots (folder_id) values ('${AUTRE}')`))
      expect(e.code).toBe('23502')
    })
    await annule(db, async () => {
      const e = await erreur(db.query(`update public.band_drive_roots set band_id = '${BAND_B}' where folder_id = '${ROOT_A}'`))
      expect(e).toMatchObject({ code: '42501', message: 'band_id_immutable' })
    })
  })

  it.each([
    ['identifiant trop court', `'court'`, 'null'],
    ['identifiant avec /', `'../files/abcdef'`, 'null'],
    ['lien complet', `'https://drive.google.com/drive/folders/${AUTRE}'`, 'null'],
    ['libellé vide', `'${AUTRE}'`, `'  '`],
    ['libellé trop long', `'${AUTRE}'`, `'${'x'.repeat(101)}'`],
  ])('%s → refusé (23514)', async (_l, folder, label) => {
    await annule(db, async () => {
      const e = await erreur(
        db.query(`insert into public.band_drive_roots (band_id, folder_id, label) values ('${BAND_A}', ${folder}, ${label})`)
      )
      expect(e.code).toBe('23514')
    })
  })

  it('groupe supprimé avec ses racines : refusé (ON DELETE RESTRICT)', async () => {
    await annule(db, async () => {
      const e = await erreur(db.query(`delete from public.bands where id = '${BAND_B}'`))
      expect(e.code).toBe('23001')
    })
  })
})

describe('BAR-1172 : drive_media_root_owners', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('racine du groupe → true ; racine d’un autre groupe → false ; autre dossier → absent', async () => {
    expect(await owners(db, BAND_A, [ROOT_A, ROOT_B, AUTRE])).toEqual([
      [ROOT_A, true],
      [ROOT_B, false],
    ])
    expect(await owners(db, BAND_B, [ROOT_A, ROOT_B, AUTRE])).toEqual([
      [ROOT_A, false],
      [ROOT_B, true],
    ])
    expect(await owners(db, BAND_A, [AUTRE])).toEqual([])
  })

  it('dossier enregistré pour deux groupes malgré le déclencheur → false pour les deux (échec fermé)', async () => {
    await annule(db, async () => {
      await db.exec(`set local session_replication_role = replica`)
      await db.exec(`insert into public.band_drive_roots (band_id, folder_id) values ('${BAND_B}', '${ROOT_A}')`)
      await db.exec(`set local session_replication_role = origin`)
      expect(await owners(db, BAND_A, [ROOT_A])).toEqual([[ROOT_A, false]])
      expect(await owners(db, BAND_B, [ROOT_A])).toEqual([[ROOT_A, false]])
    })
  })

  it.each([
    ['groupe absent', null, [ROOT_A]],
    ['groupe inconnu', '00000000-0000-4000-8000-0000000000ff', [ROOT_A]],
    ['liste absente', BAND_A, null],
    ['liste vide', BAND_A, []],
    ['plus de 400 dossiers', BAND_A, Array.from({ length: 401 }, (_, i) => `dossier_${String(i).padStart(6, '0')}`)],
    ['identifiant invalide', BAND_A, [ROOT_A, "x' or '1'='1"]],
    ['identifiant null', BAND_A, [ROOT_A, null]],
  ])('%s → 22023 drive_scope_invalid', async (_l, band, ids) => {
    const e = await erreur(owners(db, band, ids as string[] | null))
    expect(e).toMatchObject({ code: '22023', message: 'drive_scope_invalid' })
  })

  it('exécutable par service_role seulement', async () => {
    for (const role of ['anon', 'authenticated']) {
      const e = await erreur(
        enRole(db, role, () => db.query(`select * from public.drive_media_root_owners('${BAND_A}', array['${ROOT_A}'])`), role === 'authenticated' ? U_A : null)
      )
      expect(e.message).toMatch(/permission denied/)
    }
  })

  it('fonction : invoker, search_path vide, stable', async () => {
    const r = await db.query<{ secdef: boolean; config: string[] | null; volatile: string }>(
      `select prosecdef as secdef, proconfig as config, provolatile as volatile
         from pg_proc where oid = 'public.drive_media_root_owners(uuid, text[])'::regprocedure`
    )
    expect(r.rows[0]).toEqual({ secdef: false, config: ['search_path=""'], volatile: 's' })
  })
})

describe('BAR-1172 : script d’embarquement et migration', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  const script = (slug: string, dossier: string) =>
    OPS.replace(`'barely-blue', '<coller ici le lien du dossier>'`, `'${slug}', '${dossier}'`)

  it('le gabarit contient bien les valeurs à remplacer', () => {
    expect(OPS).toContain(`values ('barely-blue', '<coller ici le lien du dossier>',`)
  })

  it('lien de dossier → identifiant enregistré pour le groupe ; rejouable sans effet', async () => {
    await annule(db, async () => {
      const lien = 'https://drive.google.com/drive/u/0/folders/nouveauDossierDemo_01?usp=sharing'
      await db.exec(script('demo', lien))
      await db.exec(script('demo', lien))
      const r = await db.query<{ band_id: string; folder_id: string }>(
        `select band_id, folder_id from public.band_drive_roots where folder_id = 'nouveauDossierDemo_01'`
      )
      expect(r.rows).toEqual([{ band_id: BAND_B, folder_id: 'nouveauDossierDemo_01' }])
    })
  })

  it('dossier déjà racine d’un autre groupe → refusé ; gabarit non rempli → refusé', async () => {
    await annule(db, async () => {
      expect((await erreur(db.exec(script('demo', ROOT_A)))).message).toBe('drive_root_other_band')
    })
    await annule(db, async () => {
      expect((await erreur(db.exec(OPS))).code).toBe('23514')
    })
  })

  it('slug inconnu → rien inséré', async () => {
    await annule(db, async () => {
      await db.exec(script('inconnu', 'dossierSansGroupe_01'))
      const r = await db.query(`select 1 from public.band_drive_roots where folder_id = 'dossierSansGroupe_01'`)
      expect(r.rows).toEqual([])
    })
  })

  it('migration rejouable ; retour arrière puis réapplication', async () => {
    await db.exec(read(`supabase/migrations/${MIGRATION}`))
    const avant = await db.query(`select band_id, folder_id from public.band_drive_roots order by folder_id`)
    expect(avant.rows).toHaveLength(2)
    await db.exec(RB)
    const apres = await db.query<{ t: string | null; f: string | null }>(
      `select to_regclass('public.band_drive_roots')::text as t,
              to_regprocedure('public.drive_media_root_owners(uuid, text[])')::text as f`
    )
    expect(apres.rows[0]).toEqual({ t: null, f: null })
    await db.exec(read(`supabase/migrations/${MIGRATION}`))
    expect(await owners(db, BAND_A, [ROOT_A])).toEqual([])
  })
})

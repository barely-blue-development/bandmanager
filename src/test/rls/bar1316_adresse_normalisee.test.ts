// @vitest-environment node
// BAR-1316 (revue sécurité de Charles, BAR-1315) : migration
// 20261230235000_app_users_adresse_normalisee.
//
// Un vrai Postgres (PGlite) reçoit la coquille Supabase puis toutes les
// migrations. Deux groupes A et B, chacun avec un admin et un membre (fiche,
// compte Auth, identité). Chaque scénario se joue dans une transaction annulée.
// Critères :
//   1. l'adresse d'une fiche est en minuscules et sans caractère blanc, pour
//      tous les rôles : un admin ne peut créer ni renommer une fiche dont
//      l'adresse ne diffère que par la casse de celle d'un autre groupe (G2) ;
//   2. supprimer_groupe(A) ne touche ni la fiche, ni l'identité, ni le compte
//      Auth d'un membre de B dont l'adresse ne diffère que par la casse d'une
//      fiche de A, même contrainte 1 retirée (le rapprochement est exact) ;
//      les comptes de A sont bien supprimés ;
//   3. la migration échoue sans rien appliquer si une fiche existante est hors
//      règle ; son retour arrière rend le schéma d'avant, puis elle se rejoue.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const FICHIER = '20261230235000_app_users_adresse_normalisee.sql'
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261230235000_app_users_adresse_normalisee_rollback.sql')
const CONTRAINTE = 'app_users_email_normalisee'

// ---------------------------------------------------------------------------
// Groupes et comptes de test
// ---------------------------------------------------------------------------

type G = 'A' | 'B'
const PREFIXE: Record<G, string> = { A: 'aaaaaaaa', B: 'bbbbbbbb' }
const id = (g: G, n: number) => `${PREFIXE[g]}-0000-4000-8000-${String(n).padStart(12, '0')}`
const BAND: Record<G, string> = { A: id('A', 0), B: id('B', 0) }
const SLUG: Record<G, string> = { A: 'groupe-a', B: 'groupe-b' }
const UID = (g: G) => ({ admin: id(g, 1), membre: id(g, 2) })
const MAIL = (g: G) => ({ admin: `admin@groupe-${g.toLowerCase()}.test`, membre: `membre@groupe-${g.toLowerCase()}.test` })
/** Adresse du membre de B, à la casse près. */
const VARIANTE_B = 'Membre@Groupe-B.test'

// ---------------------------------------------------------------------------
// Exécution sous un profil
// ---------------------------------------------------------------------------

type Profil = { role: 'authenticated'; uid: string } | { role: 'postgres' }
const pg: Profil = { role: 'postgres' }
const auth = (uid: string): Profil => ({ role: 'authenticated', uid })

interface Issue {
  ok: boolean
  rows: Record<string, unknown>[]
  code: string | null
  contrainte: string | null
}

/** Exécute sql sous le profil p, dans un point de sauvegarde (doit être dans une transaction). */
async function sous(db: PGlite, p: Profil, sql: string, params: unknown[] = []): Promise<Issue> {
  await db.exec('savepoint s')
  const claims = p.role === 'authenticated' ? { sub: p.uid, role: 'authenticated' } : {}
  await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
  if (p.role !== 'postgres') await db.exec(`set local role ${p.role}`)
  try {
    const r = await db.query<Record<string, unknown>>(sql, params)
    await db.exec('release savepoint s')
    return { ok: true, rows: r.rows, code: null, contrainte: null }
  } catch (e) {
    await db.exec('rollback to savepoint s')
    const x = e as { code?: string; constraint?: string }
    return { ok: false, rows: [], code: x.code ?? null, contrainte: x.constraint ?? null }
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', true)`)
  }
}

/** Transaction toujours annulée : aucun scénario ne laisse de trace pour le suivant. */
async function annulee<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec('begin')
  try {
    return await fn()
  } finally {
    await db.exec('rollback')
  }
}

async function nouvelleBase({ sauf = [] }: { sauf?: string[] } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) if (!sauf.includes(f)) await db.exec(read(`supabase/migrations/${f}`))
  await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  return db
}

async function semer(db: PGlite, g: G) {
  const u = UID(g)
  const m = MAIL(g)
  await db.exec(`
    insert into public.bands (id, slug, name) values ('${BAND[g]}', '${SLUG[g]}', 'Groupe ${g}');
    insert into public.app_users (email, name, role, is_active, band_id) values
      ('${m.admin}', 'Admin ${g}', 'admin', true, '${BAND[g]}'),
      ('${m.membre}', 'Membre ${g}', 'member', true, '${BAND[g]}');
    insert into auth.users (id, email, email_confirmed_at) values
      ('${u.admin}', '${m.admin}', now()), ('${u.membre}', '${m.membre}', now());
    insert into public.app_user_identities (auth_uid, email) values
      ('${u.admin}', '${m.admin}'), ('${u.membre}', '${m.membre}')
    on conflict (auth_uid) do nothing;`)
}

/** Ce qui reste du membre de B : fiche, identité, compte Auth (adresse exacte). */
async function membreB(db: PGlite) {
  const { rows } = await db.query<{ fiche: number; identite: number; compte: number }>(
    `select (select count(*)::int from public.app_users where email = $1 and band_id = $3) as fiche,
            (select count(*)::int from public.app_user_identities where email = $1 and auth_uid = $2) as identite,
            (select count(*)::int from auth.users where email = $1 and id = $2) as compte`,
    [MAIL('B').membre, UID('B').membre, BAND.B],
  )
  return rows[0]
}

async function empreinteSchema(db: PGlite) {
  const rows = (await db.exec(FINGERPRINT)).at(-1)!.rows as { part: string; h: string }[]
  return Object.fromEntries(rows.map((r) => [r.part, r.h]))
}

// ===========================================================================

describe('BAR-1316 : adresse des fiches normalisée et supprimer_groupe exact', () => {
  let db: PGlite
  const adminA = auth(UID('A').admin)

  beforeAll(async () => {
    db = await nouvelleBase()
    await semer(db, 'A')
    await semer(db, 'B')
  }, 120_000)
  afterAll(() => db?.close())

  it('la migration est la dernière du dossier qui touche app_users et supprimer_groupe', () => {
    expect(MIGRATIONS).toContain(FICHIER)
    expect(MIGRATIONS.indexOf(FICHIER)).toBeGreaterThan(MIGRATIONS.indexOf('20261230230000_creer_groupe_refus_sans_erreur.sql'))
  })

  describe('1. adresse normalisée en base', () => {
    it("un admin de A ne peut pas créer une fiche à l'adresse d'un membre de B écrite avec d'autres majuscules", async () => {
      await annulee(db, async () => {
        const r = await sous(db, adminA, `insert into public.app_users (email, name, role, is_active) values ($1, 'Variante', 'member', true)`, [VARIANTE_B])
        expect(r.ok).toBe(false)
        expect(r.code).toBe('23514')
        expect(r.contrainte).toBe(CONTRAINTE)
        // Même avec le groupe A désigné explicitement.
        const r2 = await sous(db, adminA, `insert into public.app_users (email, name, role, is_active, band_id) values ($1, 'Variante', 'member', true, $2)`, [VARIANTE_B, BAND.A])
        expect(r2.code).toBe('23514')
        const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from public.app_users where lower(email) = $1`, [MAIL('B').membre])
        expect(rows[0].n).toBe(1)
      })
    })

    it("l'adresse exacte d'un membre de B est refusée aussi (clé primaire, G2)", async () => {
      await annulee(db, async () => {
        const r = await sous(db, adminA, `insert into public.app_users (email, name, role, is_active) values ($1, 'Doublon', 'member', true)`, [MAIL('B').membre])
        expect(r.ok).toBe(false)
        expect(r.code).toBe('23505')
      })
    })

    it('contrôle : une adresse en minuscules sans blanc est acceptée pour un admin de A, dans son groupe', async () => {
      await annulee(db, async () => {
        const r = await sous(db, adminA, `insert into public.app_users (email, name, role, is_active) values ('nouveau@groupe-a.test', 'Nouveau', 'member', true) returning band_id::text as b`)
        expect(r.ok).toBe(true)
        expect(r.rows).toEqual([{ b: BAND.A }])
      })
    })

    it.each([
      ['majuscule', 'Nouveau@groupe-a.test'],
      ['espace au début', ' nouveau@groupe-a.test'],
      ['espace à la fin', 'nouveau@groupe-a.test '],
      ['espace au milieu', 'nou veau@groupe-a.test'],
      ['tabulation', 'nouveau@groupe-a.test\t'],
      ['retour à la ligne', 'nouveau@groupe-a.test\n'],
    ])('création refusée (%s), pour un admin comme pour postgres', async (_cas, adresse) => {
      for (const p of [adminA, pg]) {
        await annulee(db, async () => {
          const r = await sous(db, p, `insert into public.app_users (email, name, role, is_active, band_id) values ($1, 'X', 'member', true, $2)`, [adresse, BAND.A])
          expect(r.code, `${p.role} : ${JSON.stringify(adresse)}`).toBe('23514')
          expect(r.contrainte).toBe(CONTRAINTE)
        })
      }
    })

    it("un admin de A ne peut pas renommer une fiche de son groupe vers l'adresse d'un membre de B écrite autrement", async () => {
      await annulee(db, async () => {
        const c = await sous(db, adminA, `insert into public.app_users (email, name, role, is_active) values ('nouveau@groupe-a.test', 'Nouveau', 'member', true)`)
        expect(c.ok).toBe(true)
        const r = await sous(db, adminA, `update public.app_users set email = $1 where email = 'nouveau@groupe-a.test'`, [VARIANTE_B])
        expect(r.code).toBe('23514')
        expect(r.contrainte).toBe(CONTRAINTE)
      })
    })

    it('creer_groupe : adresse saisie en majuscules ramenée en minuscules, variante d’une fiche existante refusée', async () => {
      await annulee(db, async () => {
        const pris = await sous(db, pg, `select * from public.creer_groupe($1, $2, $3, $4)`, ['groupe-c', 'Groupe C', ` ${VARIANTE_B} `, 'Admin C'])
        expect(pris.rows).toEqual([{ resultat: 'band_admin_email_taken', band_id: null }])
        const ok = await sous(db, pg, `select * from public.creer_groupe($1, $2, $3, $4)`, ['groupe-c', 'Groupe C', ' Admin@Groupe-C.test ', 'Admin C'])
        expect(ok.rows[0].resultat).toBe('ok')
        const { rows } = await db.query<{ email: string }>(`select email from public.app_users where band_id = $1`, [ok.rows[0].band_id])
        expect(rows).toEqual([{ email: 'admin@groupe-c.test' }])
      })
    })
  })

  describe('2. supprimer_groupe : rapprochement exact des identités et des comptes Auth', () => {
    it('contrainte retirée, une fiche de A à la casse près de celle du membre de B : la suppression de A ne touche pas le membre de B', async () => {
      await annulee(db, async () => {
        // Contrainte 1 retirée dans la transaction (annulée) : on couvre le point 2 seul.
        await db.exec(`alter table public.app_users drop constraint ${CONTRAINTE}`)
        const v = await sous(db, adminA, `insert into public.app_users (email, name, role, is_active) values ($1, 'Variante', 'member', true)`, [VARIANTE_B])
        expect(v.ok).toBe(true)
        expect(await membreB(db)).toEqual({ fiche: 1, identite: 1, compte: 1 })

        const r = await sous(db, pg, `select nom_table, lignes from public.supprimer_groupe($1)`, [SLUG.A])
        expect(r.ok).toBe(true)
        const comptes = Object.fromEntries(r.rows.map((x) => [x.nom_table, Number(x.lignes)]))
        // Les deux comptes de A (admin, membre), et rien d'autre.
        expect(comptes['public.app_users']).toBe(3)
        expect(comptes['public.app_user_identities']).toBe(2)
        expect(comptes['auth.users']).toBe(2)

        expect(await membreB(db)).toEqual({ fiche: 1, identite: 1, compte: 1 })
        const b = await db.query<{ fiches: number; identites: number; comptes: number }>(
          `select (select count(*)::int from public.app_users where band_id = $1) as fiches,
                  (select count(*)::int from public.app_user_identities i join public.app_users u on u.email = i.email where u.band_id = $1) as identites,
                  (select count(*)::int from auth.users where id = any ($2::uuid[])) as comptes`,
          [BAND.B, Object.values(UID('B'))],
        )
        expect(b.rows[0]).toEqual({ fiches: 2, identites: 2, comptes: 2 })

        // A a bien disparu : fiches, identités, comptes Auth, groupe.
        const a = await db.query<{ fiches: number; comptes: number; groupe: number }>(
          `select (select count(*)::int from public.app_users where band_id = $1) as fiches,
                  (select count(*)::int from auth.users where id = any ($2::uuid[])) as comptes,
                  (select count(*)::int from public.bands where id = $1) as groupe`,
          [BAND.A, Object.values(UID('A'))],
        )
        expect(a.rows[0]).toEqual({ fiches: 0, comptes: 0, groupe: 0 })
      })
    })

    it("avec la contrainte : la suppression de A supprime ses comptes, ceux de B restent", async () => {
      await annulee(db, async () => {
        const r = await sous(db, pg, `select nom_table, lignes from public.supprimer_groupe($1)`, [SLUG.A])
        expect(r.ok).toBe(true)
        const comptes = Object.fromEntries(r.rows.map((x) => [x.nom_table, Number(x.lignes)]))
        expect(comptes['auth.users']).toBe(2)
        expect(comptes['public.app_user_identities']).toBe(2)
        expect(await membreB(db)).toEqual({ fiche: 1, identite: 1, compte: 1 })
      })
    })

    it('un compte Auth jamais relié à sa fiche (sans identité) part avec le groupe, par adresse exacte', async () => {
      await annulee(db, async () => {
        const orphelin = 'aaaaaaaa-0000-4000-8000-000000000099'
        await db.exec(`insert into public.app_users (email, name, role, is_active, band_id) values ('jamais@groupe-a.test', 'Jamais', 'member', true, '${BAND.A}');
          insert into auth.users (id, email) values ('${orphelin}', 'jamais@groupe-a.test');`)
        const r = await sous(db, pg, `select nom_table, lignes from public.supprimer_groupe($1)`, [SLUG.A])
        expect(r.ok).toBe(true)
        const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from auth.users where id = $1`, [orphelin])
        expect(rows[0].n).toBe(0)
        expect(await membreB(db)).toEqual({ fiche: 1, identite: 1, compte: 1 })
      })
    })

    it('supprimer_groupe ne rapproche plus aucune adresse par lower(), et reste réservée à postgres', async () => {
      const { rows } = await db.query<{ def: string; anon: boolean; authentifie: boolean; service: boolean }>(`
        select pg_get_functiondef('public.supprimer_groupe(text)'::regprocedure) as def,
               has_function_privilege('anon', 'public.supprimer_groupe(text)', 'execute') as anon,
               has_function_privilege('authenticated', 'public.supprimer_groupe(text)', 'execute') as authentifie,
               has_function_privilege('service_role', 'public.supprimer_groupe(text)', 'execute') as service`)
      expect(rows[0].def).not.toMatch(/lower\s*\(/i)
      expect(rows[0]).toMatchObject({ anon: false, authentifie: false, service: false })
    })
  })

  describe('3. application et retour arrière', () => {
    it('échoue sans rien appliquer si une fiche existante est hors règle', async () => {
      const sans = await nouvelleBase({ sauf: [FICHIER] })
      try {
        await sans.exec(`insert into public.bands (id, slug, name) values ('${BAND.A}', '${SLUG.A}', 'Groupe A');
          insert into public.app_users (email, name, role, is_active, band_id) values ('Hors@Regle.test', 'Hors', 'member', true, '${BAND.A}');`)
        const avant = await empreinteSchema(sans)
        await expect(sans.exec(MIGRATION)).rejects.toThrow(/app_users_email_normalisee/)
        await sans.exec('rollback') // la transaction du script reste ouverte après l'exception
        expect(await empreinteSchema(sans)).toEqual(avant)
      } finally {
        await sans.close()
      }
    }, 120_000)

    it('le retour arrière rend exactement le schéma d’avant, puis la migration se rejoue (et se rejoue deux fois)', async () => {
      const avec = await nouvelleBase()
      const sans = await nouvelleBase({ sauf: [FICHIER] })
      try {
        const apres = await empreinteSchema(avec)
        await avec.exec(ROLLBACK)
        expect(await empreinteSchema(avec)).toEqual(await empreinteSchema(sans))
        await avec.exec(MIGRATION)
        expect(await empreinteSchema(avec)).toEqual(apres)
        await avec.exec(MIGRATION)
        expect(await empreinteSchema(avec)).toEqual(apres)
      } finally {
        await avec.close()
        await sans.close()
      }
    }, 120_000)
  })
})

// @vitest-environment node
// Tests BAR-78 : contact_roles lisible par les seuls membres actifs.
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ dans l'ordre de la CLI (baseline BAR-70 comprise),
// comme bar73.test.ts. On rejoue les rôles anon / authenticated et les claims JWT.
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
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui d'une migration plus ancienne.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
const FICHIER = '20261208210000_contact_roles_select_membres.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261208210000_contact_roles_select_membres_rollback.sql')

const U_ACTIF = '00000000-0000-0000-0000-0000000000f1'
const U_INACTIF = '00000000-0000-0000-0000-0000000000f2'
const U_ADMIN = '00000000-0000-0000-0000-0000000000f3'
// Compte Google quelconque : session valide, mais aucun membre associé (BAR-73).
const U_INTRUS = '00000000-0000-0000-0000-0000000000f4'

const LIBELLES = ['Booker', 'Ingé son', 'Régisseur']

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

const lire = (db: PGlite, uid: string | null, role: Role = 'authenticated') =>
  as(db, role, uid, async () =>
    (await db.query<{ label: string }>('select label from public.contact_roles order by label')).rows.map(
      (r) => r.label
    )
  )

async function nouvelleBase() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(MIGRATION)
  for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(UN_GROUPE)
  await db.exec(`
    insert into public.app_users (email, name, role, is_active) values
      ('actif@t.test','Alice Active','member',true),
      ('inactif@t.test','Ines Inactive','member',false),
      ('admin@t.test','Adam Admin','admin',true);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_ACTIF}','actif@t.test',now()),
      ('${U_INACTIF}','inactif@t.test',now()),
      ('${U_ADMIN}','admin@t.test',now()),
      ('${U_INTRUS}','intrus@gmail.test',now());
    truncate public.contact_roles cascade;
    insert into public.contact_roles (label) values ${LIBELLES.map((l) => `('${l}')`).join(', ')};`)
  return db
}

describe('BAR-78 : contact_roles réservé aux membres actifs', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase()
  }, 60_000)
  afterAll(() => db.close())

  it('précondition : le non-membre n’a aucune identité applicative', async () => {
    const r = await db.query(`select 1 from public.app_user_identities where auth_uid = $1`, [U_INTRUS])
    expect(r.rows).toHaveLength(0)
  })

  it('membre actif : les rôles sont lisibles', async () => {
    expect(await lire(db, U_ACTIF)).toEqual([...LIBELLES].sort())
  })

  it('admin actif : les rôles sont lisibles', async () => {
    expect(await lire(db, U_ADMIN)).toEqual([...LIBELLES].sort())
  })

  it('non-membre authentifié : 0 ligne', async () => {
    expect(await lire(db, U_INTRUS)).toEqual([])
  })

  it('membre désactivé : 0 ligne', async () => {
    expect(await lire(db, U_INACTIF)).toEqual([])
  })

  it('anon : aucune ligne visible', async () => {
    const r = await as(db, 'anon', null, async () => {
      try {
        return (await db.query('select label from public.contact_roles')).rows
      } catch {
        return [] // absence de droit SELECT : également conforme
      }
    })
    expect(r).toEqual([])
  })

  it('un non-membre ne peut toujours rien écrire', async () => {
    await as(db, 'authenticated', U_INTRUS, async () => {
      await expect(db.query(`insert into public.contact_roles (label) values ('Intrus')`)).rejects.toThrow(
        /row-level security/
      )
      const maj = await db.query(`update public.contact_roles set label = 'X'`)
      expect(maj.affectedRows).toBe(0)
      const sup = await db.query(`delete from public.contact_roles`)
      expect(sup.affectedRows).toBe(0)
    })
    expect(await lire(db, U_ACTIF)).toEqual([...LIBELLES].sort())
  })

  it('la politique utilise is_active_user() et vise authenticated', async () => {
    const r = await db.query<{ roles: string[]; qual: string }>(
      `select roles, qual from pg_policies where tablename = 'contact_roles' and policyname = 'contact_roles_select'`
    )
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0].roles).toEqual(['authenticated'])
    expect(r.rows[0].qual).toContain('is_active_user()')
  })

  it('le retour arrière restaure l’ancien comportement, puis la migration se rejoue', async () => {
    const tmp = await nouvelleBase()
    try {
      await tmp.exec(ROLLBACK_MULTI_GROUPE)
      await tmp.exec(ROLLBACK)
      expect(await lire(tmp, U_INTRUS)).toEqual([...LIBELLES].sort())
      await tmp.exec(MIGRATION)
      expect(await lire(tmp, U_INTRUS)).toEqual([])
      expect(await lire(tmp, U_ACTIF)).toEqual([...LIBELLES].sort())
    } finally {
      await tmp.close()
    }
  }, 60_000)
})

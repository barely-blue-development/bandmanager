// @vitest-environment node
// Tests BAR-109 : un membre actif lit la correspondance auth_uid → e-mail des
// membres actifs (participation aux votes, BAR-108), sans last_login_at.
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ (baseline BAR-70 comprise), comme bar78.test.ts.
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
const FICHIER = '20261210180000_identites_membres_actifs.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261210180000_identites_membres_actifs_rollback.sql')
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui de la migration testée ici.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')

const U_PAUL = '00000000-0000-0000-0000-000000000109' // membre actif
const U_LEA = '00000000-0000-0000-0000-00000000010a' // membre actif
const U_ADMIN = '00000000-0000-0000-0000-00000000010b' // admin actif
const U_INACTIF = '00000000-0000-0000-0000-00000000010c' // membre désactivé
const U_INTRUS = '00000000-0000-0000-0000-00000000010d' // compte Google sans membre

const ACTIFS = [U_PAUL, U_LEA, U_ADMIN].sort()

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

// Requête du front (listAppUsersWithAuthUid) : select auth_uid, email.
const uidsVisibles = (db: PGlite, uid: string | null, role: Role = 'authenticated') =>
  as(db, role, uid, async () =>
    (
      await db.query<{ auth_uid: string }>('select auth_uid, email from public.app_user_identities order by auth_uid')
    ).rows.map((r) => r.auth_uid)
  )

async function nouvelleBase(avecMigration = true) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  if (avecMigration) {
    await db.exec(MIGRATION)
    for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(UN_GROUPE)
  }
  await db.exec(`
    insert into public.app_users (email, name, role, is_active) values
      ('paul@t.test','Paul','member',true),
      ('lea@t.test','Léa','member',true),
      ('admin@t.test','Adam','admin',true),
      ('inactif@t.test','Ines','member',false);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_PAUL}','paul@t.test',now()),
      ('${U_LEA}','lea@t.test',now()),
      ('${U_ADMIN}','admin@t.test',now()),
      ('${U_INACTIF}','inactif@t.test',now()),
      ('${U_INTRUS}','intrus@gmail.test',now());
    -- Identités posées explicitement (indépendamment de handle_new_auth_user).
    insert into public.app_user_identities (auth_uid, email, last_login_at) values
      ('${U_PAUL}','paul@t.test',now()),
      ('${U_LEA}','lea@t.test',now()),
      ('${U_ADMIN}','admin@t.test',now()),
      ('${U_INACTIF}','inactif@t.test',now())
    on conflict (auth_uid) do nothing;`)
  return db
}

describe('BAR-109 : correspondance uid → e-mail lisible entre membres actifs', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase()
  }, 60_000)
  afterAll(() => db.close())

  it('membre actif : voit les identités de tous les membres actifs, pas celle du désactivé', async () => {
    expect(await uidsVisibles(db, U_PAUL)).toEqual(ACTIFS)
    expect(await uidsVisibles(db, U_LEA)).toEqual(ACTIFS)
  })

  it('admin actif : même périmètre', async () => {
    expect(await uidsVisibles(db, U_ADMIN)).toEqual(ACTIFS)
  })

  it('membre désactivé : ne voit que sa propre ligne', async () => {
    expect(await uidsVisibles(db, U_INACTIF)).toEqual([U_INACTIF])
  })

  it('non-membre authentifié : aucune ligne', async () => {
    expect(await uidsVisibles(db, U_INTRUS)).toEqual([])
  })

  it('anon : aucune ligne visible', async () => {
    const r = await as(db, 'anon', null, async () => {
      try {
        return (await db.query('select auth_uid from public.app_user_identities')).rows
      } catch {
        return [] // absence de droit SELECT : également conforme
      }
    })
    expect(r).toEqual([])
  })

  it('la fonction d’aide ne renseigne pas un non-membre et n’est pas exécutable par anon', async () => {
    const visible = (uid: string) =>
      as(db, 'authenticated', uid, async () =>
        (
          await db.query<{ v: boolean }>(`select public.identite_visible_par_membre('paul@t.test') as v`)
        ).rows[0].v
      )
    expect(await visible(U_LEA)).toBe(true)
    expect(await visible(U_INTRUS)).toBe(false)
    expect(await visible(U_INACTIF)).toBe(false)
    await as(db, 'anon', null, async () => {
      await expect(db.query(`select public.identite_visible_par_membre('paul@t.test')`)).rejects.toThrow(
        /permission denied/
      )
    })
  })

  it('jointure du front : uid du votant → prénom (Paul voit que Léa a voté)', async () => {
    const noms = await as(db, 'authenticated', U_PAUL, async () =>
      (
        await db.query<{ name: string }>(
          `select u.name from public.app_user_identities i
             join public.app_users u on u.email = i.email
            where i.auth_uid = $1`,
          [U_LEA]
        )
      ).rows.map((r) => r.name)
    )
    expect(noms).toEqual(['Léa'])
  })

  it('l’upsert de connexion (AuthContext, forme PostgREST) fonctionne toujours', async () => {
    await as(db, 'authenticated', U_PAUL, async () => {
      const r = await db.query(
        `with pgrst_source as (
           insert into public.app_user_identities (auth_uid, email, last_login_at, updated_at)
           values ($1, 'paul@t.test', now(), now())
           on conflict (auth_uid) do update set
             auth_uid = excluded.auth_uid, email = excluded.email,
             last_login_at = excluded.last_login_at, updated_at = excluded.updated_at
           returning 1)
         select count(*)::int as n from pgrst_source`,
        [U_PAUL]
      )
      expect((r.rows[0] as { n: number }).n).toBe(1)
    })
  })

  it('écritures inchangées : impossible de modifier ou supprimer l’identité d’un autre membre', async () => {
    await as(db, 'authenticated', U_PAUL, async () => {
      const maj = await db.query(`update public.app_user_identities set email = 'paul@t.test' where auth_uid = $1`, [
        U_LEA,
      ])
      expect(maj.affectedRows).toBe(0)
      const sup = await db.query(`delete from public.app_user_identities where auth_uid = $1`, [U_LEA])
      expect(sup.affectedRows).toBe(0)
      await expect(
        db.query(`insert into public.app_user_identities (auth_uid, email) values ($1, 'x@t.test')`, [U_INTRUS])
      ).rejects.toThrow()
    })
    const r = await db.query<{ email: string }>(`select email from public.app_user_identities where auth_uid = $1`, [
      U_LEA,
    ])
    expect(r.rows[0].email).toBe('lea@t.test')
  })

  it('une seule politique SELECT, réservée à authenticated', async () => {
    const r = await db.query<{ policyname: string; roles: string[]; qual: string }>(
      `select policyname, roles, qual from pg_policies
        where tablename = 'app_user_identities' and cmd = 'SELECT'`
    )
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0].policyname).toBe('app_user_identities_select')
    expect(r.rows[0].roles).toEqual(['authenticated'])
    expect(r.rows[0].qual).toContain('identite_visible_par_membre(email)')
  })

  it('avant la migration, un membre ne voyait que lui (constat BAR-108)', async () => {
    const tmp = await nouvelleBase(false)
    try {
      expect(await uidsVisibles(tmp, U_PAUL)).toEqual([U_PAUL])
    } finally {
      await tmp.close()
    }
  }, 60_000)

  it('le retour arrière restaure l’ancien comportement, puis la migration se rejoue', async () => {
    const tmp = await nouvelleBase()
    try {
      await tmp.exec(ROLLBACK_MULTI_GROUPE)
      await tmp.exec(ROLLBACK)
      expect(await uidsVisibles(tmp, U_PAUL)).toEqual([U_PAUL])
      await tmp.exec(MIGRATION)
      expect(await uidsVisibles(tmp, U_PAUL)).toEqual(ACTIFS)
      expect(await uidsVisibles(tmp, U_INTRUS)).toEqual([])
    } finally {
      await tmp.close()
    }
  }, 60_000)
})

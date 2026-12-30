// @vitest-environment node
// Tests BAR-73 : connexion d'un non-membre (identité et journal des connexions).
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ dans l'ordre de la CLI (baseline BAR-70 comprise),
// comme bar70_baseline.test.ts. Une connexion GoTrue est simulée par la mise à
// jour de auth.users.last_sign_in_at, exécutée dans la même transaction que les
// triggers, comme en prod.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui d'une migration plus ancienne.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
const FICHIER_BAR73 = '20261208190000_connexion_non_membre.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER_BAR73))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER_BAR73) + 1)
const MIGRATION = read(`supabase/migrations/${FICHIER_BAR73}`)
const ROLLBACK = read('supabase/rollback/20261208190000_connexion_non_membre_rollback.sql')

const U_ACTIF = '00000000-0000-0000-0000-0000000000a1'
const U_INACTIF = '00000000-0000-0000-0000-0000000000a2'
const U_INTRUS = '00000000-0000-0000-0000-0000000000a3'
const U_NON_CONFIRME = '00000000-0000-0000-0000-0000000000a4'
const U_CHANGE = '00000000-0000-0000-0000-0000000000a5'

async function nouvelleBase({ migrer = true } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  if (migrer) {
    await db.exec(MIGRATION)
    for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(UN_GROUPE)
  }
  await db.exec(`
    insert into public.app_users (email, name, role, is_active) values
      ('actif@t.test','Alice Active','member',true),
      ('inactif@t.test','Ines Inactive','member',false),
      ('nonconfirme@t.test','Nina Nonconfirmée','member',true),
      ('change@t.test','Carl Change','member',true);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_ACTIF}','actif@t.test',now()),
      ('${U_INACTIF}','inactif@t.test',now()),
      ('${U_NON_CONFIRME}','nonconfirme@t.test',null),
      ('${U_CHANGE}','change@t.test',now());`)
  return db
}

const connexion = (db: PGlite, uid: string) =>
  db.query(`update auth.users set last_sign_in_at = clock_timestamp() where id = $1`, [uid])

const logins = async (db: PGlite, uid?: string) =>
  (
    await db.query<{ actor_uid: string }>(
      `select actor_uid from public.activity_log
        where event_type = 'login' and ($1::uuid is null or actor_uid = $1::uuid) order by id`,
      [uid ?? null]
    )
  ).rows

const identite = async (db: PGlite, uid: string) =>
  (await db.query<{ email: string }>(`select email from public.app_user_identities where auth_uid = $1`, [uid])).rows

describe('BAR-73 : connexion d’un non-membre', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await nouvelleBase()
  }, 60_000)
  afterAll(() => db.close())
  beforeEach(async () => {
    await db.exec('truncate public.activity_log')
  })

  it('la migration BAR-73 est dans le dossier, après la baseline BAR-70', () => {
    expect(AVANT[0]).toBe('20261204190919_baseline_prod.sql')
    expect(MIGRATIONS).toContain(FICHIER_BAR73)
  })

  it('création du compte d’un non-membre : pas d’erreur, pas d’identité', async () => {
    await expect(
      db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1,'intrus@bandmanager.test',now())`, [
        U_INTRUS,
      ])
    ).resolves.toBeDefined()
    expect(await identite(db, U_INTRUS)).toHaveLength(0)
  })

  it('non-membre : la connexion aboutit (plus de « Database error granting user ») et 0 ligne', async () => {
    await expect(connexion(db, U_INTRUS)).resolves.toBeDefined()
    await connexion(db, U_INTRUS)
    expect(await identite(db, U_INTRUS)).toHaveLength(0)
    const total = await db.query('select count(*)::int as n from public.activity_log')
    expect(total.rows[0]).toEqual({ n: 0 })
  })

  it('membre désactivé : 0 ligne (l’identité reste, l’accès est refusé ailleurs)', async () => {
    await connexion(db, U_INACTIF)
    expect(await logins(db, U_INACTIF)).toHaveLength(0)
    expect(await identite(db, U_INACTIF)).toEqual([{ email: 'inactif@t.test' }])
  })

  it('membre actif : 1 connexion → 1 ligne login avec le bon actor_uid', async () => {
    await connexion(db, U_ACTIF)
    expect(await logins(db)).toEqual([{ actor_uid: U_ACTIF }])
    expect(await identite(db, U_ACTIF)).toEqual([{ email: 'actif@t.test' }])
  })

  it('membre actif, première connexion : identité créée et connexion journalisée', async () => {
    const uid = '00000000-0000-0000-0000-0000000000a6'
    await db.exec(`insert into public.app_users (email, name, role, is_active) values ('nouveau@t.test','Noé Nouveau','member',true)`)
    // Comme GoTrue à la première connexion OAuth : création du compte, puis last_sign_in_at.
    await db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1,'nouveau@t.test',now())`, [uid])
    await connexion(db, uid)
    expect(await identite(db, uid)).toEqual([{ email: 'nouveau@t.test' }])
    expect(await logins(db, uid)).toHaveLength(1)
  })

  it('membre actif sans e-mail confirmé : 0 ligne, pas d’identité', async () => {
    await connexion(db, U_NON_CONFIRME)
    expect(await logins(db, U_NON_CONFIRME)).toHaveLength(0)
    expect(await identite(db, U_NON_CONFIRME)).toHaveLength(0)
  })

  it('membre dont l’e-mail du compte passe à un e-mail non membre : identité retirée, pas d’erreur', async () => {
    expect(await identite(db, U_CHANGE)).toEqual([{ email: 'change@t.test' }])
    await expect(
      db.query(`update auth.users set email = 'ailleurs@gmail.test' where id = $1`, [U_CHANGE])
    ).resolves.toBeDefined()
    expect(await identite(db, U_CHANGE)).toHaveLength(0)
    await connexion(db, U_CHANGE)
    expect(await logins(db, U_CHANGE)).toHaveLength(0)
  })

  it('un membre ajouté après coup obtient son identité à la connexion suivante', async () => {
    await db.exec(`insert into public.app_users (email, name, role, is_active) values ('intrus@bandmanager.test','Ivan Invité','member',true)`)
    await connexion(db, U_INTRUS)
    expect(await identite(db, U_INTRUS)).toEqual([{ email: 'intrus@bandmanager.test' }])
    expect(await logins(db, U_INTRUS)).toHaveLength(1)
  })

  it('les deux fonctions restent SECURITY DEFINER, search_path vide, non exécutables par les clients', async () => {
    const r = await db.query<{ nom: string; secdef: boolean; cfg: string[]; anon: boolean; auth: boolean }>(`
      select p.proname as nom, p.prosecdef as secdef, p.proconfig as cfg,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth
        from pg_proc p
       where p.oid in ('public.handle_new_auth_user()'::regprocedure, 'public.activity_log_capture_sign_in()'::regprocedure)
       order by 1`)
    expect(r.rows).toHaveLength(2)
    for (const f of r.rows) {
      expect(f).toMatchObject({ secdef: true, anon: false, auth: false })
      expect(f.cfg).toContain('search_path=""')
    }
  })
})

describe('BAR-73 : constat d’origine et retour arrière', () => {
  it('sans la migration, la connexion d’un non-membre échoue sur app_user_identities_email_fkey', async () => {
    const db = await nouvelleBase({ migrer: false })
    try {
      await db.exec(`alter table auth.users disable trigger on_auth_user_created`)
      await db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1,'intrus@bandmanager.test',now())`, [
        U_INTRUS,
      ])
      await db.exec(`alter table auth.users enable trigger on_auth_user_created`)
      await expect(connexion(db, U_INTRUS)).rejects.toThrow(/app_user_identities_email_fkey/)
    } finally {
      await db.close()
    }
  }, 60_000)

  it('le retour arrière restaure l’ancien comportement, puis la migration se rejoue', async () => {
    const db = await nouvelleBase()
    try {
      await db.exec(ROLLBACK_MULTI_GROUPE)
      await db.exec(ROLLBACK)
      await connexion(db, U_INACTIF)
      expect(await logins(db, U_INACTIF)).toHaveLength(1)
      await db.exec('truncate public.activity_log')
      await db.exec(MIGRATION)
      await connexion(db, U_INACTIF)
      await connexion(db, U_ACTIF)
      expect(await logins(db)).toEqual([{ actor_uid: U_ACTIF }])
    } finally {
      await db.close()
    }
  }, 60_000)
})

// @vitest-environment node
// Tests BAR-847 (constat BAR-846) : la désactivation d'un membre purge ses
// abonnements Web Push (déclencheur app_users_purge_push_subscriptions), et la
// migration purge une fois ceux des membres déjà désactivés.
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ (baseline BAR-70 comprise), comme bar109.test.ts.
// Scénarios multi-utilisateurs : admin (rôle authenticated + JWT), membre qui
// tente de se désactiver, service-role / postgres.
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
const FICHIER = '20261224120000_purge_push_subscriptions_on_deactivation.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read(
  'supabase/rollback/20261224120000_purge_push_subscriptions_on_deactivation_rollback.sql'
)

const U_ADMIN = '00000000-0000-0000-0000-000000000847'
const U_ALICE = '00000000-0000-0000-0000-000000000848'
const U_BOB = '00000000-0000-0000-0000-000000000849'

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

// Abonnements par membre (lus en postgres, hors RLS).
async function abonnements(db: PGlite) {
  const { rows } = await db.query<{ email: string; n: number }>(
    `select u.email, count(ps.id)::int as n
       from public.app_users u
       left join public.push_subscriptions ps on ps.app_user_email = u.email
      group by u.email order by u.email`
  )
  return Object.fromEntries(rows.map((r) => [r.email, r.n]))
}

const sub = (email: string, n: number) =>
  `('${email}', 'https://push.test/${email}/${n}', 'p256dh-${n}', 'auth-${n}')`

async function nouvelleBase({ migrer = true } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  // Données présentes AVANT la migration : deux membres déjà inactifs
  // (false, et null que is_active_user() traite aussi comme inactif) gardent
  // des abonnements, comme en prod avant BAR-847.
  await db.exec(`
    insert into public.app_users (email, name, role, is_active) values
      ('admin@t.test','Adam','admin',true),
      ('alice@t.test','Alice','member',true),
      ('bob@t.test','Bob','member',true),
      ('carl@t.test','Carl','member',false),
      ('dan@t.test','Dan','member',null);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_ADMIN}','admin@t.test',now()),
      ('${U_ALICE}','alice@t.test',now()),
      ('${U_BOB}','bob@t.test',now());
    insert into public.app_user_identities (auth_uid, email) values
      ('${U_ADMIN}','admin@t.test'),
      ('${U_ALICE}','alice@t.test'),
      ('${U_BOB}','bob@t.test')
    on conflict (auth_uid) do nothing;
    insert into public.push_subscriptions (app_user_email, endpoint, p256dh, auth) values
      ${sub('admin@t.test', 1)},
      ${sub('alice@t.test', 1)}, ${sub('alice@t.test', 2)},
      ${sub('bob@t.test', 1)},
      ${sub('carl@t.test', 1)}, ${sub('carl@t.test', 2)},
      ${sub('dan@t.test', 1)};`)
  if (migrer) {
    await db.exec(MIGRATION)
    for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(UN_GROUPE)
  }
  return db
}

const setActive = (db: PGlite, email: string, value: boolean | null) =>
  db.query(`update public.app_users set is_active = $2 where email = $1`, [email, value])

describe('BAR-847 : purge des abonnements push à la désactivation', () => {
  it('la migration est dans le dossier, après la baseline, version unique', () => {
    expect(AVANT[0]).toBe('20261204190919_baseline_prod.sql')
    expect(MIGRATIONS).toContain(FICHIER)
    expect(MIGRATIONS.filter((f) => f.startsWith('20261224120000_'))).toEqual([FICHIER])
  })

  describe('purge initiale (membres déjà désactivés)', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('supprime les abonnements des membres inactifs (false et null), pas ceux des actifs', async () => {
      expect(await abonnements(db)).toEqual({
        'admin@t.test': 1,
        'alice@t.test': 2,
        'bob@t.test': 1,
        'carl@t.test': 0,
        'dan@t.test': 0,
      })
    })

    it('ne supprime aucun membre ni aucune identité', async () => {
      const { rows } = await db.query<{ n: number }>('select count(*)::int as n from public.app_users')
      expect(rows[0].n).toBe(5)
      const ids = await db.query<{ n: number }>('select count(*)::int as n from public.app_user_identities')
      expect(ids.rows[0].n).toBe(3)
    })
  })

  describe('déclencheur', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('fonction security definer, search_path vide, row_security off, EXECUTE retiré à public/anon/authenticated', async () => {
      const { rows } = await db.query<{ secdef: boolean; config: string[] }>(
        `select prosecdef as secdef, proconfig as config from pg_proc
          where oid = 'public.purge_push_subscriptions_on_deactivation()'::regprocedure`
      )
      expect(rows[0].secdef).toBe(true)
      expect(rows[0].config).toEqual(expect.arrayContaining(['search_path=""', 'row_security=off']))
      const droits = await db.query<{ anon: boolean; auth: boolean; pub: boolean }>(
        `select has_function_privilege('anon', 'public.purge_push_subscriptions_on_deactivation()', 'execute') as anon,
                has_function_privilege('authenticated', 'public.purge_push_subscriptions_on_deactivation()', 'execute') as auth,
                exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                         where p.oid = 'public.purge_push_subscriptions_on_deactivation()'::regprocedure
                           and a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub`
      )
      expect(droits.rows[0]).toEqual({ anon: false, auth: false, pub: false })
      const trg = await db.query<{ n: number }>(
        `select count(*)::int as n from pg_trigger
          where tgname = 'app_users_purge_push_subscriptions' and tgrelid = 'public.app_users'::regclass`
      )
      expect(trg.rows[0].n).toBe(1)
    })

    it('un membre ne peut pas appeler la fonction directement', async () => {
      await expect(
        as(db, 'authenticated', U_ALICE, () =>
          db.query('select public.purge_push_subscriptions_on_deactivation()')
        )
      ).rejects.toThrow(/permission denied/)
    })

    it('un membre ne peut pas se désactiver lui-même ni désactiver un autre membre : rien n’est purgé', async () => {
      await expect(
        as(db, 'authenticated', U_ALICE, () => setActive(db, 'alice@t.test', false))
      ).rejects.toThrow(/Seul un administrateur/)
      // L'UPDATE sur la fiche d'un autre est filtré par la RLS (0 ligne) : rien ne change.
      await as(db, 'authenticated', U_ALICE, () => setActive(db, 'bob@t.test', false))
      expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 2, 'bob@t.test': 1 })
      const { rows } = await db.query<{ is_active: boolean }>(
        `select is_active from public.app_users where email = 'bob@t.test'`
      )
      expect(rows[0].is_active).toBe(true)
    })

    it('modifier une autre colonne d’un membre actif ne purge rien', async () => {
      await as(db, 'authenticated', U_ADMIN, () =>
        db.query(
          `update public.app_users set name = 'Alice B.', is_active = true where email = 'alice@t.test'`
        )
      )
      // Le membre modifie son nom (la couleur est réservée aux admins depuis BAR-842).
      await as(db, 'authenticated', U_ALICE, () =>
        db.query(`update public.app_users set name = 'Alice' where email = 'alice@t.test'`)
      )
      expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 2, 'bob@t.test': 1 })
    })

    it('désactivation par un admin (app) : 0 ligne pour le membre, autres membres intacts', async () => {
      await as(db, 'authenticated', U_ADMIN, () => setActive(db, 'alice@t.test', false))
      expect(await abonnements(db)).toEqual({
        'admin@t.test': 1,
        'alice@t.test': 0,
        'bob@t.test': 1,
        'carl@t.test': 0,
        'dan@t.test': 0,
      })
    })

    it('réactivation : rien n’est recréé', async () => {
      await as(db, 'authenticated', U_ADMIN, () => setActive(db, 'alice@t.test', true))
      expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 0, 'bob@t.test': 1 })
    })

    it('après réactivation, le membre se réabonne (fonction push-notifications, service-role)', async () => {
      // Depuis BAR-916, seul le client service-role des fonctions edge écrit dans la table.
      await db.exec('set role service_role')
      try {
        await db.exec(
          `insert into public.push_subscriptions (app_user_email, endpoint, p256dh, auth) values ${sub('alice@t.test', 3)}`
        )
      } finally {
        await db.exec('reset role')
      }
      expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 1, 'bob@t.test': 1 })
    })

    it('passage à null (inactif pour is_active_user()) : purge', async () => {
      await setActive(db, 'alice@t.test', null)
      expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 0, 'bob@t.test': 1 })
      await setActive(db, 'alice@t.test', true)
    })

    it('désactivation hors app (service-role / postgres) : purge aussi', async () => {
      await setActive(db, 'bob@t.test', false)
      expect(await abonnements(db)).toMatchObject({ 'admin@t.test': 1, 'bob@t.test': 0 })
    })

    it('un admin qui se désactive perd aussi ses abonnements', async () => {
      await as(db, 'authenticated', U_ADMIN, () => setActive(db, 'admin@t.test', false))
      expect(await abonnements(db)).toMatchObject({ 'admin@t.test': 0 })
    })

    it('suppression d’un membre : la cascade existante reste en place', async () => {
      await setActive(db, 'alice@t.test', true)
      await db.exec(
        `insert into public.push_subscriptions (app_user_email, endpoint, p256dh, auth) values ${sub('alice@t.test', 4)}`
      )
      await db.exec(`delete from public.app_user_identities where email = 'alice@t.test'`)
      await db.exec(`delete from public.app_users where email = 'alice@t.test'`)
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from public.push_subscriptions where app_user_email = 'alice@t.test'`
      )
      expect(rows[0].n).toBe(0)
    })
  })

  describe('sans la migration, puis retour arrière', () => {
    it('avant : la désactivation ne purgeait rien (constat BAR-846)', async () => {
      const db = await nouvelleBase({ migrer: false })
      try {
        await setActive(db, 'alice@t.test', false)
        expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 2, 'carl@t.test': 2, 'dan@t.test': 1 })
      } finally {
        await db.close()
      }
    }, 60_000)

    it('retour arrière : déclencheur et fonction retirés, plus de purge', async () => {
      const db = await nouvelleBase()
      try {
        await db.exec(ROLLBACK_MULTI_GROUPE)
        await db.exec(ROLLBACK)
        const { rows } = await db.query<{ trg: number; fn: number }>(
          `select (select count(*)::int from pg_trigger where tgname = 'app_users_purge_push_subscriptions') as trg,
                  (select count(*)::int from pg_proc where proname = 'purge_push_subscriptions_on_deactivation') as fn`
        )
        expect(rows[0]).toEqual({ trg: 0, fn: 0 })
        await setActive(db, 'alice@t.test', false)
        expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 2 })
      } finally {
        await db.close()
      }
    }, 60_000)
  })
})

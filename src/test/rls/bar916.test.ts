// @vitest-environment node
// Tests BAR-916 (audit BAR-5, durcissement RLS) : push_subscriptions en lecture
// seule pour les membres ; seules les fonctions edge (service-role) écrivent.
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ (baseline BAR-70 comprise), comme bar847.test.ts.
// Scénarios multi-utilisateurs : membre, admin, membre désactivé, anon (rôles de
// l'API + JWT), service-role (fonctions edge), postgres (déclencheurs, cascade).
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FICHIER = '20261225010000_push_subscriptions_lecture_seule.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const ROLLBACK = read('supabase/rollback/20261225010000_push_subscriptions_lecture_seule_rollback.sql')
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui d'une migration plus ancienne.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
// BAR-921 (20261230220000) : postérieure au multi-groupe, elle s'annule avant lui
// (ordre inverse des migrations).
const ROLLBACK_BAR921 = read('supabase/rollback/20261230220000_fiche_inactive_sans_telephone_rollback.sql')
// BAR-1316 (20261230235000) : contrainte sur app_users.email et supprimer_groupe
// exacte ; dernière migration, elle s'annule en premier (ordre inverse des migrations).
const ROLLBACK_BAR1316 = read('supabase/rollback/20261230235000_app_users_adresse_normalisee_rollback.sql')
const MULTI_GROUPE = '20261230120000'
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')

const U_ADMIN = '00000000-0000-0000-0000-000000000916'
const U_ALICE = '00000000-0000-0000-0000-000000000917'
const U_BOB = '00000000-0000-0000-0000-000000000918'
const U_CARL = '00000000-0000-0000-0000-000000000919'

type Role = 'anon' | 'authenticated' | 'service_role'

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

const sub = (email: string, n: number) =>
  `('${email}', 'https://push.test/${email}/${n}', 'p256dh-${n}', 'auth-${n}')`

const COLONNES = '(app_user_email, endpoint, p256dh, auth)'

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

// Ce qu'un appelant authentifié voit de la table (endpoints, triés).
async function visibles(db: PGlite, uid: string) {
  return as(db, 'authenticated', uid, async () => {
    const { rows } = await db.query<{ endpoint: string }>(
      'select endpoint from public.push_subscriptions order by endpoint'
    )
    return rows.map((r) => r.endpoint)
  })
}

// `sauf` : rejoue le dossier entier moins ce fichier. Les migrations postérieures
// (lot 6, BAR-877) s'appliquent des deux côtés de la comparaison du retour arrière.
// BAR-1168 : `sansMultiGroupe` s'arrête avant le multi-groupe, que le test de
// retour arrière annule d'abord.
async function nouvelleBase({ sauf, sansMultiGroupe = false }: { sauf?: string; sansMultiGroupe?: boolean } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) {
    if (f === sauf || (sansMultiGroupe && f >= MULTI_GROUPE)) continue
    await db.exec(read(`supabase/migrations/${f}`))
  }
  await db.exec(UN_GROUPE)
  await db.exec(`
    insert into public.app_users (email, name, role, is_active) values
      ('admin@t.test','Adam','admin',true),
      ('alice@t.test','Alice','member',true),
      ('bob@t.test','Bob','member',true),
      ('carl@t.test','Carl','member',true),
      ('eve@t.test','Eve','member',true);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_ADMIN}','admin@t.test',now()),
      ('${U_ALICE}','alice@t.test',now()),
      ('${U_BOB}','bob@t.test',now()),
      ('${U_CARL}','carl@t.test',now());
    insert into public.app_user_identities (auth_uid, email) values
      ('${U_ADMIN}','admin@t.test'),
      ('${U_ALICE}','alice@t.test'),
      ('${U_BOB}','bob@t.test'),
      ('${U_CARL}','carl@t.test')
    on conflict (auth_uid) do nothing;
    insert into public.push_subscriptions ${COLONNES} values
      ${sub('admin@t.test', 1)},
      ${sub('alice@t.test', 1)}, ${sub('alice@t.test', 2)},
      ${sub('bob@t.test', 1)},
      ${sub('carl@t.test', 1)},
      ${sub('eve@t.test', 1)};`)
  return db
}

const refuse = { code: '42501' }

describe('BAR-916 : push_subscriptions en lecture seule pour les membres', () => {
  it('la migration est dans le dossier, après la baseline, version unique', () => {
    expect(MIGRATIONS[0]).toBe('20261204190919_baseline_prod.sql')
    expect(MIGRATIONS).toContain(FICHIER)
    expect(MIGRATIONS.filter((f) => f.startsWith('20261225010000_'))).toEqual([FICHIER])
  })

  describe('droits et politiques', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('authenticated : SELECT seul ; anon : aucun droit ; service_role : tous les droits', async () => {
      const { rows } = await db.query<{ role: string; priv: string; ok: boolean }>(
        `select r.role, p.priv, has_table_privilege(r.role, 'public.push_subscriptions', p.priv) as ok
           from unnest(array['anon','authenticated','service_role']) as r(role)
          cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(priv)
          order by r.role, p.priv`
      )
      const droits = (role: string) => rows.filter((r) => r.role === role && r.ok).map((r) => r.priv)
      expect(droits('anon')).toEqual([])
      expect(droits('authenticated')).toEqual(['SELECT'])
      expect(droits('service_role').sort()).toEqual(
        ['DELETE', 'INSERT', 'REFERENCES', 'SELECT', 'TRIGGER', 'TRUNCATE', 'UPDATE']
      )
    })

    // BAR-1168 : en plus, la seule politique restrictive band_isolation (G4), à
    // l'expression exacte : elle ne fait que restreindre au groupe, elle n'ouvre rien.
    it('une seule politique, SELECT pour authenticated, sans passe-droit administrateur', async () => {
      const { rows } = await db.query<{ policyname: string; cmd: string; roles: string; qual: string }>(
        `select policyname, cmd, roles::text as roles, qual
           from pg_policies where schemaname = 'public' and tablename = 'push_subscriptions'
            and permissive = 'PERMISSIVE'`
      )
      const restrictives = await db.query<{ policyname: string; cmd: string; qual: string; with_check: string }>(
        `select policyname, cmd, qual, with_check
           from pg_policies where schemaname = 'public' and tablename = 'push_subscriptions'
            and permissive <> 'PERMISSIVE'`
      )
      expect(restrictives.rows).toEqual([
        {
          policyname: 'band_isolation',
          cmd: 'ALL',
          qual: '(band_id = ( SELECT current_band_id() AS current_band_id))',
          with_check: '(band_id = ( SELECT current_band_id() AS current_band_id))',
        },
      ])
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        policyname: 'Users can read own push_subscriptions',
        cmd: 'SELECT',
        roles: '{authenticated}',
      })
      expect(rows[0].qual).toContain('is_active_user()')
      expect(rows[0].qual).toContain('get_user_email()')
      expect(rows[0].qual).not.toContain('is_admin_user')
    })

    it('la RLS reste activée sur la table', async () => {
      const { rows } = await db.query<{ rls: boolean }>(
        `select relrowsecurity as rls from pg_class where oid = 'public.push_subscriptions'::regclass`
      )
      expect(rows[0].rls).toBe(true)
    })
  })

  describe('membre et admin : aucune écriture, pas même sur leurs lignes', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it.each([
      ['membre', U_ALICE, 'alice@t.test'],
      ['admin', U_ADMIN, 'admin@t.test'],
    ])('%s : INSERT de sa propre ligne refusé (42501)', async (_qui, uid, email) => {
      await expect(
        as(db, 'authenticated', uid, () =>
          db.exec(`insert into public.push_subscriptions ${COLONNES} values ${sub(email, 9)}`)
        )
      ).rejects.toMatchObject(refuse)
    })

    it.each([
      ['membre', U_ALICE, 'alice@t.test'],
      ['admin', U_ADMIN, 'admin@t.test'],
    ])('%s : upsert (insert … on conflict) de sa propre ligne refusé (42501)', async (_qui, uid, email) => {
      await expect(
        as(db, 'authenticated', uid, () =>
          db.exec(
            `insert into public.push_subscriptions ${COLONNES} values ${sub(email, 1)}
             on conflict (app_user_email, endpoint, band_id) do update set p256dh = excluded.p256dh`
          )
        )
      ).rejects.toMatchObject(refuse)
    })

    it('admin : INSERT au nom d’un autre membre refusé (42501)', async () => {
      await expect(
        as(db, 'authenticated', U_ADMIN, () =>
          db.exec(`insert into public.push_subscriptions ${COLONNES} values ${sub('bob@t.test', 9)}`)
        )
      ).rejects.toMatchObject(refuse)
    })

    it.each([
      ['membre, sa ligne', U_ALICE, 'alice@t.test'],
      ['membre, ligne d’un autre', U_ALICE, 'bob@t.test'],
      ['admin, sa ligne', U_ADMIN, 'admin@t.test'],
      ['admin, ligne d’un autre', U_ADMIN, 'bob@t.test'],
    ])('UPDATE refusé (42501) : %s', async (_cas, uid, email) => {
      await expect(
        as(db, 'authenticated', uid, () =>
          db.query(
            `update public.push_subscriptions set endpoint = endpoint || '/x', last_failure_reason = 'x'
              where app_user_email = $1`,
            [email]
          )
        )
      ).rejects.toMatchObject(refuse)
    })

    it.each([
      ['membre, sa ligne', U_ALICE, 'alice@t.test'],
      ['membre, ligne d’un autre', U_ALICE, 'bob@t.test'],
      ['admin, sa ligne', U_ADMIN, 'admin@t.test'],
      ['admin, ligne d’un autre', U_ADMIN, 'bob@t.test'],
    ])('DELETE refusé (42501) : %s', async (_cas, uid, email) => {
      await expect(
        as(db, 'authenticated', uid, () =>
          db.query('delete from public.push_subscriptions where app_user_email = $1', [email])
        )
      ).rejects.toMatchObject(refuse)
    })

    it('admin : DELETE sans filtre (tout le groupe) refusé (42501)', async () => {
      await expect(
        as(db, 'authenticated', U_ADMIN, () => db.exec('delete from public.push_subscriptions'))
      ).rejects.toMatchObject(refuse)
    })

    it('TRUNCATE refusé à authenticated (42501)', async () => {
      await expect(
        as(db, 'authenticated', U_ADMIN, () => db.exec('truncate public.push_subscriptions'))
      ).rejects.toMatchObject(refuse)
    })

    it('anon : ni lecture ni écriture (42501)', async () => {
      await expect(
        as(db, 'anon', null, () => db.query('select count(*) from public.push_subscriptions'))
      ).rejects.toMatchObject(refuse)
      await expect(
        as(db, 'anon', null, () =>
          db.exec(`insert into public.push_subscriptions ${COLONNES} values ${sub('alice@t.test', 9)}`)
        )
      ).rejects.toMatchObject(refuse)
    })

    it('après toutes ces tentatives, aucune ligne n’a changé', async () => {
      expect(await abonnements(db)).toEqual({
        'admin@t.test': 1,
        'alice@t.test': 2,
        'bob@t.test': 1,
        'carl@t.test': 1,
        'eve@t.test': 1,
      })
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from public.push_subscriptions
          where endpoint like '%/x' or last_failure_reason is not null`
      )
      expect(rows[0].n).toBe(0)
    })
  })

  describe('lecture : chacun ses lignes', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('un membre lit ses lignes et pas celles d’un autre', async () => {
      expect(await visibles(db, U_ALICE)).toEqual([
        'https://push.test/alice@t.test/1',
        'https://push.test/alice@t.test/2',
      ])
      expect(await visibles(db, U_BOB)).toEqual(['https://push.test/bob@t.test/1'])
    })

    it('un membre qui filtre sur un autre e-mail ne trouve rien', async () => {
      const n = await as(db, 'authenticated', U_ALICE, async () => {
        const { rows } = await db.query<{ n: number }>(
          `select count(*)::int as n from public.push_subscriptions where app_user_email = 'bob@t.test'`
        )
        return rows[0].n
      })
      expect(n).toBe(0)
    })

    it('un admin ne lit que ses propres lignes (pas de passe-droit)', async () => {
      expect(await visibles(db, U_ADMIN)).toEqual(['https://push.test/admin@t.test/1'])
    })

    it('un membre désactivé ne lit plus rien', async () => {
      // Ligne posée après la désactivation (le déclencheur BAR-847 purge à la désactivation).
      await db.exec(`update public.app_users set is_active = false where email = 'carl@t.test'`)
      await db.exec(`insert into public.push_subscriptions ${COLONNES} values ${sub('carl@t.test', 2)}`)
      expect(await visibles(db, U_CARL)).toEqual([])
    })
  })

  describe('écrivains légitimes inchangés', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    // BAR-1168 (G6) : l'unicité porte aussi band_id ; la fonction push-notifications
    // passe band_id et la même cible d'upsert dans BAR-1172.
    it('service-role (fonction push-notifications) : abonnement par upsert, statut, désabonnement', async () => {
      await as(db, 'service_role', null, async () => {
        await db.exec(
          `insert into public.push_subscriptions ${COLONNES} values ${sub('alice@t.test', 3)}
           on conflict (app_user_email, endpoint, band_id) do update set p256dh = excluded.p256dh`
        )
        await db.exec(
          `insert into public.push_subscriptions ${COLONNES} values ${sub('alice@t.test', 3)}
           on conflict (app_user_email, endpoint, band_id) do update set last_failure_at = null, last_failure_reason = null`
        )
        await db.exec(
          `update public.push_subscriptions set last_success_at = now() where app_user_email = 'alice@t.test'`
        )
      })
      expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 3 })
      expect(await visibles(db, U_ALICE)).toHaveLength(3)

      await as(db, 'service_role', null, () =>
        db.exec(
          `delete from public.push_subscriptions
            where app_user_email = 'alice@t.test' and endpoint = 'https://push.test/alice@t.test/3'`
        )
      )
      expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 2, 'bob@t.test': 1 })

      // « Se déconnecter de tous les appareils » : unsubscribe sans endpoint, filtré sur l'appelant.
      await as(db, 'service_role', null, () =>
        db.exec(`delete from public.push_subscriptions where app_user_email = 'alice@t.test'`)
      )
      expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 0, 'bob@t.test': 1 })
    })

    it('désactivation par un admin (app) : le déclencheur BAR-847 purge toujours', async () => {
      await as(db, 'authenticated', U_ADMIN, () =>
        db.exec(`update public.app_users set is_active = false where email = 'bob@t.test'`)
      )
      expect(await abonnements(db)).toMatchObject({ 'bob@t.test': 0, 'admin@t.test': 1 })
    })

    it('suppression d’un membre par un admin (app) : la cascade supprime ses abonnements', async () => {
      await as(db, 'authenticated', U_ADMIN, () =>
        db.exec(`delete from public.app_users where email = 'eve@t.test'`)
      )
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from public.push_subscriptions where app_user_email = 'eve@t.test'`
      )
      expect(rows[0].n).toBe(0)
    })
  })

  describe('retour arrière', () => {
    it('rétablit les droits et les deux politiques de la baseline', async () => {
      const db = await nouvelleBase()
      try {
        await db.exec(ROLLBACK_BAR1316)
        await db.exec(ROLLBACK_BAR921)
        await db.exec(ROLLBACK_MULTI_GROUPE)
        await db.exec(ROLLBACK)
        const { rows } = await db.query<{ policyname: string; cmd: string; qual: string }>(
          `select policyname, cmd, qual from pg_policies
            where schemaname = 'public' and tablename = 'push_subscriptions' order by policyname`
        )
        expect(rows.map((r) => [r.policyname, r.cmd])).toEqual([
          ['Users can manage own push_subscriptions', 'ALL'],
          ['Users can read own push_subscriptions', 'SELECT'],
        ])
        expect(rows.every((r) => r.qual.includes('is_admin_user()'))).toBe(true)

        // Empreinte de schéma (BAR-70) identique à celle du dossier entier moins cette
        // migration : droits (relacl::text, ordre compris) et politiques reviennent à
        // l'octet près.
        const empreinte = async (d: PGlite) => {
          const res = await d.exec(FINGERPRINT)
          const lignes = res.at(-1)!.rows as { part: string; h: string }[]
          return Object.fromEntries(lignes.map((r) => [r.part, r.h]))
        }
        const avant = await nouvelleBase({ sauf: FICHIER, sansMultiGroupe: true })
        try {
          expect(await empreinte(db)).toEqual(await empreinte(avant))
        } finally {
          await avant.close()
        }

        // Comportement de la baseline retrouvé : un membre réécrit sa propre ligne.
        await as(db, 'authenticated', U_ALICE, () =>
          db.exec(`insert into public.push_subscriptions ${COLONNES} values ${sub('alice@t.test', 5)}`)
        )
        expect(await abonnements(db)).toMatchObject({ 'alice@t.test': 3 })
      } finally {
        await db.close()
      }
    }, 120_000)
  })
})

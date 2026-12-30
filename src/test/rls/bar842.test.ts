// @vitest-environment node
// Tests BAR-842 (Paramètres > Profil, lot 1) : colonnes instruments et phone,
// contraintes sur le nom (A5), couleur réservée aux administrateurs, et
// connexion précédente (A1, app_user_identities.previous_login_at).
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ (baseline BAR-70 comprise), comme bar109.test.ts.
// Scénarios multi-utilisateurs : deux membres (Paul, Léa), un admin (Adam),
// rôle authenticated + JWT, et postgres (service-role) pour préparer l'état.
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
// BAR-921 (20261230220000) : postérieure au multi-groupe, elle s'annule avant lui
// (ordre inverse des migrations).
const ROLLBACK_BAR921 = read('supabase/rollback/20261230220000_fiche_inactive_sans_telephone_rollback.sql')
const FICHIER = '20261224180000_profil_lot1.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261224180000_profil_lot1_rollback.sql')

const U_PAUL = '00000000-0000-0000-0000-000000000842' // membre actif
const U_LEA = '00000000-0000-0000-0000-000000000843' // membre actif
const U_ADMIN = '00000000-0000-0000-0000-000000000844' // admin actif
const U_NOUVEAU = '00000000-0000-0000-0000-000000000845' // membre sans identité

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

type Fiche = {
  name: string
  phone: string | null
  instruments: string[]
  color: string | null
  role: string
  is_active: boolean
}

// Lecture en postgres (hors RLS).
async function fiche(db: PGlite, email: string) {
  const { rows } = await db.query<Fiche>(
    `select name, phone, instruments, color, role::text as role, is_active
       from public.app_users where email = $1`,
    [email]
  )
  return rows[0]
}

// UPDATE d'une colonne de la fiche `cible`, fait par `uid` (forme PostgREST :
// PATCH /app_users?email=eq.<cible>). Renvoie le nombre de lignes modifiées.
async function maj(db: PGlite, uid: string, cible: string, colonne: string, valeur: unknown) {
  const r = await as(db, 'authenticated', uid, () =>
    db.query(`update public.app_users set ${colonne} = $2 where email = $1`, [cible, valeur])
  )
  return r.affectedRows
}

async function nouvelleBase({ migrer = true } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(`
    insert into public.app_users (email, name, role, is_active, color) values
      ('paul@t.test','Paul','member',true,'#6366f1'),
      ('lea@t.test','Léa','member',true,null),
      ('admin@t.test','Adam','admin',true,'#ef4444'),
      ('nouveau@t.test','Nora','member',true,null);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_PAUL}','paul@t.test',now()),
      ('${U_LEA}','lea@t.test',now()),
      ('${U_ADMIN}','admin@t.test',now()),
      ('${U_NOUVEAU}','nouveau@t.test',now());
    -- Identités posées explicitement, sans last_login_at (comme
    -- handle_new_auth_user) ; U_NOUVEAU n'en a pas.
    delete from public.app_user_identities where auth_uid = '${U_NOUVEAU}';
    insert into public.app_user_identities (auth_uid, email) values
      ('${U_PAUL}','paul@t.test'),
      ('${U_LEA}','lea@t.test'),
      ('${U_ADMIN}','admin@t.test')
    on conflict (auth_uid) do nothing;`)
  if (migrer) {
    await db.exec(MIGRATION)
    for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(UN_GROUPE)
  }
  return db
}

describe('BAR-842 : profil lot 1 (migration 20261224180000)', () => {
  it('la migration est dans le dossier, après la baseline, version unique', () => {
    expect(AVANT[0]).toBe('20261204190919_baseline_prod.sql')
    expect(MIGRATIONS).toContain(FICHIER)
    expect(MIGRATIONS.filter((f) => f.startsWith('20261224180000_'))).toEqual([FICHIER])
  })

  describe('droits sur app_users', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('valeurs par défaut : instruments vide, téléphone NULL', async () => {
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ instruments: [], phone: null })
    })

    it('un membre modifie son nom, son téléphone et ses instruments', async () => {
      expect(await maj(db, U_PAUL, 'paul@t.test', 'name', 'Paul R.')).toBe(1)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'phone', '+33612345678')).toBe(1)
      expect(
        await maj(db, U_PAUL, 'paul@t.test', 'instruments', ['Chant', 'Guitare', 'Ukulélé baryton'])
      ).toBe(1)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({
        name: 'Paul R.',
        phone: '+33612345678',
        instruments: ['Chant', 'Guitare', 'Ukulélé baryton'],
        color: '#6366f1',
      })
      // Effacer son téléphone ou ses instruments reste possible.
      expect(await maj(db, U_PAUL, 'paul@t.test', 'phone', null)).toBe(1)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'instruments', [])).toBe(1)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: null, instruments: [] })
    })

    it('une mise à jour qui renvoie la même couleur (non modifiée) passe', async () => {
      expect(await maj(db, U_PAUL, 'paul@t.test', 'color', '#6366f1')).toBe(1)
    })

    it.each<[string, unknown]>([
      ['color', '#000000'],
      ['color', null],
      ['role', 'admin'],
      ['is_active', false],
      ['email', 'paul2@t.test'],
    ])('un membre ne peut pas modifier sa propre colonne %s (%s) : 42501', async (colonne, valeur) => {
      const avant = await fiche(db, 'paul@t.test')
      await expect(maj(db, U_PAUL, 'paul@t.test', colonne, valeur)).rejects.toMatchObject({
        code: '42501',
        message: expect.stringMatching(/Seul un administrateur/),
      })
      expect(await fiche(db, 'paul@t.test')).toEqual(avant)
    })

    it('un membre sans couleur ne peut pas s’en attribuer une : 42501', async () => {
      await expect(maj(db, U_LEA, 'lea@t.test', 'color', '#22c55e')).rejects.toMatchObject({ code: '42501' })
      expect((await fiche(db, 'lea@t.test')).color).toBeNull()
    })

    it.each<[string, unknown]>([
      ['name', 'Pirate'],
      ['phone', '+33700000000'],
      ['instruments', ['Batterie']],
      ['color', '#000000'],
      ['role', 'admin'],
      ['is_active', false],
      ['email', 'pirate@t.test'],
      ['created_at', '2000-01-01T00:00:00Z'],
      ['updated_at', '2000-01-01T00:00:00Z'],
    ])(
      'un membre ne modifie aucune colonne de la fiche d’un autre (%s) : 0 ligne',
      async (colonne, valeur) => {
        const avant = await fiche(db, 'lea@t.test')
        expect(await maj(db, U_PAUL, 'lea@t.test', colonne, valeur)).toBe(0)
        expect(await maj(db, U_PAUL, 'admin@t.test', colonne, valeur)).toBe(0)
        expect(await fiche(db, 'lea@t.test')).toEqual(avant)
      }
    )

    it('un administrateur modifie la couleur de n’importe quel membre, la sienne comprise', async () => {
      expect(await maj(db, U_ADMIN, 'paul@t.test', 'color', '#f59e0b')).toBe(1)
      expect(await maj(db, U_ADMIN, 'lea@t.test', 'color', '#22c55e')).toBe(1)
      expect(await maj(db, U_ADMIN, 'admin@t.test', 'color', '#0ea5e9')).toBe(1)
      expect((await fiche(db, 'paul@t.test')).color).toBe('#f59e0b')
      expect((await fiche(db, 'lea@t.test')).color).toBe('#22c55e')
      expect((await fiche(db, 'admin@t.test')).color).toBe('#0ea5e9')
      // Retirer une couleur aussi.
      expect(await maj(db, U_ADMIN, 'lea@t.test', 'color', null)).toBe(1)
      expect((await fiche(db, 'lea@t.test')).color).toBeNull()
    })

    it('un administrateur désactivé ne modifie plus sa couleur', async () => {
      await db.query(`update public.app_users set is_active = false where email = 'admin@t.test'`)
      try {
        // Depuis BAR-894 (20261224203000), la fiche d'un membre désactivé est
        // figée : la RLS écarte la ligne (0 ligne) avant la protection des
        // colonnes (42501 jusque-là).
        const avant = (await fiche(db, 'admin@t.test')).color
        expect(await maj(db, U_ADMIN, 'admin@t.test', 'color', '#111111')).toBe(0)
        expect((await fiche(db, 'admin@t.test')).color).toBe(avant)
      } finally {
        await db.query(`update public.app_users set is_active = true where email = 'admin@t.test'`)
      }
    })

    it('anon ne modifie rien', async () => {
      const r = await as(db, 'anon', null, async () => {
        try {
          return (await db.query(`update public.app_users set name = 'X' where email = 'lea@t.test'`))
            .affectedRows
        } catch {
          return 0 // absence de droit UPDATE : également conforme
        }
      })
      expect(r).toBe(0)
      expect((await fiche(db, 'lea@t.test')).name).toBe('Léa')
    })

    it('service-role (postgres) modifie toujours la couleur', async () => {
      await db.query(`update public.app_users set color = '#123456' where email = 'paul@t.test'`)
      expect((await fiche(db, 'paul@t.test')).color).toBe('#123456')
    })
  })

  describe('contraintes', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    const rejete = (colonne: string, valeur: unknown, code = '23514') =>
      expect(maj(db, U_PAUL, 'paul@t.test', colonne, valeur)).rejects.toMatchObject({ code })

    it('nom : vide, blanc, NULL ou plus de 40 caractères refusé ; 40 accepté', async () => {
      await rejete('name', '')
      await rejete('name', '   ')
      await rejete('name', 'a'.repeat(41))
      await rejete('name', null, '23502')
      expect(await maj(db, U_PAUL, 'paul@t.test', 'name', 'é'.repeat(40))).toBe(1)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'name', 'Paul')).toBe(1)
    })

    it('nom : la contrainte vaut aussi pour un administrateur et pour postgres', async () => {
      await expect(maj(db, U_ADMIN, 'lea@t.test', 'name', ' ')).rejects.toMatchObject({ code: '23514' })
      await expect(
        db.query(`insert into public.app_users (email, name) values ('vide@t.test', '')`)
      ).rejects.toMatchObject({ code: '23514' })
      await expect(
        db.query(`insert into public.app_users (email) values ('sansnom@t.test')`)
      ).rejects.toMatchObject({ code: '23502' })
    })

    it('instruments : élément de plus de 30 caractères, vide, blanc ou NULL refusé ; 30 accepté', async () => {
      await rejete('instruments', ['Chant', 'x'.repeat(31)])
      await rejete('instruments', [''])
      await rejete('instruments', ['  '])
      await rejete('instruments', ['Chant', null])
      expect(await maj(db, U_PAUL, 'paul@t.test', 'instruments', ['x'.repeat(30)])).toBe(1)
    })

    it('instruments : 10 au plus ; NULL refusé', async () => {
      const onze = Array.from({ length: 11 }, (_, i) => `Instrument ${i + 1}`)
      await rejete('instruments', onze)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'instruments', onze.slice(0, 10))).toBe(1)
      await rejete('instruments', null, '23502')
    })

    it('instruments : tableau à plusieurs dimensions refusé', async () => {
      await expect(
        as(db, 'authenticated', U_PAUL, () =>
          db.query(`update public.app_users set instruments = '{{a,b},{c,d}}' where email = 'paul@t.test'`)
        )
      ).rejects.toMatchObject({ code: '23514' })
    })

    it.each([
      '0612345678',
      '+33 6 12 34 56 78',
      '+33.612345678',
      '+0612345678',
      '33612345678',
      '+123456', // 6 chiffres
      '+1234567890123456', // 16 chiffres
      '',
      '+33612345678\n',
    ])('téléphone non conforme à E.164 refusé : %j', async (tel) => {
      await rejete('phone', tel)
    })

    it.each(['+33612345678', '+1234567', '+123456789012345', '+447911123456'])(
      'téléphone E.164 accepté : %s',
      async (tel) => {
        expect(await maj(db, U_PAUL, 'paul@t.test', 'phone', tel)).toBe(1)
      }
    )

    it('la fonction de validation des instruments n’est pas exécutable par anon', async () => {
      const { rows } = await db.query<{ anon: boolean; auth: boolean; svc: boolean }>(
        `select has_function_privilege('anon', 'public.app_users_instruments_valides(text[])', 'execute') as anon,
                has_function_privilege('authenticated', 'public.app_users_instruments_valides(text[])', 'execute') as auth,
                has_function_privilege('service_role', 'public.app_users_instruments_valides(text[])', 'execute') as svc`
      )
      expect(rows[0]).toEqual({ anon: false, auth: true, svc: true })
    })
  })

  describe('connexion précédente (previous_login_at)', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    type Connexion = { last: string | null; prev: string | null; recent: boolean }

    async function connexion(uid: string): Promise<Connexion> {
      const { rows } = await db.query<Connexion>(
        `select last_login_at::text as last, previous_login_at::text as prev,
                coalesce(last_login_at > now() - interval '1 minute', false) as recent
           from public.app_user_identities where auth_uid = $1`,
        [uid]
      )
      return rows[0]
    }

    // Upsert de connexion d'AuthContext, sous la forme envoyée par PostgREST
    // (supabase-js upsert onConflict auth_uid) ; `extra` ajoute des colonnes au
    // corps envoyé, comme le ferait un client modifié.
    const upsert = (
      uid: string,
      email: string,
      lastLogin = new Date().toISOString(),
      extra: Record<string, string> = {}
    ) =>
      as(db, 'authenticated', uid, () => {
        const cols = ['auth_uid', 'email', 'last_login_at', 'updated_at', ...Object.keys(extra)]
        const vals = [uid, email, lastLogin, new Date().toISOString(), ...Object.values(extra)]
        return db.query(
          `insert into public.app_user_identities (${cols.join(', ')})
           values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
           on conflict (auth_uid) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`,
          vals
        )
      })

    // Simule le temps qui passe : recule les horodatages (en postgres).
    const vieillir = (uid: string, intervalle: string) =>
      db.query(
        `update public.app_user_identities
            set last_login_at = last_login_at - $2::interval
          where auth_uid = $1`,
        [uid, intervalle]
      )

    it('1er upsert : last_login_at renseignée, previous_login_at reste NULL (« Aucune »)', async () => {
      await upsert(U_PAUL, 'paul@t.test')
      expect(await connexion(U_PAUL)).toMatchObject({ prev: null, recent: true })
    })

    it('2e upsert (visite suivante) : previous_login_at = last_login_at d’avant', async () => {
      await vieillir(U_PAUL, '2 days')
      const avant = await connexion(U_PAUL)
      expect(avant.prev).toBeNull()
      await upsert(U_PAUL, 'paul@t.test')
      const apres = await connexion(U_PAUL)
      expect(apres.prev).toBe(avant.last)
      expect(apres.recent).toBe(true)
    })

    it('upserts rapprochés (même visite : SIGNED_IN, retour sur l’onglet) : previous_login_at ne bouge pas', async () => {
      const avant = await connexion(U_PAUL)
      await upsert(U_PAUL, 'paul@t.test')
      await upsert(U_PAUL, 'paul@t.test')
      const apres = await connexion(U_PAUL)
      expect(apres.prev).toBe(avant.prev)
      expect(apres.recent).toBe(true)
    })

    it('3e visite : previous_login_at passe à la visite d’avant', async () => {
      await vieillir(U_PAUL, '3 hours')
      const avant = await connexion(U_PAUL)
      await upsert(U_PAUL, 'paul@t.test')
      expect((await connexion(U_PAUL)).prev).toBe(avant.last)
    })

    it('le client ne peut pas forcer previous_login_at par l’upsert', async () => {
      const avant = await connexion(U_PAUL)
      await upsert(U_PAUL, 'paul@t.test', new Date().toISOString(), {
        previous_login_at: '2000-01-01T00:00:00Z',
      })
      expect((await connexion(U_PAUL)).prev).toBe(avant.prev)
    })

    it('le client ne peut pas forcer previous_login_at par un UPDATE direct (même à NULL)', async () => {
      const avant = await connexion(U_PAUL)
      for (const valeur of ['2000-01-01T00:00:00Z', null]) {
        const r = await as(db, 'authenticated', U_PAUL, () =>
          db.query(`update public.app_user_identities set previous_login_at = $2 where auth_uid = $1`, [
            U_PAUL,
            valeur,
          ])
        )
        expect(r.affectedRows).toBe(1)
        expect((await connexion(U_PAUL)).prev).toBe(avant.prev)
      }
    })

    it('INSERT : previous_login_at envoyée par le client écrasée (NULL)', async () => {
      await upsert(U_NOUVEAU, 'nouveau@t.test', new Date().toISOString(), {
        previous_login_at: '2000-01-01T00:00:00Z',
      })
      expect(await connexion(U_NOUVEAU)).toMatchObject({ prev: null, recent: true })
    })

    it('INSERT postgres (service-role, handle_new_auth_user) : previous_login_at aussi NULL', async () => {
      await db.query(`delete from public.app_user_identities where auth_uid = $1`, [U_NOUVEAU])
      await db.query(
        `insert into public.app_user_identities (auth_uid, email, last_login_at, previous_login_at)
         values ($1, 'nouveau@t.test', now() - interval '1 day', '2000-01-01T00:00:00Z')`,
        [U_NOUVEAU]
      )
      expect(await connexion(U_NOUVEAU)).toMatchObject({ prev: null, recent: false })
    })

    it('le client ne peut pas choisir last_login_at : l’heure du serveur la remplace', async () => {
      await upsert(U_LEA, 'lea@t.test', '2000-01-01T00:00:00Z')
      expect(await connexion(U_LEA)).toMatchObject({ prev: null, recent: true })
      await as(db, 'authenticated', U_LEA, () =>
        db.query(
          `update public.app_user_identities set last_login_at = '2099-01-01T00:00:00Z' where auth_uid = $1`,
          [U_LEA]
        )
      )
      expect((await connexion(U_LEA)).last?.startsWith('2099')).toBe(false)
    })

    it('ni en deux temps : poser last_login_at à une date choisie puis se reconnecter ne la fait pas passer en previous_login_at', async () => {
      await vieillir(U_LEA, '1 day')
      await as(db, 'authenticated', U_LEA, () =>
        db.query(
          `update public.app_user_identities set last_login_at = '2000-01-01T00:00:00Z' where auth_uid = $1`,
          [U_LEA]
        )
      )
      await upsert(U_LEA, 'lea@t.test')
      const c = await connexion(U_LEA)
      expect(c.prev?.startsWith('2000')).toBe(false)
      expect(c.recent).toBe(true)
    })

    it('un membre ne modifie pas l’identité d’un autre (previous_login_at comprise)', async () => {
      const avant = await connexion(U_LEA)
      const r = await as(db, 'authenticated', U_PAUL, () =>
        db.query(
          `update public.app_user_identities set previous_login_at = now(), last_login_at = now() where auth_uid = $1`,
          [U_LEA]
        )
      )
      expect(r.affectedRows).toBe(0)
      expect(await connexion(U_LEA)).toEqual(avant)
    })

    it('fonction de déclencheur : invoker, search_path vide, EXECUTE retiré à public/anon/authenticated', async () => {
      const { rows } = await db.query<{ secdef: boolean; config: string[] }>(
        `select prosecdef as secdef, proconfig as config from pg_proc
          where oid = 'public.app_user_identities_track_login()'::regprocedure`
      )
      expect(rows[0].secdef).toBe(false)
      expect(rows[0].config).toEqual(['search_path=""'])
      const droits = await db.query<{ anon: boolean; auth: boolean; pub: boolean }>(
        `select has_function_privilege('anon', 'public.app_user_identities_track_login()', 'execute') as anon,
                has_function_privilege('authenticated', 'public.app_user_identities_track_login()', 'execute') as auth,
                exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                         where p.oid = 'public.app_user_identities_track_login()'::regprocedure
                           and a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub`
      )
      expect(droits.rows[0]).toEqual({ anon: false, auth: false, pub: false })
    })
  })

  describe('sans la migration, puis retour arrière', () => {
    it('avant : un membre changeait sa propre couleur (constat BAR-834)', async () => {
      const db = await nouvelleBase({ migrer: false })
      try {
        expect(await maj(db, U_PAUL, 'paul@t.test', 'color', '#000000')).toBe(1)
        const { rows } = await db.query<{ color: string }>(
          `select color from public.app_users where email = 'paul@t.test'`
        )
        expect(rows[0].color).toBe('#000000')
      } finally {
        await db.close()
      }
    }, 60_000)

    it('retour arrière : colonnes, contraintes, déclencheur et fonctions retirés, puis la migration se rejoue', async () => {
      const db = await nouvelleBase()
      try {
        await db.exec(ROLLBACK_BAR921)
        await db.exec(ROLLBACK_MULTI_GROUPE)
        await db.exec(ROLLBACK)
        const { rows } = await db.query<{ cols: number; fn: number; trg: number; cons: number; nn: boolean }>(
          `select (select count(*)::int from information_schema.columns
                    where table_schema = 'public'
                      and ((table_name = 'app_users' and column_name in ('instruments', 'phone'))
                        or (table_name = 'app_user_identities' and column_name = 'previous_login_at'))) as cols,
                  (select count(*)::int from pg_proc
                    where proname in ('app_users_instruments_valides', 'app_user_identities_track_login')) as fn,
                  (select count(*)::int from pg_trigger where tgname = 'app_user_identities_track_login') as trg,
                  (select count(*)::int from pg_constraint
                    where conname in ('app_users_name_check', 'app_users_phone_check', 'app_users_instruments_check')) as cons,
                  (select attnotnull from pg_attribute
                    where attrelid = 'public.app_users'::regclass and attname = 'name') as nn`
        )
        expect(rows[0]).toEqual({ cols: 0, fn: 0, trg: 0, cons: 0, nn: false })
        expect(await maj(db, U_PAUL, 'paul@t.test', 'color', '#000000')).toBe(1)
        await expect(maj(db, U_PAUL, 'paul@t.test', 'role', 'admin')).rejects.toMatchObject({ code: '42501' })
        await db.exec(MIGRATION)
        await expect(maj(db, U_PAUL, 'paul@t.test', 'color', '#111111')).rejects.toMatchObject({
          code: '42501',
        })
      } finally {
        await db.close()
      }
    }, 60_000)
  })
})

// @vitest-environment node
// Tests BAR-894 (suite de BAR-842 ; exigence BAR-834 « départ d'un membre ») :
// fiche d'un membre désactivé figée (politique « Users can update their own
// profile » + is_active_user()) et téléphone effacé à la désactivation
// (déclencheur app_users_clear_phone_on_deactivation).
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ (baseline BAR-70 comprise), comme bar842.test.ts.
// Scénarios multi-utilisateurs : membres actifs (Paul, Léa), membre désactivé,
// admins (Adam, Alix), rôle authenticated + JWT, et postgres (service-role).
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
// BAR-1316 (20261230235000) : contrainte sur app_users.email et supprimer_groupe
// exacte ; dernière migration, elle s'annule en premier (ordre inverse des migrations).
const ROLLBACK_BAR1316 = read('supabase/rollback/20261230235000_app_users_adresse_normalisee_rollback.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')
const FICHIER = '20261224203000_fiche_membre_desactive.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1)
const APRES_AVANT_MULTI_GROUPE = APRES.filter((f) => f < '20261230120000')
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261224203000_fiche_membre_desactive_rollback.sql')

const U_PAUL = '00000000-0000-0000-0000-000000000894' // membre actif
const U_LEA = '00000000-0000-0000-0000-000000000895' // membre actif
const U_ADMIN = '00000000-0000-0000-0000-000000000896' // admin actif
const U_ALIX = '00000000-0000-0000-0000-000000000897' // second admin
const U_CARL = '00000000-0000-0000-0000-000000000898' // membre déjà désactivé

const TEL_PAUL = '+33612345678'
const TEL_LEA = '+33698765432'
const TEL_CARL = '+33611111111'
const TEL_DAN = '+33622222222'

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
  email: string
  name: string
  phone: string | null
  instruments: string[]
  color: string | null
  role: string
  is_active: boolean | null
}

// Lecture en postgres (hors RLS).
async function fiche(db: PGlite, email: string) {
  const { rows } = await db.query<Fiche>(
    `select email, name, phone, instruments, color, role::text as role, is_active
       from public.app_users where email = $1`,
    [email]
  )
  return rows[0]
}

async function fiches(db: PGlite) {
  const { rows } = await db.query<Fiche>(
    `select email, name, phone, instruments, color, role::text as role, is_active
       from public.app_users order by email`
  )
  return rows
}

// UPDATE d'une colonne de la fiche `cible`, fait par `uid` (forme PostgREST :
// PATCH /app_users?email=eq.<cible>). Renvoie le nombre de lignes modifiées.
async function maj(db: PGlite, uid: string, cible: string, colonne: string, valeur: unknown) {
  const r = await as(db, 'authenticated', uid, () =>
    db.query(`update public.app_users set ${colonne} = $2 where email = $1`, [cible, valeur])
  )
  return r.affectedRows
}

// Désactivation / réactivation comme l'app (UsersPage) : is_active et updated_at.
async function setActive(db: PGlite, uid: string | null, cible: string, valeur: boolean | null) {
  const sql = `update public.app_users set is_active = $2, updated_at = now() where email = $1`
  const r = uid
    ? await as(db, 'authenticated', uid, () => db.query(sql, [cible, valeur]))
    : await db.query(sql, [cible, valeur])
  return r.affectedRows
}

async function empreinte(db: PGlite) {
  const res = await db.exec(FINGERPRINT)
  const rows = res.at(-1)!.rows as { part: string; h: string }[]
  return Object.fromEntries(rows.map((r) => [r.part, r.h]))
}

async function nouvelleBase({ migrer = true } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  // État AVANT la migration : deux fiches déjà désactivées (false, et null que
  // is_active_user() traite aussi comme inactif) portent un téléphone.
  await db.exec(`
    insert into public.app_users (email, name, role, is_active, color, phone, instruments) values
      ('paul@t.test','Paul','member',true,'#6366f1','${TEL_PAUL}','{Guitare}'),
      ('lea@t.test','Léa','member',true,null,'${TEL_LEA}','{Chant,Basse}'),
      ('admin@t.test','Adam','admin',true,'#ef4444',null,'{}'),
      ('alix@t.test','Alix','admin',true,null,null,'{Batterie}'),
      ('carl@t.test','Carl','member',false,null,'${TEL_CARL}','{Claviers}'),
      ('dan@t.test','Dan','member',null,null,'${TEL_DAN}','{}');
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_PAUL}','paul@t.test',now()),
      ('${U_LEA}','lea@t.test',now()),
      ('${U_ADMIN}','admin@t.test',now()),
      ('${U_ALIX}','alix@t.test',now()),
      ('${U_CARL}','carl@t.test',now());
    insert into public.app_user_identities (auth_uid, email) values
      ('${U_PAUL}','paul@t.test'),
      ('${U_LEA}','lea@t.test'),
      ('${U_ADMIN}','admin@t.test'),
      ('${U_ALIX}','alix@t.test'),
      ('${U_CARL}','carl@t.test')
    on conflict (auth_uid) do nothing;`)
  if (migrer) {
    await db.exec(MIGRATION)
    for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(UN_GROUPE)
  } else {
    // Les migrations postérieures s'appliquent dans les deux cas : la base « sans »
    // est le dossier entier moins celle-ci, ce que le retour arrière doit rendre
    // (lot 6, BAR-877, renuméroté après cette version). BAR-1168 : sans le
    // multi-groupe, que le test de retour arrière annule d'abord.
    for (const f of APRES_AVANT_MULTI_GROUPE) await db.exec(read(`supabase/migrations/${f}`))
  }
  return db
}

describe('BAR-894 : fiche d’un membre désactivé (migration 20261224203000)', () => {
  it('la migration est dans le dossier, après BAR-842, version unique', () => {
    expect(AVANT[0]).toBe('20261204190919_baseline_prod.sql')
    expect(AVANT).toContain('20261224180000_profil_lot1.sql')
    expect(MIGRATIONS.filter((f) => f.startsWith('20261224203000_'))).toEqual([FICHIER])
  })

  describe('fiches déjà désactivées (passage unique de la migration)', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('téléphone effacé pour is_active false et null ; nom et reste de la fiche conservés', async () => {
      expect(await fiche(db, 'carl@t.test')).toMatchObject({
        name: 'Carl',
        phone: null,
        instruments: ['Claviers'],
        is_active: false,
      })
      expect(await fiche(db, 'dan@t.test')).toMatchObject({ name: 'Dan', phone: null, is_active: null })
    })

    it('les membres actifs gardent leur téléphone ; aucune fiche supprimée', async () => {
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_PAUL, is_active: true })
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: TEL_LEA, is_active: true })
      expect(await fiches(db)).toHaveLength(6)
    })
  })

  describe('droits sur la fiche', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('un membre actif modifie toujours sa fiche (nom, téléphone, instruments)', async () => {
      expect(await maj(db, U_PAUL, 'paul@t.test', 'name', 'Paul R.')).toBe(1)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'phone', '+33600000001')).toBe(1)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'instruments', ['Guitare', 'Chant'])).toBe(1)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({
        name: 'Paul R.',
        phone: '+33600000001',
        instruments: ['Guitare', 'Chant'],
        color: '#6366f1',
        is_active: true,
      })
    })

    it('un membre actif ne modifie toujours pas la fiche d’un autre : 0 ligne', async () => {
      expect(await maj(db, U_PAUL, 'lea@t.test', 'name', 'X')).toBe(0)
      expect(await maj(db, U_PAUL, 'carl@t.test', 'name', 'X')).toBe(0)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ name: 'Léa', phone: TEL_LEA })
    })

    it('un membre désactivé : 0 ligne sur sa fiche (nom, téléphone, instruments), données inchangées', async () => {
      expect(await setActive(db, U_ADMIN, 'paul@t.test', false)).toBe(1)
      const avant = await fiche(db, 'paul@t.test')
      expect(avant).toMatchObject({ name: 'Paul R.', phone: null, is_active: false })

      expect(await maj(db, U_PAUL, 'paul@t.test', 'name', 'Adam')).toBe(0)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'phone', '+33600000002')).toBe(0)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'instruments', ['Triangle'])).toBe(0)
      expect(await fiche(db, 'paul@t.test')).toEqual(avant)
    })

    it('un membre désactivé : les colonnes réservées ne bougent pas non plus (0 ligne, sans erreur)', async () => {
      const avant = await fiche(db, 'paul@t.test')
      expect(await maj(db, U_PAUL, 'paul@t.test', 'is_active', true)).toBe(0)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'role', 'admin')).toBe(0)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'color', '#000000')).toBe(0)
      expect(await fiche(db, 'paul@t.test')).toEqual(avant)
    })

    it('un membre désactivé de longue date (avant la migration) : 0 ligne', async () => {
      const avant = await fiche(db, 'carl@t.test')
      expect(await maj(db, U_CARL, 'carl@t.test', 'name', 'Carla')).toBe(0)
      expect(await maj(db, U_CARL, 'carl@t.test', 'phone', TEL_CARL)).toBe(0)
      expect(await fiche(db, 'carl@t.test')).toEqual(avant)
    })

    it('un membre désactivé lit toujours sa propre fiche (et elle seule)', async () => {
      const { rows } = await as(db, 'authenticated', U_PAUL, () =>
        db.query<{ email: string }>('select email from public.app_users order by email')
      )
      expect(rows.map((r) => r.email)).toEqual(['paul@t.test'])
    })

    it('un admin modifie toujours toutes les fiches, celle d’un membre désactivé comprise', async () => {
      expect(await maj(db, U_ADMIN, 'lea@t.test', 'phone', '+33600000003')).toBe(1)
      expect(await maj(db, U_ADMIN, 'lea@t.test', 'instruments', ['Chant'])).toBe(1)
      expect(await maj(db, U_ADMIN, 'paul@t.test', 'name', 'Paul Roux')).toBe(1)
      expect(await maj(db, U_ADMIN, 'carl@t.test', 'instruments', ['Claviers', 'Orgue'])).toBe(1)
      expect(await maj(db, U_ADMIN, 'admin@t.test', 'name', 'Adam B.')).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: '+33600000003', instruments: ['Chant'] })
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ name: 'Paul Roux', is_active: false })
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ instruments: ['Claviers', 'Orgue'] })
    })

    it('un admin désactivé ne modifie plus aucune fiche, la sienne comprise', async () => {
      expect(await setActive(db, U_ADMIN, 'alix@t.test', false)).toBe(1)
      const avant = await fiches(db)
      expect(await maj(db, U_ALIX, 'alix@t.test', 'name', 'Alix B.')).toBe(0)
      expect(await maj(db, U_ALIX, 'alix@t.test', 'phone', '+33600000004')).toBe(0)
      expect(await maj(db, U_ALIX, 'lea@t.test', 'name', 'X')).toBe(0)
      expect(await maj(db, U_ALIX, 'alix@t.test', 'is_active', true)).toBe(0)
      expect(await fiches(db)).toEqual(avant)
    })

    it('réactivé, le membre modifie de nouveau sa fiche', async () => {
      expect(await setActive(db, U_ADMIN, 'paul@t.test', true)).toBe(1)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'name', 'Paul')).toBe(1)
      expect(await maj(db, U_PAUL, 'paul@t.test', 'phone', TEL_PAUL)).toBe(1)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ name: 'Paul', phone: TEL_PAUL, is_active: true })
    })

    // BAR-1168 : la politique restrictive band_isolation vaut pour tous les rôles (G4)
    // et anon ne peut pas exécuter current_band_id() (G1) : la requête est refusée
    // au lieu de modifier 0 ligne.
    it('anon ne modifie rien (requête refusée, BAR-1168)', async () => {
      const avant = await fiches(db)
      await expect(
        as(db, 'anon', null, () => db.query(`update public.app_users set name = 'X' where email = 'lea@t.test'`))
      ).rejects.toThrow(/permission denied for function current_band_id/)
      expect(await fiches(db)).toEqual(avant)
    })
  })

  describe('désactivation : téléphone effacé', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('fonction security invoker, search_path vide, EXECUTE retiré à public/anon/authenticated', async () => {
      const { rows } = await db.query<{ secdef: boolean; config: string[] }>(
        `select prosecdef as secdef, proconfig as config from pg_proc
          where oid = 'public.clear_phone_on_deactivation()'::regprocedure`
      )
      expect(rows[0]).toEqual({ secdef: false, config: ['search_path=""'] })
      const droits = await db.query<{ anon: boolean; auth: boolean; pub: boolean }>(
        `select has_function_privilege('anon', 'public.clear_phone_on_deactivation()', 'execute') as anon,
                has_function_privilege('authenticated', 'public.clear_phone_on_deactivation()', 'execute') as auth,
                exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                         where p.oid = 'public.clear_phone_on_deactivation()'::regprocedure
                           and a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub`
      )
      expect(droits.rows[0]).toEqual({ anon: false, auth: false, pub: false })
      const trg = await db.query<{ def: string }>(
        `select pg_get_triggerdef(oid) as def from pg_trigger
          where tgname = 'app_users_clear_phone_on_deactivation' and tgrelid = 'public.app_users'::regclass`
      )
      expect(trg.rows).toHaveLength(1)
      // Portée élargie par BAR-921 (20261230220000) : INSERT, et UPDATE OF phone.
      expect(trg.rows[0].def).toMatch(
        /BEFORE INSERT OR UPDATE OF is_active, phone ON public\.app_users FOR EACH ROW WHEN/
      )
    })

    it('un membre ne peut pas appeler la fonction directement', async () => {
      await expect(
        as(db, 'authenticated', U_LEA, () => db.query('select public.clear_phone_on_deactivation()'))
      ).rejects.toThrow(/permission denied/)
    })

    it('un membre ne peut toujours pas se désactiver lui-même : 42501, téléphone conservé', async () => {
      await expect(setActive(db, U_LEA, 'lea@t.test', false)).rejects.toThrow(/Seul un administrateur/)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: TEL_LEA, is_active: true })
    })

    it('modifier une autre colonne, ou renvoyer is_active inchangé, ne touche pas au téléphone', async () => {
      expect(await maj(db, U_ADMIN, 'lea@t.test', 'name', 'Léa M.')).toBe(1)
      expect(await setActive(db, U_ADMIN, 'lea@t.test', true)).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ name: 'Léa M.', phone: TEL_LEA, is_active: true })
    })

    it('désactivation par un admin (app) : téléphone NULL, nom et reste de la fiche conservés', async () => {
      const avant = await fiches(db)
      expect(await setActive(db, U_ADMIN, 'lea@t.test', false)).toBe(1)
      const apres = await fiches(db)
      const lea = avant.find((f) => f.email === 'lea@t.test')!
      expect(apres.find((f) => f.email === 'lea@t.test')).toEqual({ ...lea, phone: null, is_active: false })
      // Les autres membres ne sont pas touchés.
      expect(apres.filter((f) => f.email !== 'lea@t.test')).toEqual(
        avant.filter((f) => f.email !== 'lea@t.test')
      )
    })

    it('journal d’activité : phone figure dans les colonnes modifiées, le numéro n’est copié nulle part', async () => {
      const { rows } = await db.query<{ changed_fields: string[]; is_sensitive: boolean }>(
        `select changed_fields, is_sensitive from public.activity_log
          where entity_type = 'app_users' and entity_id = 'lea@t.test' and changed_fields @> '{is_active}'
          order by id desc limit 1`
      )
      expect(rows[0]).toEqual({ changed_fields: ['is_active', 'phone'], is_sensitive: true })
      const fuite = await db.query<{ n: number }>(
        `select count(*)::int as n from public.activity_log a where to_jsonb(a)::text like $1`,
        [`%${TEL_LEA.slice(1)}%`]
      )
      expect(fuite.rows[0].n).toBe(0)
    })

    it('réactivation : rien n’est recréé, le nom est conservé', async () => {
      expect(await setActive(db, U_ADMIN, 'lea@t.test', true)).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ name: 'Léa M.', phone: null, is_active: true })
    })

    it('après réactivation, le membre saisit de nouveau son numéro', async () => {
      expect(await maj(db, U_LEA, 'lea@t.test', 'phone', TEL_LEA)).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: TEL_LEA })
    })

    it('désactivation et numéro envoyés dans la même requête : téléphone NULL', async () => {
      const r = await as(db, 'authenticated', U_ADMIN, () =>
        db.query(
          `update public.app_users set is_active = false, phone = '+33600000005' where email = 'lea@t.test'`
        )
      )
      expect(r.affectedRows).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: null, is_active: false })
    })

    it('passage à null (inactif pour is_active_user()) : téléphone NULL', async () => {
      expect(await setActive(db, null, 'lea@t.test', true)).toBe(1)
      expect(await maj(db, U_LEA, 'lea@t.test', 'phone', TEL_LEA)).toBe(1)
      expect(await setActive(db, U_ADMIN, 'lea@t.test', null)).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ name: 'Léa M.', phone: null, is_active: null })
    })

    it('désactivation hors app (service-role / postgres) : téléphone NULL aussi', async () => {
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_PAUL })
      expect(await setActive(db, null, 'paul@t.test', false)).toBe(1)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ name: 'Paul', phone: null, is_active: false })
    })
  })

  describe('retour arrière', () => {
    it('rend exactement le schéma d’avant la migration ; la désactivation ne touche plus au téléphone', async () => {
      const sans = await nouvelleBase({ migrer: false })
      const db = await nouvelleBase()
      try {
        await db.exec(ROLLBACK_BAR1316)
        await db.exec(ROLLBACK_BAR921)
        await db.exec(ROLLBACK_MULTI_GROUPE)
        await db.exec(ROLLBACK)
        expect(await empreinte(db)).toEqual(await empreinte(sans))
        expect(await maj(db, U_PAUL, 'paul@t.test', 'name', 'Paul R.')).toBe(1)
        expect(await setActive(db, U_ADMIN, 'paul@t.test', false)).toBe(1)
        expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_PAUL, is_active: false })
      } finally {
        await sans.close()
        await db.close()
      }
    }, 120_000)
  })
})

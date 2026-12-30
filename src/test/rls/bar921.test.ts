// @vitest-environment node
// Tests BAR-921 (suite de BAR-894 ; recommandation de Charles sur BAR-913) : une
// fiche app_users inactive n'a jamais de téléphone, quel que soit le chemin
// d'écriture (déclencheur app_users_clear_phone_on_deactivation redéfini en
// BEFORE INSERT OR UPDATE OF is_active, phone, et contrainte
// app_users_phone_inactive_check).
// Vrai Postgres (PGlite) muni de la coquille Supabase, sur lequel on rejoue le
// dossier supabase/migrations/ (baseline BAR-70 comprise), comme bar894.test.ts.
// Scénarios multi-utilisateurs : membres actifs (Paul, Léa), membres inactifs
// (Carl : false, Dan : null), admin (Adam), rôle authenticated + JWT, et postgres
// (service-role).
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')
const FICHIER = '20261230220000_fiche_inactive_sans_telephone.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261230220000_fiche_inactive_sans_telephone_rollback.sql')
// BAR-1168 : groupe des fiches de test. La migration vient après le multi-groupe :
// band_id est requis, et le défaut current_band_id() ne donne aucun groupe à
// postgres (service-role), qui doit donc le fournir, comme en base.
const BB = 'b1ae0b1e-0000-4000-8000-000000000001' // Barely Blue

const U_PAUL = '00000000-0000-0000-0000-000000000921' // membre actif
const U_LEA = '00000000-0000-0000-0000-000000000922' // membre actif
const U_ADMIN = '00000000-0000-0000-0000-000000000923' // admin actif
const U_CARL = '00000000-0000-0000-0000-000000000924' // membre désactivé (false)

const TEL_PAUL = '+33612345678'
const TEL_LEA = '+33698765432'
const TEL_SAISI = '+33611111111'
const TEL_AUTRE = '+33622222222'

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

// UPDATE de colonnes de la fiche `cible` (forme PostgREST : PATCH
// /app_users?email=eq.<cible>), par `uid` (authenticated) ou par postgres
// (service-role) si uid est null. Renvoie le nombre de lignes modifiées.
async function maj(db: PGlite, uid: string | null, cible: string, valeurs: Record<string, unknown>) {
  const cols = Object.keys(valeurs)
  const sql = `update public.app_users set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}
                where email = $1`
  const params = [cible, ...Object.values(valeurs)]
  const r = uid
    ? await as(db, 'authenticated', uid, () => db.query(sql, params))
    : await db.query(sql, params)
  return r.affectedRows
}

// INSERT d'une fiche (forme PostgREST : POST /app_users), par `uid` ou par
// postgres. is_active absent = valeur par défaut de la colonne. band_id : le
// défaut current_band_id() pour un compte connecté (groupe de l'appelant),
// fourni explicitement par postgres (service-role, BAR-1168).
async function cree(
  db: PGlite,
  uid: string | null,
  f: { email: string; name: string; phone: string | null; is_active?: boolean | null }
) {
  const cols = ['email', 'name', 'role', 'phone']
  const params: unknown[] = [f.email, f.name, 'member', f.phone]
  if ('is_active' in f) {
    cols.push('is_active')
    params.push(f.is_active)
  }
  if (!uid) {
    cols.push('band_id')
    params.push(BB)
  }
  const sql = `insert into public.app_users (${cols.join(', ')})
               values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`
  const r = uid
    ? await as(db, 'authenticated', uid, () => db.query(sql, params))
    : await db.query(sql, params)
  return r.affectedRows
}

async function nbJournal(db: PGlite, email: string) {
  const { rows } = await db.query<{ n: number }>(
    `select count(*)::int as n from public.activity_log where entity_type = 'app_users' and entity_id = $1`,
    [email]
  )
  return rows[0].n
}

// Commentaire du déclencheur (absent de l'empreinte BAR-70, qui ne lit pas
// pg_description) ; null s'il n'y en a pas.
async function commentaireDeclencheur(db: PGlite) {
  const { rows } = await db.query<{ c: string | null }>(
    `select obj_description(oid, 'pg_trigger') as c from pg_trigger
      where tgrelid = 'public.app_users'::regclass and tgname = 'app_users_clear_phone_on_deactivation'`
  )
  expect(rows).toHaveLength(1)
  return rows[0].c
}

async function empreinte(db: PGlite) {
  const res = await db.exec(FINGERPRINT)
  const rows = res.at(-1)!.rows as { part: string; h: string }[]
  return Object.fromEntries(rows.map((r) => [r.part, r.h]))
}

// suivantes : rejoue aussi les migrations postérieures (état du dossier). Le
// retour arrière se teste sans elles (ordre inverse des retours arrière).
async function nouvelleBase({ migrer = true, suivantes }: { migrer?: boolean; suivantes?: boolean } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  // État après BAR-894 : les fiches inactives (false, et null que
  // is_active_user() traite aussi comme inactif) n'ont pas de téléphone.
  await db.exec(`
    insert into public.app_users (band_id, email, name, role, is_active, color, phone, instruments) values
      ('${BB}','paul@t.test','Paul','member',true,'#6366f1','${TEL_PAUL}','{Guitare}'),
      ('${BB}','lea@t.test','Léa','member',true,null,'${TEL_LEA}','{Chant,Basse}'),
      ('${BB}','admin@t.test','Adam','admin',true,'#ef4444',null,'{}'),
      ('${BB}','carl@t.test','Carl','member',false,null,null,'{Claviers}'),
      ('${BB}','dan@t.test','Dan','member',null,null,null,'{}');
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U_PAUL}','paul@t.test',now()),
      ('${U_LEA}','lea@t.test',now()),
      ('${U_ADMIN}','admin@t.test',now()),
      ('${U_CARL}','carl@t.test',now());
    insert into public.app_user_identities (auth_uid, email) values
      ('${U_PAUL}','paul@t.test'),
      ('${U_LEA}','lea@t.test'),
      ('${U_ADMIN}','admin@t.test'),
      ('${U_CARL}','carl@t.test')
    on conflict (auth_uid) do nothing;`)
  if (migrer) await db.exec(MIGRATION)
  if (suivantes ?? migrer) for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
  return db
}

describe('BAR-921 : fiche inactive sans téléphone (migration 20261230220000)', () => {
  it('la migration est dans le dossier, après BAR-894 et le multi-groupe, version unique', () => {
    expect(AVANT[0]).toBe('20261204190919_baseline_prod.sql')
    expect(AVANT).toContain('20261224203000_fiche_membre_desactive.sql')
    expect(AVANT).toContain('20261230160000_multi_groupe_lot6.sql')
    expect(MIGRATIONS.filter((f) => f.startsWith('20261230220000_'))).toEqual([FICHIER])
  })

  describe('avant la migration (constat BAR-913)', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase({ migrer: false })
    }, 60_000)
    afterAll(() => db.close())

    it('un admin enregistrait un numéro sur une fiche déjà inactive', async () => {
      expect(await maj(db, U_ADMIN, 'carl@t.test', { phone: TEL_SAISI })).toBe(1)
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: TEL_SAISI, is_active: false })
    })

    it('une fiche inactive se créait avec un numéro', async () => {
      expect(
        await cree(db, U_ADMIN, { email: 'eve@t.test', name: 'Ève', phone: TEL_AUTRE, is_active: false })
      ).toBe(1)
      expect(await fiche(db, 'eve@t.test')).toMatchObject({ phone: TEL_AUTRE, is_active: false })
    })
  })

  describe('passage unique de la migration', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase({ migrer: false })
      // Écarts possibles avant la migration (cf. constat ci-dessus).
      await maj(db, U_ADMIN, 'carl@t.test', { phone: TEL_SAISI })
      await maj(db, null, 'dan@t.test', { phone: TEL_AUTRE })
      await cree(db, null, { email: 'eve@t.test', name: 'Ève', phone: TEL_AUTRE, is_active: false })
      await db.exec(MIGRATION)
      for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
    }, 60_000)
    afterAll(() => db.close())

    it('téléphone effacé sur les fiches inactives (false et null), le reste de la fiche conservé', async () => {
      expect(await fiche(db, 'carl@t.test')).toMatchObject({
        name: 'Carl',
        phone: null,
        instruments: ['Claviers'],
        is_active: false,
      })
      expect(await fiche(db, 'dan@t.test')).toMatchObject({ name: 'Dan', phone: null, is_active: null })
      expect(await fiche(db, 'eve@t.test')).toMatchObject({ name: 'Ève', phone: null, is_active: false })
    })

    it('les fiches actives gardent leur numéro ; aucune fiche supprimée', async () => {
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_PAUL, is_active: true })
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: TEL_LEA, is_active: true })
      expect(await fiches(db)).toHaveLength(6)
    })
  })

  describe('structure', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('déclencheur BEFORE INSERT OR UPDATE OF is_active, phone, quand la fiche est inactive et porte un numéro', async () => {
      const { rows } = await db.query<{ def: string }>(
        `select pg_get_triggerdef(oid) as def from pg_trigger
          where tgrelid = 'public.app_users'::regclass
            and tgfoid = 'public.clear_phone_on_deactivation()'::regprocedure`
      )
      expect(rows.map((r) => r.def)).toEqual([
        'CREATE TRIGGER app_users_clear_phone_on_deactivation BEFORE INSERT OR UPDATE OF is_active, phone ' +
          'ON public.app_users FOR EACH ROW WHEN (((new.is_active IS NOT TRUE) AND (new.phone IS NOT NULL))) ' +
          'EXECUTE FUNCTION clear_phone_on_deactivation()',
      ])
    })

    it('commentaire du déclencheur : sa portée réelle se lit dans le schéma (nom hérité de BAR-894)', async () => {
      const c = await commentaireDeclencheur(db)
      expect(c).toMatch(/^BAR-921 : efface le téléphone de toute fiche inactive \(is_active false ou null\)/)
      expect(c).toContain('à la création comme à toute mise à jour de is_active ou de phone')
      expect(c).toContain('pas seulement à la désactivation')
    })

    it('fonction de BAR-894 inchangée : security invoker, search_path vide, EXECUTE retiré', async () => {
      const { rows } = await db.query<{ secdef: boolean; config: string[]; corps: string }>(
        `select prosecdef as secdef, proconfig as config, prosrc as corps from pg_proc
          where oid = 'public.clear_phone_on_deactivation()'::regprocedure`
      )
      expect(rows[0]).toMatchObject({ secdef: false, config: ['search_path=""'] })
      expect(rows[0].corps.replace(/\s+/g, ' ').trim()).toBe('begin new.phone := null; return new; end;')
      const droits = await db.query<{ anon: boolean; auth: boolean }>(
        `select has_function_privilege('anon', 'public.clear_phone_on_deactivation()', 'execute') as anon,
                has_function_privilege('authenticated', 'public.clear_phone_on_deactivation()', 'execute') as auth`
      )
      expect(droits.rows[0]).toEqual({ anon: false, auth: false })
    })

    it('contrainte app_users_phone_inactive_check : CHECK (is_active is true or phone is null), validée', async () => {
      const { rows } = await db.query<{ def: string; valide: boolean }>(
        `select pg_get_constraintdef(oid) as def, convalidated as valide from pg_constraint
          where conrelid = 'public.app_users'::regclass and conname = 'app_users_phone_inactive_check'`
      )
      expect(rows).toEqual([{ def: 'CHECK (((is_active IS TRUE) OR (phone IS NULL)))', valide: true }])
    })
  })

  describe('saisie d’un numéro sur une fiche inactive', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('par un admin, fiche désactivée (false) : la requête réussit, le numéro n’est pas enregistré', async () => {
      const avant = await fiche(db, 'carl@t.test')
      expect(await maj(db, U_ADMIN, 'carl@t.test', { phone: TEL_SAISI })).toBe(1)
      expect(await fiche(db, 'carl@t.test')).toEqual({ ...avant, phone: null })
    })

    it('par un admin, fiche à is_active null : numéro non enregistré', async () => {
      expect(await maj(db, U_ADMIN, 'dan@t.test', { phone: TEL_SAISI })).toBe(1)
      expect(await fiche(db, 'dan@t.test')).toMatchObject({ phone: null, is_active: null })
    })

    it('avec une autre colonne dans la même requête : l’autre colonne change, pas le téléphone', async () => {
      expect(await maj(db, U_ADMIN, 'carl@t.test', { name: 'Carl B.', phone: TEL_SAISI })).toBe(1)
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ name: 'Carl B.', phone: null, is_active: false })
    })

    it('hors app (service-role / postgres) : numéro non enregistré', async () => {
      expect(await maj(db, null, 'carl@t.test', { phone: TEL_SAISI })).toBe(1)
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: null })
    })

    it('upsert (POST … on conflict) d’un numéro sur une fiche inactive : numéro non enregistré', async () => {
      await as(db, 'authenticated', U_ADMIN, () =>
        db.query(
          `insert into public.app_users (email, name, phone) values ('carl@t.test', 'Carl B.', $1)
           on conflict (email) do update set phone = excluded.phone`,
          [TEL_SAISI]
        )
      )
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: null, is_active: false })
    })

    it('journal : une saisie sans effet n’est pas journalisée, et le numéro n’est copié nulle part', async () => {
      const n = await nbJournal(db, 'carl@t.test')
      expect(await maj(db, U_ADMIN, 'carl@t.test', { phone: TEL_SAISI })).toBe(1)
      expect(await nbJournal(db, 'carl@t.test')).toBe(n)
      const { rows } = await db.query<{ changed_fields: string[] }>(
        `select changed_fields from public.activity_log
          where entity_type = 'app_users' and entity_id = 'carl@t.test' order by id desc limit 1`
      )
      expect(rows[0].changed_fields).toEqual(['name'])
      const fuite = await db.query<{ n: number }>(
        `select count(*)::int as n from public.activity_log a where to_jsonb(a)::text like $1`,
        [`%${TEL_SAISI.slice(1)}%`]
      )
      expect(fuite.rows[0].n).toBe(0)
    })

    it('les droits ne changent pas : ni un membre actif ni le membre désactivé n’écrivent la fiche (0 ligne)', async () => {
      expect(await maj(db, U_PAUL, 'carl@t.test', { phone: TEL_SAISI })).toBe(0)
      expect(await maj(db, U_CARL, 'carl@t.test', { phone: TEL_SAISI })).toBe(0)
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: null })
    })
  })

  describe('création d’une fiche inactive', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('par un admin, is_active false : fiche créée sans numéro', async () => {
      expect(
        await cree(db, U_ADMIN, { email: 'eve@t.test', name: 'Ève', phone: TEL_SAISI, is_active: false })
      ).toBe(1)
      expect(await fiche(db, 'eve@t.test')).toMatchObject({ name: 'Ève', phone: null, is_active: false })
    })

    it('par un admin, is_active null : fiche créée sans numéro', async () => {
      expect(
        await cree(db, U_ADMIN, { email: 'fred@t.test', name: 'Fred', phone: TEL_SAISI, is_active: null })
      ).toBe(1)
      expect(await fiche(db, 'fred@t.test')).toMatchObject({ phone: null, is_active: null })
    })

    it('hors app (service-role / postgres) : fiche créée sans numéro', async () => {
      expect(
        await cree(db, null, { email: 'gus@t.test', name: 'Gus', phone: TEL_SAISI, is_active: false })
      ).toBe(1)
      expect(await fiche(db, 'gus@t.test')).toMatchObject({ phone: null, is_active: false })
    })

    it('journal : la création est journalisée sans le numéro', async () => {
      const fuite = await db.query<{ n: number }>(
        `select count(*)::int as n from public.activity_log a where to_jsonb(a)::text like $1`,
        [`%${TEL_SAISI.slice(1)}%`]
      )
      expect(fuite.rows[0].n).toBe(0)
    })
  })

  describe('fiche active : inchangée', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('création par un admin, active ou au statut par défaut : numéro enregistré', async () => {
      expect(
        await cree(db, U_ADMIN, { email: 'hugo@t.test', name: 'Hugo', phone: TEL_SAISI, is_active: true })
      ).toBe(1)
      expect(await cree(db, U_ADMIN, { email: 'ines@t.test', name: 'Inès', phone: TEL_AUTRE })).toBe(1)
      expect(await fiche(db, 'hugo@t.test')).toMatchObject({ phone: TEL_SAISI, is_active: true })
      expect(await fiche(db, 'ines@t.test')).toMatchObject({ phone: TEL_AUTRE, is_active: true })
    })

    it('un membre actif saisit, change et efface son numéro', async () => {
      expect(await maj(db, U_PAUL, 'paul@t.test', { phone: TEL_SAISI })).toBe(1)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_SAISI })
      expect(await maj(db, U_PAUL, 'paul@t.test', { phone: null })).toBe(1)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: null })
      expect(await maj(db, U_PAUL, 'paul@t.test', { phone: TEL_PAUL })).toBe(1)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_PAUL })
    })

    it('un admin change le numéro d’un membre actif ; une autre colonne ne touche pas au numéro', async () => {
      expect(await maj(db, U_ADMIN, 'lea@t.test', { phone: TEL_AUTRE })).toBe(1)
      expect(await maj(db, U_ADMIN, 'lea@t.test', { name: 'Léa M.' })).toBe(1)
      expect(await maj(db, U_ADMIN, 'lea@t.test', { is_active: true })).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({
        name: 'Léa M.',
        phone: TEL_AUTRE,
        is_active: true,
      })
    })

    it('un numéro non conforme reste refusé (contrainte E.164 de BAR-842)', async () => {
      await expect(maj(db, U_PAUL, 'paul@t.test', { phone: '0612345678' })).rejects.toMatchObject({
        code: '23514',
      })
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_PAUL })
    })
  })

  describe('désactivation et réactivation', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('désactivation (comportement de BAR-894) : téléphone NULL, nom conservé', async () => {
      expect(await maj(db, U_ADMIN, 'lea@t.test', { is_active: false })).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ name: 'Léa', phone: null, is_active: false })
    })

    it('statut renvoyé inchangé sur une fiche inactive, avec un numéro : téléphone NULL', async () => {
      expect(await maj(db, U_ADMIN, 'lea@t.test', { is_active: false, phone: TEL_SAISI })).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: null, is_active: false })
    })

    it('réactivation sans téléphone : réussit, rien n’est recréé', async () => {
      expect(await maj(db, U_ADMIN, 'lea@t.test', { is_active: true })).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ name: 'Léa', phone: null, is_active: true })
    })

    it('réactivé, le membre saisit de nouveau son numéro', async () => {
      expect(await maj(db, U_LEA, 'lea@t.test', { phone: TEL_LEA })).toBe(1)
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: TEL_LEA, is_active: true })
    })

    it('réactivation et numéro dans la même requête (admin) : la fiche redevient active, le numéro est enregistré', async () => {
      expect(await maj(db, U_ADMIN, 'carl@t.test', { is_active: true, phone: TEL_SAISI })).toBe(1)
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: TEL_SAISI, is_active: true })
    })

    it('un membre ne peut toujours pas se désactiver lui-même : 42501, téléphone conservé', async () => {
      await expect(maj(db, U_PAUL, 'paul@t.test', { is_active: false })).rejects.toMatchObject({
        code: '42501',
      })
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_PAUL, is_active: true })
    })
  })

  // Cas complémentaires de la QA (Rached, BAR-959) : droits inchangés et
  // requêtes qui touchent plusieurs fiches à la fois.
  describe('droits inchangés et requêtes groupées (QA BAR-959)', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('un membre actif ne modifie ni le téléphone ni le statut d’un autre membre actif (0 ligne, fiche intacte)', async () => {
      const avant = await fiche(db, 'lea@t.test')
      expect(await maj(db, U_PAUL, 'lea@t.test', { phone: TEL_SAISI })).toBe(0)
      expect(await maj(db, U_PAUL, 'lea@t.test', { is_active: false })).toBe(0)
      expect(await maj(db, U_PAUL, 'lea@t.test', { is_active: false, phone: TEL_SAISI })).toBe(0)
      expect(await fiche(db, 'lea@t.test')).toEqual(avant)
    })

    it('un membre désactivé ne modifie pas la fiche d’un membre actif (0 ligne, fiche intacte)', async () => {
      const avant = await fiche(db, 'lea@t.test')
      expect(await maj(db, U_CARL, 'lea@t.test', { phone: TEL_SAISI })).toBe(0)
      expect(await maj(db, U_CARL, 'lea@t.test', { is_active: false })).toBe(0)
      expect(await fiche(db, 'lea@t.test')).toEqual(avant)
    })

    // BAR-1168 : la politique restrictive band_isolation vaut pour tous les rôles (G4)
    // et anon ne peut pas exécuter current_band_id() (G1) : la modification est
    // refusée au lieu de toucher 0 ligne, comme dans bar894.
    it('un anonyme ne modifie aucune fiche et ne peut pas en créer (refus) : rien n’est écrit', async () => {
      const avant = await fiches(db)
      await expect(
        as(db, 'anon', null, () =>
          db.query(`update public.app_users set phone = $1, is_active = false where email = 'lea@t.test'`, [
            TEL_SAISI,
          ])
        )
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        as(db, 'anon', null, () =>
          db.query(
            `insert into public.app_users (email, name, role, phone, is_active)
             values ('anon@t.test', 'Anonyme', 'member', $1, false)`,
            [TEL_SAISI]
          )
        )
      ).rejects.toMatchObject({ code: '42501' })
      expect(await fiches(db)).toEqual(avant)
    })

    it('un membre actif ne crée pas de fiche, active ou inactive (refus)', async () => {
      await expect(
        cree(db, U_PAUL, { email: 'jo@t.test', name: 'Jo', phone: TEL_SAISI, is_active: false })
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        cree(db, U_PAUL, { email: 'kim@t.test', name: 'Kim', phone: TEL_SAISI, is_active: true })
      ).rejects.toMatchObject({ code: '42501' })
      expect(await fiche(db, 'jo@t.test')).toBeUndefined()
      expect(await fiche(db, 'kim@t.test')).toBeUndefined()
    })

    it('un admin saisit un numéro sur plusieurs fiches en une requête : enregistré sur l’active seulement', async () => {
      const r = await as(db, 'authenticated', U_ADMIN, () =>
        db.query(
          `update public.app_users set phone = $1
            where email in ('paul@t.test', 'carl@t.test', 'dan@t.test')`,
          [TEL_SAISI]
        )
      )
      expect(r.affectedRows).toBe(3)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_SAISI, is_active: true })
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: null, is_active: false })
      expect(await fiche(db, 'dan@t.test')).toMatchObject({ phone: null, is_active: null })
    })

    it('un admin désactive plusieurs fiches en envoyant un numéro : aucun numéro conservé, invariant tenu', async () => {
      const r = await as(db, 'authenticated', U_ADMIN, () =>
        db.query(
          `update public.app_users set is_active = false, phone = $1
            where email in ('paul@t.test', 'lea@t.test')`,
          [TEL_AUTRE]
        )
      )
      expect(r.affectedRows).toBe(2)
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ name: 'Paul', phone: null, is_active: false })
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ name: 'Léa', phone: null, is_active: false })
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from public.app_users where is_active is not true and phone is not null`
      )
      expect(rows[0].n).toBe(0)
    })
  })

  describe('contrainte : l’invariant tient même sans déclencheur', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await nouvelleBase()
    }, 60_000)
    afterAll(() => db.close())

    it('session_replication_role = replica (déclencheurs ignorés) : écriture refusée (23514)', async () => {
      await db.exec('set session_replication_role = replica')
      try {
        await expect(maj(db, null, 'carl@t.test', { phone: TEL_SAISI })).rejects.toMatchObject({
          code: '23514',
        })
        await expect(
          cree(db, null, { email: 'eve@t.test', name: 'Ève', phone: TEL_SAISI, is_active: false })
        ).rejects.toMatchObject({ code: '23514' })
        await expect(maj(db, null, 'paul@t.test', { is_active: false })).rejects.toMatchObject({
          code: '23514',
        })
        // Une fiche active garde son numéro.
        expect(await maj(db, null, 'lea@t.test', { phone: TEL_AUTRE })).toBe(1)
      } finally {
        await db.exec('reset session_replication_role')
      }
      expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: null, is_active: false })
      expect(await fiche(db, 'eve@t.test')).toBeUndefined()
      expect(await fiche(db, 'paul@t.test')).toMatchObject({ phone: TEL_PAUL, is_active: true })
      expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: TEL_AUTRE })
    })

    it('déclencheur désactivé (ALTER TABLE … DISABLE TRIGGER) : écriture refusée (23514)', async () => {
      await db.exec('begin')
      try {
        await db.exec('alter table public.app_users disable trigger app_users_clear_phone_on_deactivation')
        await expect(maj(db, null, 'dan@t.test', { phone: TEL_SAISI })).rejects.toMatchObject({
          code: '23514',
        })
      } finally {
        await db.exec('rollback')
      }
      expect(await fiche(db, 'dan@t.test')).toMatchObject({ phone: null, is_active: null })
    })
  })

  describe('retour arrière', () => {
    it('rend exactement le schéma de BAR-894 ; la saisie sur fiche inactive repasse, la désactivation efface toujours', async () => {
      const sans = await nouvelleBase({ migrer: false })
      const db = await nouvelleBase({ suivantes: false })
      try {
        await db.exec(ROLLBACK)
        expect(await empreinte(db)).toEqual(await empreinte(sans))
        // Le commentaire part avec le déclencheur : BAR-894 n'en posait pas.
        expect(await commentaireDeclencheur(sans)).toBeNull()
        expect(await commentaireDeclencheur(db)).toBeNull()
        expect(await maj(db, U_ADMIN, 'carl@t.test', { phone: TEL_SAISI })).toBe(1)
        expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: TEL_SAISI, is_active: false })
        expect(await maj(db, U_ADMIN, 'lea@t.test', { is_active: false })).toBe(1)
        expect(await fiche(db, 'lea@t.test')).toMatchObject({ phone: null, is_active: false })
        // La migration se rejoue après le retour arrière (et efface le numéro de Carl).
        await db.exec(MIGRATION)
        expect(await fiche(db, 'carl@t.test')).toMatchObject({ phone: null })
        expect(await commentaireDeclencheur(db)).toMatch(/^BAR-921 : /)
      } finally {
        await sans.close()
        await db.close()
      }
    }, 120_000)
  })
})

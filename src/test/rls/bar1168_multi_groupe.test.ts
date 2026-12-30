// @vitest-environment node
// BAR-1168 : migrations multi-groupe (20261230120000_multi_groupe_base.sql,
// 20261230140000_multi_groupe_conditions_t.sql, 20261230160000_multi_groupe_lot6.sql).
// Complète l'étanchéité prouvée par bar1169_etancheite.test.ts (Rached) sur ce
// qu'elle ne couvre pas :
//   1. la reprise des données EXISTANTES (rattachement à Barely Blue par le
//      slug, sans toucher updated_at ni le journal, comptages identiques,
//      rejouable), puis le retour arrière (refus si un autre groupe existe,
//      empreinte d'avant, données conservées) ;
//   2. le parcours d'un groupe qui n'est PAS Barely Blue : connexion (upsert
//      de app_user_identities sans band_id, même désactivé), upsert du front
//      sur les nouvelles unicités, RPC de vote (chemin « mise à jour » des
//      ON CONFLICT), vote anonyme, publication, clôture et journal rangés dans
//      le groupe ;
//   3. les garde-fous G1 et G3 vus depuis service_role et superutilisateur ;
//   4. le lot 6 (BAR-877) sur deux groupes : vote anonyme Mentions, Classer et
//      Élimination, decision_voters et decision_ballots_hidden, retour arrière
//      de 20261230160000 seule.
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')
const FICHIER = '20261230120000_multi_groupe_base.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
// Toutes les migrations du multi-groupe, rejouées ensemble : la première, les
// conditions T1 à T6 de Charles (BAR-1190), les fonctions du lot 6 bornées au groupe,
// et les fonctions de support de la bêta (BAR-1193 : 20261230200000, puis
// 20261230230000_creer_groupe_refus_sans_erreur qui remplace creer_groupe ; sans
// elle, rejouer 20261230200000 remettrait l'ancienne creer_groupe).
// Les migrations postérieures qui n'en font pas partie (BAR-921, 20261230220000)
// ne sont pas rejouées par « se rejoue sans rien changer » : elles ne sont pas
// prévues pour un second passage, et leur retour arrière passe avant celui du
// multi-groupe.
const MULTI_GROUPE = MIGRATIONS.filter(
  (f) => f >= FICHIER && (f.includes('_multi_groupe_') || f.includes('_creer_groupe_')),
)
const LOT6 = '20261230160000_multi_groupe_lot6.sql'
// BAR-1172 : 20261230180000_multi_groupe_drive_racines crée band_drive_roots, une
// table à band_id plus récente que la liste du contrôle final de 20261230120000,
// qui ne se rejoue donc plus après elle (sur Test, elle est déjà appliquée et ne
// se rejoue pas). La reprise des données et « se rejoue sans rien changer » se
// font sans elle ; le retour arrière l'annule si elle existe, et la dernière
// étape la rejoue avec le reste du multi-groupe (MULTI_GROUPE).
const DRIVE_RACINES = '20261230180000_multi_groupe_drive_racines.sql'
const APRES_SANS_DRIVE = APRES.filter((f) => f !== DRIVE_RACINES)
const MULTI_GROUPE_SANS_DRIVE = MULTI_GROUPE.filter((f) => f !== DRIVE_RACINES)
const ROLLBACK = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
// BAR-921 (20261230220000) : postérieure au multi-groupe, elle s'annule avant lui
// (ordre inverse des migrations).
const ROLLBACK_BAR921 = read('supabase/rollback/20261230220000_fiche_inactive_sans_telephone_rollback.sql')
// BAR-1259 (20261230234500) redéfinit quatre fonctions de vote du multi-groupe
// (create or replace, rejouable) : « se rejoue sans rien changer » la rejoue après
// lui, sinon le contrôle du membre actif disparaît ; son retour arrière passe
// avant celui de BAR-921 et du multi-groupe (ordre inverse des migrations).
const BAR1259 = '20261230234500_decisions_vote_inactif_refus.sql'
const ROLLBACK_BAR1259 = read('supabase/rollback/20261230234500_decisions_vote_inactif_refus_rollback.sql')
const ROLLBACK_LOT6 = read('supabase/rollback/20261230160000_multi_groupe_lot6_rollback.sql')

const BB_SLUG = 'barely-blue'
const DEMO = 'dddddddd-0000-4000-8000-000000000000'
const U = {
  admin: 'a0000000-0000-4000-8000-000000000001',
  membre: 'a0000000-0000-4000-8000-000000000002',
  inactif: 'a0000000-0000-4000-8000-000000000003',
  votant2: 'a0000000-0000-4000-8000-000000000004',
  votant3: 'a0000000-0000-4000-8000-000000000005',
}
const M = {
  admin: 'admin@demo.test',
  membre: 'membre@demo.test',
  inactif: 'inactif@demo.test',
  votant2: 'votant2@demo.test',
  votant3: 'votant3@demo.test',
}
const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

type Profil = { role: 'anon' } | { role: 'service_role' } | { role: 'authenticated'; uid: string } | { role: 'postgres'; uid?: string }
const auth = (uid: string): Profil => ({ role: 'authenticated', uid })

/** Exécute sql sous le profil p, dans une transaction validée (ou annulée en cas d'erreur, qui est relancée). */
async function sous<T = Record<string, unknown>>(db: PGlite, p: Profil, sql: string, params: unknown[] = []) {
  const claims =
    p.role === 'anon' || p.role === 'service_role'
      ? { role: p.role }
      : p.uid
        ? { sub: p.uid, role: 'authenticated' }
        : {}
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    if (p.role !== 'postgres') await db.exec(`set local role ${p.role}`)
    const r = await db.query<T>(sql, params)
    await db.exec('commit')
    return r.rows
  } catch (e) {
    await db.exec('rollback')
    throw e
  }
}

async function empreinte(db: PGlite) {
  const res = await db.exec(FINGERPRINT)
  return JSON.stringify(res.at(-1)!.rows)
}

async function chaine(fichiers: string[]) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of fichiers) await db.exec(read(`supabase/migrations/${f}`))
  await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  return db
}

/** Tables à band_id, lues dans le catalogue. */
async function tablesAGroupe(db: PGlite) {
  const { rows } = await db.query<{ t: string }>(`
    select format('%I.%I', n.nspname, c.relname) as t
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
     where a.attname = 'band_id' and not a.attisdropped and c.relkind = 'r' and n.nspname in ('public', 'private')
     order by 1`)
  return rows.map((r) => r.t)
}

async function comptages(db: PGlite, tables: string[]) {
  const out: Record<string, number> = {}
  for (const t of tables) out[t] = (await db.query<{ n: number }>(`select count(*)::int as n from ${t}`)).rows[0].n
  return out
}

const creerDecision = async (db: PGlite, qui: Profil, args: Record<string, unknown>) => {
  const noms = Object.keys(args)
  const rows = await sous<{ id: string }>(
    db,
    qui,
    `select (public.create_decision(${noms.map((k, i) => `${k} => $${i + 1}`).join(', ')})).id as id`,
    Object.values(args),
  )
  return rows[0].id
}
const derniereVersion = async (db: PGlite, d: string) =>
  (await db.query<{ v: string }>(`select id as v from public.decision_versions where decision_id = $1 order by version_number desc limit 1`, [d])).rows[0].v

/** Membres d'un groupe (fiches, comptes Auth, identités), en superutilisateur. */
async function membres(db: PGlite, band: string | null) {
  const col = band ? 'band_id, ' : ''
  const val = band ? `'${band}', ` : ''
  await db.exec(`
    insert into public.app_users (${col}email, name, role, is_active) values
      (${val}'${M.admin}', 'Admin', 'admin', true),
      (${val}'${M.membre}', 'Membre', 'member', true),
      (${val}'${M.inactif}', 'Inactif', 'member', false),
      (${val}'${M.votant2}', 'Votant 2', 'member', true),
      (${val}'${M.votant3}', 'Votant 3', 'member', true);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U.admin}', '${M.admin}', now()), ('${U.membre}', '${M.membre}', now()), ('${U.inactif}', '${M.inactif}', now()),
      ('${U.votant2}', '${M.votant2}', now()), ('${U.votant3}', '${M.votant3}', now());
    insert into public.app_user_identities (auth_uid, email) values
      ('${U.admin}', '${M.admin}'), ('${U.membre}', '${M.membre}'), ('${U.inactif}', '${M.inactif}'),
      ('${U.votant2}', '${M.votant2}'), ('${U.votant3}', '${M.votant3}')
    on conflict (auth_uid) do nothing;`)
}

/** Parcours d'un groupe par l'application : concerts, décisions (nominative, choix, anonyme), publication, clôture. */
async function parcours(db: PGlite) {
  const admin = auth(U.admin)
  const membre = auth(U.membre)
  await sous(db, admin, `
    insert into public.concerts (id, date_start, created_by) values ('c0000000-0000-4000-8000-000000000001', now() + interval '10 days', '${M.admin}')`)
  await sous(db, admin, `
    insert into public.equipment (id, name, owner_type, created_by)
    values ('e0000000-0000-4000-8000-000000000001', 'Ampli', 'shared', '${M.admin}')`)

  const nominative = await creerDecision(db, admin, {
    p_title: 'Nominative', p_subject: 'question', p_vote_system: 'approve_reject', p_privacy: 'nominative',
    p_versions: JSON.stringify([{ title: 'V1' }]), p_deadline: enJours(7), p_auto_close_when_all_voted: false,
  })
  const nominativeV = await derniereVersion(db, nominative)
  await sous(db, membre, `select public.cast_decision_vote($1, 'approve', $2)`, [nominative, nominativeV])

  const anonyme = await creerDecision(db, admin, {
    p_title: 'Anonyme', p_subject: 'question', p_vote_system: 'approve_reject', p_privacy: 'anonymous',
    p_versions: JSON.stringify([{ title: 'V1' }]), p_deadline: enJours(7), p_auto_close_when_all_voted: false,
  })
  const anonymeV = await derniereVersion(db, anonyme)
  for (const uid of [U.membre, U.votant2, U.votant3]) {
    await sous(db, auth(uid), `select public.cast_anonymous_ballot($1, $2, $3::jsonb)`, [anonyme, anonymeV, JSON.stringify({ vote: 'approve' })])
  }
  return { nominative, nominativeV, anonyme, anonymeV }
}

// ===========================================================================
// 1. Reprise des données existantes, puis retour arrière
// ===========================================================================

describe('BAR-1168 : reprise des données existantes (Barely Blue)', () => {
  let db: PGlite
  let tables: string[]
  let avant: Record<string, number>
  let empreinteAvant: string
  let majAvant: { t: string; u: string }[]
  let journalAvant: number
  let d: Awaited<ReturnType<typeof parcours>>

  beforeAll(async () => {
    db = await chaine(AVANT)
    empreinteAvant = await empreinte(db)
    await membres(db, null)
    d = await parcours(db)
    majAvant = (await db.query<{ t: string; u: string }>(`
      select 'concerts' as t, updated_at::text as u from public.concerts
      union all select 'decisions', updated_at::text from public.decisions
      union all select 'app_users', updated_at::text from public.app_users order by 1, 2`)).rows
    journalAvant = (await db.query<{ n: number }>('select count(*)::int as n from public.activity_log')).rows[0].n
    await db.exec(MIGRATION)
    for (const f of APRES_SANS_DRIVE) await db.exec(read(`supabase/migrations/${f}`))
    tables = await tablesAGroupe(db)
    avant = await comptages(db, tables)
  }, 180_000)
  afterAll(() => db?.close())

  it('crée Barely Blue (slug barely-blue), seul groupe', async () => {
    const { rows } = await db.query<{ slug: string; name: string }>('select slug, name from public.bands')
    expect(rows).toEqual([{ slug: BB_SLUG, name: 'Barely Blue' }])
  })

  it('rattache chaque ligne existante de chaque table à Barely Blue', async () => {
    expect(tables.length).toBe(43)
    expect(tables).toContain('private.decision_anonymous_tallies')
    expect(tables).not.toContain('public.app_user_identities')
    const bb = (await db.query<{ id: string }>(`select id from public.bands where slug = $1`, [BB_SLUG])).rows[0].id
    const ailleurs: string[] = []
    for (const t of tables) {
      const n = (await db.query<{ n: number }>(`select count(*)::int as n from ${t} where band_id is distinct from $1`, [bb])).rows[0].n
      if (n > 0) ailleurs.push(`${t} : ${n}`)
    }
    expect(ailleurs).toEqual([])
    // Le jeu de départ n'était pas vide.
    expect(avant['public.decisions']).toBe(2)
    expect(avant['public.decision_participations']).toBe(3)
    expect(avant['private.decision_anonymous_tallies']).toBe(3)
    expect(avant['public.activity_log']).toBeGreaterThan(0)
  })

  it('ne touche ni updated_at ni le journal (déclencheurs suspendus pendant le rattachement)', async () => {
    const majApres = (await db.query<{ t: string; u: string }>(`
      select 'concerts' as t, updated_at::text as u from public.concerts
      union all select 'decisions', updated_at::text from public.decisions
      union all select 'app_users', updated_at::text from public.app_users order by 1, 2`)).rows
    expect(majApres).toEqual(majAvant)
    expect((await db.query<{ n: number }>('select count(*)::int as n from public.activity_log')).rows[0].n).toBe(journalAvant)
  })

  it('le défaut de band_id redevient current_band_id() partout (aucune valeur fixe)', async () => {
    const { rows } = await db.query<{ t: string; def: string }>(`
      select c.oid::regclass::text as t, pg_get_expr(ad.adbin, ad.adrelid) as def
        from pg_attribute a join pg_class c on c.oid = a.attrelid
        join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
       where a.attname = 'band_id' and not a.attisdropped and c.relkind = 'r'`)
    expect(rows.length).toBe(43)
    expect(rows.filter((r) => r.def !== 'current_band_id()')).toEqual([])
  })

  it('un membre de Barely Blue garde ses données et vote comme avant', async () => {
    const vus = await sous<{ id: string }>(db, auth(U.membre), 'select id from public.decisions order by title')
    expect(vus.map((r) => r.id).sort()).toEqual([d.anonyme, d.nominative].sort())
    await sous(db, auth(U.membre), `select public.cast_decision_vote($1, 'reject', $2)`, [d.nominative, d.nominativeV])
    const v = await db.query<{ vote: string }>(`select vote::text from public.decision_votes where decision_id = $1`, [d.nominative])
    expect(v.rows).toEqual([{ vote: 'reject' }])
  })

  it('se rejoue sans rien changer (base Test)', async () => {
    const e1 = await empreinte(db)
    const n1 = await comptages(db, tables)
    for (const f of [...MULTI_GROUPE_SANS_DRIVE, BAR1259]) await db.exec(read(`supabase/migrations/${f}`))
    expect(await empreinte(db)).toBe(e1)
    expect(await comptages(db, tables)).toEqual(n1)
  })

  it('retour arrière : refusé tant qu’un autre groupe existe, sans rien modifier', async () => {
    await db.exec(`insert into public.bands (id, slug, name) values ('${DEMO}', 'demo', 'Démo')`)
    const e1 = await empreinte(db)
    await expect(db.exec(ROLLBACK)).rejects.toThrow(/un autre groupe que Barely Blue existe/)
    await db.exec('rollback') // la transaction du script reste ouverte après l'exception
    expect(await empreinte(db)).toBe(e1)
    await db.exec(`delete from public.bands where id = '${DEMO}'`)
  })

  it('retour arrière : empreinte d’avant la migration, données conservées, puis la migration se rejoue', async () => {
    const n1 = await comptages(db, tables)
    await db.exec(ROLLBACK_BAR1259)
    await db.exec(ROLLBACK_BAR921)
    await db.exec(ROLLBACK)
    expect(await empreinte(db)).toBe(empreinteAvant)
    const n2 = await comptages(db, tables)
    expect(n2).toEqual(n1)
    const v = await db.query<{ vote: string }>(`select vote::text from public.decision_votes where decision_id = $1`, [d.nominative])
    expect(v.rows).toEqual([{ vote: 'reject' }])
    for (const f of MULTI_GROUPE) await db.exec(read(`supabase/migrations/${f}`))
    expect(await comptages(db, tables)).toEqual(n1)
  }, 120_000)
})

// ===========================================================================
// 2. Un groupe qui n'est pas Barely Blue
// ===========================================================================

describe('BAR-1168 : parcours d’un groupe qui n’est pas Barely Blue', () => {
  let db: PGlite
  let d: Awaited<ReturnType<typeof parcours>>
  const bandDe = async (table: string, where: string, params: unknown[] = []) =>
    (await db.query<{ b: string }>(`select distinct band_id::text as b from ${table} where ${where}`, params)).rows.map((r) => r.b)

  beforeAll(async () => {
    db = await chaine(MIGRATIONS)
    await db.exec(`insert into public.bands (id, slug, name) values ('${DEMO}', 'demo', 'Démo')`)
    await membres(db, DEMO)
    d = await parcours(db)
  }, 180_000)
  afterAll(() => db?.close())

  it('connexion : l’upsert de AuthContext (sans band_id) passe, pour un membre actif comme pour un membre désactivé', async () => {
    const cols = await db.query(`select 1 from pg_attribute where attrelid = 'public.app_user_identities'::regclass and attname = 'band_id' and not attisdropped`)
    expect(cols.rows).toEqual([])
    for (const [uid, email] of [[U.membre, M.membre], [U.inactif, M.inactif]]) {
      const rows = await sous<{ email: string }>(db, auth(uid), `
        insert into public.app_user_identities (auth_uid, email, last_login_at, updated_at)
        values ($1, $2, now(), now())
        on conflict (auth_uid) do update set last_login_at = excluded.last_login_at, updated_at = excluded.updated_at
        returning email`, [uid, email])
      expect(rows).toEqual([{ email }])
    }
  })

  it('les lignes créées par l’application (sans band_id) sont rangées dans le groupe de l’auteur', async () => {
    expect(await bandDe('public.concerts', 'true')).toEqual([DEMO])
    expect(await bandDe('public.decisions', 'true')).toEqual([DEMO])
    expect(await bandDe('public.decision_versions', 'true')).toEqual([DEMO])
    expect(await bandDe('private.decision_anonymous_tallies', 'true')).toEqual([DEMO])
    expect(await bandDe('public.decision_participations', 'true')).toEqual([DEMO])
    expect(await bandDe('public.activity_log', 'true')).toEqual([DEMO])
  })

  it('upsert du front sur les unicités par groupe : concert_preparation (concert_id, band_id), concert_equipment (concert_id, equipment_id, band_id)', async () => {
    const c = 'c0000000-0000-4000-8000-000000000001'
    const e = 'e0000000-0000-4000-8000-000000000001'
    for (const statut of ['in_progress', 'completed']) {
      await sous(db, auth(U.admin), `
        insert into public.concert_preparation (concert_id, status) values ($1, $2::public.preparation_status)
        on conflict (concert_id, band_id) do update set status = excluded.status`, [c, statut])
    }
    const p = await db.query<{ status: string; band_id: string }>(`select status::text, band_id::text from public.concert_preparation where concert_id = $1`, [c])
    expect(p.rows).toEqual([{ status: 'completed', band_id: DEMO }])
    for (const requis of [false, true]) {
      await sous(db, auth(U.admin), `
        insert into public.concert_equipment (concert_id, equipment_id, is_required) values ($1, $2, $3)
        on conflict (concert_id, equipment_id, band_id) do update set is_required = excluded.is_required`, [c, e, requis])
    }
    const q = await db.query<{ n: number }>(`select count(*)::int as n from public.concert_equipment where concert_id = $1 and is_required and band_id = $2`, [c, DEMO])
    expect(q.rows[0].n).toBe(1)
  })

  it('RPC de vote : un second vote remplace le premier (chemin « mise à jour » des ON CONFLICT)', async () => {
    await sous(db, auth(U.membre), `select public.cast_decision_vote($1, 'reject', $2)`, [d.nominative, d.nominativeV])
    const v = await db.query<{ vote: string; b: string }>(`select vote::text, band_id::text as b from public.decision_votes where decision_id = $1`, [d.nominative])
    expect(v.rows).toEqual([{ vote: 'reject', b: DEMO }])

    const choix = await creerDecision(db, auth(U.admin), {
      p_title: 'Choix', p_subject: 'options', p_vote_system: 'choice', p_privacy: 'nominative',
      p_versions: JSON.stringify([{ title: 'V1', options: [{ label: 'Alpha' }, { label: 'Bravo' }] }]),
      p_deadline: enJours(7), p_auto_close_when_all_voted: false,
    })
    const choixV = await derniereVersion(db, choix)
    const opts = (await db.query<{ id: string }>(`select id from public.decision_options where version_id = $1 order by position`, [choixV])).rows.map((r) => r.id)
    for (const o of opts) {
      await sous(db, auth(U.membre), `select public.cast_decision_ballot($1, $2, $3::jsonb)`, [choix, choixV, JSON.stringify({ options: [o] })])
    }
    const b = await db.query<{ choice: unknown }>(`select choice from public.decision_votes where decision_id = $1`, [choix])
    expect(b.rows).toEqual([{ choice: { options: [opts[1]] } }])
  })

  it('publication : envoi, vote par élément (deux fois), « tout est OK », clôture : tout reste dans le groupe', async () => {
    const admin = auth(U.admin)
    const sauvee = await sous<{ v: { decision_id: string; version_id: string } }>(db, admin, `select public.save_publication(null, $1, $2::jsonb, null) as v`, [
      'Publication',
      JSON.stringify({
        media: [{ drive_file_id: 'fichierDemo_0001', name: 'photo.jpg', mime_type: 'image/jpeg', media_type: 'photo', format: 'post' }],
        caption: 'Légende', tags: ['#live'], publication_date: enJours(5),
      }),
    ])
    const { decision_id: pub, version_id: pubV } = sauvee[0].v
    await sous(db, admin, `select public.submit_publication($1, $2, null)`, [pub, pubV])
    const legende = (await db.query<{ id: string }>(`select id from public.decision_elements where version_id = $1 and kind = 'caption'`, [pubV])).rows[0].id
    await sous(db, auth(U.membre), `select public.cast_element_vote($1, $2, $3, 'ok', null)`, [pub, pubV, legende])
    await sous(db, auth(U.membre), `select public.cast_element_vote($1, $2, $3, 'change', 'Plus court')`, [pub, pubV, legende])
    const n = await sous<{ v: number }>(db, auth(U.membre), `select public.approve_remaining_elements($1, $2) as v`, [pub, pubV])
    expect(n[0].v).toBeGreaterThan(0)
    const votes = await db.query<{ value: string }>(`select value::text from public.decision_element_votes where element_id = $1`, [legende])
    expect(votes.rows).toEqual([{ value: 'change' }])
    expect(await bandDe('public.decision_elements', 'decision_id = $1', [pub])).toEqual([DEMO])
    expect(await bandDe('public.decision_element_votes', 'decision_id = $1', [pub])).toEqual([DEMO])

    await sous(db, admin, `select public.close_decision($1)`, [d.anonyme])
    expect(await bandDe('public.decision_results', 'decision_id = $1', [d.anonyme])).toEqual([DEMO])
    const r = await db.query<{ tally: Record<string, number> }>(`select tally from public.decision_results where decision_id = $1`, [d.anonyme])
    expect(r.rows[0].tally).toMatchObject({ approve: 3, reject: 0, abstain: 0 })
  })

  it('G1 : current_band_id() refusée à anon, NULL pour service_role et pour un inactif', async () => {
    expect(await sous(db, auth(U.membre), 'select public.current_band_id() as b')).toEqual([{ b: DEMO }])
    expect(await sous(db, auth(U.inactif), 'select public.current_band_id() as b')).toEqual([{ b: null }])
    await expect(sous(db, { role: 'anon' }, 'select public.current_band_id()')).rejects.toThrow(/permission denied/)
    // T4 (BAR-1190) : exécutable par service_role, sans groupe (pas de JWT de membre).
    expect(await sous(db, { role: 'service_role' }, 'select public.current_band_id() as b')).toEqual([{ b: null }])
  })

  it('T1 : un inactif lit sa seule fiche, sans pouvoir la modifier', async () => {
    expect(await sous(db, auth(U.inactif), 'select email from public.app_users order by email')).toEqual([{ email: M.inactif }])
    expect(await sous(db, auth(U.inactif), `update public.app_users set name = 'X' where email = $1 returning email`, [M.inactif])).toEqual([])
  })

  it('service_role : une insertion sans band_id échoue sur not null (23502), avec band_id elle passe', async () => {
    await expect(
      sous(db, { role: 'service_role' }, `insert into public.gmail_threads (thread_id, subject) values ('fil-1', 'Sujet')`),
    ).rejects.toMatchObject({ code: '23502', message: expect.stringMatching(/null value in column "band_id"/) })
    await sous(db, { role: 'service_role' }, `insert into public.gmail_threads (band_id, thread_id, subject) values ($1, 'fil-1', 'Sujet')`, [DEMO])
    // Le même fil dans Barely Blue ne se heurte pas à celui de Démo (unicité par groupe).
    await sous(db, { role: 'service_role' }, `
      insert into public.gmail_threads (band_id, thread_id, subject)
      values ((select id from public.bands where slug = 'barely-blue'), 'fil-1', 'Autre sujet')`)
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.gmail_threads where thread_id = 'fil-1'`)).rows[0].n).toBe(2)
  })

  it('G3 : band_id ne se modifie pas, même en superutilisateur et sur app_users (déclencheur passé en premier)', async () => {
    const immutable = { code: '42501', message: 'band_id_immutable' }
    await expect(sous(db, { role: 'postgres' }, `update public.concerts set band_id = (select id from public.bands where slug = 'barely-blue')`)).rejects.toMatchObject(immutable)
    await expect(sous(db, { role: 'postgres' }, `update public.app_users set band_id = (select id from public.bands where slug = 'barely-blue') where email = $1`, [M.admin])).rejects.toMatchObject(immutable)
    // decision_versions : decision_version_locked répondait avant ; l'immuabilité passe maintenant en premier.
    await expect(sous(db, { role: 'postgres' }, `update public.decision_versions set band_id = (select id from public.bands where slug = 'barely-blue') where decision_id = $1`, [d.nominative])).rejects.toMatchObject(immutable)
    await expect(sous(db, { role: 'service_role' }, `update private.decision_anonymous_tallies set band_id = band_id`)).rejects.toThrow(/permission denied/)
  })

  it('§5 : band_public_name renvoie le nom pour le slug exact, et seulement lui', async () => {
    expect(await sous(db, { role: 'anon' }, `select public.band_public_name('demo') as n`)).toEqual([{ n: 'Démo' }])
    expect(await sous(db, { role: 'anon' }, `select public.band_public_name('Demo') as n`)).toEqual([{ n: null }])
    await expect(sous(db, { role: 'anon' }, `select public.band_by_slug('demo')`)).rejects.toThrow(/does not exist/)
  })
})

// ===========================================================================
// 4. Lot 6 (BAR-877) sur deux groupes : 20261230160000_multi_groupe_lot6
// ===========================================================================

const BB = {
  a: 'b0000000-0000-4000-8000-000000000001',
  b: 'b0000000-0000-4000-8000-000000000002',
  c: 'b0000000-0000-4000-8000-000000000003',
}
const MB = { a: 'a@bb.test', b: 'b@bb.test', c: 'c@bb.test' }
const SYSTEMES_LOT6 = ['majority_judgment', 'ranking', 'elimination'] as const

describe('BAR-1168 : lot 6 (Mentions, Classer, Élimination) sur deux groupes', () => {
  let db: PGlite
  let bb: string
  const bandDe = async (table: string, where: string, params: unknown[] = []) =>
    (await db.query<{ b: string }>(`select distinct band_id::text as b from ${table} where ${where}`, params)).rows.map((r) => r.b)
  const lot6 = async (qui: Profil, systeme: string, privacy: 'anonymous' | 'nominative') => {
    const id = await creerDecision(db, qui, {
      p_title: `Lot 6 ${systeme}`, p_subject: 'options', p_vote_system: systeme, p_privacy: privacy,
      p_versions: JSON.stringify([{ title: 'V1', options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] }]),
      p_deadline: enJours(7), p_auto_close_when_all_voted: false,
    })
    const v = await derniereVersion(db, id)
    const o = (await db.query<{ id: string }>(`select id from public.decision_options where version_id = $1 order by position`, [v])).rows.map((r) => r.id)
    return { id, v, o }
  }
  const bulletin = (systeme: string, o: string[]) =>
    systeme === 'majority_judgment' ? { mentions: { [o[0]]: 5, [o[1]]: 2, [o[2]]: 0 } } : { ranking: [o[0], o[1], o[2]] }
  const voterAnon = (uid: string, d: { id: string; v: string; o: string[] }, systeme: string) =>
    sous(db, auth(uid), `select public.cast_anonymous_ballot($1, $2, $3::jsonb)`, [d.id, d.v, JSON.stringify(bulletin(systeme, d.o))])

  beforeAll(async () => {
    db = await chaine(MIGRATIONS)
    await db.exec(`insert into public.bands (id, slug, name) values ('${DEMO}', 'demo', 'Démo')`)
    await membres(db, DEMO)
    bb = (await db.query<{ id: string }>(`select id::text from public.bands where slug = '${BB_SLUG}'`)).rows[0].id
    await db.exec(`
      insert into public.app_users (band_id, email, name, role, is_active) values
        ('${bb}', '${MB.a}', 'BB A', 'admin', true), ('${bb}', '${MB.b}', 'BB B', 'member', true), ('${bb}', '${MB.c}', 'BB C', 'member', true);
      insert into auth.users (id, email, email_confirmed_at) values
        ('${BB.a}', '${MB.a}', now()), ('${BB.b}', '${MB.b}', now()), ('${BB.c}', '${MB.c}', now());
      insert into public.app_user_identities (auth_uid, email) values
        ('${BB.a}', '${MB.a}'), ('${BB.b}', '${MB.b}'), ('${BB.c}', '${MB.c}')
      on conflict (auth_uid) do nothing;`)
  }, 180_000)
  afterAll(() => db?.close())

  for (const systeme of SYSTEMES_LOT6) {
    it(`anonyme ${systeme} : compteurs, bulletins, non-votants et résultat restent dans le groupe de la décision`, async () => {
      const demo = await lot6(auth(U.admin), systeme, 'anonymous')
      const bbd = await lot6(auth(BB.a), systeme, 'anonymous')
      expect(await bandDe('private.decision_anonymous_tallies', 'decision_id = $1', [demo.id])).toEqual([DEMO])
      expect(await bandDe('private.decision_anonymous_tallies', 'decision_id = $1', [bbd.id])).toEqual([bb])
      for (const uid of [U.membre, U.votant2, U.votant3]) await voterAnon(uid, demo, systeme)
      for (const uid of [BB.a, BB.b, BB.c]) await voterAnon(uid, bbd, systeme)
      // Un membre de Démo ne vote pas sur une décision de Barely Blue : introuvable, sans trace.
      await expect(voterAnon(U.admin, bbd, systeme)).rejects.toThrow(/^decision_not_found$/)
      const participations = await db.query<{ n: number }>(`select count(*)::int as n from public.decision_participations where decision_id = $1`, [bbd.id])
      expect(participations.rows[0].n).toBe(3)

      await sous(db, auth(U.admin), `select public.close_decision($1)`, [demo.id])
      await sous(db, auth(BB.a), `select public.close_decision($1)`, [bbd.id])
      // Démo : 4 membres actifs, 3 votants ; Barely Blue : 3 et 3. Les membres de
      // l'autre groupe ne comptent ni comme actifs ni comme non-votants.
      for (const [d, band, actifs, nonVotants] of [[demo, DEMO, 4, 1], [bbd, bb, 3, 0]] as const) {
        const r = await db.query<{ b: string; verdict: string; votants: number; actifs: number; non_votants: number }>(`
          select band_id::text as b, verdict::text, voters_count as votants, active_members_count as actifs, non_voters_count as non_votants
            from public.decision_results where decision_id = $1`, [d.id])
        expect(r.rows).toEqual([{ b: band, verdict: 'selected', votants: 3, actifs, non_votants: nonVotants }])
        const k = await db.query<{ n: number }>(`select count(*)::int as n from private.decision_anonymous_tallies where decision_id = $1`, [d.id])
        expect(k.rows[0].n).toBe(0)
      }
    }, 120_000)
  }

  it('decision_voters et decision_ballots_hidden : rien sur une décision d’un autre groupe (G9)', async () => {
    const nomi = await lot6(auth(BB.a), 'ranking', 'nominative')
    for (const uid of [BB.b, BB.c]) {
      await sous(db, auth(uid), `select public.cast_decision_ballot($1, $2, $3::jsonb)`, [nomi.id, nomi.v, JSON.stringify({ ranking: nomi.o })])
    }
    const ouverte = await creerDecision(db, auth(BB.a), {
      p_title: 'Pour / Contre', p_subject: 'question', p_vote_system: 'approve_reject', p_privacy: 'nominative',
      p_versions: JSON.stringify([{ title: 'V1' }]), p_deadline: enJours(7), p_auto_close_when_all_voted: false,
    })
    // Dans son groupe : qui a voté, et des bulletins lisibles sur une décision nominative ouverte hors lot 6.
    expect(await sous(db, auth(BB.a), 'select voter_email from public.decision_voters($1)', [nomi.id])).toEqual([
      { voter_email: MB.b },
      { voter_email: MB.c },
    ])
    expect(await sous(db, auth(BB.a), 'select public.decision_ballots_hidden($1) as h', [ouverte])).toEqual([{ h: false }])
    // Depuis Démo : aucun votant, bulletins masqués, comme pour un identifiant inexistant.
    expect(await sous(db, auth(U.admin), 'select voter_email from public.decision_voters($1)', [nomi.id])).toEqual([])
    expect(await sous(db, auth(U.admin), 'select public.decision_ballots_hidden($1) as h', [ouverte])).toEqual([{ h: true }])
    // service_role n'a pas de groupe (G1) : aucun votant.
    expect(await sous(db, { role: 'service_role' }, 'select voter_email from public.decision_voters($1)', [nomi.id])).toEqual([])
  }, 120_000)

  it('retour arrière de 20261230160000 seule : empreinte d’avant, puis la migration se rejoue', async () => {
    const sans = await chaine(MIGRATIONS.filter((f) => f !== LOT6))
    const avec = await chaine(MIGRATIONS)
    try {
      const e = await empreinte(avec)
      await avec.exec(ROLLBACK_LOT6)
      expect(await empreinte(avec)).toBe(await empreinte(sans))
      await avec.exec(read(`supabase/migrations/${LOT6}`))
      expect(await empreinte(avec)).toBe(e)
    } finally {
      await sans.close()
      await avec.close()
    }
  }, 180_000)
})

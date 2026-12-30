// @vitest-environment node
// Tests BAR-1259 : un compte inactif qui vote en nominatif reçoit
// decision_vote_not_member (42501), comme en anonyme, et non un 23502 sur band_id.
//
// Ces tests rejouent le VRAI défaut de band_id (current_band_id(), NULL pour un
// compte inactif) : ils n'exécutent PAS supabase/tests/harness/un_groupe.sql,
// qui range toute nouvelle ligne dans Barely Blue et masquait le défaut
// (src/test/rls/bar877.test.ts « membre inactif refusé » passait alors que la
// base Test répondait 23502, recette BAR-880 du 30/12/2026).
//
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées dans
// l'ordre de la CLI ; appels sous le rôle authenticated, comme l'app (PostgREST).
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FICHIER = '20261230234500_decisions_vote_inactif_refus.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.filter((f) => f < FICHIER)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261230234500_decisions_vote_inactif_refus_rollback.sql')

const GROUPE = 'dddddddd-0000-4000-8000-000000001259'
const U = {
  admin: 'a0000000-0000-4000-8000-000000001251',
  membre: 'a0000000-0000-4000-8000-000000001252',
  inactif: 'a0000000-0000-4000-8000-000000001253',
  sansFiche: 'a0000000-0000-4000-8000-000000001254',
}
const M = {
  admin: 'admin@bar1259.test',
  membre: 'membre@bar1259.test',
  inactif: 'recette-inactif@bar1259.test',
  sansFiche: 'sans-fiche@bar1259.test',
}
const RPC = ['cast_decision_vote', 'cast_decision_ballot', 'cast_element_vote', 'approve_remaining_elements']
const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

/** Exécute sql sous le compte uid (rôle authenticated), dans une transaction validée ou annulée. */
async function sous<T = Record<string, unknown>>(db: PGlite, uid: string, sql: string, params: unknown[] = []) {
  await db.exec('begin')
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: uid, role: 'authenticated' }),
    ])
    await db.exec('set local role authenticated')
    const r = await db.query<T>(sql, params)
    await db.exec('commit')
    return r.rows
  } catch (e) {
    await db.exec('rollback')
    throw e
  }
}

const nonMembre = { code: '42501', message: 'decision_vote_not_member' }
const bandIdNul = { code: '23502', message: expect.stringMatching(/null value in column "band_id"/) }

async function chaine(fichiers: string[]) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of fichiers) await db.exec(read(`supabase/migrations/${f}`))
  await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  // Un groupe qui n'est pas Barely Blue ; fiches avec leur band_id explicite
  // (superutilisateur, comme l'invitation d'un membre). Aucun défaut modifié.
  await db.exec(`
    insert into public.bands (id, slug, name) values ('${GROUPE}', 'bar1259', 'BAR-1259');
    insert into public.app_users (band_id, email, name, role, is_active) values
      ('${GROUPE}', '${M.admin}', 'Admin', 'admin', true),
      ('${GROUPE}', '${M.membre}', 'Membre', 'member', true),
      ('${GROUPE}', '${M.inactif}', 'Inactif', 'member', false);
    insert into auth.users (id, email, email_confirmed_at) values
      ('${U.admin}', '${M.admin}', now()), ('${U.membre}', '${M.membre}', now()),
      ('${U.inactif}', '${M.inactif}', now()), ('${U.sansFiche}', '${M.sansFiche}', now());
    insert into public.app_user_identities (auth_uid, email) values
      ('${U.admin}', '${M.admin}'), ('${U.membre}', '${M.membre}'),
      ('${U.inactif}', '${M.inactif}')
    on conflict (auth_uid) do nothing;`)
  // U.sansFiche : compte Auth sans identité ni fiche (app_user_identities.email
  // référence app_users : pas d'identité sans fiche).
  return db
}

interface Decision {
  id: string
  version: string
  options: string[]
}

async function creer(db: PGlite, systeme: string, privacy: 'nominative' | 'anonymous' = 'nominative', labels = ['A', 'B', 'C']) {
  const avecOptions = systeme !== 'approve_reject'
  const rows = await sous<{ id: string }>(
    db,
    U.admin,
    `select (public.create_decision(
       p_title => 'Décision', p_subject => $1, p_vote_system => $2::public.decision_vote_system,
       p_privacy => $3::public.decision_privacy, p_versions => $4::jsonb,
       p_auto_close_when_all_voted => false, p_deadline => $5::timestamptz)).id as id`,
    [
      avecOptions ? 'options' : 'question',
      systeme,
      privacy,
      JSON.stringify([
        avecOptions ? { title: 'V1', options: labels.map((label) => ({ label })) } : { title: 'V1' },
      ]),
      enJours(7),
    ],
  )
  const id = rows[0].id
  const version = (
    await db.query<{ v: string }>(
      `select id as v from public.decision_versions where decision_id = $1 order by version_number desc limit 1`,
      [id],
    )
  ).rows[0].v
  const options = (
    await db.query<{ id: string }>(`select id from public.decision_options where version_id = $1 order by position`, [
      version,
    ])
  ).rows.map((r) => r.id)
  return { id, version, options } satisfies Decision
}

/** Bulletin complet Mentions (3 options) : le cas de la recette BAR-880. */
const mentions = (d: Decision) => ({ mentions: Object.fromEntries(d.options.map((o, i) => [o, 5 - i])) })

const bulletin = (db: PGlite, uid: string, d: Decision, choice: unknown) =>
  sous(db, uid, `select public.cast_decision_ballot($1, $2, $3::jsonb)`, [d.id, d.version, JSON.stringify(choice)])

async function publication(db: PGlite) {
  const sauvee = await sous<{ v: { decision_id: string; version_id: string } }>(
    db,
    U.admin,
    `select public.save_publication(null, $1, $2::jsonb, null) as v`,
    [
      'Publication',
      JSON.stringify({
        media: [{ drive_file_id: 'fichier_bar1259', name: 'photo.jpg', mime_type: 'image/jpeg', media_type: 'photo', format: 'post' }],
        caption: 'Légende',
        tags: ['#live'],
        publication_date: enJours(5),
      }),
    ],
  )
  const { decision_id: id, version_id: version } = sauvee[0].v
  await sous(db, U.admin, `select public.submit_publication($1, $2, null)`, [id, version])
  const element = (
    await db.query<{ id: string }>(`select id from public.decision_elements where version_id = $1 and kind = 'caption'`, [
      version,
    ])
  ).rows[0].id
  return { id, version, element }
}

const nbVotes = async (db: PGlite, table: 'decision_votes' | 'decision_element_votes', decision: string) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from public.${table} where decision_id = $1`, [decision]))
    .rows[0].n

const sources = async (db: PGlite) =>
  (
    await db.query<{ f: string; h: string }>(
      `select p.proname as f, md5(pg_get_functiondef(p.oid)) as h from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.proname = any($1) order by 1`,
      [RPC],
    )
  ).rows

// ===========================================================================
// 1. Le constat, avant la migration
// ===========================================================================

describe('BAR-1259 : constat avant 20261230234500 (vrai défaut de band_id)', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await chaine(AVANT)
  }, 120_000)
  afterAll(async () => db?.close())

  it('aa_band_id_immutable est le premier déclencheur BEFORE INSERT des tables de vote', async () => {
    // Postgres lance les déclencheurs d'un même événement par ordre de nom
    // (octet par octet) ; les contrôles RLS et not null viennent après eux.
    for (const table of ['decision_votes', 'decision_element_votes']) {
      const { rows } = await db.query<{ tgname: string }>(
        `select tgname from pg_trigger
          where tgrelid = $1::regclass and not tgisinternal
            and tgtype & 2 = 2 and tgtype & 4 = 4 and tgenabled <> 'D'
          order by tgname collate "C"`,
        [`public.${table}`],
      )
      expect(rows[0].tgname).toBe('aa_band_id_immutable')
    }
    expect(await sous(db, U.inactif, 'select public.current_band_id() as b')).toEqual([{ b: null }])
  })

  it('compte inactif, Mentions nominatif, bulletin complet : 23502 sur band_id, aucune ligne écrite', async () => {
    const d = await creer(db, 'majority_judgment')
    await expect(bulletin(db, U.inactif, d, mentions(d))).rejects.toMatchObject(bandIdNul)
    expect(await nbVotes(db, 'decision_votes', d.id)).toBe(0)
    // Même compte, même système en anonyme : le bon refus (garde en tête de RPC).
    const a = await creer(db, 'majority_judgment', 'anonymous')
    await expect(
      sous(db, U.inactif, `select public.cast_anonymous_ballot($1, $2, $3::jsonb)`, [a.id, a.version, JSON.stringify(mentions(a))]),
    ).rejects.toMatchObject(nonMembre)
  })
})

// ===========================================================================
// 2. Après la migration
// ===========================================================================

describe('BAR-1259 : vote nominatif d’un compte inactif refusé par decision_vote_not_member', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await chaine(MIGRATIONS)
  }, 120_000)
  afterAll(async () => db?.close())

  it('Mentions, 3 options, bulletin complet (cas de la recette) : 42501 decision_vote_not_member, aucune ligne', async () => {
    const d = await creer(db, 'majority_judgment')
    await expect(bulletin(db, U.inactif, d, mentions(d))).rejects.toMatchObject(nonMembre)
    expect(await nbVotes(db, 'decision_votes', d.id)).toBe(0)
    // Un membre actif vote toujours, dans son groupe.
    await bulletin(db, U.membre, d, mentions(d))
    const { rows } = await db.query<{ band_id: string }>(`select band_id from public.decision_votes where decision_id = $1`, [d.id])
    expect(rows).toEqual([{ band_id: GROUPE }])
    // Le compte inactif ne modifie pas non plus un bulletin existant d'un autre membre.
    await expect(bulletin(db, U.inactif, d, mentions(d))).rejects.toMatchObject(nonMembre)
    expect(await nbVotes(db, 'decision_votes', d.id)).toBe(1)
  })

  it('même refus que cast_anonymous_ballot pour le même compte', async () => {
    const a = await creer(db, 'majority_judgment', 'anonymous')
    await expect(
      sous(db, U.inactif, `select public.cast_anonymous_ballot($1, $2, $3::jsonb)`, [a.id, a.version, JSON.stringify(mentions(a))]),
    ).rejects.toMatchObject(nonMembre)
  })

  it.each([
    ['ranking', (d: Decision) => ({ ranking: d.options })],
    ['elimination', (d: Decision) => ({ ranking: [...d.options].reverse() })],
    ['choice', (d: Decision) => ({ options: [d.options[0]] })],
    ['choice (bulletin vide, chemin du retrait)', (_d: Decision) => ({ options: [] })],
  ])('cast_decision_ballot %s : decision_vote_not_member', async (nom, choix) => {
    const d = await creer(db, nom.split(' ')[0])
    await expect(bulletin(db, U.inactif, d, choix(d))).rejects.toMatchObject(nonMembre)
    expect(await nbVotes(db, 'decision_votes', d.id)).toBe(0)
  })

  it('cast_decision_vote (Approuver / Refuser) : decision_vote_not_member', async () => {
    const d = await creer(db, 'approve_reject')
    await expect(
      sous(db, U.inactif, `select public.cast_decision_vote($1, 'approve', $2)`, [d.id, d.version]),
    ).rejects.toMatchObject(nonMembre)
    expect(await nbVotes(db, 'decision_votes', d.id)).toBe(0)
    await sous(db, U.membre, `select public.cast_decision_vote($1, 'approve', $2)`, [d.id, d.version])
    expect(await nbVotes(db, 'decision_votes', d.id)).toBe(1)
  })

  it('publication : cast_element_vote et approve_remaining_elements, decision_vote_not_member', async () => {
    const p = await publication(db)
    await expect(
      sous(db, U.inactif, `select public.cast_element_vote($1, $2, $3, 'ok', null)`, [p.id, p.version, p.element]),
    ).rejects.toMatchObject(nonMembre)
    await expect(
      sous(db, U.inactif, `select public.approve_remaining_elements($1, $2)`, [p.id, p.version]),
    ).rejects.toMatchObject(nonMembre)
    expect(await nbVotes(db, 'decision_element_votes', p.id)).toBe(0)
    // Un membre actif valide toujours.
    await sous(db, U.membre, `select public.cast_element_vote($1, $2, $3, 'ok', null)`, [p.id, p.version, p.element])
    const n = await sous<{ v: number }>(db, U.membre, `select public.approve_remaining_elements($1, $2) as v`, [p.id, p.version])
    expect(n[0].v).toBeGreaterThan(0)
  })

  it('compte Auth sans identité ni fiche : decision_vote_not_member aussi', async () => {
    const d = await creer(db, 'majority_judgment')
    await expect(bulletin(db, U.sansFiche, d, mentions(d))).rejects.toMatchObject(nonMembre)
    await expect(
      sous(db, U.sansFiche, `select public.cast_decision_vote($1, 'approve', $2)`, [d.id, d.version]),
    ).rejects.toMatchObject(nonMembre)
  })

  it('membre désactivé après avoir voté : son bulletin reste, il ne peut plus le changer', async () => {
    const d = await creer(db, 'majority_judgment')
    await db.exec(`update public.app_users set is_active = true where email = '${M.inactif}'`)
    await bulletin(db, U.inactif, d, mentions(d))
    await db.exec(`update public.app_users set is_active = false where email = '${M.inactif}'`)
    const autre = { mentions: Object.fromEntries(d.options.map((o) => [o, 0])) }
    await expect(bulletin(db, U.inactif, d, autre)).rejects.toMatchObject(nonMembre)
    const { rows } = await db.query<{ choice: unknown }>(`select choice from public.decision_votes where decision_id = $1`, [d.id])
    expect(rows).toEqual([{ choice: mentions(d) }])
  })

  it('écriture directe hors RPC : toujours refusée (23502 de aa_band_id_immutable, inchangé)', async () => {
    const d = await creer(db, 'majority_judgment')
    await expect(
      sous(
        db,
        U.inactif,
        `insert into public.decision_votes (decision_id, version_id, user_id, choice) values ($1, $2, $3, $4::jsonb)`,
        [d.id, d.version, U.inactif, JSON.stringify(mentions(d))],
      ),
    ).rejects.toMatchObject(bandIdNul)
    expect(await nbVotes(db, 'decision_votes', d.id)).toBe(0)
  })
})

// ===========================================================================
// 3. Retour arrière
// ===========================================================================

describe('BAR-1259 : retour arrière', () => {
  it('le script remet les quatre RPC à l’identique d’avant la migration, puis la migration se rejoue', async () => {
    const avant = await chaine(AVANT)
    const attendu = await sources(avant)
    await avant.close()

    const db = await chaine(MIGRATIONS)
    try {
      expect(await sources(db)).not.toEqual(attendu)
      await db.exec(ROLLBACK)
      expect(await sources(db)).toEqual(attendu)
      const d = await creer(db, 'majority_judgment')
      await expect(bulletin(db, U.inactif, d, mentions(d))).rejects.toMatchObject(bandIdNul)

      await db.exec(MIGRATION)
      await expect(bulletin(db, U.inactif, d, mentions(d))).rejects.toMatchObject(nonMembre)
    } finally {
      await db.close()
    }
  }, 120_000)
})

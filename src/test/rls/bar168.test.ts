// @vitest-environment node
// Tests BAR-168 : Décisions lot 3 côté base. Systèmes Disponibilités, Choisir une
// option (unique / plusieurs réponses) et Noter ; verdict calculé par le serveur
// et figé ; validation des bulletins ; droits ; reprise des décisions « date ».
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées dans
// l'ordre de la CLI ; appels sous le rôle authenticated, comme l'app.
// Règles : document « regles-verdict » de BAR-163.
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
const REPRISE = '20261211180200_decisions_lot3_reprise_dates.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT_REPRISE = MIGRATIONS.slice(0, MIGRATIONS.indexOf(REPRISE))
const APRES_REPRISE = MIGRATIONS.slice(MIGRATIONS.indexOf(REPRISE) + 1)
const RB_REPRISE = read('supabase/rollback/20261211180200_decisions_lot3_reprise_dates_rollback.sql')
const RB_SYSTEMES = read('supabase/rollback/20261211180100_decisions_lot3_systemes_rollback.sql')
const RB_TYPES = read('supabase/rollback/20261211180000_decisions_lot3_types_rollback.sql')

const uid = (n: number) => `00000000-0000-0000-0000-000000168${String(n).padStart(3, '0')}`
const U_CREATEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)
const U_M2 = uid(4)
const U_M3 = uid(5)
const U_ANCIEN = uid(6) // ancien membre (is_active = false)
const ACTIFS = [U_CREATEUR, U_ADMIN, U_M1, U_M2, U_M3] // 5 votants, comme les exemples de Hugo

const MEMBRES = `
  insert into public.app_users (email, name, role, is_active) values
    ('createur@bar168.test','Créateur','member',true),
    ('admin@bar168.test','Admin','admin',true),
    ('m1@bar168.test','M1','member',true),
    ('m2@bar168.test','M2','member',true),
    ('m3@bar168.test','M3','member',true),
    ('ancien@bar168.test','Ancien','member',false);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_CREATEUR}','createur@bar168.test',now()),
    ('${U_ADMIN}','admin@bar168.test',now()),
    ('${U_M1}','m1@bar168.test',now()),
    ('${U_M2}','m2@bar168.test',now()),
    ('${U_M3}','m3@bar168.test',now()),
    ('${U_ANCIEN}','ancien@bar168.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_CREATEUR}','createur@bar168.test'),
    ('${U_ADMIN}','admin@bar168.test'),
    ('${U_M1}','m1@bar168.test'),
    ('${U_M2}','m2@bar168.test'),
    ('${U_M3}','m3@bar168.test'),
    ('${U_ANCIEN}','ancien@bar168.test')
  on conflict (auth_uid) do nothing;`

async function as<T>(db: PGlite, who: string, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: who, role: 'authenticated' }),
  ])
  await db.exec('set role authenticated')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

const val = async <T,>(db: PGlite, sql: string, params: unknown[] = []) =>
  ((await db.query<{ v: T }>(sql, params)).rows[0]?.v ?? null) as T | null

async function base(opts: { seed?: string; reprise?: boolean } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT_REPRISE) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(MEMBRES)
  if (opts.seed) await db.exec(opts.seed)
  if (opts.reprise !== false) {
    await db.exec(read(`supabase/migrations/${REPRISE}`))
    for (const f of APRES_REPRISE) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(UN_GROUPE)
  }
  return db
}

type Systeme = 'availability' | 'choice' | 'rating'
interface Creee {
  id: string
  v: string
  o: string[] // ids des options, par position
}

async function creer(
  db: PGlite,
  system: Systeme,
  options: Array<{ label?: string; date_at?: string }>,
  opts: { multiple?: boolean; auto?: boolean; deadline?: string | null; who?: string } = {},
): Promise<Creee> {
  const versions = JSON.stringify([{ title: 'V1', options }])
  const id = await as(db, opts.who ?? U_CREATEUR, () =>
    val<string>(
      db,
      `select (public.create_decision(p_title => 'D', p_subject => $1::public.decision_subject,
               p_versions => $2::jsonb, p_vote_system => $3::public.decision_vote_system,
               p_allow_multiple => $4, p_auto_close_when_all_voted => $5, p_deadline => $6::timestamptz)).id as v`,
      [
        system === 'availability' ? 'date' : 'options',
        versions,
        system,
        opts.multiple ?? false,
        opts.auto ?? true,
        opts.deadline ?? null,
      ],
    ),
  )
  return lire(db, id!)
}

async function lire(db: PGlite, id: string): Promise<Creee> {
  const v = await val<string>(
    db,
    `select id as v from public.decision_versions where decision_id = $1 order by version_number desc limit 1`,
    [id],
  )
  const o = (
    await db.query<{ id: string }>(`select id from public.decision_options where version_id = $1 order by position`, [v])
  ).rows.map((r) => r.id)
  return { id, v: v!, o }
}

const bulletin = (db: PGlite, who: string, d: Creee, choice: unknown, version?: string) =>
  as(db, who, () =>
    db.query(`select public.cast_decision_ballot($1, $2, $3::jsonb)`, [d.id, version ?? d.v, JSON.stringify(choice)]),
  )

const ligne = (db: PGlite, version: string, user: string) =>
  val<string>(db, `select choice::text as v from public.decision_votes where version_id = $1 and user_id = $2`, [version, user])

const dispo = (d: Creee, ...r: string[]) => ({ availability: Object.fromEntries(d.o.map((id, i) => [id, r[i]])) })
const choix = (d: Creee, ...positions: number[]) => ({ options: positions.map((p) => d.o[p]) })
const notes = (d: Creee, ...n: number[]) => ({ ratings: Object.fromEntries(d.o.map((id, i) => [id, n[i]])) })

interface Resultat {
  verdict: string
  vote_system: string
  voters_count: number
  non_voters_count: number
  close_reason: string
  tally: {
    system: string
    voters: number
    top_option_ids: string[]
    allow_multiple?: boolean
    options: Array<Record<string, unknown> & { option_id: string; position: number }>
  }
}
const resultat = async (db: PGlite, d: string) =>
  (await db.query<Resultat>(`select * from public.decision_results where decision_id = $1`, [d])).rows[0]
const cloturer = (db: PGlite, who: string, d: string) =>
  as(db, who, () => db.query(`select * from public.close_decision($1)`, [d]))
const statut = (db: PGlite, d: string) => val<string>(db, `select status::text as v from public.decisions where id = $1`, [d])

/** Attend un refus dont le message est exactement `code` (lisible par decision-errors.ts). */
async function refus(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toThrow(new RegExp(`^${code}$`))
}

const SAM12 = '2026-12-12T19:00:00+01:00'
const DIM13 = '2026-12-13T19:00:00+01:00'
const VEN18 = '2026-12-18T19:00:00+01:00'

// ---------------------------------------------------------------------------
// 1. Calcul des verdicts (règles de Hugo, exemples à 5 votants)
// ---------------------------------------------------------------------------
describe('BAR-168 : calcul des verdicts', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('Disponibilités, exemple de Hugo : dim. 13 retenu (4 dispo, départagé par 4 Oui contre 3) ; clôture auto quand tous ont voté', async () => {
    const d = await creer(db, 'availability', [{ date_at: SAM12 }, { date_at: DIM13 }, { date_at: VEN18 }])
    // sam. 12 : 3 Oui + 1 Si besoin + 1 Non ; dim. 13 : 4 Oui + 1 Non ; ven. 18 : 2 Oui.
    await bulletin(db, U_CREATEUR, d, dispo(d, 'yes', 'yes', 'yes'))
    await bulletin(db, U_ADMIN, d, dispo(d, 'yes', 'yes', 'yes'))
    await bulletin(db, U_M1, d, dispo(d, 'yes', 'yes', 'no'))
    await bulletin(db, U_M2, d, dispo(d, 'maybe', 'yes', 'no'))
    expect(await statut(db, d.id)).toBe('open')
    await bulletin(db, U_M3, d, dispo(d, 'no', 'no', 'no'))
    expect(await statut(db, d.id)).toBe('closed')

    const r = await resultat(db, d.id)
    expect(r.vote_system).toBe('availability')
    expect(r.close_reason).toBe('auto_all_voted')
    expect(r.verdict).toBe('selected')
    expect(r.voters_count).toBe(5)
    expect(r.tally.top_option_ids).toEqual([d.o[1]])
    expect(r.tally.options.map((o) => [o.yes, o.maybe, o.no, o.no_answer, o.available])).toEqual([
      [3, 1, 1, 0, 4],
      [4, 0, 1, 0, 4],
      [2, 0, 3, 0, 2],
    ])
    expect(r.tally.options[1]).toMatchObject({ option_id: d.o[1], position: 2, label: null })
    expect(new Date(r.tally.options[1].date_at as string).toISOString()).toBe(new Date(DIM13).toISOString())
  })

  it('Disponibilités : même nombre de dispo et de Oui = égalité, aucune date retenue, ex æquo listés', async () => {
    const d = await creer(db, 'availability', [{ date_at: SAM12 }, { date_at: DIM13 }, { date_at: VEN18 }], { auto: false })
    await bulletin(db, U_M1, d, dispo(d, 'yes', 'maybe', 'no'))
    await bulletin(db, U_M2, d, dispo(d, 'maybe', 'yes', 'no'))
    await cloturer(db, U_CREATEUR, d.id)
    const r = await resultat(db, d.id)
    expect(r.verdict).toBe('tie')
    expect(r.tally.top_option_ids).toEqual([d.o[0], d.o[1]])
    expect(r.non_voters_count).toBe(3)
  })

  it('Disponibilités : « Si besoin » ne départage qu’après le nombre de dispo', async () => {
    const d = await creer(db, 'availability', [{ date_at: SAM12 }, { date_at: DIM13 }], { auto: false })
    // sam. : 3 dispo dont 0 Oui ; dim. : 2 dispo, 2 Oui -> sam. (plus de dispo)
    await bulletin(db, U_M1, d, dispo(d, 'maybe', 'yes'))
    await bulletin(db, U_M2, d, dispo(d, 'maybe', 'yes'))
    await bulletin(db, U_M3, d, dispo(d, 'maybe', 'no'))
    await cloturer(db, U_CREATEUR, d.id)
    const r = await resultat(db, d.id)
    expect(r.verdict).toBe('selected')
    expect(r.tally.top_option_ids).toEqual([d.o[0]])
  })

  it('Disponibilités : une date sans personne dispo n’est jamais retenue ; aucun vote = aucun résultat', async () => {
    const d = await creer(db, 'availability', [{ date_at: SAM12 }, { date_at: DIM13 }], { auto: false })
    await bulletin(db, U_M1, d, dispo(d, 'no', 'no'))
    await cloturer(db, U_CREATEUR, d.id)
    expect((await resultat(db, d.id)).verdict).toBe('no_result')
    expect((await resultat(db, d.id)).tally.top_option_ids).toEqual([])

    const vide = await creer(db, 'availability', [{ date_at: SAM12 }], { auto: false })
    await cloturer(db, U_ADMIN, vide.id)
    const r = await resultat(db, vide.id)
    expect(r.verdict).toBe('no_result')
    expect(r.voters_count).toBe(0)
    expect(r.tally.options[0]).toMatchObject({ yes: 0, maybe: 0, no: 0, no_answer: 0, available: 0 })
  })

  it('Choix unique, exemple de Hugo : noir 3, blanc 2 -> noir ; égalité -> aucune ; aucun vote -> aucun résultat', async () => {
    const d = await creer(db, 'choice', [{ label: 'T-shirt noir' }, { label: 'T-shirt blanc' }])
    for (const u of [U_CREATEUR, U_ADMIN, U_M1]) await bulletin(db, u, d, choix(d, 0))
    for (const u of [U_M2, U_M3]) await bulletin(db, u, d, choix(d, 1))
    const r = await resultat(db, d.id)
    expect(r.verdict).toBe('selected')
    expect(r.tally.top_option_ids).toEqual([d.o[0]])
    expect(r.tally.allow_multiple).toBe(false)
    expect(r.tally.options.map((o) => [o.label, o.votes])).toEqual([
      ['T-shirt noir', 3],
      ['T-shirt blanc', 2],
    ])

    const e = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }, { label: 'C' }], { auto: false })
    await bulletin(db, U_M1, e, choix(e, 0))
    await bulletin(db, U_M2, e, choix(e, 1))
    await cloturer(db, U_CREATEUR, e.id)
    expect((await resultat(db, e.id)).verdict).toBe('tie')
    expect((await resultat(db, e.id)).tally.top_option_ids).toEqual([e.o[0], e.o[1]])

    const z = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    await cloturer(db, U_CREATEUR, z.id)
    expect((await resultat(db, z.id)).verdict).toBe('no_result')
  })

  it('Plusieurs réponses, exemple de Hugo : noir 4, blanc 3, gris 1 -> noir ; égalité en tête -> aucune', async () => {
    const d = await creer(db, 'choice', [{ label: 'noir' }, { label: 'blanc' }, { label: 'gris' }], { multiple: true })
    await bulletin(db, U_CREATEUR, d, choix(d, 0, 1))
    await bulletin(db, U_ADMIN, d, choix(d, 0, 1))
    await bulletin(db, U_M1, d, choix(d, 0, 1, 2))
    await bulletin(db, U_M2, d, choix(d, 0))
    await bulletin(db, U_M3, d, choix(d, 2)) // gris seul : noir 4, blanc 3, gris 2
    const r = await resultat(db, d.id)
    expect(r.verdict).toBe('selected')
    expect(r.tally.allow_multiple).toBe(true)
    expect(r.tally.options.map((o) => o.votes)).toEqual([4, 3, 2])
    expect(r.tally.top_option_ids).toEqual([d.o[0]])

    const e = await creer(db, 'choice', [{ label: 'noir' }, { label: 'blanc' }], { multiple: true, auto: false })
    await bulletin(db, U_M1, e, choix(e, 0, 1))
    await bulletin(db, U_M2, e, choix(e, 0, 1))
    await cloturer(db, U_CREATEUR, e.id)
    expect((await resultat(db, e.id)).verdict).toBe('tie')
  })

  it('Noter, exemple de Hugo : A 4,2 contre B 3,8 -> A', async () => {
    const d = await creer(db, 'rating', [{ label: 'Morceau A' }, { label: 'Morceau B' }])
    const a = [5, 4, 4, 3, 5]
    const b = [5, 5, 3, 2, 4]
    for (const [i, u] of ACTIFS.entries()) await bulletin(db, u, d, notes(d, a[i], b[i]))
    const r = await resultat(db, d.id)
    expect(r.verdict).toBe('selected')
    expect(r.tally.top_option_ids).toEqual([d.o[0]])
    expect(r.tally.options.map((o) => [o.ratings, o.sum, Number(o.average), o.fives])).toEqual([
      [5, 21, 4.2, 2],
      [5, 19, 3.8, 2],
    ])
  })

  it('Noter : moyenne égale départagée par le nombre de 5, puis égalité ; aucun vote = aucun résultat', async () => {
    const d = await creer(db, 'rating', [{ label: 'A' }, { label: 'B' }], { auto: false })
    // A : 5, 3 (moyenne 4, un 5) ; B : 4, 4 (moyenne 4, aucun 5) -> A
    await bulletin(db, U_M1, d, notes(d, 5, 4))
    await bulletin(db, U_M2, d, notes(d, 3, 4))
    await cloturer(db, U_CREATEUR, d.id)
    expect((await resultat(db, d.id)).verdict).toBe('selected')
    expect((await resultat(db, d.id)).tally.top_option_ids).toEqual([d.o[0]])

    const e = await creer(db, 'rating', [{ label: 'A' }, { label: 'B' }], { auto: false })
    await bulletin(db, U_M1, e, notes(e, 5, 3))
    await bulletin(db, U_M2, e, notes(e, 3, 5))
    await cloturer(db, U_CREATEUR, e.id)
    expect((await resultat(db, e.id)).verdict).toBe('tie')
    expect((await resultat(db, e.id)).tally.top_option_ids).toEqual([e.o[0], e.o[1]])

    const z = await creer(db, 'rating', [{ label: 'A' }], { auto: false })
    await cloturer(db, U_CREATEUR, z.id)
    expect((await resultat(db, z.id)).verdict).toBe('no_result')
  })

  it('règles rév. 2 : bulletins partiels comptés (votants, « sans réponse ») mais ne déclenchent pas la clôture « tous ont voté »', async () => {
    const d = await creer(db, 'availability', [{ date_at: SAM12 }, { date_at: DIM13 }])
    // Chacun n'a répondu qu'à sam. 12 (premier tap) : tous votants, aucun bulletin complet.
    for (const u of ACTIFS) await bulletin(db, u, d, { availability: { [d.o[0]]: 'yes' } })
    expect(await statut(db, d.id)).toBe('open')
    // La tâche planifiée ne clôt pas non plus.
    await db.query(`select public.decisions_close_due()`)
    expect(await statut(db, d.id)).toBe('open')
    // Quatre complètent : toujours ouverte ; le cinquième complète : close.
    for (const u of ACTIFS.slice(0, 4)) await bulletin(db, u, d, dispo(d, 'yes', 'no'))
    expect(await statut(db, d.id)).toBe('open')
    await bulletin(db, U_M3, d, dispo(d, 'yes', 'yes'))
    expect(await statut(db, d.id)).toBe('closed')
    expect((await resultat(db, d.id)).close_reason).toBe('auto_all_voted')

    // Clôture manuelle sur des bulletins partiels : votants = bulletins non vides, dates sans réponse en no_answer.
    const e = await creer(db, 'availability', [{ date_at: SAM12 }, { date_at: DIM13 }], { auto: false })
    await bulletin(db, U_M1, e, { availability: { [e.o[0]]: 'yes' } })
    await bulletin(db, U_M2, e, { availability: { [e.o[1]]: 'maybe' } })
    await bulletin(db, U_M3, e, { availability: { [e.o[0]]: 'no' } })
    await cloturer(db, U_CREATEUR, e.id)
    const r = await resultat(db, e.id)
    expect([r.voters_count, r.non_voters_count, r.tally.voters]).toEqual([3, 2, 3])
    expect(r.tally.options.map((o) => [o.yes, o.maybe, o.no, o.no_answer, o.available])).toEqual([
      [1, 0, 1, 1, 1],
      [0, 1, 0, 2, 1],
    ])
    expect(r.verdict).toBe('selected') // 1 dispo partout, départagé par 1 Oui contre 0
    expect(r.tally.top_option_ids).toEqual([e.o[0]])
  })

  it('règles rév. 2, Noter : une option non notée n’est pas un 0 (moyenne des notes reçues)', async () => {
    const d = await creer(db, 'rating', [{ label: 'A' }, { label: 'B' }], { auto: false })
    // A : 5, 5 (deux notes, moyenne 5) ; B : 4 x 5 (moyenne 4). Avec des 0, A aurait 2.
    for (const u of ACTIFS) await bulletin(db, u, d, { ratings: { [d.o[1]]: 4 } })
    await bulletin(db, U_M1, d, notes(d, 5, 4))
    await bulletin(db, U_M2, d, notes(d, 5, 4))
    await cloturer(db, U_CREATEUR, d.id)
    const r = await resultat(db, d.id)
    expect(r.verdict).toBe('selected')
    expect(r.tally.top_option_ids).toEqual([d.o[0]])
    expect(r.tally.options.map((o) => [o.ratings, Number(o.average)])).toEqual([
      [2, 5],
      [5, 4],
    ])
  })

  it('le bulletin d’un ancien membre (devenu inactif après son vote) compte, comme au lot 2', async () => {
    const d = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    await bulletin(db, U_M1, d, choix(d, 1))
    await db.exec(`update public.app_users set is_active = false where email = 'm1@bar168.test'`)
    try {
      await cloturer(db, U_CREATEUR, d.id)
      const r = await resultat(db, d.id)
      expect(r.voters_count).toBe(1)
      expect(r.tally.top_option_ids).toEqual([d.o[1]])
    } finally {
      await db.exec(`update public.app_users set is_active = true where email = 'm1@bar168.test'`)
    }
  })

  it('le calcul ne lit que la dernière version : une nouvelle version remet les bulletins à zéro', async () => {
    const d = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    await bulletin(db, U_M1, d, choix(d, 0))
    await as(db, U_CREATEUR, () =>
      db.query(`select public.add_decision_version($1, '{"title":"V2","options":[{"label":"C"},{"label":"D"}]}')`, [d.id]),
    )
    const d2 = await lire(db, d.id)
    expect(d2.v).not.toBe(d.v)
    await refus(bulletin(db, U_M2, d, choix(d, 0)), 'decision_version_outdated')
    // Une option de la version 1 n'existe pas dans la version 2.
    await refus(bulletin(db, U_M2, d2, { options: [d.o[0]] }), 'decision_choice_unknown_option')
    await bulletin(db, U_M2, d2, choix(d2, 1))
    await cloturer(db, U_CREATEUR, d.id)
    const r = await resultat(db, d.id)
    expect(r.voters_count).toBe(1)
    expect(r.tally.options.map((o) => o.label)).toEqual(['C', 'D'])
    expect(r.tally.top_option_ids).toEqual([d2.o[1]])
  })

  it('clôture à l’échéance (tâche planifiée) pour un nouveau système', async () => {
    const d = await creer(db, 'rating', [{ label: 'A' }, { label: 'B' }], { deadline: '2099-01-01T00:00:00Z' })
    await bulletin(db, U_M1, d, notes(d, 2, 4))
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [d.id])
    await refus(bulletin(db, U_M2, d, notes(d, 5, 5)), 'decision_deadline_passed')
    expect(await val<number>(db, `select public.decisions_close_due() as v`)).toBeGreaterThanOrEqual(1)
    const r = await resultat(db, d.id)
    expect(r.close_reason).toBe('auto_deadline')
    expect(r.tally.top_option_ids).toEqual([d.o[1]])
  })
})

// ---------------------------------------------------------------------------
// 2. Validation des bulletins
// ---------------------------------------------------------------------------
describe('BAR-168 : validation des bulletins par la base', () => {
  let db: PGlite
  let av: Creee
  let un: Creee
  let multi: Creee
  let note: Creee
  let pc: string
  beforeAll(async () => {
    db = await base()
    av = await creer(db, 'availability', [{ date_at: SAM12 }, { date_at: DIM13 }], { auto: false })
    un = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    multi = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false, multiple: true })
    note = await creer(db, 'rating', [{ label: 'A' }, { label: 'B' }], { auto: false })
    pc = (await as(db, U_CREATEUR, () =>
      val<string>(db, `select (public.create_decision(p_title => 'PC', p_subject => 'question', p_versions => '[{}]'::jsonb)).id as v`),
    ))!
  }, 120_000)
  afterAll(() => db.close())

  const INCONNUE = '00000000-0000-0000-0000-0000000000ff'

  it('Disponibilités : option inconnue, réponse invalide, forme invalide refusées ; bulletin partiel accepté ; bulletin vide = vote retiré', async () => {
    await refus(bulletin(db, U_M1, av, { availability: { [av.o[0]]: 'yes', [av.o[1]]: 'no', [INCONNUE]: 'yes' } }), 'decision_choice_unknown_option')
    await refus(bulletin(db, U_M1, av, dispo(av, 'yes', 'peut-être')), 'decision_choice_invalid_value')
    await refus(bulletin(db, U_M1, av, { availability: { [av.o[0]]: true, [av.o[1]]: 'no' } }), 'decision_choice_invalid_value')
    await refus(bulletin(db, U_M1, av, { availability: { [av.o[0]]: 'yes', [av.o[1]]: 'no' }, x: 1 }), 'decision_choice_invalid')
    await refus(bulletin(db, U_M1, av, { options: [av.o[0]] }), 'decision_choice_invalid')
    await refus(bulletin(db, U_M1, av, null), 'decision_choice_required')
    await refus(bulletin(db, U_M1, av, ['yes']), 'decision_choice_required')
    // Règles rév. 2 : bulletin partiel accepté (une seule date renseignée).
    await bulletin(db, U_M1, av, { availability: { [av.o[0]]: 'yes' } })
    expect(JSON.parse((await ligne(db, av.v, U_M1))!)).toEqual({ availability: { [av.o[0]]: 'yes' } })
    // Bulletin vide = vote retiré : la ligne disparaît, la RPC renvoie null.
    const vide = await bulletin(db, U_M1, av, { availability: {} })
    expect((vide.rows[0] as { cast_decision_ballot: unknown }).cast_decision_ballot).toBeNull()
    expect(await ligne(db, av.v, U_M1)).toBeNull()
    // Bulletin vide sans vote existant : sans effet, sans erreur.
    await bulletin(db, U_M1, av, { availability: {} })
    await bulletin(db, U_M1, av, dispo(av, 'yes', 'maybe'))
    // Changement de bulletin : remplacé d'un coup, une seule ligne.
    await bulletin(db, U_M1, av, dispo(av, 'no', 'no'))
    expect(await val<number>(db, `select count(*)::int as v from public.decision_votes where version_id = $1`, [av.v])).toBe(1)
  })

  it('Choix unique : plusieurs choix, doublon et option inconnue refusés ; aucun choix = vote retiré', async () => {
    await refus(bulletin(db, U_M1, un, choix(un, 0, 1)), 'decision_choice_single_only')
    await refus(bulletin(db, U_M1, un, { options: [INCONNUE] }), 'decision_choice_unknown_option')
    await refus(bulletin(db, U_M1, un, { options: [un.o[0], un.o[0]] }), 'decision_choice_invalid')
    await refus(bulletin(db, U_M1, un, { options: [1] }), 'decision_choice_invalid')
    await refus(bulletin(db, U_M1, un, { options: un.o[0] }), 'decision_choice_invalid')
    await bulletin(db, U_M1, un, choix(un, 0))
    await bulletin(db, U_M1, un, { options: [] })
    expect(await ligne(db, un.v, U_M1)).toBeNull()
    await bulletin(db, U_M1, un, choix(un, 1))
  })

  it('Plusieurs réponses : sans doublon ; décocher la dernière case = vote retiré', async () => {
    await refus(bulletin(db, U_M1, multi, { options: [multi.o[1], multi.o[1]] }), 'decision_choice_invalid')
    await bulletin(db, U_M1, multi, choix(multi, 0, 1))
    await bulletin(db, U_M1, multi, choix(multi, 1))
    await bulletin(db, U_M1, multi, { options: [] })
    expect(await ligne(db, multi.v, U_M1)).toBeNull()
    await bulletin(db, U_M1, multi, choix(multi, 0, 1))
  })

  it('Noter : note hors 1–5, non entière ou en texte refusée ; bulletin partiel accepté', async () => {
    for (const n of [0, 6, 4.5, -1]) await refus(bulletin(db, U_M1, note, notes(note, n, 3)), 'decision_rating_out_of_range')
    await refus(bulletin(db, U_M1, note, { ratings: { [note.o[0]]: '4', [note.o[1]]: 3 } }), 'decision_rating_out_of_range')
    await refus(bulletin(db, U_M1, note, { ratings: { [note.o[0]]: 4, [INCONNUE]: 4 } }), 'decision_choice_unknown_option')
    await bulletin(db, U_M1, note, { ratings: { [note.o[0]]: 4 } })
    await bulletin(db, U_M1, note, notes(note, 1, 5))
  })

  it('Pour / Contre et nouveaux systèmes ne se mélangent pas', async () => {
    // Bulletin sur une décision Pour / Contre.
    const vpc = await val<string>(db, `select id as v from public.decision_versions where decision_id = $1`, [pc])
    await refus(as(db, U_M1, () => db.query(`select public.cast_decision_ballot($1, $2, '{"options":[]}')`, [pc, vpc])), 'decision_choice_invalid')
    // Pour / Contre (vote) sur un nouveau système.
    await refus(
      as(db, U_M2, () => db.query(`select public.cast_decision_vote($1, 'approve', $2)`, [un.id, un.v])),
      'decision_choice_invalid',
    )
    await refus(
      as(db, U_M2, () => db.query(`select public.cast_decision_vote($1, 'approve', $2, $3::jsonb)`, [un.id, un.v, JSON.stringify(choix(un, 0))])),
      'decision_choice_invalid',
    )
    // Pour / Contre fonctionne toujours (écran du lot 2).
    await as(db, U_M2, () => db.query(`select public.cast_decision_vote($1, 'approve', $2)`, [pc, vpc]))
  })

  it('la validation s’applique aussi à une écriture directe dans decision_votes', async () => {
    await refus(
      as(db, U_M3, () =>
        db.query(`insert into public.decision_votes (decision_id, version_id, user_id, choice) values ($1, $2, $3, $4::jsonb)`, [
          note.id, note.v, U_M3, JSON.stringify(notes(note, 9, 9)),
        ]),
      ),
      'decision_rating_out_of_range',
    )
    await bulletin(db, U_M3, note, notes(note, 2, 2))
    await refus(
      as(db, U_M3, () =>
        db.query(`update public.decision_votes set choice = $2::jsonb where version_id = $1 and user_id = $3`, [
          note.v, JSON.stringify({ ratings: {} }), U_M3,
        ]),
      ),
      'decision_choice_required',
    )
    // Partiel : accepté aussi en écriture directe.
    await as(db, U_M3, () =>
      db.query(`update public.decision_votes set choice = $2::jsonb where version_id = $1 and user_id = $3`, [
        note.v, JSON.stringify({ ratings: { [note.o[0]]: 2 } }), U_M3,
      ]),
    )
  })

  it('decision_choice_error est appelable par l’écran pour valider avant l’envoi', async () => {
    const err = (c: unknown) =>
      as(db, U_M1, () =>
        val<string>(db, `select public.decision_choice_error($1, 'choice', false, $2::jsonb) as v`, [un.v, JSON.stringify(c)]),
      )
    expect(await err(choix(un, 0))).toBeNull()
    expect(await err(choix(un, 0, 1))).toBe('decision_choice_single_only')
  })
})

// ---------------------------------------------------------------------------
// 3. Droits imposés par la base
// ---------------------------------------------------------------------------
describe('BAR-168 : droits', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('ancien membre : bulletin refusé ; décision close : bulletin et retrait refusés', async () => {
    const d = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    await refus(bulletin(db, U_ANCIEN, d, choix(d, 0)), 'decision_vote_not_member')
    await bulletin(db, U_M1, d, choix(d, 0))
    await cloturer(db, U_CREATEUR, d.id)
    await refus(bulletin(db, U_M2, d, choix(d, 1)), 'decision_closed')
    await refus(as(db, U_M1, () => db.query(`select public.retract_decision_vote($1, $2)`, [d.id, d.v])), 'decision_closed')
  })

  it('un membre ne modifie ni ne supprime le bulletin d’un autre ; il ne vote pas à sa place', async () => {
    const d = await creer(db, 'availability', [{ date_at: SAM12 }], { auto: false })
    await bulletin(db, U_M1, d, dispo(d, 'yes'))
    await expect(
      as(db, U_M2, () =>
        db.query(`insert into public.decision_votes (decision_id, version_id, user_id, choice) values ($1, $2, $3, $4::jsonb)`, [
          d.id, d.v, U_M1, JSON.stringify(dispo(d, 'no')),
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
    const upd = await as(db, U_M2, () =>
      db.query(`update public.decision_votes set choice = $2::jsonb where version_id = $1 and user_id = $3`, [
        d.v, JSON.stringify(dispo(d, 'no')), U_M1,
      ]),
    )
    expect(upd.affectedRows).toBe(0)
    const del = await as(db, U_M2, () => db.query(`delete from public.decision_votes where version_id = $1 and user_id = $2`, [d.v, U_M1]))
    expect(del.affectedRows).toBe(0)
    expect(await val(db, `select choice->'availability'->>$2 as v from public.decision_votes where version_id = $1`, [d.v, d.o[0]])).toBe('yes')
  })

  it('options : ajout et retrait par le créateur ou un admin seulement, figées dès le premier vote, jamais modifiées', async () => {
    const d = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    await expect(
      as(db, U_M1, () =>
        db.query(`insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 3, 'C')`, [d.id, d.v]),
      ),
    ).rejects.toThrow(/row-level security/)
    await as(db, U_ADMIN, () =>
      db.query(`insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 3, 'C')`, [d.id, d.v]),
    )
    await expect(
      as(db, U_CREATEUR, () => db.query(`update public.decision_options set label = 'Z' where version_id = $1`, [d.v])),
    ).rejects.toThrow(/permission denied/)
    await bulletin(db, U_M1, d, { options: [d.o[0]] })
    await refus(
      as(db, U_CREATEUR, () =>
        db.query(`insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 4, 'D')`, [d.id, d.v]),
      ),
      'decision_version_locked',
    )
    await refus(
      as(db, U_ADMIN, () => db.query(`delete from public.decision_options where id = $1`, [d.o[1]])),
      'decision_version_locked',
    )
    // Options incohérentes avec le système : refusées.
    const av = await creer(db, 'availability', [{ date_at: SAM12 }], { auto: false })
    await refus(
      as(db, U_CREATEUR, () =>
        db.query(`insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 2, 'sans date')`, [av.id, av.v]),
      ),
      'decision_options_invalid',
    )
  })

  it('création : options obligatoires, 30 au plus, sans doublon ; Pour / Contre sans option ; plusieurs réponses réservé au choix', async () => {
    const creerBrut = (system: string, options: unknown, multiple = false) =>
      as(db, U_CREATEUR, () =>
        db.query(
          `select public.create_decision(p_title => 'X', p_subject => 'options', p_vote_system => $1::public.decision_vote_system,
                  p_allow_multiple => $3, p_versions => jsonb_build_array(jsonb_build_object('options', $2::jsonb)))`,
          [system, JSON.stringify(options), multiple],
        ),
      )
    await refus(creerBrut('choice', [{ label: 'seule' }]), 'decision_options_required')
    await refus(creerBrut('availability', []), 'decision_options_required')
    await refus(creerBrut('rating', Array.from({ length: 31 }, (_, i) => ({ label: `O${i}` }))), 'decision_options_too_many')
    await refus(creerBrut('choice', [{ label: 'Noir' }, { label: 'noir' }]), 'decision_options_duplicate')
    await refus(creerBrut('availability', [{ date_at: SAM12 }, { date_at: SAM12 }]), 'decision_options_duplicate')
    await refus(creerBrut('availability', [{ label: 'pas de date' }]), 'decision_options_invalid')
    await refus(creerBrut('approve_reject', [{ label: 'A' }]), 'decision_options_invalid')
    await refus(creerBrut('rating', [{ label: 'A' }], true), 'decision_allow_multiple_invalid')
    // Aucune trace des créations refusées (transaction annulée).
    expect(await val<number>(db, `select count(*)::int as v from public.decisions where title = 'X'`)).toBe(0)
  })

  it('« plusieurs réponses » verrouillé dès le premier vote, modifiable avant ; système fixé dès la création', async () => {
    const d = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    await as(db, U_CREATEUR, () => db.query(`update public.decisions set allow_multiple = true where id = $1`, [d.id]))
    await bulletin(db, U_M1, d, choix(d, 0, 1))
    await refus(
      as(db, U_CREATEUR, () => db.query(`update public.decisions set allow_multiple = false where id = $1`, [d.id])),
      'decision_settings_locked',
    )
    await refus(
      as(db, U_ADMIN, () => db.query(`update public.decisions set vote_system = 'rating' where id = $1`, [d.id])),
      'decision_vote_system_locked',
    )
  })

  it('revue Victor : changer de système avant tout vote est refusé (la décision resterait impossible à voter)', async () => {
    // choice -> availability : les options « Noir » / « Blanc » n'ont pas de date.
    const d = await creer(db, 'choice', [{ label: 'Noir' }, { label: 'Blanc' }], { auto: false })
    for (const s of ['availability', 'rating', 'approve_reject']) {
      await refus(
        as(db, U_CREATEUR, () => db.query(`update public.decisions set vote_system = $2::public.decision_vote_system where id = $1`, [d.id, s])),
        'decision_vote_system_locked',
      )
    }
    // approve_reject -> choice : décision sans option.
    const pc = await as(db, U_CREATEUR, () =>
      val<string>(db, `select (public.create_decision(p_title => 'PC', p_subject => 'question', p_versions => '[{}]'::jsonb)).id as v`),
    )
    await refus(
      as(db, U_ADMIN, () => db.query(`update public.decisions set vote_system = 'choice' where id = $1`, [pc])),
      'decision_vote_system_locked',
    )
    // Les autres réglages restent modifiables avant le premier vote, et la décision reste votable.
    await as(db, U_CREATEUR, () => db.query(`update public.decisions set allow_multiple = true where id = $1`, [d.id]))
    await bulletin(db, U_M1, d, choix(d, 0, 1))
    // Le propriétaire (migration, reprise) garde la main.
    expect(await val<string>(db, `select vote_system::text as v from public.decisions where id = $1`, [d.id])).toBe('choice')
  })

  it('revue Victor : un retrait d’option ne descend pas sous le minimum du système', async () => {
    const c = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }, { label: 'C' }], { auto: false })
    await as(db, U_CREATEUR, () => db.query(`delete from public.decision_options where id = $1`, [c.o[2]]))
    await refus(
      as(db, U_CREATEUR, () => db.query(`delete from public.decision_options where id = $1`, [c.o[1]])),
      'decision_options_required',
    )
    // Plusieurs lignes d'un coup : la garde voit les retraits précédents de la même commande.
    const c2 = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }, { label: 'C' }], { auto: false })
    await refus(
      as(db, U_ADMIN, () => db.query(`delete from public.decision_options where version_id = $1`, [c2.v])),
      'decision_options_required',
    )
    expect(await val<number>(db, `select count(*)::int as v from public.decision_options where version_id = $1`, [c2.v])).toBe(3)
    for (const [s, opts] of [
      ['availability', [{ date_at: SAM12 }]],
      ['rating', [{ label: 'A' }]],
    ] as const) {
      const d = await creer(db, s, [...opts], { auto: false })
      await refus(
        as(db, U_CREATEUR, () => db.query(`delete from public.decision_options where id = $1`, [d.o[0]])),
        'decision_options_required',
      )
    }
  })

  it('options d’une ancienne version : ni ajout ni retrait (historique figé)', async () => {
    const d = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }, { label: 'C' }], { auto: false })
    await as(db, U_CREATEUR, () =>
      db.query(`select public.add_decision_version($1, '{"title":"V2","options":[{"label":"X"},{"label":"Y"}]}'::jsonb)`, [d.id]),
    )
    await refus(
      as(db, U_CREATEUR, () =>
        db.query(`insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 4, 'D')`, [d.id, d.v]),
      ),
      'decision_version_outdated',
    )
    await refus(
      as(db, U_CREATEUR, () => db.query(`delete from public.decision_options where id = $1`, [d.o[2]])),
      'decision_version_outdated',
    )
  })

  it('une date mal formée est refusée avec un code lisible', async () => {
    await refus(
      as(db, U_CREATEUR, () =>
        db.query(
          `select public.create_decision(p_title => 'X', p_subject => 'date', p_vote_system => 'availability',
                  p_versions => '[{"options":[{"date_at":"samedi soir"}]}]'::jsonb)`,
        ),
      ),
      'decision_options_invalid',
    )
    await refus(
      as(db, U_CREATEUR, () =>
        db.query(
          `select public.create_decision(p_title => 'X', p_subject => 'date', p_vote_system => 'availability',
                  p_versions => '[{"options":[{"date_at":"2026-13-45T25:00:00Z"}]}]'::jsonb)`,
        ),
      ),
      'decision_options_invalid',
    )
  })

  it('le calcul et les résultats ne sont pas accessibles en écriture ni appelables par l’API', async () => {
    const d = await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    await expect(
      as(db, U_ADMIN, () => db.query(`select * from public.decision_compute_result($1, 'choice', false)`, [d.v])),
    ).rejects.toThrow(/permission denied/)
    await expect(
      as(db, U_ADMIN, () => db.query(`select public.decision_freeze_result($1, 'manual')`, [d.id])),
    ).rejects.toThrow(/permission denied/)
    await expect(
      as(db, U_ADMIN, () =>
        db.query(
          `insert into public.decision_results (decision_id, vote_system, verdict, tally, voters_count, active_members_count,
             non_voters_count, closed_at, close_reason) values ($1, 'choice', 'selected', '{}', 0, 0, 0, now(), 'manual')`,
          [d.id],
        ),
      ),
    ).rejects.toThrow(/permission denied/)
  })

  it('un non-membre ne lit pas les options', async () => {
    await creer(db, 'choice', [{ label: 'A' }, { label: 'B' }], { auto: false })
    expect(await as(db, U_ANCIEN, () => val<number>(db, `select count(*)::int as v from public.decision_options`))).toBe(0)
    expect(await as(db, U_M1, () => val<number>(db, `select count(*)::int as v from public.decision_options`))).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// 4. Reprise des décisions « date » (20261211180200)
// ---------------------------------------------------------------------------
const D = (n: number) => `00000000-0000-0000-0000-0000001680${String(n).padStart(2, '0')}`
const V = (n: number) => `00000000-0000-0000-0000-0000001681${String(n).padStart(2, '0')}`

// Jeu synthétique, posé avec les règles du lot 2 (un vote par membre et par
// version ; chaque version d'une décision « date » porte une date) :
//  D1 date ouverte : v1 sam.12 (M1 Pour, M2 Abst.), v2 dim.13 (M1 Contre, M3 Pour),
//     v3 sam.12 encore (doublon ; M2 Contre)                -> 2 options sur v3
//  D2 date ouverte, ven.18 : M1 Pour, ancien membre Contre   -> convertie (2/5)
//  D3 date close (résultat figé du lot 2)                    -> inchangée
//  D4 date ouverte, échéance passée (1 Pour, 1 Contre)       -> close selon Pour / Contre
//  D5 date ouverte, aucune date                              -> laissée en Pour / Contre
//  D6 question ouverte (Pour / Contre)                       -> inchangée
//  D7 date ouverte, ven.18, les 5 membres actifs ont voté    -> convertie puis close
const SEED_REPRISE = `
  insert into public.decisions (id, title, template_type, subject, status, created_by, deadline, created_at, auto_close_when_all_voted) values
    ('${D(1)}','D1','date','date','open','${U_CREATEUR}', now() + interval '7 days', now() - interval '7 hours', true),
    ('${D(2)}','D2','date','date','open','${U_CREATEUR}', null, now() - interval '6 hours', true),
    ('${D(3)}','D3','date','date','open','${U_CREATEUR}', null, now() - interval '5 hours', true),
    ('${D(4)}','D4','date','date','open','${U_CREATEUR}', now() + interval '7 days', now() - interval '4 hours', true),
    ('${D(5)}','D5','date','date','open','${U_CREATEUR}', null, now() - interval '3 hours', true),
    ('${D(6)}','D6','binary','question','open','${U_CREATEUR}', null, now() - interval '2 hours', true),
    ('${D(7)}','D7','date','date','open','${U_CREATEUR}', null, now() - interval '1 hours', false);
  insert into public.decision_versions (id, decision_id, title, date_option, created_by) values
    ('${V(11)}','${D(1)}','v1','${SAM12}','${U_CREATEUR}'),
    ('${V(21)}','${D(2)}','v1','${VEN18}','${U_CREATEUR}'),
    ('${V(31)}','${D(3)}','v1','${SAM12}','${U_CREATEUR}'),
    ('${V(41)}','${D(4)}','v1','${SAM12}','${U_CREATEUR}'),
    ('${V(51)}','${D(5)}','v1',null,'${U_CREATEUR}'),
    ('${V(61)}','${D(6)}','v1',null,'${U_CREATEUR}'),
    ('${V(71)}','${D(7)}','v1','${VEN18}','${U_CREATEUR}');
  insert into public.decision_votes (decision_id, version_id, user_id, vote) values
    ('${D(1)}','${V(11)}','${U_M1}','approve'),
    ('${D(1)}','${V(11)}','${U_M2}','abstain');
  insert into public.decision_versions (id, decision_id, title, date_option, created_by) values
    ('${V(12)}','${D(1)}','v2','${DIM13}','${U_CREATEUR}');
  insert into public.decision_votes (decision_id, version_id, user_id, vote) values
    ('${D(1)}','${V(12)}','${U_M1}','reject'),
    ('${D(1)}','${V(12)}','${U_M3}','approve');
  insert into public.decision_versions (id, decision_id, title, date_option, created_by) values
    ('${V(13)}','${D(1)}','v3','${SAM12}','${U_CREATEUR}');
  insert into public.decision_votes (decision_id, version_id, user_id, vote) values
    ('${D(1)}','${V(13)}','${U_M2}','reject'),
    ('${D(2)}','${V(21)}','${U_M1}','approve'),
    ('${D(2)}','${V(21)}','${U_ANCIEN}','reject'),
    ('${D(3)}','${V(31)}','${U_M1}','approve'),
    ('${D(4)}','${V(41)}','${U_M1}','approve'),
    ('${D(4)}','${V(41)}','${U_M2}','reject'),
    ('${D(5)}','${V(51)}','${U_M1}','approve'),
    ('${D(6)}','${V(61)}','${U_M1}','approve'),
    ('${D(7)}','${V(71)}','${U_CREATEUR}','approve'),
    ('${D(7)}','${V(71)}','${U_ADMIN}','approve'),
    ('${D(7)}','${V(71)}','${U_M1}','reject'),
    ('${D(7)}','${V(71)}','${U_M2}','abstain'),
    ('${D(7)}','${V(71)}','${U_M3}','approve');
  update public.decisions set auto_close_when_all_voted = true where id = '${D(7)}';
  select public.decision_freeze_result('${D(3)}', 'manual', '${U_CREATEUR}');
  update public.decisions set deadline = now() - interval '1 hour' where id = '${D(4)}';
`

describe('BAR-168 : reprise des décisions « date »', () => {
  let db: PGlite
  let empreinteAvantSansResultats: string
  // Votes d'origine (hors lignes ajoutées par la reprise) et versions.
  const EMPREINTE_SANS_RESULTATS = (apresReprise: boolean) => `select md5(string_agg(x, '|' order by x)) as v from (
      select 'vote:' || vo.id || ':' || coalesce(vo.vote::text, '-') || ':' || vo.version_id || ':' || vo.user_id as x
        from public.decision_votes vo
       ${apresReprise ? 'where not exists (select 1 from public.decision_reprise_dates_lot3 r where vo.id = any (r.ballots_inserted))' : ''}
      union all select 'version:' || id || ':' || coalesce(date_option::text, '-') from public.decision_versions
    ) t`
  const EMPREINTE = `select md5(string_agg(x, '|' order by x)) as v from (
      select 'vote:' || id || ':' || coalesce(vote::text, '-') || ':' || version_id || ':' || coalesce(choice::text, '-') as x
        from public.decision_votes
      union all select 'version:' || id || ':' || coalesce(date_option::text, '-') from public.decision_versions
      union all select 'res:' || decision_id || ':' || verdict || ':' || tally::text from public.decision_results
    ) t`

  beforeAll(async () => {
    db = await base({ seed: SEED_REPRISE, reprise: false })
    empreinteAvantSansResultats = (await val<string>(db, EMPREINTE_SANS_RESULTATS(false)))!
    await db.exec(read(`supabase/migrations/${REPRISE}`))
  }, 120_000)
  afterAll(() => db.close())

  const systeme = (d: string) => val<string>(db, `select vote_system::text as v from public.decisions where id = $1`, [d])
  const options = async (d: string) =>
    (
      await db.query<{ id: string; date_at: string; version_id: string }>(
        `select id, date_at::text, version_id from public.decision_options where decision_id = $1 order by position`,
        [d],
      )
    ).rows
  const choixDe = async (version: string, user: string) =>
    (
      await db.query<{ vote: string | null; choice: { availability: Record<string, string> } | null }>(
        `select vote::text, choice from public.decision_votes where version_id = $1 and user_id = $2`,
        [version, user],
      )
    ).rows[0]

  it('D1 : les dates de toutes les versions deviennent des options de la dernière ; chaque vote devient une réponse à sa date', async () => {
    expect(await systeme(D(1))).toBe('availability')
    const o = await options(D(1))
    expect(o).toHaveLength(2) // sam. 12 (v1 et v3) et dim. 13 (v2), sans doublon
    expect(o.every((x) => x.version_id === V(13))).toBe(true)
    const [sam, dim] = o.map((x) => x.id)
    // M1 : Pour sam. (v1) -> Oui, Contre dim. (v2) -> Non ; pas de ligne sur v3 : ajoutée.
    expect(await choixDe(V(13), U_M1)).toEqual({ vote: null, choice: { availability: { [sam]: 'yes', [dim]: 'no' } } })
    // M2 : sam. votée en v1 (Abst.) puis en v3 (Contre) : la plus récente l'emporte ; vote d'origine gardé.
    expect(await choixDe(V(13), U_M2)).toEqual({ vote: 'reject', choice: { availability: { [sam]: 'no' } } })
    // M3 : Pour dim. (v2) -> Oui ; bulletin incomplet (sam. sans réponse).
    expect(await choixDe(V(13), U_M3)).toEqual({ vote: null, choice: { availability: { [dim]: 'yes' } } })
    // Historique : les votes des anciennes versions n'ont pas bougé.
    expect(await choixDe(V(11), U_M2)).toEqual({ vote: 'abstain', choice: null })
    expect(await choixDe(V(12), U_M1)).toEqual({ vote: 'reject', choice: null })
  })

  it('S\'abstenir devient Si besoin', async () => {
    // D7 : M2 s'était abstenu.
    const [ven] = (await options(D(7))).map((x) => x.id)
    expect((await choixDe(V(71), U_M2))?.choice).toEqual({ availability: { [ven]: 'maybe' } })
  })

  it('D2 : vote d’un ancien membre repris ; D3 close et D6 Pour / Contre inchangées ; D5 sans date laissée en Pour / Contre', async () => {
    expect(await systeme(D(2))).toBe('availability')
    const [ven] = (await options(D(2))).map((x) => x.id)
    expect((await choixDe(V(21), U_ANCIEN))?.choice).toEqual({ availability: { [ven]: 'no' } })
    expect(await systeme(D(3))).toBe('approve_reject')
    expect(await statut(db, D(3))).toBe('closed')
    expect((await resultat(db, D(3))).vote_system).toBe('approve_reject')
    expect(await options(D(3))).toHaveLength(0)
    expect(await systeme(D(6))).toBe('approve_reject')
    expect(await systeme(D(5))).toBe('approve_reject')
    expect(await val(db, `select action as v from public.decision_reprise_dates_lot3 where decision_id = $1`, [D(5)])).toBe('skipped_no_date')
  })

  it('D4 (échéance passée) est close selon la règle Pour / Contre sous laquelle on a voté', async () => {
    expect(await statut(db, D(4))).toBe('closed')
    const r = await resultat(db, D(4))
    expect(r.vote_system).toBe('approve_reject')
    expect(r.verdict).toBe('rejected') // 1 pour, 1 contre : égalité = rejet
    expect(r.close_reason).toBe('auto_deadline')
    expect(await systeme(D(4))).toBe('approve_reject')
  })

  it('D7 (tous les membres actifs ont voté) est convertie puis close avec le calcul Disponibilités', async () => {
    expect(await statut(db, D(7))).toBe('closed')
    const r = await resultat(db, D(7))
    expect(r.vote_system).toBe('availability')
    expect(r.close_reason).toBe('auto_all_voted')
    expect(r.verdict).toBe('selected')
    expect(r.tally.options[0]).toMatchObject({ yes: 3, maybe: 1, no: 1, no_answer: 0, available: 4 })
  })

  it('rien n’est perdu : votes, versions et résultats d’avant sont tous là, inchangés (hors choice ajouté)', async () => {
    const avant = await val<number>(
      db,
      `select count(*)::int as v from public.decision_votes vo
        where not exists (select 1 from public.decision_reprise_dates_lot3 r where vo.id = any (r.ballots_inserted))`,
    )
    expect(avant).toBe(17) // les 17 votes du jeu
    expect(await val<string>(db, EMPREINTE_SANS_RESULTATS(true))).toBe(empreinteAvantSansResultats)
    // Seuls D4 (close à la reprise) et D7 (close après conversion) ajoutent un résultat.
    expect(await val<number>(db, `select count(*)::int as v from public.decision_results`)).toBe(3)
  })

  it('un membre complète son bulletin repris, puis la décision se vote normalement', async () => {
    const d = await lire(db, D(1))
    await bulletin(db, U_M2, d, { availability: { [d.o[0]]: 'maybe' } })
    await bulletin(db, U_M2, d, dispo(d, 'maybe', 'yes'))
    expect(await choixDe(V(13), U_M2)).toMatchObject({ vote: null })
    // Pour / Contre refusé désormais sur une décision reprise.
    await refus(
      as(db, U_M3, () => db.query(`select public.cast_decision_vote($1, 'approve', $2)`, [D(1), V(13)])),
      'decision_choice_invalid',
    )
  })

  it('revue Victor : un bulletin repris partiel ne clôt pas la décision (reprise, trigger, tâche planifiée)', async () => {
    // 4 membres votent sam. 12 sur v1, le créateur publie v2 (dim. 13), M3 vote v2.
    const jeu = `
      insert into public.decisions (id, title, template_type, subject, status, created_by, auto_close_when_all_voted) values
        ('${D(90)}','DV','date','date','open','${U_CREATEUR}', true);
      insert into public.decision_versions (id, decision_id, title, date_option, created_by) values
        ('${V(91)}','${D(90)}','v1','${SAM12}','${U_CREATEUR}');
      insert into public.decision_votes (decision_id, version_id, user_id, vote) values
        ('${D(90)}','${V(91)}','${U_CREATEUR}','approve'), ('${D(90)}','${V(91)}','${U_ADMIN}','approve'),
        ('${D(90)}','${V(91)}','${U_M1}','approve'), ('${D(90)}','${V(91)}','${U_M2}','approve');
      insert into public.decision_versions (id, decision_id, title, date_option, created_by) values
        ('${V(92)}','${D(90)}','v2','${DIM13}','${U_CREATEUR}');
      insert into public.decision_votes (decision_id, version_id, user_id, vote) values
        ('${D(90)}','${V(92)}','${U_M3}','approve');`
    const t = await base({ seed: jeu, reprise: false })
    try {
      await t.exec(read(`supabase/migrations/${REPRISE}`))
      expect(await val<string>(t, `select vote_system::text as v from public.decisions where id = '${D(90)}'`)).toBe('availability')
      expect(await statut(t, D(90))).toBe('open')
      // Les 5 membres ont un bulletin repris, chacun sur une seule des deux dates.
      expect(await val<number>(t, `select count(*)::int as v from public.decision_votes where version_id = '${V(92)}'`)).toBe(5)
      await t.query(`select public.decisions_close_due()`)
      expect(await statut(t, D(90))).toBe('open')
      // Un membre complète : toujours ouverte (le trigger ne compte que les bulletins complets).
      const d = await lire(t, D(90))
      const [sam, dim] = d.o
      await bulletin(t, U_M1, d, { availability: { [sam]: 'yes', [dim]: 'no' } })
      expect(await statut(t, D(90))).toBe('open')
      for (const u of [U_CREATEUR, U_ADMIN, U_M2]) await bulletin(t, u, d, { availability: { [sam]: 'yes', [dim]: 'yes' } })
      expect(await statut(t, D(90))).toBe('open')
      await bulletin(t, U_M3, d, { availability: { [sam]: 'no', [dim]: 'yes' } })
      expect(await statut(t, D(90))).toBe('closed')
      const r = await resultat(t, D(90))
      expect(r.close_reason).toBe('auto_all_voted')
      expect(r.tally.options.map((o) => [o.yes, o.no, o.no_answer])).toEqual([
        [4, 1, 0],
        [4, 1, 0],
      ])
      expect(r.verdict).toBe('tie') // 4 dispo et 4 Oui partout : à départager
    } finally {
      await t.close()
    }
  }, 120_000)

  // Un script refusé laisse la session dans une transaction avortée : on l'annule.
  const refuse = async (base_: PGlite, sql: string, re: RegExp) => {
    await expect(base_.exec(sql)).rejects.toThrow(re)
    await base_.exec('rollback')
  }

  it('retour arrière : refusé si une décision convertie a été close depuis', async () => {
    await refuse(db, RB_REPRISE, /close\(s\) depuis la reprise/)
  })

  it('le retour arrière des systèmes refuse de s’appliquer tant qu’une décision utilise un système du lot 3', async () => {
    await refuse(db, RB_SYSTEMES, /système du lot 3/)
    await refuse(db, RB_TYPES, /valeurs du lot 3/)
  })

  it('retour arrière : refusé après un nouveau bulletin, sinon rétablit Pour / Contre à l’identique ; tout se rejoue', async () => {
    // Variante sans clôture : D7 sans clôture auto, D4 pas encore échue.
    const jeu = SEED_REPRISE.replace(/update public\.decisions set auto_close_when_all_voted = true where id = '[^']+';/, '').replace(
      /update public\.decisions set deadline = now\(\) - interval '1 hour' where id = '[^']+';/,
      '',
    )
    const t2 = await base({ seed: jeu, reprise: false })
    try {
      const avant = await val<string>(t2, EMPREINTE)
      await t2.exec(read(`supabase/migrations/${REPRISE}`))
      expect(await val<string>(t2, `select vote_system::text as v from public.decisions where id = '${D(1)}'`)).toBe('availability')

      // Un bulletin posé après la reprise serait perdu : refus.
      const d2 = await lire(t2, D(2))
      await bulletin(t2, U_M3, d2, dispo(d2, 'yes'))
      await refuse(t2, RB_REPRISE, /posé\(s\) après la reprise/)
      await as(t2, U_M3, () => t2.query(`select public.retract_decision_vote($1, $2)`, [d2.id, d2.v]))

      await t2.exec(RB_REPRISE)
      expect(await val<string>(t2, EMPREINTE)).toBe(avant)
      expect(await val<number>(t2, `select count(*)::int as v from public.decision_options`)).toBe(0)
      expect(await val<number>(t2, `select count(*)::int as v from public.decisions where vote_system <> 'approve_reject'`)).toBe(0)
      // Pour / Contre refonctionne sur la décision rétablie.
      await as(t2, U_M3, () => t2.query(`select public.cast_decision_vote($1, 'approve', $2)`, [D(2), V(21)]))
      await as(t2, U_M3, () => t2.query(`select public.retract_decision_vote($1, $2)`, [D(2), V(21)]))

      // Les retours arrière du lot 3 s'enchaînent, puis tout se rejoue.
      await t2.exec(RB_SYSTEMES)
      await t2.exec(RB_TYPES)
      expect(await val(t2, `select to_regclass('public.decision_options')::text as v`)).toBeNull()
      expect(await val(t2, `select is_nullable as v from information_schema.columns where table_name = 'decision_votes' and column_name = 'vote'`)).toBe('NO')
      await t2.exec(read('supabase/migrations/20261211180000_decisions_lot3_types.sql'))
      await t2.exec(read('supabase/migrations/20261211180100_decisions_lot3_systemes.sql'))
      await t2.exec(read(`supabase/migrations/${REPRISE}`))
      expect(await val<string>(t2, `select vote_system::text as v from public.decisions where id = '${D(1)}'`)).toBe('availability')
    } finally {
      await t2.close()
    }
  }, 120_000)
})

// ---------------------------------------------------------------------------
// 5. Le fichier pgTAP, exécuté sur PGlite avec le mini-pgTAP de BAR-6
// ---------------------------------------------------------------------------
const MINI_PGTAP = /-- Mini pgTAP[\s\S]*?grant execute on all functions in schema extensions to anon, authenticated;/.exec(
  read('supabase/tests/harness/bar6_prod_baseline.sql'),
)![0]
const PGTAP = read('supabase/tests/database/bar168_lot3_systemes.test.sql').replace(
  /^create extension if not exists pgtap.*$/m,
  '',
)

describe('BAR-168 : suite pgTAP sur PGlite', () => {
  it('toutes les assertions du plan passent', async () => {
    const db = await base()
    try {
      await db.exec(MINI_PGTAP)
      const res = await db.exec(PGTAP)
      const lignes = res
        .flatMap((r) => r.rows.flatMap((row) => Object.values(row)))
        .filter((v): v is string => typeof v === 'string' && /^(1\.\.|ok|not ok|FIN)/.test(v))
      const plan = Number(lignes.find((l) => l.startsWith('1..'))?.slice(3))
      expect(lignes.filter((l) => l.startsWith('not ok'))).toEqual([])
      expect(plan).toBe(43)
      expect(lignes.filter((l) => l.startsWith('ok')).length).toBe(plan)
    } finally {
      await db.close()
    }
  }, 120_000)
})

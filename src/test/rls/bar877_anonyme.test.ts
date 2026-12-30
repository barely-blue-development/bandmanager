// @vitest-environment node
// Tests BAR-877 : Décisions lot 6 côté base, mode ANONYME (migration
// 20261225020200). Mentions, Classer, Élimination par compteurs additifs :
// vecteurs du cadrage et tirages rejoués en anonyme (= nominatif, aux 1res places
// près, L6-10), clés exactes de tally (L6-5), compteurs (L6-1, L6-2, R1, K2, K3,
// C7), validation (L6-3, K1, encodages du plan §5.6-1), attaques (L6-7),
// cohérence à la clôture (L6-4), systèmes autorisés (L6-6), retour arrière.
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées dans
// l'ordre de la CLI ; appels sous le rôle authenticated, comme l'app.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MENTIONS, type Mention } from '../decisions-lot6/oracle'
import vecteurs from '../decisions-lot6/vecteurs.json'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const LOT6_ANONYME = '20261225020200_decisions_lot6_anonyme.sql'
const AVANT_ANONYME = MIGRATIONS.filter((f) => f < LOT6_ANONYME)
const RB_ANONYME = read('supabase/rollback/20261225020200_decisions_lot6_anonyme_rollback.sql')
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui du lot 6.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
// BAR-921 (20261230220000) : postérieure au multi-groupe, elle s'annule avant lui
// (ordre inverse des migrations).
const ROLLBACK_BAR921 = read('supabase/rollback/20261230220000_fiche_inactive_sans_telephone_rollback.sql')
// BAR-1316 (20261230235000) : contrainte sur app_users.email et supprimer_groupe
// exacte ; dernière migration, elle s'annule en premier (ordre inverse des migrations).
const ROLLBACK_BAR1316 = read('supabase/rollback/20261230235000_app_users_adresse_normalisee_rollback.sql')
const MULTI_GROUPE = MIGRATIONS.filter((f) => f >= '20261230120000')

const uid = (n: number) => `00000000-0000-0000-0000-000000878${String(n).padStart(3, '0')}`
const MEMBRES_ACTIFS = [1, 2, 3, 4, 5, 6].map(uid)
const U_AUTEUR = MEMBRES_ACTIFS[0]
const U_ADMIN = MEMBRES_ACTIFS[5]
const U_ANCIEN = uid(9)
const email = (u: string) => `m${Number(u.slice(-3))}@bar877a.test`

const MEMBRES = `
  update public.app_users set is_active = false;
  insert into public.app_users (email, name, role, is_active) values
    ${MEMBRES_ACTIFS.map((u, i) => `('${email(u)}','M${i + 1}','${u === U_ADMIN ? 'admin' : 'member'}',true)`).join(',\n    ')},
    ('${email(U_ANCIEN)}','Ancien','member',false);
  insert into auth.users (id, email, email_confirmed_at) values
    ${[...MEMBRES_ACTIFS, U_ANCIEN].map((u) => `('${u}','${email(u)}',now())`).join(',\n    ')};
  insert into public.app_user_identities (auth_uid, email) values
    ${[...MEMBRES_ACTIFS, U_ANCIEN].map((u) => `('${u}','${email(u)}')`).join(',\n    ')}
  on conflict (auth_uid) do nothing;`

async function as<T>(db: PGlite, who: string | null, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify(who ? { sub: who, role: 'authenticated' } : { role: 'anon' }),
  ])
  await db.exec(who ? 'set role authenticated' : 'set role anon')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

const val = async <T>(db: PGlite, sql: string, params: unknown[] = []) =>
  ((await db.query<{ v: T }>(sql, params)).rows[0]?.v ?? null) as T | null

async function refus(p: Promise<unknown>, code: string | RegExp) {
  await expect(p).rejects.toThrow(typeof code === 'string' ? new RegExp(`^${code}$`) : code)
}

async function base(migrations = MIGRATIONS) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of migrations) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(UN_GROUPE)
  await db.exec(MEMBRES)
  return db
}

const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

type Systeme = 'majority_judgment' | 'ranking' | 'elimination'
const SYSTEMES: Systeme[] = ['majority_judgment', 'ranking', 'elimination']
const LIGNES: Record<Systeme, number> = { majority_judgment: 60, ranking: 100, elimination: 90 }
type Mode = 'nominative' | 'anonymous'
interface Decision {
  id: string
  version: string
  ids: Record<string, string>
  labels: string[]
}

async function versionCourante(db: PGlite, id: string) {
  const version = (await val<string>(db, `select public.decision_latest_version_id($1) as v`, [id]))!
  const { rows } = await db.query<{ id: string; label: string }>(
    `select id, label from public.decision_options where version_id = $1 order by position`,
    [version]
  )
  return { version, ids: Object.fromEntries(rows.map((r) => [r.label, r.id])), labels: rows.map((r) => r.label) }
}

async function creer(
  db: PGlite,
  systeme: Systeme | 'choice',
  labels: string[],
  opts: { privacy?: Mode; deadline?: string | null; autoClose?: boolean } = {}
): Promise<Decision> {
  const id = await as(db, U_AUTEUR, async () =>
    val<string>(
      db,
      `select (public.create_decision(
         p_title => 'Décision', p_subject => 'options', p_vote_system => $1::public.decision_vote_system,
         p_privacy => $2::public.decision_privacy, p_versions => $3::jsonb,
         p_auto_close_when_all_voted => $4, p_deadline => $5::timestamptz)).id as v`,
      [
        systeme,
        opts.privacy ?? 'anonymous',
        JSON.stringify([{ title: 'Version 1', options: labels.map((label) => ({ label })) }]),
        opts.autoClose ?? false,
        opts.deadline === undefined ? enJours(7) : opts.deadline,
      ]
    )
  )
  return { id: id!, ...(await versionCourante(db, id!)) }
}

/** Bulletin anonyme, objet sérialisé ou texte JSON brut (encodages). */
const voterAnon = (db: PGlite, who: string, d: Decision, ballot: unknown, version = d.version) =>
  as(db, who, () =>
    db.query(`select public.cast_anonymous_ballot($1, $2, $3::jsonb)`, [
      d.id,
      version,
      typeof ballot === 'string' ? ballot : ballot === undefined ? null : JSON.stringify(ballot),
    ])
  )

const voterNomi = (db: PGlite, who: string, d: Decision, choice: unknown) =>
  as(db, who, () => db.query(`select public.cast_decision_ballot($1, $2, $3::jsonb)`, [d.id, d.version, JSON.stringify(choice)]))

const voter = (db: PGlite, mode: Mode, who: string, d: Decision, ballot: unknown) =>
  mode === 'anonymous' ? voterAnon(db, who, d, ballot) : voterNomi(db, who, d, ballot)

const fermer = (db: PGlite, who: string, d: Decision) =>
  as(db, who, () => db.query(`select (public.close_decision($1)).verdict`, [d.id]))

interface Resultat {
  verdict: string
  tally: Record<string, unknown>
  voters_count: number
  privacy: string
  xmin: string
}
const resultat = async (db: PGlite, d: Decision) =>
  (
    await db.query<Resultat>(`select r.*, r.xmin::text as xmin from public.decision_results r where decision_id = $1`, [
      d.id,
    ])
  ).rows[0] ?? null

interface Compteur {
  slot: number
  answer: string
  n: number
  xmin: string
}
/** Compteurs privés (lecture propriétaire, hors API). */
const compteurs = async (db: PGlite, d: Decision) =>
  (
    await db.query<Compteur>(
      `select slot, answer, n, xmin::text as xmin from private.decision_anonymous_tallies
        where decision_id = $1 order by slot, answer`,
      [d.id]
    )
  ).rows
const sansXmin = (cs: Compteur[]) => cs.map(({ slot, answer, n }) => ({ slot, answer, n }))
const nonNuls = async (db: PGlite, d: Decision) =>
  Object.fromEntries((await compteurs(db, d)).filter((c) => c.n > 0).map((c) => [`${c.slot}:${c.answer}`, c.n]))

const participations = async (db: PGlite, d: Decision) =>
  (
    await db.query<{ voter_email: string }>(
      `select voter_email from public.decision_participations where decision_id = $1 order by voter_email`,
      [d.id]
    )
  ).rows.map((r) => r.voter_email)

const mention = (label: string): Mention => {
  const i = MENTIONS.indexOf(label as (typeof MENTIONS)[number])
  if (i < 0) throw new Error(`mention inconnue : ${label}`)
  return i as Mention
}

/** Remplace dans le résultat chaque identifiant d'option par son libellé. */
function parLibelle(x: unknown, d: Decision): unknown {
  const lab = new Map(Object.entries(d.ids).map(([l, id]) => [id, l]))
  const walk = (v: unknown): unknown =>
    typeof v === 'string'
      ? (lab.get(v) ?? v)
      : Array.isArray(v)
        ? v.map(walk)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, w]) => [k, walk(w)]))
          : v
  return walk(x)
}

interface OptionTally {
  option_id: string
  rank: number | null
  points?: number
  first_places?: number | null
}

/** Résultat anonyme attendu à partir du nominatif : identique, sauf les 1res
 *  places de Classer, publiées seulement pour P quand le départage a tranché (L6-10). */
function anonymeAttendu(nomi: Resultat, d: Decision) {
  const t = parLibelle(nomi.tally, d) as Record<string, unknown>
  if (t.system !== 'ranking') return t
  const opts = t.options as OptionTally[]
  const max = Math.max(...opts.map((o) => o.points!))
  return {
    ...t,
    options: opts.map((o) => ({
      ...o,
      first_places: t.first_places_tiebreak && o.points === max ? o.first_places : null,
    })),
  }
}

/** Un bulletin du vecteur, dans le format de la base. */
function bulletinsDuCas(systeme: Systeme, cas: Record<string, unknown>, d: Decision): unknown[] {
  if (systeme === 'majority_judgment') {
    const parOption = cas.mentions as Record<string, string[]>
    const options = cas.options as string[]
    return parOption[options[0]].map((_, v) => ({
      mentions: Object.fromEntries(options.map((o) => [d.ids[o], mention(parOption[o][v])])),
    }))
  }
  return (cas.bulletins as string[][]).map((b) => ({ ranking: b.map((o) => d.ids[o]) }))
}

// ---------------------------------------------------------------------------
// Vecteurs du cadrage : anonyme = nominatif (V ≥ 3), sous 3 votants : withheld
// ---------------------------------------------------------------------------
describe('BAR-877 anonyme : vecteurs du cadrage rejoués par cast_anonymous_ballot', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  const familles: [Systeme, Record<string, unknown>[]][] = [
    ['majority_judgment', vecteurs.mentions as Record<string, unknown>[]],
    ['ranking', vecteurs.classer as Record<string, unknown>[]],
    ['elimination', vecteurs.elimination as Record<string, unknown>[]],
  ]
  const VERDICT: Record<string, string> = { winner: 'selected', tie: 'tie', rejected_all: 'rejected', none: 'no_result' }

  for (const [systeme, cas_] of familles) {
    for (const cas of cas_) {
      it(`${cas.id} — anonyme`, async () => {
        const options = cas.options as string[]
        const nomi = await creer(db, systeme, options, { privacy: 'nominative' })
        const anon = await creer(db, systeme, options)
        const bn = bulletinsDuCas(systeme, cas, nomi)
        const ba = bulletinsDuCas(systeme, cas, anon)
        for (let v = 0; v < bn.length; v++) {
          await voterNomi(db, MEMBRES_ACTIFS[v], nomi, bn[v])
          await voterAnon(db, MEMBRES_ACTIFS[v], anon, ba[v])
        }
        await fermer(db, U_AUTEUR, nomi)
        await fermer(db, U_AUTEUR, anon)
        const rn = (await resultat(db, nomi))!
        const ra = (await resultat(db, anon))!
        expect(ra.privacy).toBe('anonymous')
        expect(ra.voters_count).toBe(bn.length)
        if (bn.length < 3) {
          expect(ra.verdict).toBe('withheld')
          expect(ra.tally).toEqual({ system: systeme, voters: bn.length })
        } else {
          const attendu = (cas.attendu as { verdict: { kind: string } }).verdict
          expect(ra.verdict).toBe(VERDICT[attendu.kind])
          expect(ra.verdict).toBe(rn.verdict)
          expect(parLibelle(ra.tally, anon)).toEqual(anonymeAttendu(rn, nomi))
        }
        expect(await compteurs(db, anon)).toEqual([]) // K3
      })
    }
  }
})

// ---------------------------------------------------------------------------
// Tirages : anonyme = nominatif, bout en bout (création, votes, clôture)
// ---------------------------------------------------------------------------
describe('BAR-877 anonyme = nominatif sur 60 tirages à graine fixe (3 à 10 options, 3 à 6 votants)', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  let graine = 878
  const alea = (n: number) => {
    graine = (graine * 1103515245 + 12345) % 2147483648
    return graine % n
  }
  const melange = <T>(xs: T[]) => {
    const a = [...xs]
    for (let i = a.length - 1; i > 0; i--) {
      const j = alea(i + 1)
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  }
  const lettres = 'ABCDEFGHIJ'.split('')

  for (const systeme of SYSTEMES) {
    it(systeme, async () => {
      for (let t = 0; t < 20; t++) {
        const labels = lettres.slice(0, 3 + alea(8))
        const nVotants = 3 + alea(4)
        const etendue = alea(2) === 0 ? 6 : 3
        const tirages = Array.from({ length: nVotants }, () =>
          systeme === 'majority_judgment'
            ? Object.fromEntries(labels.map((o) => [o, alea(etendue) + (etendue === 3 ? alea(2) : 0)]))
            : melange(labels)
        )
        const enBulletin = (d: Decision, x: unknown) =>
          Array.isArray(x)
            ? { ranking: x.map((o: string) => d.ids[o]) }
            : { mentions: Object.fromEntries(Object.entries(x as Record<string, number>).map(([o, m]) => [d.ids[o], m])) }
        const nomi = await creer(db, systeme, labels, { privacy: 'nominative' })
        const anon = await creer(db, systeme, labels)
        for (let v = 0; v < nVotants; v++) {
          await voterNomi(db, MEMBRES_ACTIFS[v], nomi, enBulletin(nomi, tirages[v]))
          await voterAnon(db, MEMBRES_ACTIFS[v], anon, enBulletin(anon, tirages[v]))
        }
        await fermer(db, U_AUTEUR, nomi)
        await fermer(db, U_AUTEUR, anon)
        const rn = (await resultat(db, nomi))!
        const ra = (await resultat(db, anon))!
        expect(ra.verdict, `tirage ${t}`).toBe(rn.verdict)
        expect(parLibelle(ra.tally, anon), `tirage ${t}`).toEqual(anonymeAttendu(rn, nomi))
      }
    }, 240_000)
  }
})

// ---------------------------------------------------------------------------
// L6-5 : clés exactes de tally ; K5 / L6-10 : 1res places en anonyme
// ---------------------------------------------------------------------------
describe('BAR-877 anonyme L6-5 / L6-10 / K5 : contenu du résultat', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  const cles = (o: unknown) => Object.keys(o as object).sort()
  const voterTous = async (d: Decision, bulletins: unknown[]) => {
    for (const [v, b] of bulletins.entries()) await voterAnon(db, MEMBRES_ACTIFS[v], d, b)
  }
  const classement = (d: Decision, ordres: string[][]) => ordres.map((o) => ({ ranking: o.map((l) => d.ids[l]) }))

  it('Mentions : clés exactes (tally, options[])', async () => {
    const d = await creer(db, 'majority_judgment', ['A', 'B', 'C'])
    const m = (a: number, b: number, c: number) => ({ mentions: { [d.ids.A]: a, [d.ids.B]: b, [d.ids.C]: c } })
    await voterTous(d, [m(5, 2, 0), m(4, 3, 1), m(3, 3, 2)])
    await fermer(db, U_AUTEUR, d)
    const r = (await resultat(db, d))!
    expect(r.verdict).toBe('selected')
    expect(cles(r.tally)).toEqual([
      'best_mention',
      'best_option_ids',
      'options',
      'system',
      'top_option_ids',
      'voters',
      'winner_support',
    ])
    for (const o of r.tally.options as object[])
      expect(cles(o)).toEqual(['date_at', 'label', 'majority_mention', 'option_id', 'position', 'profile', 'rank'])
  })

  it('Classer : clés exactes ; un seul gagnant aux points → aucune 1re place publiée', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    await voterTous(d, classement(d, [['A', 'B', 'C'], ['A', 'B', 'C'], ['A', 'B', 'C']]))
    await fermer(db, U_AUTEUR, d)
    const r = (await resultat(db, d))!
    expect(cles(r.tally)).toEqual(['first_places_tiebreak', 'max_points', 'options', 'system', 'top_option_ids', 'voters'])
    for (const o of r.tally.options as object[])
      expect(cles(o)).toEqual(['date_at', 'first_places', 'label', 'option_id', 'points', 'position', 'rank'])
    expect(r.tally.first_places_tiebreak).toBe(false)
    expect((r.tally.options as OptionTally[]).map((o) => o.first_places)).toEqual([null, null, null])
  })

  it('Classer : égalité de points départagée par les 1res places → publiées pour P seulement', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    // A = B = 4 points ; A a 2 premières places, B une ; C = 1 point.
    await voterTous(d, classement(d, [['A', 'B', 'C'], ['A', 'B', 'C'], ['B', 'C', 'A']]))
    await fermer(db, U_AUTEUR, d)
    const r = (await resultat(db, d))!
    expect(r.verdict).toBe('selected')
    expect(r.tally.first_places_tiebreak).toBe(true)
    const o = parLibelle(r.tally.options, d) as OptionTally[]
    expect(o.map((x) => [x.option_id, x.rank, x.points, x.first_places])).toEqual([
      ['A', 1, 4, 2],
      ['B', 2, 4, 1],
      ['C', 3, 1, null],
    ])
  })

  it('Classer : égalité de points et de 1res places → égalité, aucune 1re place publiée', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    await voterTous(d, classement(d, [['A', 'B', 'C'], ['B', 'A', 'C'], ['A', 'B', 'C'], ['B', 'A', 'C']]))
    await fermer(db, U_AUTEUR, d)
    const r = (await resultat(db, d))!
    expect(r.verdict).toBe('tie')
    expect(r.tally.first_places_tiebreak).toBe(false)
    expect((r.tally.options as OptionTally[]).map((o) => o.first_places)).toEqual([null, null, null])
  })

  it('Classer, cadrage rév. 4 §3 : 1. A, 1. B, 3. C, 4. D (anonyme et nominatif)', async () => {
    // A, B et C ont 10 points ; A et B ont 2 premières places, C une ; D en a 0.
    const ordres = [
      ['A', 'C', 'B', 'D'],
      ['A', 'C', 'B', 'D'],
      ['B', 'C', 'A', 'D'],
      ['B', 'A', 'C', 'D'],
      ['C', 'B', 'A', 'D'],
    ]
    for (const mode of ['anonymous', 'nominative'] as const) {
      const d = await creer(db, 'ranking', ['A', 'B', 'C', 'D'], { privacy: mode })
      for (const [v, b] of classement(d, ordres).entries()) await voter(db, mode, MEMBRES_ACTIFS[v], d, b)
      await fermer(db, U_AUTEUR, d)
      const r = (await resultat(db, d))!
      expect(r.verdict, mode).toBe('tie')
      expect(parLibelle(r.tally.top_option_ids, d), mode).toEqual(['A', 'B'])
      expect(r.tally.first_places_tiebreak, mode).toBe(true)
      const o = parLibelle(r.tally.options, d) as OptionTally[]
      expect(
        o.map((x) => [x.option_id, x.rank, x.points, x.first_places]),
        mode
      ).toEqual([
        ['A', 1, 10, 2],
        ['B', 1, 10, 2],
        ['C', 3, 10, 1],
        ['D', 4, 0, mode === 'anonymous' ? null : 0],
      ])
    }
  })

  it('Élimination : clés exactes (tally, options[], rounds[], points[], duel[], final_duel)', async () => {
    const d = await creer(db, 'elimination', ['A', 'B', 'C'])
    // E3 du cadrage : C perd son duel contre B, puis A gagne le duel final.
    const e3 = vecteurs.elimination.find((c) => c.id === 'E3')!
    await voterTous(d, classement(d, e3.bulletins))
    await fermer(db, U_AUTEUR, d)
    const r = (await resultat(db, d))!
    expect(cles(r.tally)).toEqual(['final_duel', 'final_round', 'options', 'rounds', 'system', 'top_option_ids', 'voters'])
    for (const o of r.tally.options as object[]) expect(cles(o)).toEqual(['date_at', 'label', 'option_id', 'position'])
    const tours = r.tally.rounds as Record<string, unknown>[]
    for (const t of tours) {
      expect(cles(t)).toEqual(['duel', 'eliminated_option_ids', 'points', 'reason', 'round'])
      for (const p of t.points as object[]) expect(cles(p)).toEqual(['option_id', 'points'])
    }
    expect(tours[0].reason).toBe('lost_duel')
    for (const x of tours[0].duel as object[]) expect(cles(x)).toEqual(['option_id', 'votes'])
    expect(cles(r.tally.final_duel)).toEqual(['against', 'for', 'opponent_option_id', 'option_id'])
  })

  it('sous 3 votants : {system, voters} seulement, verdict withheld', async () => {
    for (const s of SYSTEMES) {
      const d = await creer(db, s, ['A', 'B', 'C'])
      const b =
        s === 'majority_judgment' ? { mentions: { [d.ids.A]: 5, [d.ids.B]: 1, [d.ids.C]: 0 } } : { ranking: [d.ids.A, d.ids.B, d.ids.C] }
      await voterAnon(db, uid(2), d, b)
      await voterAnon(db, uid(3), d, b)
      await fermer(db, U_AUTEUR, d)
      const r = (await resultat(db, d))!
      expect([r.verdict, r.tally], s).toEqual(['withheld', { system: s, voters: 2 }])
    }
  })
})

// ---------------------------------------------------------------------------
// Compteurs : L6-1, L6-2, R1, K3, C7 ; systèmes autorisés (L6-6)
// ---------------------------------------------------------------------------
describe('BAR-877 anonyme : compteurs (création, R1, suppression à la clôture)', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  it('création anonyme acceptée pour les trois systèmes ; lignes à zéro, exactement les cases du système', async () => {
    for (const s of SYSTEMES) {
      for (const labels of [['A', 'B', 'C'], 'ABCDEFGHIJ'.split('')]) {
        const d = await creer(db, s, labels)
        const k = await compteurs(db, d)
        expect(k, s).toHaveLength(LIGNES[s])
        expect(k.every((c) => c.n === 0)).toBe(true)
        const cases = new Set(k.map((c) => `${c.slot}:${c.answer}`))
        for (let p = 1; p <= 10; p++) {
          if (s === 'majority_judgment') for (let m = 0; m <= 5; m++) expect(cases.has(`${p}:mention_${m}`)).toBe(true)
          if (s === 'ranking') for (let r = 1; r <= 10; r++) expect(cases.has(`${p}:rank_${r}`)).toBe(true)
          if (s === 'elimination')
            for (let q = 1; q <= 10; q++) expect(cases.has(`${p}:before_${q}`)).toBe(q !== p)
        }
      }
    }
  })

  it('nominatif → anonyme avant tout vote : compteurs créés ; après un vote : refusé', async () => {
    for (const s of SYSTEMES) {
      const d = await creer(db, s, ['A', 'B', 'C'], { privacy: 'nominative' })
      await as(db, U_AUTEUR, () => db.query(`update public.decisions set privacy = 'anonymous' where id = $1`, [d.id]))
      expect(await compteurs(db, d), s).toHaveLength(LIGNES[s])
    }
    const d = await creer(db, 'ranking', ['A', 'B', 'C'], { privacy: 'nominative' })
    await voterNomi(db, uid(2), d, { ranking: [d.ids.A, d.ids.B, d.ids.C] })
    await refus(
      as(db, U_AUTEUR, () => db.query(`update public.decisions set privacy = 'anonymous' where id = $1`, [d.id])),
      'decision_settings_locked'
    )
  })

  it('« Valider un contenu » reste refusé en anonyme', async () => {
    await refus(
      db.query(`insert into public.decisions (title, subject, vote_system, privacy, created_by)
                values ('Pub', 'question', 'element_review', 'anonymous', '${U_AUTEUR}')`),
      'decision_privacy_system_unavailable'
    )
  })

  it('un bulletin : bonnes cases à 1, aucune ligne créée, et R1 : toutes les lignes ont le même xmin', async () => {
    const cas: [Systeme, (d: Decision) => unknown, (d: Decision) => Record<string, number>][] = [
      [
        'majority_judgment',
        (d) => ({ mentions: { [d.ids.A]: 4, [d.ids.B]: 2, [d.ids.C]: 0 } }),
        () => ({ '1:mention_4': 1, '2:mention_2': 1, '3:mention_0': 1 }),
      ],
      ['ranking', (d) => ({ ranking: [d.ids.C, d.ids.A, d.ids.B] }), () => ({ '3:rank_1': 1, '1:rank_2': 1, '2:rank_3': 1 })],
      [
        'elimination',
        (d) => ({ ranking: [d.ids.C, d.ids.A, d.ids.B] }),
        () => ({ '3:before_1': 1, '3:before_2': 1, '1:before_2': 1 }),
      ],
    ]
    for (const [s, bulletin, attendu] of cas) {
      const d = await creer(db, s, ['A', 'B', 'C'])
      const avant = await compteurs(db, d)
      expect(new Set(avant.map((c) => c.xmin)).size).toBe(1)
      await voterAnon(db, uid(2), d, bulletin(d))
      const apres = await compteurs(db, d)
      expect(apres, s).toHaveLength(LIGNES[s])
      expect(await nonNuls(db, d), s).toEqual(attendu(d))
      expect(new Set(apres.map((c) => c.xmin)).size, s).toBe(1)
      expect(apres[0].xmin, s).not.toBe(avant[0].xmin)
      // Deuxième bulletin d'un autre membre : nouveau xmin commun, sommes additives.
      await voterAnon(db, uid(3), d, bulletin(d))
      const encore = await compteurs(db, d)
      expect(new Set(encore.map((c) => c.xmin)).size, s).toBe(1)
      expect(encore[0].xmin, s).not.toBe(apres[0].xmin)
      expect(
        await nonNuls(db, d),
        s
      ).toEqual(Object.fromEntries(Object.entries(attendu(d)).map(([k, n]) => [k, 2 * n])))
    }
  })

  it('élimination à 10 options : N(N−1)/2 = 45 cases incrémentées par bulletin', async () => {
    const labels = 'ABCDEFGHIJ'.split('')
    const d = await creer(db, 'elimination', labels)
    await voterAnon(db, uid(2), d, { ranking: [...labels].reverse().map((l) => d.ids[l]) })
    const k = await compteurs(db, d)
    expect(k.reduce((a, c) => a + c.n, 0)).toBe(45)
    // J (position 10) est avant toutes les autres.
    for (let q = 1; q <= 9; q++) expect(k.find((c) => c.slot === 10 && c.answer === `before_${q}`)!.n).toBe(1)
  })

  it('K3 / C7 : aucun compteur après une clôture, withheld (2 votants) et V = 0 compris', async () => {
    for (const s of SYSTEMES) {
      const b = (d: Decision) =>
        s === 'majority_judgment' ? { mentions: { [d.ids.A]: 3, [d.ids.B]: 3, [d.ids.C]: 3 } } : { ranking: [d.ids.A, d.ids.B, d.ids.C] }
      const zero = await creer(db, s, ['A', 'B', 'C'])
      await fermer(db, U_AUTEUR, zero)
      expect(await compteurs(db, zero), s).toEqual([])
      expect((await resultat(db, zero))!.verdict).toBe('withheld')

      const deux = await creer(db, s, ['A', 'B', 'C'])
      await voterAnon(db, uid(2), deux, b(deux))
      await voterAnon(db, uid(3), deux, b(deux))
      await fermer(db, U_AUTEUR, deux)
      expect(await compteurs(db, deux), s).toEqual([])

      const trois = await creer(db, s, ['A', 'B', 'C'])
      for (const u of [uid(2), uid(3), uid(4)]) await voterAnon(db, u, trois, b(trois))
      const xminPart = (
        await db.query<{ xmin: string }>(
          `select xmin::text as xmin from public.decision_participations where decision_id = $1`,
          [trois.id]
        )
      ).rows.map((r) => r.xmin)
      await fermer(db, U_AUTEUR, trois)
      expect(await compteurs(db, trois), s).toEqual([])
      const r = (await resultat(db, trois))!
      expect(r.voters_count).toBe(3)
      expect(xminPart).not.toContain(r.xmin)
    }
  })

  it('clôture à l’échéance et quand tous les membres ont participé', async () => {
    const d = await creer(db, 'majority_judgment', ['A', 'B', 'C'], { autoClose: true })
    for (const u of MEMBRES_ACTIFS)
      await voterAnon(db, u, d, { mentions: { [d.ids.A]: 5, [d.ids.B]: 2, [d.ids.C]: 1 } })
    // Lot 5 : la clôture « tous ont participé » passe par decisions_close_due.
    expect(await val(db, `select public.decisions_close_due() as v`)).toBeGreaterThanOrEqual(1)
    const r = (await resultat(db, d))!
    expect([r.verdict, r.voters_count]).toEqual(['selected', 6])
    expect(await compteurs(db, d)).toEqual([])

    const e = await creer(db, 'elimination', ['A', 'B', 'C'])
    for (const u of [uid(2), uid(3), uid(4)]) await voterAnon(db, u, e, { ranking: [e.ids.B, e.ids.A, e.ids.C] })
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [e.id])
    await refus(voterAnon(db, uid(5), e, { ranking: [e.ids.B, e.ids.A, e.ids.C] }), 'decision_deadline_passed')
    expect(await val(db, `select public.decisions_close_due() as v`)).toBeGreaterThanOrEqual(1)
    const re = (await resultat(db, e))!
    expect([re.verdict, re.voters_count, parLibelle(re.tally.top_option_ids, e)]).toEqual(['selected', 3, ['B']])
    expect(await compteurs(db, e)).toEqual([])
  })

  it('A1 (xmin) pour les 3 modes de clôture × 3 systèmes : le résultat n’est jamais écrit dans la transaction d’un votant', async () => {
    // BAR-908 suite 2 : manuelle, à l'échéance et « tous ont participé ». Le
    // dernier bulletin n'écrit aucun résultat ; le résultat naît dans une autre
    // transaction que toutes les participations et tous les compteurs.
    const modes = ['manual', 'auto_deadline', 'auto_all_voted'] as const
    for (const s of SYSTEMES)
      for (const m of modes) {
        const cle = `${s} / ${m}`
        const d = await creer(db, s, ['A', 'B', 'C'], { autoClose: m === 'auto_all_voted' })
        const b =
          s === 'majority_judgment'
            ? { mentions: { [d.ids.A]: 4, [d.ids.B]: 2, [d.ids.C]: 1 } }
            : { ranking: [d.ids.A, d.ids.B, d.ids.C] }
        const votants = m === 'auto_all_voted' ? MEMBRES_ACTIFS : [uid(2), uid(3), uid(4)]
        for (const u of votants) await voterAnon(db, u, d, b)
        expect(await resultat(db, d), cle).toBeNull()
        const xminVotes = new Set([
          ...(
            await db.query<{ xmin: string }>(
              `select xmin::text as xmin from public.decision_participations where decision_id = $1`,
              [d.id]
            )
          ).rows.map((r) => r.xmin),
          ...(await compteurs(db, d)).map((c) => c.xmin),
        ])
        expect(xminVotes.size, cle).toBe(votants.length)

        if (m === 'manual') await fermer(db, U_AUTEUR, d)
        else {
          if (m === 'auto_deadline')
            await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [d.id])
          expect(await val(db, `select public.decisions_close_due() as v`), cle).toBeGreaterThanOrEqual(1)
        }
        const r = (await resultat(db, d))!
        expect([r.verdict, r.voters_count], cle).toEqual(['selected', votants.length])
        expect(await val(db, `select close_reason::text as v from public.decision_results where decision_id = $1`, [d.id]), cle).toBe(m)
        expect([...xminVotes], cle).not.toContain(r.xmin)
        expect(await compteurs(db, d), cle).toEqual([])
      }
  })

  it('lecture et écriture des compteurs refusées : membre, admin, anon, service_role', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    for (const q of [
      `select * from private.decision_anonymous_tallies where decision_id = '${d.id}'`,
      `update private.decision_anonymous_tallies set n = n + 1 where decision_id = '${d.id}'`,
      `select * from private.decision_anonymous_lot6_cells('ranking')`,
    ]) {
      for (const who of [uid(2), U_ADMIN, null]) await refus(as(db, who, () => db.query(q)), /permission denied for schema private/)
      await db.exec('set role service_role')
      try {
        await refus(db.query(q), /permission denied for schema private/)
      } finally {
        await db.exec('reset role')
      }
    }
  })
})

// ---------------------------------------------------------------------------
// Validation (L6-3, K1, encodages §5.6-1) et attaques (L6-7), sans trace
// ---------------------------------------------------------------------------
describe('BAR-877 anonyme : bulletins refusés sans aucune trace', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  const R = vecteurs.bulletinsRefuses
  const LOT5 = (a: string, b: string, c: string) => [
    { vote: 'approve' },
    { availability: { [a]: 'yes', [b]: 'no', [c]: 'maybe' } },
    { options: [a] },
    { ratings: { [a]: 1, [b]: 2, [c]: 3 } },
  ]

  /** Refus decision_ballot_invalid, puis participations et compteurs inchangés. */
  async function refuseSansTrace(d: Decision, ballots: unknown[], who = uid(4)) {
    const avant = sansXmin(await compteurs(db, d))
    const parts = await participations(db, d)
    for (const b of ballots) await refus(voterAnon(db, who, d, b), 'decision_ballot_invalid')
    expect(sansXmin(await compteurs(db, d))).toEqual(avant)
    expect(await participations(db, d)).toEqual(parts)
  }

  for (const systeme of ['ranking', 'elimination'] as const) {
    it(`${systeme} : bulletinsRefuses, doublons déguisés, types, autre système (K1)`, async () => {
      const d = await creer(db, systeme, R.classementOptions)
      const autre = await creer(db, systeme, R.classementOptions)
      await voterAnon(db, uid(2), d, { ranking: ['B', 'A', 'C'].map((o) => d.ids[o]) })
      const [a, b, c] = ['A', 'B', 'C'].map((o) => d.ids[o])
      const enIds = (x: unknown) => (Array.isArray(x) ? x.map((o: string) => d.ids[o] ?? o) : x)
      await refuseSansTrace(d, [
        ...R.classement.map((cas) => ({ ranking: enIds(cas.bulletin) })),
        { ranking: [a, b, c.toUpperCase()] },
        { ranking: [a, b, `{${c}}`] },
        { ranking: [a, b, ` ${c} `] },
        { ranking: [a, a.toUpperCase(), b] },
        { ranking: [a, b, autre.ids.C] },
        { ranking: [a, b, 3] },
        { ranking: [a, b, null] },
        { ranking: [a, b, c], extra: true },
        { ranking: { 0: a, 1: b, 2: c } },
        { mentions: { [a]: 1, [b]: 2, [c]: 3 } },
        ...LOT5(a, b, c),
        {},
        [a, b, c],
        'null',
        undefined,
      ])
      const d10 = await creer(db, systeme, R.classement10.options)
      await refuseSansTrace(d10, [{ ranking: R.classement10.bulletin.map((o) => d10.ids[o]) }])
    })
  }

  it('Mentions : bulletinsRefuses, échelle, doublons déguisés, autre système (K1)', async () => {
    const d = await creer(db, 'majority_judgment', R.mentionsOptions)
    const [a, b, c] = R.mentionsOptions.map((o) => d.ids[o])
    await voterAnon(db, uid(2), d, { mentions: { [a]: 4, [b]: 2, [c]: 0 } })
    const depuisCas = (entree: Record<string, string | null>) => ({
      mentions: Object.fromEntries(
        Object.entries(entree).map(([o, m]) => [
          d.ids[o] ?? o,
          m === null ? null : MENTIONS.includes(m as (typeof MENTIONS)[number]) ? mention(m) : m,
        ])
      ),
    })
    await refuseSansTrace(d, [
      ...R.mentions.map((cas) => depuisCas(cas.bulletin as Record<string, string | null>)),
      { mentions: { [a]: -1, [b]: 2, [c]: 3 } },
      { mentions: { [a]: 6, [b]: 2, [c]: 3 } },
      { mentions: { [a]: 2.5, [b]: 2, [c]: 3 } },
      { mentions: { [a]: '1', [b]: 2, [c]: 3 } },
      { mentions: { [a]: true, [b]: 2, [c]: 3 } },
      { mentions: { [a]: null, [b]: 2, [c]: 3 } },
      { mentions: { [a]: 'Bien', [b]: 2, [c]: 3 } },
      { mentions: { [a]: 1, [b]: 2, [c.toUpperCase()]: 3 } },
      { mentions: { [a]: 1, [b]: 2, [`{${c}}`]: 3 } },
      { mentions: { [a]: 1, [b]: 2, [c]: 3, [a.toUpperCase()]: 3 } },
      { mentions: { [a]: 1, [b]: 2 } },
      { mentions: [a, b, c] },
      { ranking: [a, b, c] },
      { mentions: { [a]: 1, [b]: 2, [c]: 3 }, autre: 1 },
      ...LOT5(a, b, c),
      // 1.0 : texte JSON « 1.0 », refusé (jsonb garde l'échelle du nombre).
      `{"mentions": {"${a}": 1.0, "${b}": 2, "${c}": 3}}`,
    ])
  })

  it('encodages acceptés (plan §5.6-1) : clés en double (la dernière l’emporte), 1e0 et -0', async () => {
    const d = await creer(db, 'majority_judgment', ['A', 'B', 'C'])
    const [a, b, c] = ['A', 'B', 'C'].map((o) => d.ids[o])
    await voterAnon(db, uid(2), d, `{"mentions": {"${a}": 5, "${a}": 1, "${b}": 1e0, "${c}": -0}}`)
    expect(await nonNuls(db, d)).toEqual({ '1:mention_1': 1, '2:mention_1': 1, '3:mention_0': 1 })
    expect(await participations(db, d)).toEqual([email(uid(2))])
    // Doublon de clé au niveau du bulletin : une seule clé reste, acceptée.
    const r = await creer(db, 'ranking', ['A', 'B', 'C'])
    const ids = (xs: string[]) => JSON.stringify(xs.map((x) => r.ids[x]))
    await voterAnon(db, uid(2), r, `{"ranking": ${ids(['A', 'B', 'C'])}, "ranking": ${ids(['C', 'B', 'A'])}}`)
    expect(await nonNuls(db, r)).toEqual({ '3:rank_1': 1, '2:rank_2': 1, '1:rank_3': 1 })
  })

  it('second envoi, version dépassée, clôture, échéance, membre inactif, vote nominatif', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    const b = { ranking: [d.ids.A, d.ids.B, d.ids.C] }
    await voterAnon(db, uid(2), d, b)
    const apres = sansXmin(await compteurs(db, d))
    await refus(voterAnon(db, uid(2), d, b), 'decision_already_voted')
    await refus(voterAnon(db, U_ANCIEN, d, b), 'decision_vote_not_member')
    await refus(voterNomi(db, uid(3), d, b), 'decision_anonymous_ballot_required')
    expect(sansXmin(await compteurs(db, d))).toEqual(apres)
    expect(await participations(db, d)).toEqual([email(uid(2))])

    // Course vote / nouvelle version : le bulletin visant l'ancienne version est refusé.
    const v = await creer(db, 'elimination', ['A', 'B', 'C'])
    await as(db, U_AUTEUR, () =>
      db.query(`select public.add_decision_version($1, $2::jsonb)`, [
        v.id,
        JSON.stringify({ title: 'V2', options: ['A', 'B', 'C'].map((label) => ({ label })) }),
      ])
    )
    await refus(voterAnon(db, uid(2), v, { ranking: [v.ids.A, v.ids.B, v.ids.C] }), 'decision_version_outdated')
    expect(await participations(db, v)).toEqual([])
    expect((await compteurs(db, v)).every((k) => k.n === 0)).toBe(true)
    // Une fois la 1re participation enregistrée, plus de nouvelle version (lot 5).
    const v2 = { id: v.id, ...(await versionCourante(db, v.id)) }
    await voterAnon(db, uid(2), v2, { ranking: [v2.ids.A, v2.ids.B, v2.ids.C] })
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(`select public.add_decision_version($1, $2::jsonb)`, [
          v.id,
          JSON.stringify({ title: 'V3', options: ['A', 'B', 'C'].map((label) => ({ label })) }),
        ])
      ),
      'decision_anonymous_version_locked'
    )

    await fermer(db, U_AUTEUR, d)
    await refus(voterAnon(db, uid(3), d, b), 'decision_closed')
  })

  it('version hors bornes née d’écritures directes (position 11, 2 options) : aucun bulletin', async () => {
    for (const s of SYSTEMES) {
      const d = await creer(db, s, ['A', 'B', 'C', 'D'])
      const ballot = (ids: string[]) =>
        s === 'majority_judgment'
          ? { mentions: Object.fromEntries(ids.map((id) => [id, 3])) }
          : { ranking: ids }
      await db.query(`update public.decision_options set position = 11 where id = $1`, [d.ids.D])
      await refuseSansTrace(d, [ballot(['A', 'B', 'C', 'D'].map((l) => d.ids[l])), ballot(['A', 'B', 'C'].map((l) => d.ids[l]))])
      await db.query(`delete from public.decision_options where id in ($1, $2)`, [d.ids.D, d.ids.C])
      await refuseSansTrace(d, [ballot(['A', 'B'].map((l) => d.ids[l]))])
    }
  })

  it('K2 : compteurs altérés (ligne en moins, ligne en plus) → bulletin refusé, rien d’écrit', async () => {
    for (const s of SYSTEMES) {
      const b = (d: Decision) =>
        s === 'majority_judgment' ? { mentions: { [d.ids.A]: 3, [d.ids.B]: 3, [d.ids.C]: 3 } } : { ranking: [d.ids.A, d.ids.B, d.ids.C] }
      // Ligne absente, hors des cases du bulletin.
      const moins = await creer(db, s, ['A', 'B', 'C'])
      await db.query(
        `delete from private.decision_anonymous_tallies where decision_id = $1 and slot = 10 and answer = $2`,
        [moins.id, s === 'majority_judgment' ? 'mention_0' : s === 'ranking' ? 'rank_10' : 'before_1']
      )
      await refuseSansTrace(moins, [b(moins)], uid(2))
      // Ligne en trop (réponse du lot 5, admise par les CHECK).
      const plus = await creer(db, s, ['A', 'B', 'C'])
      await db.query(`insert into private.decision_anonymous_tallies (decision_id, slot, answer) values ($1, 1, 'yes')`, [
        plus.id,
      ])
      await refuseSansTrace(plus, [b(plus)], uid(2))
      // Case du bulletin absente.
      const trou = await creer(db, s, ['A', 'B', 'C'])
      await db.query(
        `delete from private.decision_anonymous_tallies where decision_id = $1 and slot = 1 and answer = $2`,
        [trou.id, s === 'majority_judgment' ? 'mention_3' : s === 'ranking' ? 'rank_1' : 'before_2']
      )
      await refuseSansTrace(trou, [b(trou)], uid(2))
    }
  })

  it('CHECK fermés : réponse inconnue, position hors 1–10, « avant soi-même » refusés', async () => {
    const d = await creer(db, 'elimination', ['A', 'B', 'C'])
    for (const [slot, answer] of [
      [1, 'before_1'],
      [11, 'before_1'],
      [0, 'rank_1'],
      [11, 'mention_0'],
      [1, 'rank_11'],
      [1, 'before_0'],
      [1, 'mention_6'],
      [1, 'A>B'],
    ] as const) {
      await expect(
        db.query(`insert into private.decision_anonymous_tallies (decision_id, slot, answer) values ($1, $2, $3)`, [
          d.id,
          slot,
          answer,
        ])
      ).rejects.toThrow(/violates check constraint/)
    }
  })
})

// ---------------------------------------------------------------------------
// L6-4 : cohérence à la clôture, sinon rien n'est publié
// ---------------------------------------------------------------------------
describe('BAR-877 anonyme L6-4 : incohérence forcée → rien n’est publié', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  const preparer = async (s: Systeme) => {
    const d = await creer(db, s, ['A', 'B', 'C'])
    const b =
      s === 'majority_judgment' ? { mentions: { [d.ids.A]: 4, [d.ids.B]: 2, [d.ids.C]: 0 } } : { ranking: [d.ids.A, d.ids.B, d.ids.C] }
    for (const u of [uid(2), uid(3), uid(4)]) await voterAnon(db, u, d, b)
    return d
  }
  const altere = (d: Decision, slot: number, answer: string, delta: number) =>
    db.query(
      `update private.decision_anonymous_tallies set n = n + $4 where decision_id = $1 and slot = $2 and answer = $3`,
      [d.id, slot, answer, delta]
    )

  const cas: [Systeme, string, (d: Decision) => Promise<unknown>][] = [
    ['majority_judgment', 'somme d’une option ≠ V', (d) => altere(d, 1, 'mention_0', 1)],
    ['majority_judgment', 'compteur hors des positions de la version', (d) => altere(d, 7, 'mention_3', 1)],
    [
      'majority_judgment',
      'mention déplacée vers une position absente',
      async (d) => {
        await altere(d, 1, 'mention_4', -1)
        await altere(d, 4, 'mention_4', 1)
      },
    ],
    ['ranking', 'somme d’un rang ≠ V', (d) => altere(d, 2, 'rank_1', 1)],
    [
      'ranking',
      'rang au-delà de N',
      async (d) => {
        await altere(d, 3, 'rank_3', -1)
        await altere(d, 3, 'rank_5', 1)
      },
    ],
    [
      'ranking',
      'sommes des options justes, sommes des rangs fausses',
      async (d) => {
        await altere(d, 1, 'rank_1', -1)
        await altere(d, 1, 'rank_2', 1)
      },
    ],
    ['elimination', 'd(A, B) + d(B, A) ≠ V', (d) => altere(d, 1, 'before_2', 1)],
    ['elimination', 'duel avec une position absente', (d) => altere(d, 1, 'before_9', 1)],
    [
      'elimination',
      'ligne supprimée',
      (d) => db.query(`delete from private.decision_anonymous_tallies where decision_id = $1 and slot = 9 and answer = 'before_8'`, [d.id]),
    ],
  ]

  for (const [s, titre, fausser] of cas) {
    it(`${s} : ${titre}`, async () => {
      const d = await preparer(s)
      await fausser(d)
      const avant = sansXmin(await compteurs(db, d))
      await refus(fermer(db, U_AUTEUR, d), 'decision_anonymous_tally_inconsistent')
      expect(await resultat(db, d)).toBeNull()
      expect(await val(db, `select status::text as v from public.decisions where id = $1`, [d.id])).toBe('open')
      expect(sansXmin(await compteurs(db, d))).toEqual(avant)
    })
  }

  it('témoin : sans altération, la clôture publie', async () => {
    for (const s of SYSTEMES) {
      const d = await preparer(s)
      await fermer(db, U_AUTEUR, d)
      expect((await resultat(db, d))!.verdict, s).toBe('selected')
    }
  })
})

// ---------------------------------------------------------------------------
// Retour arrière
// ---------------------------------------------------------------------------
describe('BAR-877 anonyme : retour arrière', () => {
  it('refusé tant qu’une décision anonyme du lot 6 existe ; sinon, revient à l’état nominatif', async () => {
    const empreinte = async (x: PGlite) =>
      Object.fromEntries(((await x.exec(FINGERPRINT)).at(-1)!.rows as { part: string; h: string }[]).map((r) => [r.part, r.h]))
    const avant = await base(AVANT_ANONYME)
    const db = await base()
    try {
      const apres = await empreinte(db)
      const d = await creer(db, 'elimination', ['A', 'B', 'C'])
      await voterAnon(db, uid(2), d, { ranking: [d.ids.A, d.ids.B, d.ids.C] })
      const nomi = await creer(db, 'ranking', ['A', 'B', 'C'], { privacy: 'nominative' })
      await expect(db.exec(RB_ANONYME)).rejects.toThrow(/1 décision\(s\) anonyme\(s\) du lot 6/)
      await db.exec('rollback')
      expect(await empreinte(db)).toEqual(apres)
      // Close : elle bloque aussi (la contrainte du lot 5 la refuserait).
      for (const u of [uid(3), uid(4)]) await voterAnon(db, u, d, { ranking: [d.ids.B, d.ids.A, d.ids.C] })
      await fermer(db, U_AUTEUR, d)
      await expect(db.exec(RB_ANONYME)).rejects.toThrow(/1 décision\(s\) anonyme\(s\) du lot 6/)
      await db.exec('rollback')
      await db.query(`delete from public.decisions where id = $1`, [d.id])

      await db.exec(ROLLBACK_BAR1316)
      await db.exec(ROLLBACK_BAR921)
      await db.exec(ROLLBACK_MULTI_GROUPE)
      await db.exec(RB_ANONYME)
      expect(await empreinte(db)).toEqual(await empreinte(avant))
      // Le nominatif du lot 6 et l'anonyme du lot 5 fonctionnent toujours ; l'anonyme du lot 6 est refusé.
      await voterNomi(db, uid(2), nomi, { ranking: [nomi.ids.C, nomi.ids.A, nomi.ids.B] })
      await fermer(db, U_AUTEUR, nomi)
      expect((await resultat(db, nomi))!.verdict).toBe('selected')
      await refus(creer(db, 'ranking', ['A', 'B', 'C']), 'decision_privacy_system_unavailable')
      const c = await creer(db, 'choice', ['A', 'B', 'C'])
      for (const u of [uid(2), uid(3), uid(4)]) await voterAnon(db, u, c, { options: [c.ids.B] })
      await fermer(db, U_AUTEUR, c)
      expect((await resultat(db, c))!.verdict).toBe('selected')
      // Rejouer la migration (puis le multi-groupe, BAR-1168) redonne exactement le même schéma.
      await db.exec(read(`supabase/migrations/${LOT6_ANONYME}`))
      for (const f of MULTI_GROUPE) await db.exec(read(`supabase/migrations/${f}`))
      await db.exec(UN_GROUPE)
      expect(await empreinte(db)).toEqual(apres)
    } finally {
      await avant.close()
      await db.close()
    }
  }, 240_000)
})

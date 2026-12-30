// @vitest-environment node
// Tests BAR-877 : Décisions lot 6 côté base, mode nominatif.
// Mentions (majority_judgment), Classer (ranking), Élimination (elimination) :
// bornes B4, bulletin complet B3 (RPC et écriture directe), calcul (vecteurs de
// Rached rejoués par les vraies RPC, puis comparaison à l'oracle sur des tirages
// à graine fixe), cycle de vie, B7 / L6-9 (bulletins des autres invisibles pendant
// le vote, participation sans contenu), droits, retour arrière.
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées dans
// l'ordre de la CLI ; appels sous le rôle authenticated, comme l'app.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  MENTIONS,
  type Mention,
  computeElimination,
  computeMentions,
  computeRanking,
  mentionCountersFromBallots,
  pairCountersFromBallots,
  rankCountersFromBallots,
} from '../decisions-lot6/oracle'
import vecteurs from '../decisions-lot6/vecteurs.json'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const LOT6_NOMINATIF = '20261225020100_decisions_lot6_nominatif.sql'
const AVANT_LOT6 = MIGRATIONS.filter((f) => f < LOT6_NOMINATIF)
const RB_NOMINATIF = read('supabase/rollback/20261225020100_decisions_lot6_nominatif_rollback.sql')
const RB_TYPES = read('supabase/rollback/20261225020000_decisions_lot6_types_rollback.sql')
const RB_ANONYME = read('supabase/rollback/20261225020200_decisions_lot6_anonyme_rollback.sql')
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui du lot 6.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')

const uid = (n: number) => `00000000-0000-0000-0000-000000877${String(n).padStart(3, '0')}`
const MEMBRES_ACTIFS = [1, 2, 3, 4, 5, 6].map(uid)
const U_AUTEUR = MEMBRES_ACTIFS[0]
const U_ADMIN = MEMBRES_ACTIFS[5]
const U_ANCIEN = uid(9)
const email = (u: string) => `m${Number(u.slice(-3))}@bar877.test`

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

async function refus(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toThrow(new RegExp(`^${code}$`))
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
interface Decision {
  id: string
  version: string
  /** libellé → identifiant d'option, dans l'ordre des positions */
  ids: Record<string, string>
  labels: string[]
}

async function versionCourante(db: PGlite, id: string) {
  const version = (await val<string>(db, `select public.decision_latest_version_id($1) as v`, [id]))!
  const { rows } = await db.query<{ id: string; label: string }>(
    `select id, label from public.decision_options where version_id = $1 order by position`,
    [version]
  )
  return {
    version,
    ids: Object.fromEntries(rows.map((r) => [r.label, r.id])),
    labels: rows.map((r) => r.label),
  }
}

async function creer(
  db: PGlite,
  systeme: Systeme | 'choice',
  labels: string[],
  opts: {
    autoClose?: boolean
    deadline?: string | null
    who?: string
    privacy?: 'nominative' | 'anonymous'
  } = {}
): Promise<Decision> {
  const id = await as(db, opts.who ?? U_AUTEUR, async () =>
    val<string>(
      db,
      `select (public.create_decision(
         p_title => 'Décision', p_subject => 'options', p_vote_system => $1::public.decision_vote_system,
         p_privacy => $2::public.decision_privacy, p_versions => $3::jsonb,
         p_auto_close_when_all_voted => $4, p_deadline => $5::timestamptz)).id as v`,
      [
        systeme,
        opts.privacy ?? 'nominative',
        JSON.stringify([{ title: 'Version 1', options: labels.map((label) => ({ label })) }]),
        opts.autoClose ?? false,
        opts.deadline === undefined ? enJours(7) : opts.deadline,
      ]
    )
  )
  return { id: id!, ...(await versionCourante(db, id!)) }
}

const voter = (db: PGlite, who: string, d: Decision, choice: unknown, version = d.version) =>
  as(db, who, () =>
    db.query(`select public.cast_decision_ballot($1, $2, $3::jsonb)`, [
      d.id,
      version,
      choice === undefined ? null : JSON.stringify(choice),
    ])
  )

const fermer = (db: PGlite, who: string, d: Decision) =>
  as(db, who, () => db.query(`select (public.close_decision($1)).verdict`, [d.id]))

interface Resultat {
  verdict: string
  tally: Record<string, unknown>
  voters_count: number
  non_voters_count: number
  close_reason: string
}
const resultat = async (db: PGlite, d: Decision) =>
  (await db.query<Resultat>(`select * from public.decision_results where decision_id = $1`, [d.id]))
    .rows[0] ?? null

/** Bulletins enregistrés (lecture propriétaire, hors RLS). */
const bulletins = async (db: PGlite, d: Decision) =>
  (
    await db.query<{ voter_email: string; choice: unknown }>(
      `select voter_email, choice from public.decision_votes where decision_id = $1 order by voter_email`,
      [d.id]
    )
  ).rows

const mention = (label: string): Mention => {
  const i = MENTIONS.indexOf(label as (typeof MENTIONS)[number])
  if (i < 0) throw new Error(`mention inconnue : ${label}`)
  return i as Mention
}

const VERDICT: Record<string, string> = {
  winner: 'selected',
  tie: 'tie',
  rejected_all: 'rejected',
  none: 'no_result',
}

interface OptionTally {
  option_id: string
  rank: number | null
  majority_mention?: number | null
  profile?: number[]
  points?: number
  first_places?: number | null
}
interface Tour {
  round: number
  points: { option_id: string; points: number }[]
  eliminated_option_ids: string[]
  reason: string
  duel: { option_id: string; votes: number }[] | null
}

function verifierVerdict(
  d: Decision,
  r: Resultat,
  attendu: { kind: string; option?: string; options?: string[]; best?: string[]; mention?: string }
) {
  const lab = (ids: unknown) => (ids as string[]).map((id) => d.labels.find((l) => d.ids[l] === id))
  expect(r.verdict).toBe(VERDICT[attendu.kind])
  if (attendu.kind === 'winner') expect(lab(r.tally.top_option_ids)).toEqual([attendu.option])
  if (attendu.kind === 'tie') expect(lab(r.tally.top_option_ids)).toEqual(attendu.options)
  if (attendu.kind === 'rejected_all') {
    expect(r.tally.top_option_ids).toEqual([])
    expect(lab(r.tally.best_option_ids)).toEqual(attendu.best)
    expect(r.tally.best_mention).toBe(mention(attendu.mention!))
  }
}

// ---------------------------------------------------------------------------
// Vecteurs du cadrage (BAR-880), rejoués par les RPC
// ---------------------------------------------------------------------------
describe('BAR-877 vecteurs du cadrage, mode nominatif (création, cast_decision_ballot, close_decision)', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  for (const cas of vecteurs.mentions) {
    it(`${cas.id} — ${cas.regle}`, async () => {
      const d = await creer(db, 'majority_judgment', cas.options)
      const parOption = cas.mentions as Record<string, string[]>
      const nVotants = parOption[cas.options[0]].length
      for (let v = 0; v < nVotants; v++) {
        const choice = {
          mentions: Object.fromEntries(cas.options.map((o) => [d.ids[o], mention(parOption[o][v])])),
        }
        await voter(db, MEMBRES_ACTIFS[v], d, choice)
      }
      await fermer(db, U_AUTEUR, d)
      const r = (await resultat(db, d))!
      const att = cas.attendu as {
        verdict: { kind: string; option?: string; options?: string[]; best?: string[]; mention?: string }
        majorite?: Record<string, string>
        soutienGagnant?: number
        ordre?: string[]
      }
      verifierVerdict(d, r, att.verdict)
      expect(r.tally.voters).toBe(nVotants)
      expect(r.voters_count).toBe(nVotants)
      const options = r.tally.options as OptionTally[]
      const lab = (id: string) => d.labels.find((l) => d.ids[l] === id)
      if (att.majorite)
        for (const [o, m] of Object.entries(att.majorite))
          expect(options.find((x) => x.option_id === d.ids[o])!.majority_mention).toBe(mention(m))
      if (att.soutienGagnant !== undefined) expect(r.tally.winner_support).toBe(att.soutienGagnant)
      if (att.ordre) expect(options.map((x) => lab(x.option_id))).toEqual(att.ordre)
      // Profil = nombre de votants par mention, pour chaque option.
      for (const o of cas.options) {
        const profil = [0, 0, 0, 0, 0, 0]
        for (const lbl of parOption[o]) profil[mention(lbl)]++
        expect(options.find((x) => x.option_id === d.ids[o])!.profile).toEqual(profil)
      }
    })
  }

  for (const cas of vecteurs.classer) {
    it(`${cas.id} — ${cas.regle}`, async () => {
      const d = await creer(db, 'ranking', cas.options)
      for (const [v, b] of cas.bulletins.entries())
        await voter(db, MEMBRES_ACTIFS[v], d, { ranking: b.map((o) => d.ids[o]) })
      await fermer(db, U_AUTEUR, d)
      const r = (await resultat(db, d))!
      const att = cas.attendu as {
        verdict: { kind: string; option?: string; options?: string[] }
        points?: Record<string, number>
        premieresPlaces?: Record<string, number>
        maxPoints?: number
        classement?: string[][]
      }
      verifierVerdict(d, r, att.verdict)
      const options = r.tally.options as OptionTally[]
      const lab = (id: string) => d.labels.find((l) => d.ids[l] === id)!
      if (att.points)
        for (const [o, p] of Object.entries(att.points))
          expect(options.find((x) => x.option_id === d.ids[o])!.points).toBe(p)
      if (att.premieresPlaces)
        for (const [o, p] of Object.entries(att.premieresPlaces))
          expect(options.find((x) => x.option_id === d.ids[o])!.first_places).toBe(p)
      if (att.maxPoints !== undefined) expect(r.tally.max_points).toBe(att.maxPoints)
      if (att.classement) {
        // Groupes d'ex æquo, dans l'ordre du classement final (rang de compétition).
        const groupes: string[][] = []
        let rang: number | null = null
        for (const x of options) {
          if (x.rank !== rang) groupes.push([])
          rang = x.rank
          groupes[groupes.length - 1].push(lab(x.option_id))
        }
        expect(groupes).toEqual(att.classement)
      }
    })
  }

  for (const cas of vecteurs.elimination) {
    it(`${cas.id} — ${cas.regle}`, async () => {
      const d = await creer(db, 'elimination', cas.options)
      for (const [v, b] of cas.bulletins.entries())
        await voter(db, MEMBRES_ACTIFS[v], d, { ranking: b.map((o) => d.ids[o]) })
      await fermer(db, U_AUTEUR, d)
      const r = (await resultat(db, d))!
      const att = cas.attendu as {
        verdict: { kind: string; option?: string; options?: string[] }
        tours?: { points: Record<string, number>; elimine: string[] }[]
        duelFinal?: { adversaire: string; pour: number; contre: number }
        eliminesParTour?: string[][]
      }
      verifierVerdict(d, r, att.verdict)
      const lab = (id: string) => d.labels.find((l) => d.ids[l] === id)!
      const tours = r.tally.rounds as Tour[]
      expect(r.tally.final_round).toBe(tours.length)
      if (att.tours) {
        expect(tours).toHaveLength(att.tours.length)
        att.tours.forEach((t, k) => {
          expect(tours[k].round).toBe(k + 1)
          expect(Object.fromEntries(tours[k].points.map((p) => [lab(p.option_id), p.points]))).toEqual(
            t.points
          )
          expect(tours[k].eliminated_option_ids.map(lab)).toEqual(t.elimine)
        })
      }
      if (att.eliminesParTour)
        expect(tours.map((t) => t.eliminated_option_ids.map(lab))).toEqual(att.eliminesParTour)
      if (att.duelFinal) {
        const f = r.tally.final_duel as {
          option_id: string
          opponent_option_id: string
          for: number
          against: number
        }
        expect(lab(f.option_id)).toBe(att.verdict.option)
        expect(lab(f.opponent_option_id)).toBe(att.duelFinal.adversaire)
        expect([f.for, f.against]).toEqual([att.duelFinal.pour, att.duelFinal.contre])
      }
    })
  }

  it('Élimination : motif de chaque tour (E1, E3, E4, E5, E6, E7, E8)', async () => {
    const motifs: Record<string, string[]> = {
      E1: ['fewest_points', 'fewest_points', 'final_duel'],
      E3: ['lost_duel', 'final_duel'],
      E4: ['tied_duel'],
      E5: ['tied_several'],
      E6: ['tied_duel', 'final_duel'],
      E7: ['tie'],
      E8: ['fewest_points', 'tie'],
    }
    for (const [id, attendus] of Object.entries(motifs)) {
      const cas = vecteurs.elimination.find((c) => c.id === id)!
      const d = await creer(db, 'elimination', cas.options)
      for (const [v, b] of cas.bulletins.entries())
        await voter(db, MEMBRES_ACTIFS[v], d, { ranking: b.map((o) => d.ids[o]) })
      await fermer(db, U_AUTEUR, d)
      const r = (await resultat(db, d))!
      const tours = r.tally.rounds as Tour[]
      expect(
        tours.map((t) => t.reason),
        id
      ).toEqual(attendus)
      for (const t of tours) {
        if (t.reason === 'lost_duel' || t.reason === 'tied_duel') expect(t.duel, id).toHaveLength(2)
        else expect(t.duel, id).toBeNull()
      }
      // Sans duel final (rév. 3, Q3) : E4, E5.
      if (id === 'E4' || id === 'E5') expect(r.tally.final_duel).toBeNull()
    }
    // E3 : C perd son duel contre B (1 contre 2).
    const e3 = vecteurs.elimination.find((c) => c.id === 'E3')!
    const d = await creer(db, 'elimination', e3.options)
    for (const [v, b] of e3.bulletins.entries())
      await voter(db, MEMBRES_ACTIFS[v], d, { ranking: b.map((o) => d.ids[o]) })
    await fermer(db, U_AUTEUR, d)
    const duel = ((await resultat(db, d))!.tally.rounds as Tour[])[0].duel!
    expect(duel).toEqual([
      { option_id: d.ids.B, votes: 2 },
      { option_id: d.ids.C, votes: 1 },
    ])
  })

  it('aucun vote : aucun résultat (B6), pour les trois systèmes', async () => {
    for (const s of SYSTEMES) {
      const d = await creer(db, s, ['A', 'B', 'C'])
      await fermer(db, U_AUTEUR, d)
      const r = (await resultat(db, d))!
      expect(r.verdict, s).toBe('no_result')
      expect(r.tally.voters).toBe(0)
      expect(r.tally.top_option_ids).toEqual([])
    }
  })
})

// ---------------------------------------------------------------------------
// Calcul SQL comparé à l'oracle, tirages à graine fixe (aucun hasard, aucune date)
// ---------------------------------------------------------------------------
describe('BAR-877 calcul SQL = oracle de Rached sur 600 tirages (3 à 10 options, 1 à 9 votants)', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  // Générateur congruentiel à graine fixe (mêmes tirages à chaque exécution).
  let graine = 877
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
  const opts = (labels: string[]) =>
    JSON.stringify(labels.map((l, i) => ({ option_id: l, position: i + 1, label: l, date_at: null })))
  const sorte = { winner: 'selected', tie: 'tie', rejected_all: 'rejected', none: 'no_result' } as const

  it('Mentions', async () => {
    for (let t = 0; t < 200; t++) {
      const labels = lettres.slice(0, 3 + alea(8))
      const nVotants = 1 + alea(9)
      // Mentions resserrées sur 3 valeurs une fois sur deux : plus d'égalités.
      const etendue = alea(2) === 0 ? 6 : 3
      const ballots = Array.from({ length: nVotants }, () =>
        Object.fromEntries(labels.map((o) => [o, (alea(etendue) + (etendue === 3 ? alea(2) : 0)) as Mention]))
      )
      const c = mentionCountersFromBallots(labels, ballots)
      const o = computeMentions(labels, c)
      const r = (
        await db.query<{ verdict: string; tally: Record<string, unknown> }>(
          `select * from private.decision_mj_result($1::jsonb, $2::integer[], $3)`,
          [opts(labels), labels.flatMap((l) => c[l]), nVotants]
        )
      ).rows[0]
      expect(r.verdict, `tirage ${t}`).toBe(sorte[o.verdict.kind])
      expect(
        (r.tally.options as OptionTally[]).map((x) => x.option_id),
        `tirage ${t}`
      ).toEqual(o.order)
      if (o.verdict.kind === 'winner') {
        expect(r.tally.top_option_ids).toEqual([o.verdict.option])
        expect(r.tally.winner_support).toBe(o.winnerSupport)
      }
      if (o.verdict.kind === 'tie') expect(r.tally.top_option_ids).toEqual(o.verdict.options)
      if (o.verdict.kind === 'rejected_all') {
        expect(r.tally.best_option_ids).toEqual(o.verdict.best)
        expect(r.tally.best_mention).toBe(o.verdict.mention)
      }
      for (const x of r.tally.options as OptionTally[])
        expect(x.majority_mention).toBe(o.majority[x.option_id])
    }
  })

  it('Classer', async () => {
    for (let t = 0; t < 200; t++) {
      const labels = lettres.slice(0, 3 + alea(8))
      const nVotants = 1 + alea(9)
      const ballots = Array.from({ length: nVotants }, () => melange(labels))
      const c = rankCountersFromBallots(labels, ballots)
      const o = computeRanking(labels, c)
      const r = (
        await db.query<{ verdict: string; tally: Record<string, unknown> }>(
          `select * from private.decision_ranking_result($1::jsonb, $2::integer[], $3, false)`,
          [opts(labels), labels.flatMap((l) => c[l]), nVotants]
        )
      ).rows[0]
      expect(r.verdict, `tirage ${t}`).toBe(sorte[o.verdict.kind])
      if (o.verdict.kind === 'winner') expect(r.tally.top_option_ids).toEqual([o.verdict.option])
      if (o.verdict.kind === 'tie') expect(r.tally.top_option_ids).toEqual(o.verdict.options)
      expect(r.tally.max_points).toBe(o.maxPoints)
      for (const x of r.tally.options as OptionTally[]) {
        expect(x.points).toBe(o.points[x.option_id])
        expect(x.first_places).toBe(o.firstPlaces[x.option_id])
      }
      // Sous la 1re place, ordre par points décroissants (rév. 3, Q4).
      const pts = (r.tally.options as OptionTally[]).filter((x) => x.rank !== 1).map((x) => x.points!)
      expect(pts).toEqual([...pts].sort((a, b) => b - a))
    }
  })

  it('Élimination', async () => {
    for (let t = 0; t < 200; t++) {
      const labels = lettres.slice(0, 3 + alea(8))
      const nVotants = 1 + alea(9)
      const ballots = Array.from({ length: nVotants }, () => melange(labels))
      const p = pairCountersFromBallots(labels, ballots)
      const o = computeElimination(labels, p)
      const r = (
        await db.query<{ verdict: string; tally: Record<string, unknown> }>(
          `select * from private.decision_elimination_result($1::jsonb, $2::integer[], $3)`,
          [opts(labels), labels.flatMap((a) => labels.map((b) => (a === b ? 0 : p[a][b]))), nVotants]
        )
      ).rows[0]
      expect(r.verdict, `tirage ${t}`).toBe(sorte[o.verdict.kind])
      if (o.verdict.kind === 'winner') expect(r.tally.top_option_ids).toEqual([o.verdict.option])
      if (o.verdict.kind === 'tie') expect(r.tally.top_option_ids).toEqual(o.verdict.options)
      const tours = r.tally.rounds as Tour[]
      expect(
        tours.map((x) => x.eliminated_option_ids),
        `tirage ${t}`
      ).toEqual(o.rounds.map((x) => x.eliminated))
      tours.forEach((x, k) =>
        expect(Object.fromEntries(x.points.map((y) => [y.option_id, y.points]))).toEqual(o.rounds[k].points)
      )
      if (o.finalDuel)
        expect(r.tally.final_duel).toEqual({
          option_id: (o.verdict as { option: string }).option,
          opponent_option_id: o.finalDuel.opponent,
          for: o.finalDuel.for,
          against: o.finalDuel.against,
        })
      else expect(r.tally.final_duel).toBeNull()
    }
  })
})

// ---------------------------------------------------------------------------
// B4 : bornes des options
// ---------------------------------------------------------------------------
describe('BAR-877 B4 : de 3 à 10 options, imposé par la base', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  const labels = (n: number) => Array.from({ length: n }, (_, i) => `Option ${i + 1}`)

  it('création refusée à 2 et 11 options, acceptée à 3 et 10, pour les trois systèmes', async () => {
    for (const s of SYSTEMES) {
      await refus(creer(db, s, labels(2)), 'decision_options_bounds')
      await refus(creer(db, s, labels(11)), 'decision_options_bounds')
      await refus(creer(db, s, []), 'decision_options_bounds')
      expect((await creer(db, s, labels(3))).labels).toHaveLength(3)
      expect((await creer(db, s, labels(10))).labels).toHaveLength(10)
    }
    // Rien n'est resté d'une création refusée.
    expect(
      await val(
        db,
        `select count(*)::int as v from public.decisions where vote_system::text in ('majority_judgment', 'ranking', 'elimination')`
      )
    ).toBe(6)
  })

  it('nouvelle version : mêmes bornes', async () => {
    for (const s of SYSTEMES) {
      const d = await creer(db, s, labels(3))
      for (const n of [2, 11])
        await refus(
          as(db, U_AUTEUR, () =>
            db.query(`select public.add_decision_version($1, $2::jsonb)`, [
              d.id,
              JSON.stringify({ title: 'V2', options: labels(n).map((label) => ({ label })) }),
            ])
          ),
          'decision_options_bounds'
        )
    }
  })

  it('écriture directe : 11e option, position au-delà de 10, suppression sous 3 et option sans libellé refusées', async () => {
    for (const s of SYSTEMES) {
      const d10 = await creer(db, s, labels(10))
      await refus(
        as(db, U_AUTEUR, () =>
          db.query(
            `insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 11, 'X')`,
            [d10.id, d10.version]
          )
        ),
        'decision_options_bounds'
      )
      const d3 = await creer(db, s, labels(3))
      await refus(
        as(db, U_AUTEUR, () =>
          db.query(
            `insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 12, 'X')`,
            [d3.id, d3.version]
          )
        ),
        'decision_options_bounds'
      )
      await refus(
        as(db, U_AUTEUR, () =>
          db.query(`delete from public.decision_options where id = $1`, [d3.ids['Option 1']])
        ),
        'decision_options_bounds'
      )
      await refus(
        as(db, U_AUTEUR, () =>
          db.query(
            `insert into public.decision_options (decision_id, version_id, position, date_at) values ($1, $2, 4, now() + interval '9 days')`,
            [d3.id, d3.version]
          )
        ),
        'decision_options_invalid'
      )
      // 4e option à libellé : acceptée, puis on peut redescendre à 3.
      await as(db, U_AUTEUR, () =>
        db.query(
          `insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 4, 'Option 4')`,
          [d3.id, d3.version]
        )
      )
      await as(db, U_AUTEUR, () =>
        db.query(`delete from public.decision_options where id = $1`, [d3.ids['Option 1']])
      )
      expect(
        await val(db, `select count(*)::int as v from public.decision_options where version_id = $1`, [
          d3.version,
        ])
      ).toBe(3)
    }
  })

  it('version hors bornes (née d’écritures directes) : aucun bulletin accepté', async () => {
    const d = await creer(db, 'ranking', labels(3))
    // Le créateur publie une version vide par écriture directe : elle ne reçoit aucun vote.
    const v2 = await as(db, U_AUTEUR, async () =>
      val<string>(
        db,
        `insert into public.decision_versions (decision_id, title) values ($1, 'V2') returning id as v`,
        [d.id]
      )
    )
    await as(db, U_AUTEUR, () =>
      db.query(
        `insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 1, 'Seule')`,
        [d.id, v2]
      )
    )
    const seule = (await val<string>(
      db,
      `select id as v from public.decision_options where version_id = $1`,
      [v2]
    ))!
    await refus(voter(db, uid(3), d, { ranking: [seule] }, v2!), 'decision_options_invalid')
  })
})

// ---------------------------------------------------------------------------
// B3 : bulletin complet, refus sans trace
// ---------------------------------------------------------------------------
describe('BAR-877 B3 : bulletin incomplet ou invalide refusé, par la RPC et en écriture directe', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  const R = vecteurs.bulletinsRefuses
  const CODE_CLASSEMENT: Record<string, string> = {
    vide: 'decision_choice_required',
    'partiel (2 sur 3)': 'decision_choice_incomplete',
    doublon: 'decision_ranking_duplicate',
    'option étrangère': 'decision_choice_unknown_option',
    'option en trop': 'decision_choice_unknown_option',
    'même option partout': 'decision_ranking_duplicate',
    absent: 'decision_choice_invalid',
    "texte au lieu d'une liste": 'decision_choice_invalid',
  }
  const CODE_MENTIONS: Record<string, string> = {
    'mention manquante': 'decision_choice_incomplete',
    'option étrangère': 'decision_choice_unknown_option',
    'mention absente': 'decision_mention_out_of_range',
    'mention inconnue': 'decision_mention_out_of_range',
    'bulletin vide': 'decision_choice_required',
  }
  const enIds = (d: Decision, b: unknown) =>
    Array.isArray(b) ? b.map((o: string) => d.ids[o] ?? o) : (b as unknown)

  for (const systeme of ['ranking', 'elimination'] as const) {
    it(`${systeme} : bulletinsRefuses rejoués, aucun bulletin créé ni modifié`, async () => {
      const d = await creer(db, systeme, R.classementOptions)
      const valide = { ranking: ['B', 'A', 'C'].map((o) => d.ids[o]) }
      await voter(db, uid(2), d, valide)
      const avant = await bulletins(db, d)
      for (const cas of R.classement) {
        const choice = { ranking: enIds(d, cas.bulletin) }
        // Un nouveau votant et un votant qui modifie : même refus, aucune trace.
        await refus(voter(db, uid(3), d, choice), CODE_CLASSEMENT[cas.cas])
        await refus(voter(db, uid(2), d, choice), CODE_CLASSEMENT[cas.cas])
      }
      expect(await bulletins(db, d)).toEqual(avant)

      const d10 = await creer(db, systeme, R.classement10.options)
      await refus(
        voter(db, uid(3), d10, { ranking: R.classement10.bulletin.map((o) => d10.ids[o]) }),
        'decision_choice_incomplete'
      )
      expect(await bulletins(db, d10)).toEqual([])
    })

    it(`${systeme} : doublons déguisés, autres versions et autres systèmes refusés`, async () => {
      const d = await creer(db, systeme, ['A', 'B', 'C'])
      const autre = await creer(db, systeme, ['A', 'B', 'C'])
      const [a, b, c] = ['A', 'B', 'C'].map((o) => d.ids[o])
      const cas: [unknown, string][] = [
        [{ ranking: [a, b, c.toUpperCase()] }, 'decision_choice_unknown_option'],
        [{ ranking: [a, b, `{${c}}`] }, 'decision_choice_unknown_option'],
        [{ ranking: [a, b, ` ${c} `] }, 'decision_choice_unknown_option'],
        [{ ranking: [a, a.toUpperCase(), b] }, 'decision_choice_unknown_option'],
        [{ ranking: [a, b, autre.ids.C] }, 'decision_choice_unknown_option'],
        [{ ranking: [a, b, 3] }, 'decision_choice_invalid'],
        [{ ranking: [a, b, c], extra: true }, 'decision_choice_invalid'],
        [{ ranking: { 0: a, 1: b, 2: c } }, 'decision_choice_invalid'],
        [{ mentions: { [a]: 1, [b]: 2, [c]: 3 } }, 'decision_choice_invalid'],
        [{ options: [a] }, 'decision_choice_invalid'],
        [undefined, 'decision_choice_required'],
        [{}, 'decision_choice_invalid'],
      ]
      for (const [choice, code] of cas) await refus(voter(db, uid(3), d, choice), code)
      expect(await bulletins(db, d)).toEqual([])
    })
  }

  it('Mentions : bulletinsRefuses rejoués, mentions hors échelle et doublons déguisés refusés', async () => {
    const d = await creer(db, 'majority_judgment', R.mentionsOptions)
    const [a, b, c] = R.mentionsOptions.map((o) => d.ids[o])
    await voter(db, uid(2), d, { mentions: { [a]: 4, [b]: 2, [c]: 0 } })
    const avant = await bulletins(db, d)
    for (const cas of R.mentions) {
      const entree = cas.bulletin as Record<string, string | null>
      const choice = {
        mentions: Object.fromEntries(
          Object.entries(entree).map(([o, m]) => [
            d.ids[o] ?? o,
            m === null ? null : MENTIONS.includes(m as (typeof MENTIONS)[number]) ? mention(m) : m,
          ])
        ),
      }
      await refus(voter(db, uid(3), d, choice), CODE_MENTIONS[cas.cas])
      await refus(voter(db, uid(2), d, choice), CODE_MENTIONS[cas.cas])
    }
    const cas: [unknown, string][] = [
      [{ mentions: { [a]: -1, [b]: 2, [c]: 3 } }, 'decision_mention_out_of_range'],
      [{ mentions: { [a]: 6, [b]: 2, [c]: 3 } }, 'decision_mention_out_of_range'],
      [{ mentions: { [a]: 2.5, [b]: 2, [c]: 3 } }, 'decision_mention_out_of_range'],
      [{ mentions: { [a]: '4', [b]: 2, [c]: 3 } }, 'decision_mention_out_of_range'],
      [{ mentions: { [a]: true, [b]: 2, [c]: 3 } }, 'decision_mention_out_of_range'],
      [{ mentions: { [a]: 1, [b]: 2, [c.toUpperCase()]: 3 } }, 'decision_choice_unknown_option'],
      [{ mentions: { [a]: 1, [b]: 2, [`{${c}}`]: 3 } }, 'decision_choice_unknown_option'],
      [{ mentions: [a, b, c] }, 'decision_choice_invalid'],
      [{ ranking: [a, b, c] }, 'decision_choice_invalid'],
      [{ mentions: { [a]: 1, [b]: 2, [c]: 3 }, autre: 1 }, 'decision_choice_invalid'],
    ]
    for (const [choice, code] of cas) await refus(voter(db, uid(3), d, choice), code)
    // 1.0 : texte JSON « 1.0 », refusé (jsonb garde l'échelle du nombre).
    await refus(
      as(db, uid(3), () =>
        db.query(`select public.cast_decision_ballot($1, $2, $3::jsonb)`, [
          d.id,
          d.version,
          `{"mentions": {"${a}": 1.0, "${b}": 2, "${c}": 3}}`,
        ])
      ),
      'decision_mention_out_of_range'
    )
    expect(await bulletins(db, d)).toEqual(avant)
  })

  it('écriture directe dans decision_votes (REST) : mêmes contrôles, en insertion comme en modification', async () => {
    for (const s of SYSTEMES) {
      const d = await creer(db, s, ['A', 'B', 'C'])
      const [a, b, c] = ['A', 'B', 'C'].map((o) => d.ids[o])
      const partiel = s === 'majority_judgment' ? { mentions: { [a]: 3, [b]: 3 } } : { ranking: [a, b] }
      const complet =
        s === 'majority_judgment' ? { mentions: { [a]: 3, [b]: 3, [c]: 1 } } : { ranking: [a, b, c] }
      await refus(
        as(db, uid(4), () =>
          db.query(
            `insert into public.decision_votes (decision_id, version_id, user_id, choice) values ($1, $2, $3, $4::jsonb)`,
            [d.id, d.version, uid(4), JSON.stringify(partiel)]
          )
        ),
        'decision_choice_incomplete'
      )
      await as(db, uid(4), () =>
        db.query(
          `insert into public.decision_votes (decision_id, version_id, user_id, choice) values ($1, $2, $3, $4::jsonb)`,
          [d.id, d.version, uid(4), JSON.stringify(complet)]
        )
      )
      await refus(
        as(db, uid(4), () =>
          db.query(`update public.decision_votes set choice = $2::jsonb where decision_id = $1`, [
            d.id,
            JSON.stringify(partiel),
          ])
        ),
        'decision_choice_incomplete'
      )
      await refus(
        as(db, uid(4), () =>
          db.query(
            `update public.decision_votes set choice = null, vote = 'approve' where decision_id = $1`,
            [d.id]
          )
        ),
        'decision_choice_invalid'
      )
      expect((await bulletins(db, d)).map((x) => x.choice)).toEqual([complet])
    }
  })
})

// ---------------------------------------------------------------------------
// Cycle de vie (B6) et droits
// ---------------------------------------------------------------------------
describe('BAR-877 cycle de vie : modification, retrait, nouvelle version, clôtures, refus', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  it('modification : le bulletin complet renvoyé remplace l’ancien ; retrait par retract_decision_vote', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    await voter(db, uid(2), d, { ranking: [d.ids.A, d.ids.B, d.ids.C] })
    await voter(db, uid(2), d, { ranking: [d.ids.C, d.ids.B, d.ids.A] })
    expect((await bulletins(db, d)).map((x) => x.choice)).toEqual([{ ranking: [d.ids.C, d.ids.B, d.ids.A] }])
    await voter(db, uid(3), d, { ranking: [d.ids.C, d.ids.A, d.ids.B] })
    expect(
      await as(db, uid(3), () =>
        val(db, `select public.retract_decision_vote($1, $2) as v`, [d.id, d.version])
      )
    ).toBe(true)
    // Bulletin vide : refusé, ce n'est pas un retrait pour ces systèmes.
    await refus(voter(db, uid(2), d, { ranking: [] }), 'decision_choice_required')
    expect(await bulletins(db, d)).toHaveLength(1)
    await fermer(db, U_AUTEUR, d)
    const r = (await resultat(db, d))!
    expect(r.tally.voters).toBe(1)
    expect(r.tally.top_option_ids).toEqual([d.ids.C])
  })

  it('nouvelle version : votes remis à zéro, calcul sur la dernière version seulement', async () => {
    const d = await creer(db, 'majority_judgment', ['A', 'B', 'C'])
    await voter(db, uid(2), d, { mentions: { [d.ids.A]: 5, [d.ids.B]: 0, [d.ids.C]: 0 } })
    await as(db, U_AUTEUR, () =>
      db.query(`select public.add_decision_version($1, $2::jsonb)`, [
        d.id,
        JSON.stringify({ title: 'V2', options: ['A', 'B', 'C'].map((label) => ({ label })) }),
      ])
    )
    await refus(
      voter(db, uid(3), d, { mentions: { [d.ids.A]: 5, [d.ids.B]: 0, [d.ids.C]: 0 } }),
      'decision_version_outdated'
    )
    const v2 = { id: d.id, ...(await versionCourante(db, d.id)) }
    expect(
      await as(db, uid(3), () => db.query(`select * from public.decision_voters($1)`, [d.id]))
    ).toMatchObject({ rows: [] })
    await voter(db, uid(3), v2, { mentions: { [v2.ids.A]: 0, [v2.ids.B]: 4, [v2.ids.C]: 0 } })
    await fermer(db, U_AUTEUR, v2)
    const r = (await resultat(db, v2))!
    expect(r.tally.voters).toBe(1)
    expect(r.tally.top_option_ids).toEqual([v2.ids.B])
  })

  it('refus après la clôture et après l’échéance (vote, modification, retrait) ; membre inactif refusé', async () => {
    const d = await creer(db, 'elimination', ['A', 'B', 'C'])
    const b = { ranking: [d.ids.A, d.ids.B, d.ids.C] }
    await refus(voter(db, U_ANCIEN, d, b), 'decision_vote_not_member')
    await voter(db, uid(2), d, b)
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [d.id])
    await refus(voter(db, uid(3), d, b), 'decision_deadline_passed')
    await refus(voter(db, uid(2), d, { ranking: [d.ids.C, d.ids.B, d.ids.A] }), 'decision_deadline_passed')
    await refus(
      as(db, uid(2), () => db.query(`select public.retract_decision_vote($1, $2)`, [d.id, d.version])),
      'decision_deadline_passed'
    )
    expect(await val(db, `select public.decisions_close_due() as v`)).toBeGreaterThanOrEqual(1)
    const r = (await resultat(db, d))!
    expect([r.close_reason, r.verdict, r.voters_count]).toEqual(['auto_deadline', 'selected', 1])
    await refus(voter(db, uid(3), d, b), 'decision_closed')
    // Verdict figé.
    await refus(
      db.query(`update public.decision_results set verdict = 'tie' where decision_id = $1`, [d.id]),
      'decision_result_frozen'
    )
  })

  it('clôture automatique quand tous les membres actifs ont voté un bulletin complet', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'], { autoClose: true })
    for (const u of MEMBRES_ACTIFS.slice(0, -1))
      await voter(db, u, d, { ranking: [d.ids.B, d.ids.A, d.ids.C] })
    expect(await resultat(db, d)).toBeNull()
    await voter(db, MEMBRES_ACTIFS.at(-1)!, d, { ranking: [d.ids.A, d.ids.B, d.ids.C] })
    const r = (await resultat(db, d))!
    expect([r.close_reason, r.voters_count, r.non_voters_count]).toEqual(['auto_all_voted', 6, 0])
    expect(r.tally.top_option_ids).toEqual([d.ids.B])
  })

  it('système et réglages verrouillés dès le 1er vote', async () => {
    const d = await creer(db, 'majority_judgment', ['A', 'B', 'C'])
    await voter(db, uid(2), d, { mentions: { [d.ids.A]: 3, [d.ids.B]: 3, [d.ids.C]: 3 } })
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(`update public.decisions set vote_system = 'ranking' where id = $1`, [d.id])
      ),
      'decision_vote_system_locked'
    )
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(`update public.decisions set auto_close_when_all_voted = true where id = $1`, [d.id])
      ),
      'decision_settings_locked'
    )
    await refus(
      as(db, U_AUTEUR, () => db.query(`delete from public.decision_options where id = $1`, [d.ids.A])),
      'decision_version_locked'
    )
  })

  it('le calcul et les fonctions internes ne sont pas appelables par les rôles de l’API', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    await refus(
      as(db, uid(2), () => db.query(`select public.decision_compute_result($1, 'ranking')`, [d.version])),
      'permission denied for function decision_compute_result'
    )
    for (const f of [
      `private.decision_mj_result('[]'::jsonb, '{}'::integer[], 0)`,
      `private.decision_ranking_result('[]'::jsonb, '{}'::integer[], 0, false)`,
      `private.decision_elimination_result('[]'::jsonb, '{}'::integer[], 0)`,
    ]) {
      await expect(as(db, U_ADMIN, () => db.query(`select * from ${f}`))).rejects.toThrow(/permission denied/)
    }
    const acl = await db.query<{ proname: string; acl: string }>(
      `select p.proname, coalesce(p.proacl::text, '') as acl from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private' and p.proname in ('decision_mj_result', 'decision_ranking_result', 'decision_elimination_result')`
    )
    expect(acl.rows).toHaveLength(3)
    for (const r of acl.rows) expect(r.acl).toBe('{postgres=X/postgres}')
  })
})

// ---------------------------------------------------------------------------
// B7 / L6-9 : rien avant la clôture, bulletins des autres invisibles
// ---------------------------------------------------------------------------
describe('BAR-877 L6-9 : pendant le vote, chacun ne lit que son bulletin ; participation sans contenu', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(async () => db?.close())

  const lus = (who: string, d: Decision) =>
    as(
      db,
      who,
      async () =>
        (
          await db.query<{ voter_email: string; choice: unknown }>(
            `select voter_email, choice from public.decision_votes where decision_id = $1 order by voter_email`,
            [d.id]
          )
        ).rows
    )

  for (const s of SYSTEMES) {
    it(`${s} : B ne lit pas le bulletin de A avant la clôture, le lit après ; A lit le sien`, async () => {
      const d = await creer(db, s, ['A', 'B', 'C'])
      const ballot =
        s === 'majority_judgment'
          ? { mentions: { [d.ids.A]: 5, [d.ids.B]: 1, [d.ids.C]: 0 } }
          : { ranking: [d.ids.C, d.ids.A, d.ids.B] }
      await voter(db, uid(2), d, ballot)
      await voter(db, uid(3), d, ballot)

      expect(await lus(uid(2), d)).toEqual([{ voter_email: email(uid(2)), choice: ballot }])
      expect(await lus(uid(4), d)).toEqual([])
      expect(await lus(U_ADMIN, d)).toEqual([]) // admin compris
      // Imbrication depuis decisions (comme un select PostgREST embarqué) : même RLS.
      expect(
        await as(db, uid(4), () =>
          val(
            db,
            `select (select count(*)::int from public.decision_votes v where v.decision_id = x.id) as v
                     from public.decisions x where x.id = $1`,
            [d.id]
          )
        )
      ).toBe(0)

      // Participation : qui a voté, rien d'autre.
      const part = await as(db, uid(4), () => db.query(`select * from public.decision_voters($1)`, [d.id]))
      expect(part.fields.map((f) => f.name)).toEqual(['voter_email'])
      expect(part.rows).toEqual([{ voter_email: email(uid(2)) }, { voter_email: email(uid(3)) }])
      // Rien dans decision_results avant la clôture (B7).
      expect(
        await as(db, uid(4), () =>
          val(db, `select count(*)::int as v from public.decision_results where decision_id = $1`, [d.id])
        )
      ).toBe(0)

      await fermer(db, U_AUTEUR, d)
      expect((await lus(uid(4), d)).map((x) => x.voter_email)).toEqual([email(uid(2)), email(uid(3))])
    })
  }

  it('non-régression : « Choisir une option » garde son résultat provisoire (bulletins lisibles)', async () => {
    const d = await creer(db, 'choice', ['A', 'B', 'C'])
    await voter(db, uid(2), d, { options: [d.ids.A] })
    expect((await lus(uid(4), d)).map((x) => x.voter_email)).toEqual([email(uid(2))])
  })

  it('non-régression : « Pour / Contre » garde son résultat provisoire (bulletins lisibles)', async () => {
    const id = await as(db, U_AUTEUR, async () =>
      val<string>(
        db,
        `select (public.create_decision(
           p_title => 'Décision', p_subject => 'question', p_vote_system => 'approve_reject',
           p_privacy => 'nominative', p_versions => $1::jsonb, p_deadline => $2::timestamptz)).id as v`,
        [JSON.stringify([{ title: 'Version 1' }]), enJours(7)]
      )
    )
    const d = { id: id!, ...(await versionCourante(db, id!)) }
    await as(db, uid(2), () => db.query(`select public.cast_decision_vote($1, 'approve', $2)`, [d.id, d.version]))
    await as(db, uid(3), () => db.query(`select public.cast_decision_vote($1, 'reject', $2)`, [d.id, d.version]))
    // B (uid 4) et l'admin lisent les deux bulletins pendant le vote, comme avant le lot 6.
    for (const lecteur of [uid(4), U_ADMIN])
      expect((await lus(lecteur, d)).map((x) => x.voter_email), lecteur).toEqual([email(uid(2)), email(uid(3))])
    expect(
      await as(db, uid(4), () =>
        val<string>(
          db,
          `select string_agg(vote::text, ',' order by voter_email) as v from public.decision_votes where decision_id = $1`,
          [d.id]
        )
      )
    ).toBe('approve,reject')
  })

  it('anon et membre inactif : rien', async () => {
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    await voter(db, uid(2), d, { ranking: [d.ids.C, d.ids.A, d.ids.B] })
    await fermer(db, U_AUTEUR, d)
    expect(await lus(U_ANCIEN, d)).toEqual([])
    expect(
      (await as(db, U_ANCIEN, () => db.query(`select * from public.decision_voters($1)`, [d.id]))).rows
    ).toEqual([])
    await expect(
      as(db, null, () => db.query(`select * from public.decision_voters($1)`, [d.id]))
    ).rejects.toThrow(/permission denied/)
  })

  it('K4 : une seule policy qui donne la lecture (SELECT ou ALL) sur decision_votes, pour authenticated', async () => {
    const { rows } = await db.query<{ policyname: string; cmd: string; roles: string; permissive: string }>(
      `select policyname, cmd, roles::text as roles, permissive from pg_policies
        where schemaname = 'public' and tablename = 'decision_votes' and cmd in ('SELECT', 'ALL')
          and permissive = 'PERMISSIVE'`
    )
    expect(rows).toEqual([
      { policyname: 'Members can read decision_votes', cmd: 'SELECT', roles: '{authenticated}', permissive: 'PERMISSIVE' },
    ])
    // Aucune policy d'autre rôle qui rouvrirait la lecture. BAR-1168 : une seule
    // policy restrictive, band_isolation (G4), à l'expression exacte : elle ne fait
    // que restreindre au groupe, elle n'ouvre rien.
    const restrictives = await db.query<{ policyname: string; cmd: string; qual: string; with_check: string }>(
      `select policyname, cmd, qual, with_check from pg_policies
        where schemaname = 'public' and tablename = 'decision_votes' and permissive <> 'PERMISSIVE'`
    )
    expect(restrictives.rows).toEqual([
      {
        policyname: 'band_isolation',
        cmd: 'ALL',
        qual: '(band_id = ( SELECT current_band_id() AS current_band_id))',
        with_check: '(band_id = ( SELECT current_band_id() AS current_band_id))',
      },
    ])
    // Ni la RLS ni son forçage ne sont désactivés.
    expect(
      await val(db, `select relrowsecurity as v from pg_class where oid = 'public.decision_votes'::regclass`)
    ).toBe(true)
  })

  it('K4 : la vue decision_current_votes suit la même règle (security_invoker)', async () => {
    expect(
      await val(
        db,
        `select coalesce(array_to_string(reloptions, ','), '') like '%security_invoker=true%' as v
           from pg_class where oid = 'public.decision_current_votes'::regclass`
      )
    ).toBe(true)
    for (const s of SYSTEMES) {
      const d = await creer(db, s, ['A', 'B', 'C'])
      const ballot =
        s === 'majority_judgment'
          ? { mentions: { [d.ids.A]: 4, [d.ids.B]: 2, [d.ids.C]: 1 } }
          : { ranking: [d.ids.B, d.ids.C, d.ids.A] }
      await voter(db, uid(2), d, ballot)
      await voter(db, uid(3), d, ballot)
      const vue = (who: string) =>
        as(
          db,
          who,
          async () =>
            (
              await db.query<{ voter_email: string; choice: unknown }>(
                `select voter_email, choice from public.decision_current_votes where decision_id = $1 order by voter_email`,
                [d.id]
              )
            ).rows
        )
      expect(await vue(uid(2)), s).toEqual([{ voter_email: email(uid(2)), choice: ballot }])
      expect(await vue(uid(4)), s).toEqual([])
      expect(await vue(U_ADMIN), s).toEqual([])
      expect(await vue(U_ANCIEN), s).toEqual([])
      await fermer(db, U_AUTEUR, d)
      expect((await vue(uid(4))).map((x) => x.voter_email), s).toEqual([email(uid(2)), email(uid(3))])
      expect(await vue(U_ANCIEN), s).toEqual([])
    }
  })

  it('decision_ballots_hidden échoue fermée et n’apprend rien de plus que decisions', async () => {
    const hidden = (who: string | null, id: string) =>
      as(db, who, () => val<boolean>(db, `select public.decision_ballots_hidden($1) as v`, [id]))
    const ouverte = await creer(db, 'ranking', ['A', 'B', 'C'])
    const close = await creer(db, 'ranking', ['A', 'B', 'C'])
    await fermer(db, U_AUTEUR, close)
    const choix = await creer(db, 'choice', ['A', 'B', 'C'])
    // Seule une publication peut être un brouillon (decisions_draft_element_review).
    const brouillon = {
      id: (await val<string>(
        db,
        `insert into public.decisions (title, subject, vote_system, status, created_by,
                                       auto_close_when_all_voted, allow_multiple)
         values ('Pub', 'social_post', 'element_review', 'draft', $1, false, false) returning id as v`,
        [U_AUTEUR]
      ))!,
    }

    expect(await hidden(uid(4), ouverte.id)).toBe(true)
    expect(await hidden(uid(4), close.id)).toBe(false)
    expect(await hidden(uid(4), choix.id)).toBe(false)
    // Fermée : brouillon d'un autre, identifiant inconnu, membre inactif.
    expect(await hidden(uid(4), brouillon.id)).toBe(true)
    expect(await hidden(U_AUTEUR, brouillon.id)).toBe(false)
    expect(await hidden(uid(4), '00000000-0000-0000-0000-000000000000')).toBe(true)
    expect(await hidden(U_ANCIEN, close.id)).toBe(true)
    expect(await hidden(U_ANCIEN, choix.id)).toBe(true)
    await expect(hidden(null, close.id)).rejects.toThrow(/permission denied/)
    expect(
      await val(
        db,
        `select p.proacl::text as v from pg_proc p where p.oid = 'public.decision_ballots_hidden(uuid)'::regprocedure`
      )
    ).toBe('{postgres=X/postgres,authenticated=X/postgres}')
  })
})

// ---------------------------------------------------------------------------
// Realtime (BAR-909 remarque 2, BAR-908 suite 3) : aucune table du module
// Décisions ni du schéma private dans une publication. Une table publiée
// enverrait ses lignes (bulletins, participations, compteurs) aux clients
// abonnés, en dehors des RPC. Ajouter une telle table demande la revue de
// Charles, puis la mise à jour de ce test.
// ---------------------------------------------------------------------------
const PUBLICATION = /\b(?:create|alter)\s+publication\b[\s\S]*?(?:;|$)/gi
const PUBLICATION_INTERDITE = /\bfor\s+all\s+tables\b|\btables\s+in\s+schema\b|\bdecision\w*|\bprivate\b/i

/** Instructions de publication qui exposeraient le module Décisions ou le schéma private. */
function publicationsInterdites(sql: string): string[] {
  const sansCommentaires = sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '')
  return [...sansCommentaires.matchAll(PUBLICATION)]
    .map((m) => m[0].replace(/\s+/g, ' ').trim())
    .filter((x) => PUBLICATION_INTERDITE.test(x))
}

describe('BAR-877 Realtime : ni bulletins, ni participations, ni compteurs publiés', () => {
  it('le contrôle détecte les formes à refuser et laisse passer les autres (témoins)', () => {
    for (const x of [
      'alter publication supabase_realtime add table public.decision_votes;',
      'ALTER PUBLICATION supabase_realtime ADD TABLE "decision_participations", public.messages;',
      'alter publication supabase_realtime set table public.decision_results;',
      'create publication tout for all tables;',
      'alter publication supabase_realtime add tables in schema public;',
      'alter publication supabase_realtime add table private.decision_anonymous_tallies;',
      "do $$ begin execute 'alter publication supabase_realtime add table public.decision_votes'; end $$;",
    ])
      expect(publicationsInterdites(x), x).toHaveLength(1)
    for (const x of [
      'alter publication supabase_realtime add table public.messages;',
      '-- alter publication supabase_realtime add table public.decision_votes;',
      '/* alter publication supabase_realtime add table public.decision_votes; */',
      'create table public.publications (id uuid);',
    ])
      expect(publicationsInterdites(x), x).toEqual([])
  })

  it('aucune migration ni aucun retour arrière ne publie une table interdite', () => {
    const fichiers = [
      ...MIGRATIONS.map((f) => `supabase/migrations/${f}`),
      ...readdirSync(join(process.cwd(), 'supabase/rollback'))
        .filter((f) => f.endsWith('.sql'))
        .map((f) => `supabase/rollback/${f}`),
    ]
    expect(fichiers.length).toBeGreaterThan(20)
    const trouves = fichiers.flatMap((f) => publicationsInterdites(read(f)).map((x) => `${f} : ${x}`))
    expect(trouves).toEqual([])
  })

  it('après le rejeu de toutes les migrations : aucune publication de ces tables', async () => {
    const db = await base()
    expect(await val(db, `select count(*)::int as v from pg_publication where puballtables`)).toBe(0)
    expect(
      (
        await db.query(
          `select pubname, schemaname, tablename from pg_publication_tables
            where schemaname = 'private' or tablename like 'decision%'`
        )
      ).rows
    ).toEqual([])
    await db.close()
  }, 120_000)
})

// ---------------------------------------------------------------------------
// Retour arrière
// ---------------------------------------------------------------------------
describe('BAR-877 retour arrière', () => {
  it('refusé tant qu’une décision du lot 6 existe ; sinon, revient au moteur précédent', async () => {
    const db = await base()
    const d = await creer(db, 'ranking', ['A', 'B', 'C'])
    await expect(db.exec(RB_NOMINATIF)).rejects.toThrow(/décision\(s\) du lot 6/)
    await db.exec('rollback')
    expect(await val(db, `select count(*)::int as v from pg_proc where proname = 'decision_voters'`)).toBe(1)
    await db.query(`delete from public.decisions where id = $1`, [d.id])
    await db.exec(ROLLBACK_MULTI_GROUPE)
    await db.exec(RB_ANONYME)
    await db.exec(RB_NOMINATIF)
    await db.exec(RB_TYPES)
    // Même schéma qu'avant le lot 6 (fonctions, policies), aux valeurs d'énumération près.
    const empreinte = async (x: PGlite) =>
      (
        await x.query<{ v: string }>(
          `select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.proname)) as v
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'private') and p.proname like 'decision%'`
        )
      ).rows[0].v
    const policies = async (x: PGlite) =>
      (
        await x.query<{ v: string }>(
          `select string_agg(polname || ':' || pg_get_expr(polqual, polrelid), ' | ' order by polname) as v
             from pg_policy where polrelid = 'public.decision_votes'::regclass`
        )
      ).rows[0].v
    const avant = await base(AVANT_LOT6)
    expect(await empreinte(db)).toBe(await empreinte(avant))
    expect(await policies(db)).toBe(await policies(avant))
    // Le moteur précédent fonctionne toujours.
    const c = await creer(db, 'choice', ['A', 'B', 'C'])
    await voter(db, uid(2), c, { options: [c.ids.A] })
    await fermer(db, U_AUTEUR, c)
    expect((await resultat(db, c))!.verdict).toBe('selected')
    await avant.close()
    await db.close()
  }, 240_000)
})

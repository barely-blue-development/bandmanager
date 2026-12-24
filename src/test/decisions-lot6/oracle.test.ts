/**
 * BAR-880 : vérifie l'oracle du lot 6 sur les vecteurs du cadrage (exemples §2 à §4 et cas
 * d'égalité), puis des propriétés tirées du cadrage sur des bulletins aléatoires (graine fixe :
 * aucun hasard d'une exécution à l'autre, aucune dépendance à la date).
 *
 * Quand la RPC de Karim (BAR-877) arrivera, le même `vecteurs.json` sera rejoué contre le
 * calcul SQL (PGlite) : un écart entre serveur et cadrage fera échouer la CI.
 */
import {
  MENTIONS,
  MENTION_THRESHOLD,
  type Mention,
  OPTION_BOUNDS,
  type PairCounters,
  computeElimination,
  computeMentions,
  computeRanking,
  condorcetWinner,
  isCompleteMentionBallot,
  isCompleteRankingBallot,
  majorityMention,
  mentionCountersFromBallots,
  optionCountAllowed,
  pairCountersFromBallots,
  rankCountersFromBallots,
  type System,
  type Verdict,
} from './oracle'
import vecteurs from './vecteurs.json'

const m = (label: string): Mention => {
  const i = MENTIONS.indexOf(label as (typeof MENTIONS)[number])
  if (i < 0) throw new Error(`mention inconnue : ${label}`)
  return i as Mention
}

/** Bulletins Mentions par votant, à partir du format « par option » du cadrage. */
function mentionBallots(options: string[], byOption: Record<string, string[]>): Record<string, Mention>[] {
  const n = byOption[options[0]].length
  return Array.from({ length: n }, (_, v) => Object.fromEntries(options.map((o) => [o, m(byOption[o][v])])))
}

/** Verdict attendu du JSON : la mention de B5 y est écrite en toutes lettres. */
function verdictAttendu(v: { kind: string; mention?: string }): Verdict {
  return (v.mention === undefined ? v : { ...v, mention: m(v.mention) }) as Verdict
}

describe('Mentions — vecteurs du cadrage §2', () => {
  for (const cas of vecteurs.mentions) {
    it(`${cas.id} — ${cas.regle}`, () => {
      const ballots = mentionBallots(cas.options, cas.mentions as Record<string, string[]>)
      const r = computeMentions(cas.options, mentionCountersFromBallots(cas.options, ballots))
      const att = cas.attendu as {
        verdict: unknown
        majorite?: Record<string, string>
        soutienGagnant?: number
        ordre?: string[]
      }
      expect(r.verdict).toEqual(verdictAttendu(att.verdict as { kind: string; mention?: string }))
      if (att.majorite)
        for (const [o, label] of Object.entries(att.majorite)) expect(MENTIONS[r.majority[o]]).toBe(label)
      if (att.soutienGagnant !== undefined) expect(r.winnerSupport).toBe(att.soutienGagnant)
      if (att.ordre) expect(r.order).toEqual(att.ordre)
    })
  }

  it('mention majoritaire : ⌊n/2⌋+1-ième meilleure (médiane basse si n pair)', () => {
    expect(majorityMention([5, 4, 4, 2, 0])).toBe(4)
    expect(majorityMention([5, 5, 2, 2])).toBe(2)
    expect(majorityMention([3])).toBe(3)
    expect(majorityMention([5, 0])).toBe(0)
  })

  it('aucun vote : aucun résultat', () => {
    const r = computeMentions(['A', 'B', 'C'], mentionCountersFromBallots(['A', 'B', 'C'], []))
    expect(r.verdict).toEqual({ kind: 'none' })
  })
})

describe('Classer — vecteurs du cadrage §3', () => {
  for (const cas of vecteurs.classer) {
    it(`${cas.id} — ${cas.regle}`, () => {
      const r = computeRanking(cas.options, rankCountersFromBallots(cas.options, cas.bulletins))
      const att = cas.attendu as {
        verdict: unknown
        points?: Record<string, number>
        premieresPlaces?: Record<string, number>
        maxPoints?: number
        classement?: string[][]
      }
      expect(r.verdict).toEqual(att.verdict)
      if (att.points) expect(r.points).toEqual(att.points)
      if (att.premieresPlaces) expect(r.firstPlaces).toEqual(att.premieresPlaces)
      if (att.maxPoints !== undefined) expect(r.maxPoints).toBe(att.maxPoints)
      if (att.classement) expect(r.ranking).toEqual(att.classement)
    })
  }

  it('aucun vote : aucun résultat', () => {
    expect(computeRanking(['A', 'B', 'C'], rankCountersFromBallots(['A', 'B', 'C'], [])).verdict).toEqual({
      kind: 'none',
    })
  })
})

describe('Élimination — vecteurs du cadrage §4', () => {
  for (const cas of vecteurs.elimination) {
    it(`${cas.id} — ${cas.regle}`, () => {
      const r = computeElimination(cas.options, pairCountersFromBallots(cas.options, cas.bulletins))
      const att = cas.attendu as {
        verdict: unknown
        tours?: { points: Record<string, number>; elimine: string[] }[]
        eliminesParTour?: string[][]
        duelFinal?: { adversaire: string; pour: number; contre: number }
      }
      expect(r.verdict).toEqual(att.verdict)
      if (att.tours)
        expect(r.rounds.map((t) => ({ points: t.points, elimine: t.eliminated }))).toEqual(att.tours)
      if (att.eliminesParTour) expect(r.rounds.map((t) => t.eliminated)).toEqual(att.eliminesParTour)
      if (att.duelFinal)
        expect(r.finalDuel).toEqual({
          opponent: att.duelFinal.adversaire,
          for: att.duelFinal.pour,
          against: att.duelFinal.contre,
        })
    })
  }
})

describe('Bornes (B4) et bulletins complets (B3)', () => {
  const SYSTEMS: System[] = ['majority_judgment', 'ranking', 'elimination']

  it('B4 révision 2 : de 3 à 10 options pour les trois systèmes', () => {
    for (const s of SYSTEMS) {
      expect(OPTION_BOUNDS[s]).toEqual({ min: 3, max: 10 })
      expect([0, 1, 2, 3, 10, 11, 3.5].map((n) => optionCountAllowed(s, n))).toEqual([
        false,
        false,
        false,
        true,
        true,
        false,
        false,
      ])
    }
  })

  it('B4 : chaque vecteur respecte les bornes de son système', () => {
    const groupes: [System, { id: string; options: string[] }[]][] = [
      ['majority_judgment', vecteurs.mentions],
      ['ranking', vecteurs.classer],
      ['elimination', vecteurs.elimination],
    ]
    for (const [s, cas] of groupes)
      for (const c of cas) expect(optionCountAllowed(s, c.options.length), c.id).toBe(true)
    // Les deux bornes sont couvertes pour chaque système.
    for (const [, cas] of groupes) {
      const tailles = cas.map((c) => c.options.length)
      expect(Math.min(...tailles)).toBe(3)
      expect(Math.max(...tailles)).toBe(10)
    }
  })

  it('B3 Mentions : refuse une mention manquante, en trop, hors échelle ou non entière', () => {
    const o = ['A', 'B', 'C']
    expect(isCompleteMentionBallot(o, { A: 5, B: 0, C: 2 })).toBe(true)
    expect(isCompleteMentionBallot(o, { A: 5, B: 0 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: 5, B: 1, C: 2, Z: 2 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: 6, B: 1, C: 2 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: -1, B: 1, C: 2 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: 2.5, B: 1, C: 2 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: null, B: 1, C: 2 })).toBe(false)
  })

  it('B3 Mentions : chaque bulletin de `bulletinsRefuses.mentions` est refusé', () => {
    const { mentionsOptions, mentions } = vecteurs.bulletinsRefuses
    for (const { cas, bulletin } of mentions) {
      // Libellé connu → index ; inconnu ou absent → laissé tel quel (donc invalide).
      const converti = Object.fromEntries(
        Object.entries(bulletin).map(([o, l]) => [o, MENTIONS.includes(l as never) ? m(l as string) : l])
      )
      expect(isCompleteMentionBallot(mentionsOptions, converti), cas).toBe(false)
    }
  })

  for (const systeme of ['Classer', 'Élimination']) {
    it(`B3 ${systeme} : chaque bulletin de \`bulletinsRefuses.classement\` est refusé (même bulletin, B2)`, () => {
      const { classementOptions, classement, classement10 } = vecteurs.bulletinsRefuses
      expect(isCompleteRankingBallot(classementOptions, ['C', 'A', 'B'])).toBe(true)
      for (const { cas, bulletin } of classement)
        expect(isCompleteRankingBallot(classementOptions, bulletin), cas).toBe(false)
      expect(isCompleteRankingBallot(classement10.options, classement10.bulletin), classement10.cas).toBe(
        false
      )
      expect(isCompleteRankingBallot(classement10.options, classement10.options)).toBe(true)
    })
  }
})

// ---------------------------------------------------------------------------
// Propriétés (graine fixe)
// ---------------------------------------------------------------------------

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}
function shuffle<T>(a: T[], r: () => number): T[] {
  const b = [...a]
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[b[i], b[j]] = [b[j], b[i]]
  }
  return b
}
const LETTERS = 'ABCDEFGHIJ'.split('')

describe('Propriétés tirées du cadrage (bulletins aléatoires, graine fixe)', () => {
  const r = rng(880)
  const tirages = Array.from({ length: 400 }, () => {
    const n = 3 + Math.floor(r() * 8) // 3 à 10 options (B4)
    const voters = 1 + Math.floor(r() * 9) // 1 à 9 votants
    const options = LETTERS.slice(0, n)
    const bulletins = Array.from({ length: voters }, () => shuffle(options, r))
    return { options, bulletins }
  })

  it('Classer : somme des points = N(N−1)/2 × votants, et maximum = (N−1) × votants', () => {
    for (const { options, bulletins } of tirages) {
      const res = computeRanking(options, rankCountersFromBallots(options, bulletins))
      const n = options.length
      const total = Object.values(res.points).reduce((s, p) => s + p, 0)
      expect(total).toBe(((n * (n - 1)) / 2) * bulletins.length)
      expect(res.maxPoints).toBe((n - 1) * bulletins.length)
    }
  })

  it('§4 note : 1er tour d’Élimination = points de Classer (calculés depuis les seuls duels)', () => {
    for (const { options, bulletins } of tirages) {
      const ranking = computeRanking(options, rankCountersFromBallots(options, bulletins))
      const elim = computeElimination(options, pairCountersFromBallots(options, bulletins))
      expect(elim.rounds[0].points).toEqual(ranking.points)
    }
  })

  it('B1 : un gagnant de Condorcet gagne toujours en Élimination', () => {
    let vus = 0
    for (const { options, bulletins } of tirages) {
      const pairs = pairCountersFromBallots(options, bulletins)
      const cw = condorcetWinner(options, pairs)
      if (!cw) continue
      vus++
      expect(computeElimination(options, pairs).verdict).toEqual({ kind: 'winner', option: cw })
    }
    expect(vus).toBeGreaterThan(50)
  })

  it('Anonymat (§5) : le résultat ne dépend pas de l’ordre des votes', () => {
    const r2 = rng(2412)
    for (const { options, bulletins } of tirages.slice(0, 100)) {
      const autre = shuffle(bulletins, r2)
      expect(computeElimination(options, pairCountersFromBallots(options, autre))).toEqual(
        computeElimination(options, pairCountersFromBallots(options, bulletins))
      )
      expect(computeRanking(options, rankCountersFromBallots(options, autre))).toEqual(
        computeRanking(options, rankCountersFromBallots(options, bulletins))
      )
    }
  })

  it('Mentions, 3 à 10 options : B5 se déclenche si et seulement si la meilleure mention majoritaire est sous « Passable »', () => {
    const r3 = rng(2412 + 880)
    let rejets = 0
    let gagnants = 0
    let egalites = 0
    for (let k = 0; k < 400; k++) {
      const n = 3 + Math.floor(r3() * 8)
      const options = LETTERS.slice(0, n)
      const votants = 1 + Math.floor(r3() * 7)
      // Mentions tirées plutôt basses, pour que B5 soit souvent en jeu.
      const ballots = Array.from({ length: votants }, () =>
        Object.fromEntries(options.map((o) => [o, Math.floor(r3() * r3() * 6) as Mention]))
      )
      const counters = mentionCountersFromBallots(options, ballots)
      const res = computeMentions(options, counters)
      const best = Math.max(...options.map((o) => res.majority[o]))
      if (best < MENTION_THRESHOLD) {
        rejets++
        expect(res.verdict.kind).toBe('rejected_all')
      } else {
        expect(res.verdict.kind).not.toBe('rejected_all')
        if (res.verdict.kind === 'winner') {
          gagnants++
          expect(res.majority[res.verdict.option]).toBe(best)
        } else {
          egalites++
          expect(res.verdict.kind).toBe('tie')
        }
      }
      // Anonymat : le résultat ne dépend que des compteurs, pas de l'ordre des votes.
      expect(computeMentions(options, mentionCountersFromBallots(options, shuffle(ballots, r3)))).toEqual(res)
    }
    expect(rejets).toBeGreaterThan(20)
    expect(gagnants).toBeGreaterThan(20)
    expect(egalites).toBeGreaterThan(0)
  })

  it('§5 : en Élimination, au plus N(N−1) compteurs de duels (90 pour 10 options)', () => {
    const options = LETTERS
    const pairs: PairCounters = pairCountersFromBallots(options, [options])
    expect(Object.values(pairs).reduce((s, row) => s + Object.keys(row).length, 0)).toBe(90)
  })

  it('Q2 : les seuls compteurs de duels ne suffisent pas au départage de Classer (1res places)', () => {
    // Mêmes compteurs de duels (chaque duel à 1–1, donc mêmes points), 1res places différentes :
    // le verdict de Classer diffère. Il faut donc des compteurs par rang (au moins la 1re place).
    const o = ['A', 'B', 'C']
    const p1 = [
      ['A', 'B', 'C'],
      ['C', 'B', 'A'],
    ] // 1res places : A, C
    const p2 = [
      ['B', 'A', 'C'],
      ['C', 'A', 'B'],
    ] // 1res places : B, C
    expect(pairCountersFromBallots(o, p1)).toEqual(pairCountersFromBallots(o, p2))
    expect(computeRanking(o, rankCountersFromBallots(o, p1)).verdict).toEqual({
      kind: 'tie',
      options: ['A', 'C'],
    })
    expect(computeRanking(o, rankCountersFromBallots(o, p2)).verdict).toEqual({
      kind: 'tie',
      options: ['B', 'C'],
    })
  })
})

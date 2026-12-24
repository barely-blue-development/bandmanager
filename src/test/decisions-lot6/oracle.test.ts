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
      expect(r.verdict).toEqual(att.verdict)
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
    const r = computeMentions(['A', 'B'], mentionCountersFromBallots(['A', 'B'], []))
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
        duelFinal?: { adversaire: string; pour: number; contre: number }
      }
      expect(r.verdict).toEqual(att.verdict)
      if (att.tours)
        expect(r.rounds.map((t) => ({ points: t.points, elimine: t.eliminated }))).toEqual(att.tours)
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
  it('Mentions de 2 à 10 options ; Classer et Élimination de 3 à 10', () => {
    expect(OPTION_BOUNDS).toEqual({
      majority_judgment: { min: 2, max: 10 },
      ranking: { min: 3, max: 10 },
      elimination: { min: 3, max: 10 },
    })
    expect([1, 2, 10, 11].map((n) => optionCountAllowed('majority_judgment', n))).toEqual([false, true, true, false])
    for (const s of ['ranking', 'elimination'] as const)
      expect([2, 3, 10, 11].map((n) => optionCountAllowed(s, n))).toEqual([false, true, true, false])
  })

  it('Mentions : refuse une mention manquante, en trop, hors échelle ou non entière', () => {
    const o = ['A', 'B']
    expect(isCompleteMentionBallot(o, { A: 5, B: 0 })).toBe(true)
    expect(isCompleteMentionBallot(o, { A: 5 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: 5, B: 1, Z: 2 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: 6, B: 1 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: -1, B: 1 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: 2.5, B: 1 })).toBe(false)
    expect(isCompleteMentionBallot(o, { A: null, B: 1 })).toBe(false)
  })

  it('Classer / Élimination : refuse un classement partiel, un doublon ou une option étrangère', () => {
    const o = ['A', 'B', 'C']
    expect(isCompleteRankingBallot(o, ['C', 'A', 'B'])).toBe(true)
    expect(isCompleteRankingBallot(o, ['A', 'B'])).toBe(false)
    expect(isCompleteRankingBallot(o, ['A', 'B', 'B'])).toBe(false)
    expect(isCompleteRankingBallot(o, ['A', 'B', 'Z'])).toBe(false)
    expect(isCompleteRankingBallot(o, ['A', 'B', 'C', 'D'])).toBe(false)
    expect(isCompleteRankingBallot(o, [])).toBe(false)
  })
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
        computeElimination(options, pairCountersFromBallots(options, bulletins)),
      )
      expect(computeRanking(options, rankCountersFromBallots(options, autre))).toEqual(
        computeRanking(options, rankCountersFromBallots(options, bulletins)),
      )
    }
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
    const p1 = [['A', 'B', 'C'], ['C', 'B', 'A']] // 1res places : A, C
    const p2 = [['B', 'A', 'C'], ['C', 'A', 'B']] // 1res places : B, C
    expect(pairCountersFromBallots(o, p1)).toEqual(pairCountersFromBallots(o, p2))
    expect(computeRanking(o, rankCountersFromBallots(o, p1)).verdict).toEqual({ kind: 'tie', options: ['A', 'C'] })
    expect(computeRanking(o, rankCountersFromBallots(o, p2)).verdict).toEqual({ kind: 'tie', options: ['B', 'C'] })
  })
})

import { describe, expect, it } from 'vitest'

import {
  ELIMINATION_REASONS,
  parseEliminationTally,
  parseMentionsTally,
  parsePreferenceTally,
  parseRankingTally,
} from '../decision-preferences'
import { E2E_LOT6_IDS, seedE2EDecisions } from '../e2e-decisions'

// Décomptes réels de la base (BAR-877), amorcés dans le harnais E2E (`E2E_LOT6_IDS`) : les
// lecteurs sont vérifiés sur ce que `close_decision` fige vraiment, pas sur une forme supposée.
const db = seedE2EDecisions()
const tallyOf = (id: string) => db.results.find((r) => r.decision_id === id)!.tally as unknown
const o = (id: string, n: number) => `${id}-o${n}`

describe('parseMentionsTally (clés de la note de Karim, BAR-877 §5)', () => {
  it('M1 : gagnante, tête, meilleure mention, soutien, options dans l’ordre du classement de la base', () => {
    const id = E2E_LOT6_IDS.m1
    const t = parseMentionsTally(tallyOf(id))
    expect(t).toMatchObject({
      system: 'majority_judgment',
      voters: 5,
      top: [o(id, 2)],
      best: [o(id, 2)],
      bestMention: 4,
      winnerSupport: 3,
    })
    expect(t.options.map((x) => [x.option_id, x.rank, x.majority, x.profile])).toEqual([
      [o(id, 2), 1, 4, [0, 1, 0, 1, 1, 2]],
      [o(id, 1), 2, 4, [1, 0, 1, 0, 2, 1]],
      [o(id, 3), 3, 3, [0, 0, 2, 2, 1, 0]],
    ])
    // Libellés et positions recopiés à la clôture.
    expect(t.options[0]).toMatchObject({ label: 'La Cave à Musique', position: 2, date_at: null })
  })

  it('M3 (B5) : aucune gagnante, la tête et la meilleure mention restent lisibles', () => {
    const t = parseMentionsTally(tallyOf(E2E_LOT6_IDS.m3))
    expect(t.top).toEqual([])
    expect(t.best).toEqual([o(E2E_LOT6_IDS.m3, 1)])
    expect(t.bestMention).toBe(1)
    expect(t.winnerSupport).toBeNull()
  })

  it('M4 (égalité) : rangs de compétition 1, 1, 3, tels que renvoyés', () => {
    const t = parseMentionsTally(tallyOf(E2E_LOT6_IDS.m4))
    expect(t.options.map((x) => x.rank)).toEqual([1, 1, 3])
    expect(t.top).toHaveLength(2)
  })

  it('valeurs inattendues : mention hors 0..5 ignorée, profil complété à 6 cases, options sans identifiant écartées', () => {
    const t = parseMentionsTally({
      voters: '3',
      best_mention: 7,
      winner_support: 'x',
      top_option_ids: ['a', 3],
      options: [{ option_id: 'a', majority_mention: 2.5, profile: [1, 2], rank: 'premier' }, { rank: 1 }, 'b'],
    })
    expect(t).toMatchObject({ voters: 0, bestMention: null, winnerSupport: null, top: ['a'], best: [] })
    expect(t.options).toEqual([
      { option_id: 'a', position: 0, label: null, date_at: null, rank: null, majority: null, profile: [1, 2, 0, 0, 0, 0] },
    ])
  })

  it('décompte absent ou réduit : rien d’inventé', () => {
    for (const tally of [null, undefined, 'x', [], { system: 'majority_judgment', voters: 2 }]) {
      const t = parseMentionsTally(tally)
      expect(t.options).toEqual([])
      expect(t.top).toEqual([])
      expect(t.bestMention).toBeNull()
    }
  })
})

describe('parseRankingTally', () => {
  it('C1 nominatif : points, rangs et 1res places, maximum (N − 1) × votants', () => {
    const id = E2E_LOT6_IDS.c1
    const t = parseRankingTally(tallyOf(id))
    expect(t).toMatchObject({ system: 'ranking', voters: 5, maxPoints: 15, top: [o(id, 1)], firstPlacesTiebreak: false })
    expect(t.options.map((x) => [x.rank, x.points, x.firstPlaces])).toEqual([
      [1, 11, 2],
      [2, 10, 2],
      [3, 8, 1],
      [4, 1, 0],
    ])
  })

  it('C1 anonyme : 1res places à null, jamais lues comme 0 (C6-a, L6-10)', () => {
    const t = parseRankingTally(tallyOf(E2E_LOT6_IDS.anonC1))
    expect(t.options.map((x) => x.firstPlaces)).toEqual([null, null, null, null])
    expect(t.options.map((x) => x.points)).toEqual([11, 10, 8, 1])
  })

  it('C2 anonyme : départage publié, 1res places des seules options à égalité en tête', () => {
    const t = parseRankingTally(tallyOf(E2E_LOT6_IDS.anonC2))
    expect(t.firstPlacesTiebreak).toBe(true)
    expect(t.options.map((x) => [x.rank, x.points, x.firstPlaces])).toEqual([
      [1, 4, 2],
      [2, 4, 1],
      [2, 4, 1],
    ])
  })

  it('aucun vote : rangs nuls, maximum 0', () => {
    const t = parseRankingTally(tallyOf(E2E_LOT6_IDS.noVote))
    expect(t.voters).toBe(0)
    expect(t.maxPoints).toBe(0)
    expect(t.options.map((x) => x.rank)).toEqual([null, null, null, null])
  })

  it('first_places_tiebreak : seul `true` compte', () => {
    expect(parseRankingTally({ first_places_tiebreak: 'true' }).firstPlacesTiebreak).toBe(false)
    expect(parseRankingTally({ first_places_tiebreak: 1 }).firstPlacesTiebreak).toBe(false)
  })
})

describe('parseEliminationTally', () => {
  it('E1 : tours dans l’ordre, points par option (ordre des positions), duel final', () => {
    const id = E2E_LOT6_IDS.e1
    const t = parseEliminationTally(tallyOf(id))
    expect(t).toMatchObject({ system: 'elimination', voters: 5, top: [o(id, 1)], finalRound: 3 })
    expect(t.finalDuel).toEqual({ optionId: o(id, 1), opponentId: o(id, 2), for: 3, against: 2 })
    expect(t.rounds.map((r) => [r.round, r.reason, r.eliminated, r.duel])).toEqual([
      [1, 'fewest_points', [o(id, 4)], null],
      [2, 'fewest_points', [o(id, 3)], null],
      [3, 'final_duel', [o(id, 2)], null],
    ])
    expect(t.rounds[0].points).toEqual([
      { optionId: o(id, 1), points: 11 },
      { optionId: o(id, 2), points: 10 },
      { optionId: o(id, 3), points: 8 },
      { optionId: o(id, 4), points: 1 },
    ])
    expect(t.options.map((x) => x.label)).toEqual(['Lignes de fuite', 'Contre-jour', 'Après la pluie', 'Nuits blanches'])
  })

  it('E3 : duel pour la dernière place lu tel quel', () => {
    const id = E2E_LOT6_IDS.e3
    const t = parseEliminationTally(tallyOf(id))
    expect(t.rounds[0]).toMatchObject({
      reason: 'lost_duel',
      eliminated: [o(id, 3)],
      duel: [
        { optionId: o(id, 2), votes: 2 },
        { optionId: o(id, 3), votes: 1 },
      ],
    })
  })

  it('E4 : sans duel final (élimination groupée), E8 : dernier tour nul', () => {
    const e4 = parseEliminationTally(tallyOf(E2E_LOT6_IDS.e4))
    expect(e4.finalDuel).toBeNull()
    expect(e4.finalRound).toBe(1)
    expect(e4.rounds.map((r) => r.reason)).toEqual(['tied_duel'])
    const e8 = parseEliminationTally(tallyOf(E2E_LOT6_IDS.e8))
    expect(e8.finalDuel).toBeNull()
    expect(e8.rounds.map((r) => [r.reason, r.eliminated])).toEqual([
      ['fewest_points', [o(E2E_LOT6_IDS.e8, 3)]],
      ['tie', []],
    ])
  })

  it('E9 anonyme : 9 tours, frise publiée en anonyme (C6)', () => {
    const t = parseEliminationTally(tallyOf(E2E_LOT6_IDS.anonE9))
    expect(t.rounds.map((r) => r.round)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(t.finalRound).toBe(9)
  })

  it('tours triés par numéro, motif inconnu ramené à `fewest_points`, duel final incomplet ignoré', () => {
    const t = parseEliminationTally({
      final_duel: { option_id: 'a' },
      rounds: [
        { round: 2, points: [{ option_id: 'a', points: 2 }], eliminated_option_ids: ['b'], reason: 'final_duel', duel: null },
        { round: 1, points: [{ points: 3 }], eliminated_option_ids: [], reason: 'report_de_voix', duel: [{ option_id: 'a', votes: 1 }, {}] },
      ],
    })
    expect(t.finalDuel).toBeNull()
    expect(t.rounds.map((r) => r.round)).toEqual([1, 2])
    expect(t.rounds[0]).toMatchObject({ reason: 'fewest_points', points: [], duel: [{ optionId: 'a', votes: 1 }] })
    expect(ELIMINATION_REASONS).toEqual(['fewest_points', 'lost_duel', 'tied_duel', 'tied_several', 'final_duel', 'tie'])
  })
})

describe('parsePreferenceTally', () => {
  it('aiguille selon le système', () => {
    expect(parsePreferenceTally('majority_judgment', tallyOf(E2E_LOT6_IDS.m1)).system).toBe('majority_judgment')
    expect(parsePreferenceTally('ranking', tallyOf(E2E_LOT6_IDS.c1)).system).toBe('ranking')
    expect(parsePreferenceTally('elimination', tallyOf(E2E_LOT6_IDS.e1)).system).toBe('elimination')
  })

  it('withheld (`{ system, voters }`) : seul le nombre de votants est lu', () => {
    const tally = tallyOf(E2E_LOT6_IDS.anonWithheld)
    expect(tally).toEqual({ system: 'ranking', voters: 2 })
    const t = parseRankingTally(tally)
    expect(t).toEqual({ system: 'ranking', voters: 2, maxPoints: 0, top: [], firstPlacesTiebreak: false, options: [] })
  })
})

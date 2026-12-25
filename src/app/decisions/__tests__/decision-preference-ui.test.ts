import { describe, expect, it } from 'vitest'

import {
  eliminationResult,
  MENTIONS_INSTRUCTION,
  mentionsLine,
  mentionsMissingHint,
  mentionsResult,
  ordinalF,
  ordinalM,
  pointsValue,
  PREFERENCE_HOW_COMPUTED,
  profileText,
  rankingInstruction,
  rankingLine,
  rankingMissingHint,
  rankingOrderText,
  rankingResult,
  rankingSummary,
} from '@/app/decisions/decision-preference-ui'
import { parseEliminationTally, parseMentionsTally, parseRankingTally } from '@/lib/decision-preferences'
import type { DecisionVerdict } from '@/lib/decisions'
import type { DecisionOption } from '@/lib/decision-systems'
import { E2E_LOT6_IDS, seedE2EDecisions } from '@/lib/e2e-decisions'
import { SYSTEM_CARDS } from '@/app/decisions/decision-ui'

// Résultats figés par la base (décomptes réels de BAR-877, amorcés dans le harnais E2E) : les
// textes sont vérifiés sur ce que l'écran recevra. Références : parcours de Zoé BAR-875 rév. 5
// (§5.1 à §5.3, §5.6), spec de Susan BAR-876 rév. 6 (§6), cadrage de Hugo BAR-874 rév. 4.
const db = seedE2EDecisions()
const ids = E2E_LOT6_IDS

function closed(id: string) {
  const result = db.results.find((r) => r.decision_id === id)!
  const options = db.options.filter((o) => o.decision_id === id).sort((a, b) => a.position - b.position)
  return { verdict: result.verdict, tally: result.tally as unknown, options }
}

const mentions = (id: string) => {
  const c = closed(id)
  return mentionsResult({ verdict: c.verdict, tally: parseMentionsTally(c.tally), options: c.options })
}
const ranking = (id: string, anonymous = false) => {
  const c = closed(id)
  return rankingResult({ verdict: c.verdict, tally: parseRankingTally(c.tally), options: c.options, anonymous })
}
const elimination = (id: string) => {
  const c = closed(id)
  return eliminationResult({ verdict: c.verdict, tally: parseEliminationTally(c.tally), options: c.options })
}

/** Vecteur rejoué hors fixtures : options nommées par lettre (libellés figés « A », « B »…), aucune option chargée. */
const extra = (key: keyof typeof LOT6_EXTRA_TALLIES) => {
  const { verdict, tally } = LOT6_EXTRA_TALLIES[key]
  return { verdict: verdict as DecisionVerdict, tally, options: [] as DecisionOption[] }
}

const TIE_SUMMARY = 'Aucune option retenue. À départager par une nouvelle version.'

/** Texte validé, aux espaces insécables près (BAR-952) : les attendus restent lisibles. */
const spaced = (text: string) => text.replace(/\u00a0/g, ' ')

/** Guillemet sans espace insécable : « seul en fin de ligne, ou » seul en début (BAR-952). */
const LOOSE_QUOTE = /«(?!\u00a0)|(?<!\u00a0)»/
const NO_VOTE = { outcome: 'no_result', headline: 'Aucun vote', summary: "Pas de résultat : personne n'a voté." }

/** Aucun texte de résultat ne parle de « voix », de report ni de bulletins (C6-b, C10-c). */
function expectNoForbiddenWords(value: unknown) {
  expect(JSON.stringify(value)).not.toMatch(/voix|report|bulletin|vote de chacun|épuisé/i)
}

describe('petits textes', () => {
  it('ordinaux simples (pas d’exposants Unicode) et points', () => {
    expect([ordinalF(1), ordinalF(2), ordinalF(10)]).toEqual(['1re', '2e', '10e'])
    expect([ordinalM(1), ordinalM(3)]).toEqual(['1er', '3e'])
    expect([pointsValue(0), pointsValue(1), pointsValue(11)]).toEqual(['0 pt', '1 pt', '11 pts'])
  })

  it('profil en texte : de la meilleure mention à la moins bonne, mentions à 0 omises (spec §6.1)', () => {
    expect(profileText([0, 1, 0, 1, 1, 2])).toBe('Très bien 2 · Bien 1 · Assez bien 1 · Insuffisant 1')
    expect(profileText([3, 0, 0, 0, 0, 0])).toBe('À rejeter 3')
    expect(profileText([0, 0, 0, 0, 0, 0])).toBe('')
  })
})

describe('verdict Mentions (parcours §5.1, cadrage §2 et B5)', () => {
  it('guillemets insécables : jamais « seul en fin de ligne ni » seul en début (BAR-952)', () => {
    const c = extra('M2')
    const views = [
      ...[ids.m1, ids.m3, ids.m4, ids.m8, ids.m9, ids.anonM1].map((id) => mentions(id).view),
      mentionsResult({ ...c, tally: parseMentionsTally(c.tally) }).view,
    ]
    const texts = views.flatMap((v) => [v.headline, v.summary])
    // Le contrôle porte bien sur des guillemets : M1, M3, M4 et M2 en ont.
    expect(texts.filter((t) => t.includes('«')).length).toBeGreaterThanOrEqual(4)
    for (const text of texts) expect(text).not.toMatch(LOOSE_QUOTE)
    // Textes fixes du lot 6 : carte Mentions du sélecteur, « Comment le résultat est calculé ? ».
    expect(SYSTEM_CARDS.majority_judgment.description).toBe(
      'Chacun donne une mention à chaque option, de «\u00a0Très bien\u00a0» à «\u00a0À rejeter\u00a0».'
    )
    for (const text of Object.values(PREFERENCE_HOW_COMPUTED).flatMap((h) => [h.rule, h.example])) {
      expect(text).not.toMatch(LOOSE_QUOTE)
    }
  })

  it('M1 : gagnante départagée, mention majoritaire et soutien, détail dans l’ordre de la base', () => {
    const { view, rows, voters } = mentions(ids.m1)
    expect(view).toEqual({
      outcome: 'selected',
      headline: 'Retenu : La Cave à Musique',
      summary:
        'Mention majoritaire : Bien. 3 votants sur 5 la jugent Bien ou mieux. À égalité avec Le Ferrailleur sur «\u00a0Bien\u00a0», départagé en retirant une mention «\u00a0Bien\u00a0» à chacune.',
    })
    expect(voters).toBe(5)
    expect(rows.map((r) => [r.label, r.rank, r.status, r.majority, r.profileText])).toEqual([
      ['La Cave à Musique', 1, 'winner', 4, 'Très bien 2 · Bien 1 · Assez bien 1 · Insuffisant 1'],
      ['Le Ferrailleur', 2, null, 4, 'Très bien 1 · Bien 2 · Passable 1 · À rejeter 1'],
      ['Le Petit Bain', 3, null, 3, 'Bien 1 · Assez bien 2 · Passable 2'],
    ])
  })

  it('M1 en anonyme : mêmes textes (agrégat seul)', () => {
    const { view } = mentions(ids.anonM1)
    expect(view.headline).toBe('Retenu : Studio Brume')
    expect(spaced(view.summary)).toContain('À égalité avec Atelier Gris sur « Bien »')
  })

  it('M8 : retenue avec exactement « Passable », sans phrase de départage', () => {
    expect(mentions(ids.m8).view).toEqual({
      outcome: 'selected',
      headline: 'Retenu : La Cantine',
      summary: 'Mention majoritaire : Passable. 2 votants sur 3 la jugent Passable ou mieux.',
    })
  })

  it('« Très bien » : pas de « ou mieux » (M10)', () => {
    const c = extra('M10')
    const { view, rows } = mentionsResult({ ...c, tally: parseMentionsTally(c.tally) })
    expect(view.summary).toBe('Mention majoritaire : Très bien. 2 votants sur 3 la jugent Très bien.')
    // Libellés figés à la clôture quand les options ne sont pas chargées.
    expect(rows[0].label).toBe('A')
    // Rangs partagés sous la tête : ex æquo.
    expect(rows.filter((r) => r.rank === 3).every((r) => r.status === 'tied')).toBe(true)
  })

  it('un seul votant : accord au singulier', () => {
    const { view } = mentionsResult({
      verdict: 'selected',
      tally: parseMentionsTally({
        voters: 1,
        top_option_ids: ['a'],
        best_option_ids: ['a'],
        best_mention: 4,
        winner_support: 1,
        options: [{ option_id: 'a', position: 1, label: 'Le Trabendo', rank: 1, majority_mention: 4, profile: [0, 0, 0, 0, 1, 0] }],
      }),
      options: [],
    })
    expect(view.summary).toBe('Mention majoritaire : Bien. 1 votant sur 1 la juge Bien ou mieux.')
  })

  it('M3 (B5) : aucune option retenue, aucune option nommée, aucun rang 1', () => {
    const { view, rows } = mentions(ids.m3)
    expect(view).toEqual({
      outcome: 'rejected',
      headline: 'Aucune option retenue',
      summary: "Aucune option n'obtient «\u00a0Passable\u00a0» ou mieux (meilleure mention : «\u00a0Insuffisant\u00a0»).",
    })
    for (const label of ['Le Comptoir', 'Chez Paulette', 'L’Annexe']) expect(JSON.stringify(view)).not.toContain(label)
    expect(rows.map((r) => [r.rank, r.status])).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ])
    // Le détail reste affiché : chaque carte garde sa mention majoritaire.
    expect(rows.map((r) => r.majority)).toEqual([1, 0, 0])
  })

  it('M9 (B5) : ex æquo sous le seuil, jamais « Égalité »', () => {
    const { view, rows } = mentions(ids.m9)
    expect(view.outcome).toBe('rejected')
    expect(view.headline).toBe('Aucune option retenue')
    expect(JSON.stringify(view)).not.toMatch(/Égalité|égalité/)
    expect(rows.every((r) => r.rank === null && r.status === null)).toBe(true)
  })

  it('M2 (B5) : meilleure mention « À rejeter »', () => {
    const c = extra('M2')
    expect(mentionsResult({ ...c, tally: parseMentionsTally(c.tally) }).view.summary).toBe(
      "Aucune option n'obtient «\u00a0Passable\u00a0» ou mieux (meilleure mention : «\u00a0À rejeter\u00a0»)."
    )
  })

  it('M4 : égalité au seuil, rangs 1, 1, 3 tels que renvoyés', () => {
    const { view, rows } = mentions(ids.m4)
    expect(view).toEqual({
      outcome: 'tie',
      headline: 'Égalité entre Studio Lumen et Atelier Argentique (mention «\u00a0Passable\u00a0») — à départager',
      summary: TIE_SUMMARY,
    })
    expect(rows.map((r) => [r.label, r.rank, r.status])).toEqual([
      ['Studio Lumen', 1, 'tied'],
      ['Atelier Argentique', 1, 'tied'],
      ['Flash Back', 3, null],
    ])
  })

  it('aucun vote et anonyme sous le seuil : rien d’inventé', () => {
    const empty = mentionsResult({ verdict: 'no_result', tally: parseMentionsTally({ voters: 0 }), options: [] })
    expect(empty).toEqual({ view: NO_VOTE, rows: [], voters: 0 })
    const withheld = mentionsResult({ verdict: 'withheld', tally: parseMentionsTally({ system: 'majority_judgment', voters: 2 }), options: [] })
    expect(withheld.view).toEqual({ outcome: 'withheld', headline: 'Pas de résultat publié', summary: '' })
    expect(withheld.rows).toEqual([])
  })
})

describe('verdict Classer (parcours §5.2, cadrage §3)', () => {
  it('C1 nominatif : points sur le maximum et 1res places de la gagnante', () => {
    const { view, rows } = ranking(ids.c1)
    expect(view).toEqual({
      outcome: 'selected',
      headline: 'Retenu : Minuit Pile',
      summary: '11 points sur 15 possibles · 1re place pour 2 votants sur 5.',
    })
    expect(rows.map((r) => [r.rank, r.status, r.value, r.firstPlacesLine, r.srLabel])).toEqual([
      [1, 'winner', '11 pts', '1re place pour 2 votants', '1re, Minuit Pile, 11 points'],
      [2, null, '10 pts', '1re place pour 2 votants', '2e, Rivière Sauvage, 10 points'],
      [3, null, '8 pts', '1re place pour 1 votant', '3e, Néon Bleu, 8 points'],
      [4, null, '1 pt', null, '4e, Marée Basse, 1 point'],
    ])
    expect(rows.map((r) => r.ratio)).toEqual([11 / 15, 10 / 15, 8 / 15, 1 / 15])
  })

  it('C1 anonyme (C6-a) : « 11 points sur 15 possibles. » seulement, aucune sous-ligne de 1res places', () => {
    const { view, rows } = ranking(ids.anonC1, true)
    expect(view.summary).toBe('11 points sur 15 possibles.')
    expect(rows.every((r) => r.firstPlacesLine === null)).toBe(true)
    expect(JSON.stringify({ view, rows })).not.toContain('1re place')
  })

  it('C2 : départage par les 1res places, publié dans les deux modes ; ex æquo sous la 1re place', () => {
    const nominatif = ranking(ids.c2)
    expect(nominatif.view.summary).toBe(
      '4 points sur 8 possibles. À égalité avec Le Dernier Train et Sans Retour, départagé par les 1res places : 2 contre 1 chacune.'
    )
    expect(nominatif.rows.map((r) => [r.rank, r.status, r.srLabel])).toEqual([
      [1, 'winner', '1re, Minuit Pile, 4 points'],
      [2, 'tied', '2e ex æquo, Le Dernier Train, 4 points'],
      [2, 'tied', '2e ex æquo, Sans Retour, 4 points'],
    ])
    const anonyme = ranking(ids.anonC2, true)
    expect(anonyme.view).toEqual({
      outcome: 'selected',
      headline: 'Retenu : Le quatuor à cordes',
      summary: '4 points sur 8 possibles. À égalité avec La chorale et Le DJ, départagé par les 1res places : 2 contre 1 chacune.',
    })
    expect(anonyme.rows.every((r) => r.firstPlacesLine === null)).toBe(true)
  })

  it('départage contre une seule option, ou à nombres différents', () => {
    const tally = (others: [string, number][]) =>
      parseRankingTally({
        voters: 4,
        max_points: 8,
        first_places_tiebreak: true,
        top_option_ids: ['a'],
        options: [
          { option_id: 'a', position: 1, label: 'A', rank: 1, points: 4, first_places: 2 },
          ...others.map(([label, fp], i) => ({ option_id: label, position: i + 2, label, rank: 2, points: 4, first_places: fp })),
        ],
      })
    const summary = (others: [string, number][]) =>
      rankingResult({ verdict: 'selected', tally: tally(others), options: [], anonymous: true }).view.summary
    expect(summary([['B', 1]])).toBe('4 points sur 8 possibles. À égalité avec B, départagé par les 1res places : 2 contre 1.')
    expect(summary([['B', 1], ['C', 0]])).toBe(
      '4 points sur 8 possibles. À égalité avec B et C, départagé par les 1res places : 2 contre 1 pour B et 0 pour C.'
    )
  })

  it('C3 : égalité finale, toutes « 1re ex æquo »', () => {
    const { view, rows } = ranking(ids.c3)
    expect(view).toEqual({
      outcome: 'tie',
      headline: 'Égalité entre Noir, Bordeaux et Vert sapin (3 points) — à départager',
      summary: TIE_SUMMARY,
    })
    expect(rows.map((r) => r.srLabel)).toEqual(['1re ex æquo, Noir, 3 points', '1re ex æquo, Bordeaux, 3 points', '1re ex æquo, Vert sapin, 3 points'])
    expect(rows.every((r) => r.status === 'tied')).toBe(true)
  })

  it('C3 anonyme (égalité persistante) : 1res places non publiées, libellés figés', () => {
    const c = extra('C3anon')
    const { view, rows } = rankingResult({ ...c, tally: parseRankingTally(c.tally), anonymous: true })
    expect(view.headline).toBe('Égalité entre A, B et C (3 points) — à départager')
    expect(rows.every((r) => r.firstPlacesLine === null)).toBe(true)
  })

  it('C4 : égalité entre les deux premières, la 3e reste 3e (rang de la base)', () => {
    const c = extra('C4')
    const { view, rows } = rankingResult({ ...c, tally: parseRankingTally(c.tally), anonymous: false })
    expect(view.headline).toBe('Égalité entre A et B (3 points) — à départager')
    expect(rows.map((r) => [r.rank, r.status, r.value])).toEqual([
      [1, 'tied', '3 pts'],
      [1, 'tied', '3 pts'],
      [3, null, '0 pt'],
    ])
  })

  it('C5 : ex æquo sous la 1re place (1, 2, 2, 4) et « Copier l’ordre »', () => {
    const { view, rows } = ranking(ids.c5)
    expect(view.summary).toBe('6 points sur 6 possibles · 1re place pour 2 votants sur 2.')
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 2, 4])
    expect(rankingOrderText(rows)).toBe('1. Batterie, 2. Basse (ex æquo), 2. Guitares (ex æquo), 4. Chant')
  })

  it('C6 : les 1res places du résumé sont celles de la gagnante', () => {
    const c = extra('C6')
    const { view } = rankingResult({ ...c, tally: parseRankingTally(c.tally), anonymous: false })
    expect(view).toEqual({ outcome: 'selected', headline: 'Retenu : B', summary: '7 points sur 10 possibles · 1re place pour 2 votants sur 5.' })
  })

  it('aucun vote et anonyme sous le seuil', () => {
    expect(ranking(ids.noVote)).toEqual({ view: NO_VOTE, rows: [] })
    expect(ranking(ids.anonWithheld, true).view).toEqual({ outcome: 'withheld', headline: 'Pas de résultat publié', summary: '' })
  })
})

describe('verdict et frise Élimination (parcours §5.3, spec §6.3, cadrage §4)', () => {
  it('E1 : retenue au 3e tour, frise du dernier tour au premier, en points', () => {
    const { view, rounds } = elimination(ids.e1)
    expect(view).toEqual({
      outcome: 'selected',
      headline: 'Retenu : Lignes de fuite au 3e tour',
      summary: '3 votants sur 5 la préfèrent à Contre-jour.',
    })
    expect(rounds.map((r) => [r.round, r.isLast, r.title, r.expandedTitle])).toEqual([
      [3, true, "Tour 3 · Lignes de fuite l'emporte", "Tour 3 · Lignes de fuite l'emporte"],
      [2, false, 'Tour 2 · Après la pluie est éliminée', 'Tour 2 · 3 options'],
      [1, false, 'Tour 1 · Nuits blanches est éliminée', 'Tour 1 · 4 options'],
    ])
    expect(rounds.map((r) => spaced(r.pointsLine))).toEqual([
      'Lignes de fuite 3 · Contre-jour 2',
      'Lignes de fuite 6 · Contre-jour 5 · Après la pluie 4 pts',
      'Lignes de fuite 11 · Contre-jour 10 · Après la pluie 8 · Nuits blanches 1 pt',
    ])
    expect(rounds[1].accessibleName).toBe(
      'Tour 2, Après la pluie est éliminée. Lignes de fuite 6 points, Contre-jour 5, Après la pluie 4.'
    )
    expect(rounds[0].accessibleName).toBe("Tour 3, Lignes de fuite l'emporte. Lignes de fuite 3 votants, Contre-jour 2.")
  })

  it('E1 : dernier tour = duel en votants, la perdante n’est pas « éliminée » ; tours intermédiaires en points', () => {
    const [duel, tour2, tour1] = elimination(ids.e1).rounds
    expect(duel.duelLine).toBe('3 votants sur 5 la préfèrent à Contre-jour')
    expect(duel.rows.map((r) => [r.label, r.value, r.ratio, r.eliminated, r.status])).toEqual([
      ['Lignes de fuite', '3', 3 / 5, false, 'winner'],
      ['Contre-jour', '2', 2 / 5, false, null],
    ])
    // Barre : points / (votants × (options en course − 1)).
    expect(tour2.rows.map((r) => [r.value, r.ratio, r.eliminated])).toEqual([
      ['6 pts', 6 / 10, false],
      ['5 pts', 5 / 10, false],
      ['4 pts', 4 / 10, true],
    ])
    expect(tour1.rows.map((r) => r.ratio)).toEqual([11 / 15, 10 / 15, 8 / 15, 1 / 15])
    expect(tour2.duelLine).toBeNull()
    expect(tour2.tieBreak).toBeNull()
  })

  it('ligne de points : insécables autour du nombre, coupure seulement après un « · » (BAR-952)', () => {
    const [duel, tour2] = elimination(ids.e1).rounds
    expect(tour2.pointsLine).toBe('Lignes de fuite\u00a06\u00a0· Contre-jour\u00a05\u00a0· Après la pluie\u00a04\u00a0pts')
    expect(duel.pointsLine).toBe('Lignes de fuite\u00a03\u00a0· Contre-jour\u00a02')
    // Toutes les frises amorcées (E9 : 9 tours, 10 options) : aucune espace sécable avant un
    // nombre, « pt(s) » ou « · ». La ligne ne peut se couper que dans un libellé ou après un « · ».
    const lines = [ids.e1, ids.e3, ids.e4, ids.e8, ids.anonE1, ids.anonE9].flatMap((id) => elimination(id).rounds.map((r) => r.pointsLine))
    expect(lines.length).toBeGreaterThan(15)
    for (const line of lines) expect(line).not.toMatch(/ (?:\d|pts?\b|·)/)
  })

  it('E2 : points du tour triés du plus haut au plus bas', () => {
    const c = extra('E2')
    const { view, rounds } = eliminationResult({ ...c, tally: parseEliminationTally(c.tally) })
    expect(view.headline).toBe('Retenu : A au 2e tour')
    expect(spaced(rounds[1].pointsLine)).toBe('B 7 · A 6 · C 2 pts')
  })

  it('E3 : égalité pour la dernière place, duel perdu', () => {
    const { view, rounds } = elimination(ids.e3)
    expect(view).toEqual({
      outcome: 'selected',
      headline: 'Retenu : Les Fidèles au 2e tour',
      summary: '3 votants sur 3 la préfèrent à La Meute.',
    })
    expect(rounds[1].title).toBe('Tour 1 · Le Premier Rang est éliminée')
    expect(rounds[1].tieBreak).toBe('Égalité pour la dernière place : Le Premier Rang perd son duel contre La Meute.')
  })

  it('E4 : sans duel final, la frise s’arrête sur l’élimination groupée', () => {
    const { view, rounds } = elimination(ids.e4)
    expect(view).toEqual({
      outcome: 'selected',
      headline: 'Retenu : Le Hibou au 1er tour',
      summary: 'Le Renard et Le Chat Noir, à égalité pour la dernière place, sont éliminées ensemble.',
    })
    expect(rounds).toHaveLength(1)
    expect(rounds[0]).toMatchObject({
      round: 1,
      isLast: true,
      title: 'Tour 1 · Le Renard et Le Chat Noir sont éliminées',
      expandedTitle: 'Tour 1 · Le Renard et Le Chat Noir sont éliminées',
      tieBreak: 'Égalité pour la dernière place : Le Renard et Le Chat Noir sont éliminées ensemble.',
      duelLine: null,
    })
    expect(spaced(rounds[0].pointsLine)).toBe('Le Hibou 6 · Le Renard 3 · Le Chat Noir 3 pts')
    expect(rounds[0].rows.map((r) => [r.label, r.status, r.eliminated])).toEqual([
      ['Le Hibou', 'winner', false],
      ['Le Renard', null, true],
      ['Le Chat Noir', null, true],
    ])
  })

  it('E5 : trois options à égalité pour la dernière place, éliminées ensemble', () => {
    const c = extra('E5')
    const { view, rounds } = eliminationResult({ ...c, tally: parseEliminationTally(c.tally) })
    expect(view.headline).toBe('Retenu : C au 1er tour')
    expect(view.summary).toBe('A, B et D, à égalité pour la dernière place, sont éliminées ensemble.')
    expect(rounds[0].title).toBe('Tour 1 · A, B et D sont éliminées')
    expect(rounds[0].tieBreak).toBe('Égalité pour la dernière place : A, B et D sont éliminées ensemble.')
  })

  it('E8 : duel final nul, égalité au dernier tour', () => {
    const { view, rounds } = elimination(ids.e8)
    expect(view).toEqual({
      outcome: 'tie',
      headline: 'Égalité entre Rennes et Lyon au dernier tour — à départager',
      summary: TIE_SUMMARY,
    })
    expect(rounds[0]).toMatchObject({ round: 2, title: 'Tour 2 · égalité', duelLine: null })
    expect(spaced(rounds[0].pointsLine)).toBe('Rennes 2 · Lyon 2')
    expect(rounds[0].rows.map((r) => [r.value, r.status, r.eliminated])).toEqual([
      ['2', 'tied', false],
      ['2', 'tied', false],
    ])
    expect(rounds[1].title).toBe('Tour 1 · Lille est éliminée')
    expect(spaced(rounds[1].pointsLine)).toBe('Rennes 6 · Lyon 6 · Lille 0 pt')
  })

  it('E7 : toutes à égalité dès le 1er tour', () => {
    const c = extra('E7')
    const { view, rounds } = eliminationResult({ ...c, tally: parseEliminationTally(c.tally) })
    expect(view.headline).toBe('Égalité entre A, B et C au dernier tour — à départager')
    expect(rounds.map((r) => [r.title, spaced(r.pointsLine)])).toEqual([['Tour 1 · égalité', 'A 3 · B 3 · C 3 pts']])
  })

  it('E9 anonyme : 9 tours, chaque intitulé garde son numéro', () => {
    const { view, rounds } = elimination(ids.anonE9)
    expect(view).toEqual({
      outcome: 'selected',
      headline: 'Retenu : Minuit Pile au 9e tour',
      summary: '2 votants sur 3 la préfèrent à Rivière Sauvage.',
    })
    expect(rounds.map((r) => r.round)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1])
    expect(rounds.every((r) => r.title.startsWith(`Tour ${r.round} · `) && r.accessibleName.startsWith(`Tour ${r.round}, `))).toBe(true)
  })

  it('aucun vote et anonyme sous le seuil', () => {
    const empty = eliminationResult({ verdict: 'no_result', tally: parseEliminationTally({ voters: 0, rounds: [] }), options: [] })
    expect(empty).toEqual({ view: NO_VOTE, rounds: [] })
    const withheld = eliminationResult({ verdict: 'withheld', tally: parseEliminationTally({ system: 'elimination', voters: 2 }), options: [] })
    expect(withheld).toEqual({ view: { outcome: 'withheld', headline: 'Pas de résultat publié', summary: '' }, rounds: [] })
  })
})

describe('vocabulaire des résultats (C6-a, C6-b, C10-c)', () => {
  it('ni « voix », ni report, ni bulletin dans aucun verdict ni détail amorcé', () => {
    for (const id of [ids.m1, ids.m3, ids.m4, ids.m8, ids.m9, ids.anonM1]) expectNoForbiddenWords(mentions(id))
    for (const id of [ids.c1, ids.c2, ids.c3, ids.c5, ids.noVote]) expectNoForbiddenWords(ranking(id))
    for (const id of [ids.anonC1, ids.anonC2, ids.anonWithheld]) expectNoForbiddenWords(ranking(id, true))
    for (const id of [ids.e1, ids.e3, ids.e4, ids.e8, ids.anonE1, ids.anonE9]) expectNoForbiddenWords(elimination(id))
  })
})

describe('« Comment le résultat est calculé ? » (parcours §5.6, au mot près)', () => {
  // Textes du parcours de Zoé, recopiés tels quels ; l'écran écrit les ordinaux sans exposant
  // (« 1re », lisibles par les synthèses vocales) et l'apostrophe typographique.
  const PARCOURS = {
    majority_judgment: {
      rule: "Chacun donne une mention à chaque option. La mention majoritaire d'une option est la meilleure mention que plus de la moitié des votants lui donnent, ou mieux. Si aucune option n'a pour mention majoritaire « Passable » ou mieux, aucune n'est retenue. Sinon, l'option qui a la meilleure mention majoritaire est retenue ; si plusieurs options sont à égalité, on retire à chacune une mention égale à leur mention majoritaire, puis on recommence jusqu'à ce qu'elles se séparent.",
      example:
        'Exemple, 5 votants : A reçoit Très bien, Bien, Bien, Passable, À rejeter : 3 votants lui donnent Bien ou mieux, sa mention est Bien. B reçoit Très bien, Très bien, Bien, Assez bien, Insuffisant : Bien aussi. C : Bien, Assez bien, Assez bien, Passable, Passable, sa mention est Assez bien. A et B sont à égalité sur Bien : on retire un Bien à chacune. Il reste à A Très bien, Bien, Passable, À rejeter : Passable. Il reste à B Très bien, Très bien, Assez bien, Insuffisant : Assez bien. B est retenue.',
    },
    ranking: {
      rule: "Chacun range toutes les options. Chaque place rapporte des points : avec 4 options, la 1ʳᵉ place vaut 3 points, la 2ᵉ 2, la 3ᵉ 1 et la dernière 0. L'option qui totalise le plus de points est retenue. À égalité en tête, c'est celle qui a le plus de 1ʳᵉˢ places. L'ordre du groupe suit les totaux ; en dessous de la 1ʳᵉ place, des options à égalité de points partagent le même rang.",
      example: "Exemple, 5 votants, 4 morceaux : A totalise 11 points sur 15 possibles, B 10, C 8, D 1. A est retenue, et l'ordre du groupe est A, B, C, D.",
    },
    elimination: {
      rule: "Chacun range toutes les options. À chaque tour, on compte les points comme dans Classer, mais seulement entre les options encore en course, et celle qui en a le moins est éliminée. Au dernier tour, il reste deux options : la gagnante est celle que la majorité des votants place devant l'autre. Si deux options sont à égalité pour la dernière place, on élimine celle que la majorité place derrière l'autre ; si elles sont encore à égalité, ou si trois options ou plus sont à égalité, elles sont éliminées ensemble. Si cela éliminait toutes les options restantes, il y a égalité et aucune n'est retenue.",
      example:
        "Exemple, mêmes 5 votants : tour 1, A 11, B 10, C 8, D 1 → D est éliminée. Tour 2, entre A, B et C (2, 1 et 0 points) : A 6, B 5, C 4 → C est éliminée. Tour 3 : 3 votants sur 5 placent A devant B → A l'emporte.",
    },
  } as const
  // Et des guillemets insécables (BAR-952).
  const screen = (text: string) =>
    text
      .replace(/ʳᵉˢ/g, 'res')
      .replace(/ʳᵉ/g, 're')
      .replace(/ᵉʳ/g, 'er')
      .replace(/ᵉ/g, 'e')
      .replace(/'/g, '’')
      .replace(/« /g, '«\u00a0')
      .replace(/ »/g, '\u00a0»')

  for (const system of ['majority_judgment', 'ranking', 'elimination'] as const) {
    it(system, () => {
      expect(PREFERENCE_HOW_COMPUTED[system].rule).toBe(screen(PARCOURS[system].rule))
      expect(PREFERENCE_HOW_COMPUTED[system].example).toBe(screen(PARCOURS[system].example))
      expectNoForbiddenWords(PREFERENCE_HOW_COMPUTED[system])
    })
  }

  it('titres', () => {
    expect([PREFERENCE_HOW_COMPUTED.majority_judgment.title, PREFERENCE_HOW_COMPUTED.ranking.title, PREFERENCE_HOW_COMPUTED.elimination.title]).toEqual([
      'Mentions',
      'Classer',
      'Élimination',
    ])
  })

  it('les exemples chiffrés sont ceux que la base calcule (C1, E1, M1 rejoués)', () => {
    // Classer et Élimination : mêmes 5 bulletins que les fixtures C1 et E1.
    expect(ranking(ids.c1).rows.map((r) => r.points)).toEqual([11, 10, 8, 1])
    expect(elimination(ids.e1).rounds.map((r) => r.rows.map((x) => x.points))).toEqual([
      [3, 2],
      [6, 5, 4],
      [11, 10, 8, 1],
    ])
    // Mentions : B retenue après retrait d'un « Bien », comme dans l'exemple.
    expect(mentions(ids.m1).rows[0].label).toBe('La Cave à Musique')
  })
})

describe('textes des bulletins (spec §2 et §3, parcours §2 à §4)', () => {
  it('consignes', () => {
    expect(MENTIONS_INSTRUCTION).toBe('Donne une mention à chaque option, puis valide ton vote.')
    expect(rankingInstruction('ranking')).toEqual(['Touche les options dans ton ordre de préférence, puis ajuste avec ↑ ↓.'])
    expect(rankingInstruction('elimination')).toEqual([
      'Touche les options dans ton ordre de préférence, puis ajuste avec ↑ ↓.',
      'Classe-les toutes : à chaque tour, ton classement compte entre les options qui restent.',
    ])
  })

  it('messages sous « Valider mon vote »', () => {
    expect(rankingMissingHint(2)).toBe('Classe toutes les options pour valider (il en reste 2).')
    expect(mentionsMissingHint(2)).toBe('Il manque une mention pour 2 options.')
    expect(mentionsMissingHint(1)).toBe('Il manque une mention pour 1 option.')
  })

  it('récapitulatifs : 3 premières puis « + N autres », classement complet, mentions de la meilleure à la moins bonne', () => {
    const label = (id: string) => id.toUpperCase()
    expect(rankingSummary(['a', 'b', 'c', 'd', 'e'], label)).toEqual({ shown: '1. A · 2. B · 3. C', more: 2 })
    expect(rankingSummary(['a', 'b'], label)).toEqual({ shown: '1. A · 2. B', more: 0 })
    expect(rankingLine(['b', 'a', 'c', 'd'], label)).toBe('1. B · 2. A · 3. C · 4. D')
    const options = ['A', 'B', 'C', 'D'].map((l, i) => ({ id: l.toLowerCase(), position: i + 1, label: l, date_at: null }))
    expect(mentionsLine({ a: 4, b: 5, c: 4 }, options)).toBe('B Très bien · A Bien · C Bien')
  })
})

/** Autres vecteurs rejoués (nominatif, sauf `C3anon`), pour les cas de texte absents des fixtures. */
const LOT6_EXTRA_TALLIES: Record<string, { verdict: string; tally: unknown }> = {
  M2: { verdict: 'rejected', tally: { system: 'majority_judgment', voters: 3, options: [{ rank: 1, label: 'A', date_at: null, profile: [2, 0, 0, 0, 0, 1], position: 1, option_id: 'A', majority_mention: 0 }, { rank: 2, label: 'B', date_at: null, profile: [2, 0, 0, 0, 1, 0], position: 2, option_id: 'B', majority_mention: 0 }, { rank: 3, label: 'C', date_at: null, profile: [3, 0, 0, 0, 0, 0], position: 3, option_id: 'C', majority_mention: 0 }], best_mention: 0, top_option_ids: [], winner_support: null, best_option_ids: ['A'] } },
  M10: { verdict: 'selected', tally: { system: 'majority_judgment', voters: 3, options: [{ rank: 1, label: 'A', date_at: null, profile: [0, 0, 0, 0, 1, 2], position: 1, option_id: 'A', majority_mention: 5 }, { rank: 2, label: 'B', date_at: null, profile: [0, 0, 0, 0, 2, 1], position: 2, option_id: 'B', majority_mention: 4 }, { rank: 3, label: 'C', date_at: null, profile: [0, 0, 3, 0, 0, 0], position: 3, option_id: 'C', majority_mention: 2 }, { rank: 3, label: 'D', date_at: null, profile: [0, 0, 3, 0, 0, 0], position: 4, option_id: 'D', majority_mention: 2 }, { rank: 3, label: 'E', date_at: null, profile: [0, 0, 3, 0, 0, 0], position: 5, option_id: 'E', majority_mention: 2 }, { rank: 3, label: 'F', date_at: null, profile: [0, 0, 3, 0, 0, 0], position: 6, option_id: 'F', majority_mention: 2 }, { rank: 3, label: 'G', date_at: null, profile: [0, 0, 3, 0, 0, 0], position: 7, option_id: 'G', majority_mention: 2 }, { rank: 3, label: 'H', date_at: null, profile: [0, 0, 3, 0, 0, 0], position: 8, option_id: 'H', majority_mention: 2 }, { rank: 3, label: 'I', date_at: null, profile: [0, 0, 3, 0, 0, 0], position: 9, option_id: 'I', majority_mention: 2 }, { rank: 3, label: 'J', date_at: null, profile: [0, 0, 3, 0, 0, 0], position: 10, option_id: 'J', majority_mention: 2 }], best_mention: 5, top_option_ids: ['A'], winner_support: 2, best_option_ids: ['A'] } },
  C4: { verdict: 'tie', tally: { system: 'ranking', voters: 2, options: [{ rank: 1, label: 'A', points: 3, date_at: null, position: 1, option_id: 'A', first_places: 1 }, { rank: 1, label: 'B', points: 3, date_at: null, position: 2, option_id: 'B', first_places: 1 }, { rank: 3, label: 'C', points: 0, date_at: null, position: 3, option_id: 'C', first_places: 0 }], max_points: 4, top_option_ids: ['A', 'B'], first_places_tiebreak: false } },
  C6: { verdict: 'selected', tally: { system: 'ranking', voters: 5, options: [{ rank: 1, label: 'B', points: 7, date_at: null, position: 2, option_id: 'B', first_places: 2 }, { rank: 2, label: 'A', points: 6, date_at: null, position: 1, option_id: 'A', first_places: 3 }, { rank: 3, label: 'C', points: 2, date_at: null, position: 3, option_id: 'C', first_places: 0 }], max_points: 10, top_option_ids: ['B'], first_places_tiebreak: false } },
  E2: { verdict: 'selected', tally: { rounds: [{ duel: null, round: 1, points: [{ points: 6, option_id: 'A' }, { points: 7, option_id: 'B' }, { points: 2, option_id: 'C' }], reason: 'fewest_points', eliminated_option_ids: ['C'] }, { duel: null, round: 2, points: [{ points: 3, option_id: 'A' }, { points: 2, option_id: 'B' }], reason: 'final_duel', eliminated_option_ids: ['B'] }], system: 'elimination', voters: 5, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }], final_duel: { for: 3, against: 2, option_id: 'A', opponent_option_id: 'B' }, final_round: 2, top_option_ids: ['A'] } },
  E5: { verdict: 'selected', tally: { rounds: [{ duel: null, round: 1, points: [{ points: 6, option_id: 'A' }, { points: 6, option_id: 'B' }, { points: 12, option_id: 'C' }, { points: 6, option_id: 'D' }], reason: 'tied_several', eliminated_option_ids: ['A', 'B', 'D'] }], system: 'elimination', voters: 5, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }, { label: 'D', date_at: null, position: 4, option_id: 'D' }], final_duel: null, final_round: 1, top_option_ids: ['C'] } },
  E7: { verdict: 'tie', tally: { rounds: [{ duel: null, round: 1, points: [{ points: 3, option_id: 'A' }, { points: 3, option_id: 'B' }, { points: 3, option_id: 'C' }], reason: 'tie', eliminated_option_ids: [] }], system: 'elimination', voters: 3, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }], final_duel: null, final_round: 1, top_option_ids: ['A', 'B', 'C'] } },
  C3anon: { verdict: 'tie', tally: { system: 'ranking', voters: 3, options: [{ rank: 1, label: 'A', points: 3, date_at: null, position: 1, option_id: 'A', first_places: null }, { rank: 1, label: 'B', points: 3, date_at: null, position: 2, option_id: 'B', first_places: null }, { rank: 1, label: 'C', points: 3, date_at: null, position: 3, option_id: 'C', first_places: null }], max_points: 6, top_option_ids: ['A', 'B', 'C'], first_places_tiebreak: false } },
}

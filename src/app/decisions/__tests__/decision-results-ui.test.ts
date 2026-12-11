import { describe, expect, it } from 'vitest'

import { cardVerdict, howComputed, joinNames, optionsVerdict, votersLabel } from '@/app/decisions/decision-results-ui'
import { parseOptionsTally, type DecisionOption } from '@/lib/decision-systems'

const opt = (id: string, patch: Partial<DecisionOption>): DecisionOption => ({
  id,
  decision_id: 'd1',
  version_id: 'v1',
  position: 1,
  label: null,
  date_at: null,
  ...patch,
})

// Exemple des règles BAR-163 (5 votants) : sam. 12, dim. 13, ven. 18.
const dates = [
  opt('sam', { position: 1, date_at: '2026-12-12T19:00:00Z' }),
  opt('dim', { position: 2, date_at: '2026-12-13T17:00:00Z' }),
  opt('ven', { position: 3, date_at: '2026-12-17T23:00:00Z' }),
]
const availabilityTally = (top: string[]) =>
  parseOptionsTally({
    system: 'availability',
    voters: 5,
    top_option_ids: top,
    options: [
      { option_id: 'sam', position: 1, yes: 3, maybe: 1, no: 1, available: 4 },
      { option_id: 'dim', position: 2, yes: 4, maybe: 0, no: 1, available: 4 },
      { option_id: 'ven', position: 3, yes: 2, maybe: 0, no: 3, available: 2 },
    ],
  })

describe('verdict Disponibilités (maquettes BAR-167 §5.1)', () => {
  it('gagnant : date retenue, gagnante en tête du détail', () => {
    const view = optionsVerdict({
      system: 'availability',
      allowMultiple: false,
      verdict: 'selected',
      tally: availabilityTally(['dim']),
      options: dates,
      voters: 5,
    })
    expect(view.outcome).toBe('selected')
    expect(view.headline).toBe('Retenu : dim. 13 déc.')
    expect(view.summary).toBe('4/5 dispo')
    expect(view.rows.map((r) => [r.label, r.status])).toEqual([
      ['dim. 13 déc. · 18:00', 'winner'],
      ['sam. 12 déc. · 20:00', null],
      ['ven. 18 déc.', null],
    ])
    expect(view.rows[1]).toMatchObject({ value: '4 dispo', detail: '3 Oui · 1 Si besoin · 1 Non' })
  })

  it('gagnant avec « si besoin » : le texte le précise', () => {
    const view = optionsVerdict({
      system: 'availability',
      allowMultiple: false,
      verdict: 'selected',
      tally: availabilityTally(['sam']),
      options: dates,
      voters: 5,
    })
    expect(view.summary).toBe('4/5 dispo, dont 1 si besoin')
  })

  it('égalité : aucune date retenue, ex æquo signalés', () => {
    const view = optionsVerdict({
      system: 'availability',
      allowMultiple: false,
      verdict: 'tie',
      tally: availabilityTally(['sam', 'dim']),
      options: dates,
      voters: 5,
    })
    expect(view.outcome).toBe('tie')
    expect(view.headline).toBe('Égalité : sam. 12 déc. et dim. 13 déc.')
    expect(view.summary).toBe('4/5 dispo. Aucune date retenue. À départager par une nouvelle version.')
    expect(view.rows.filter((r) => r.status === 'tied')).toHaveLength(2)
    expect(view.rows.some((r) => r.status === 'winner')).toBe(false)
  })

  it('personne dispo, puis aucun vote', () => {
    const nobody = optionsVerdict({
      system: 'availability',
      allowMultiple: false,
      verdict: 'no_result',
      tally: availabilityTally([]),
      options: dates,
      voters: 5,
    })
    expect(nobody.headline).toBe('Aucune date retenue')
    expect(nobody.summary).toBe('Aucune date ne convient à personne.')
    const none = optionsVerdict({
      system: 'availability',
      allowMultiple: false,
      verdict: 'no_result',
      tally: parseOptionsTally({ top_option_ids: [], options: [] }),
      options: dates,
      voters: 0,
    })
    expect(none).toMatchObject({ outcome: 'no_result', headline: 'Aucun vote', summary: 'Pas de résultat.' })
  })

  it('libellés repris du tally figé quand les options ne sont pas chargées', () => {
    const view = optionsVerdict({
      system: 'availability',
      allowMultiple: false,
      verdict: 'selected',
      tally: parseOptionsTally({
        top_option_ids: ['x'],
        options: [{ option_id: 'x', position: 1, date_at: '2026-12-12T19:00:00Z', yes: 5, maybe: 0, no: 0, available: 5 }],
      }),
      options: [],
      voters: 5,
    })
    expect(view.headline).toBe('Retenu : sam. 12 déc.')
    expect(view.summary).toBe('5/5 dispo')
  })
})

describe('verdict Choisir une option', () => {
  const options = [opt('noir', { position: 1, label: 'Noir' }), opt('blanc', { position: 2, label: 'Blanc' })]
  const tally = (top: string[], noir: number, blanc: number) =>
    parseOptionsTally({
      top_option_ids: top,
      options: [
        { option_id: 'noir', position: 1, votes: noir },
        { option_id: 'blanc', position: 2, votes: blanc },
      ],
    })

  it('choix unique : voix', () => {
    const view = optionsVerdict({ system: 'choice', allowMultiple: false, verdict: 'selected', tally: tally(['noir'], 3, 2), options, voters: 5 })
    expect(view.headline).toBe('Retenu : Noir')
    expect(view.summary).toBe('3 voix sur 5')
    expect(view.rows[1].value).toBe('2 voix')
  })

  it('plusieurs réponses : votants d’accord', () => {
    const view = optionsVerdict({ system: 'choice', allowMultiple: true, verdict: 'selected', tally: tally(['noir'], 4, 3), options, voters: 5 })
    expect(view.summary).toBe("4 votants sur 5 d'accord")
    expect(view.rows[0].value).toBe('4 sur 5 votants')
  })

  it('égalité', () => {
    const view = optionsVerdict({ system: 'choice', allowMultiple: false, verdict: 'tie', tally: tally(['noir', 'blanc'], 2, 2), options, voters: 4 })
    expect(view.headline).toBe('Égalité : Noir et Blanc')
    expect(view.summary).toBe('2 voix chacun. Aucune option retenue. À départager par une nouvelle version.')
  })
})

describe('verdict Noter', () => {
  const options = [opt('a', { position: 1, label: 'Morceau A' }), opt('b', { position: 2, label: 'Morceau B' })]
  it('gagnant : moyenne et nombre de notes ; détail avec les 5★', () => {
    const view = optionsVerdict({
      system: 'rating',
      allowMultiple: false,
      verdict: 'selected',
      tally: parseOptionsTally({
        top_option_ids: ['a'],
        options: [
          { option_id: 'a', position: 1, ratings: 5, sum: 21, average: 4.2, fives: 2 },
          { option_id: 'b', position: 2, ratings: 5, sum: 19, average: 3.8, fives: 2 },
        ],
      }),
      options,
      voters: 5,
    })
    expect(view.headline).toBe('Retenu : Morceau A')
    expect(view.summary).toBe('4,2/5, 5 notes')
    expect(view.rows[0]).toMatchObject({ value: '4,2/5', detail: '5 notes · 2 × 5★', status: 'winner' })
  })

  it('égalité de moyenne affichée avec une décimale', () => {
    const view = optionsVerdict({
      system: 'rating',
      allowMultiple: false,
      verdict: 'tie',
      tally: parseOptionsTally({
        top_option_ids: ['a', 'b'],
        options: [
          { option_id: 'a', position: 1, ratings: 2, average: 4, fives: 1 },
          { option_id: 'b', position: 2, ratings: 2, average: 4, fives: 1 },
        ],
      }),
      options,
      voters: 2,
    })
    expect(view.headline).toBe('Égalité : Morceau A et Morceau B')
    expect(view.summary).toContain('4,0/5.')
  })
})

describe('liste et textes', () => {
  it('verdict court de la liste, sans confondre avec Pour / Contre', () => {
    expect(cardVerdict({ vote_system: 'availability', verdict: 'selected', tally: {} as never })).toEqual({
      outcome: 'selected',
      headline: 'Date retenue',
    })
    expect(cardVerdict({ vote_system: 'rating', verdict: 'tie', tally: {} as never }).headline).toBe('Égalité')
    expect(cardVerdict({ vote_system: 'choice', verdict: 'no_result', tally: {} as never }).headline).toBe('Aucun résultat')
    expect(
      cardVerdict({ vote_system: 'approve_reject', verdict: 'adopted', tally: { approve: 3, reject: 1, abstain: 0 } }).headline
    ).toBe('Adoptée')
  })

  it('« Comment le résultat est calculé ? » suit les règles de BAR-163', () => {
    expect(howComputed('availability', false).rule).toContain('le plus de « Oui »')
    expect(howComputed('choice', true).title).toBe('Choisir une option (plusieurs réponses)')
    expect(howComputed('rating', false).example).toContain('moyenne 4,2')
  })

  it('accords', () => {
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B et C')
    expect(votersLabel(1, 6)).toBe('1 votant sur 6 membres')
  })
})

import { describe, expect, it } from 'vitest'

import {
  ballotProgress,
  ballotsEqual,
  ballotSummary,
  decodeBallot,
  encodeBallot,
  formatAverage,
  formatCalendarDate,
  optionLabel,
  parisDateParts,
  parisDateToIso,
  parseOptionsTally,
  provisionalTally,
  type DecisionOption,
} from '@/lib/decision-systems'

const option = (id: string, patch: Partial<DecisionOption> = {}): DecisionOption => ({
  id,
  decision_id: 'd1',
  version_id: 'v1',
  position: 1,
  label: null,
  date_at: null,
  ...patch,
})

describe('dates proposées à l’heure de Paris (BAR-35)', () => {
  it('formate une date calendaire sans passer par le fuseau du téléphone', () => {
    expect(formatCalendarDate('2026-12-12')).toBe('sam. 12 déc.')
    expect(formatCalendarDate('2026-12-13', '18:00')).toBe('dim. 13 déc. · 18:00')
  })

  it('convertit date + heure de Paris en instant, minuit sans heure', () => {
    expect(parisDateToIso('2026-12-12', '20:00')).toBe('2026-12-12T19:00:00.000Z')
    expect(parisDateToIso('2026-07-14', '')).toBe('2026-07-13T22:00:00.000Z') // heure d'été
    expect(parisDateToIso('', '20:00')).toBeNull()
  })

  it('relit un instant à l’heure de Paris ; 00:00 = « sans heure »', () => {
    expect(parisDateParts('2026-12-12T19:00:00Z')).toEqual({ date: '2026-12-12', time: '20:00' })
    expect(parisDateParts('2026-12-12T23:00:00Z')).toEqual({ date: '2026-12-13', time: '' })
  })

  it('libellé d’une option : la date de Paris, ou le texte', () => {
    expect(optionLabel(option('a', { date_at: '2026-12-12T19:00:00Z' }))).toBe('sam. 12 déc. · 20:00')
    expect(optionLabel(option('a', { date_at: '2026-12-12T19:00:00Z' }), false)).toBe('sam. 12 déc.')
    expect(optionLabel(option('a', { date_at: '2026-12-12T23:00:00Z' }))).toBe('dim. 13 déc.')
    expect(optionLabel(option('a', { label: ' Noir ' }))).toBe('Noir')
    expect(optionLabel(option('a', { position: 3 }))).toBe('Option 3')
  })
})

describe('bulletins (contrat BAR-168 §4)', () => {
  const ids = ['o1', 'o2', 'o3']

  it('encode chaque système dans la forme de choice', () => {
    expect(encodeBallot({ system: 'availability', answers: { o1: 'yes', o2: 'maybe' } })).toEqual({
      availability: { o1: 'yes', o2: 'maybe' },
    })
    expect(encodeBallot({ system: 'choice', selected: ['o2'] })).toEqual({ options: ['o2'] })
    expect(encodeBallot({ system: 'rating', ratings: { o1: 4 } })).toEqual({ ratings: { o1: 4 } })
  })

  it('décode en ignorant les options inconnues et les valeurs invalides', () => {
    expect(decodeBallot('availability', { availability: { o1: 'yes', o2: 'peut-être', zz: 'no' } }, ids)).toEqual({
      system: 'availability',
      answers: { o1: 'yes' },
    })
    expect(decodeBallot('choice', { options: ['o3', 'zz', 'o1'] }, ids)).toEqual({ system: 'choice', selected: ['o1', 'o3'] })
    expect(decodeBallot('rating', { ratings: { o1: 5, o2: 0, o3: 2.5 } }, ids)).toEqual({ system: 'rating', ratings: { o1: 5 } })
    expect(decodeBallot('rating', null, ids)).toEqual({ system: 'rating', ratings: {} })
  })

  it('compare deux bulletins sans tenir compte de l’ordre', () => {
    expect(ballotsEqual({ system: 'choice', selected: ['o1', 'o2'] }, { system: 'choice', selected: ['o2', 'o1'] })).toBe(true)
    expect(ballotsEqual({ system: 'rating', ratings: { o1: 3 } }, { system: 'rating', ratings: { o1: 4 } })).toBe(false)
  })

  it('bulletin complet exigé : une réponse par date, une note par option', () => {
    const partial = ballotProgress({ system: 'availability', answers: { o1: 'yes', o2: 'no' } }, ids)
    expect(partial).toMatchObject({ answered: 2, total: 3, complete: false, label: '2 dates sur 3 remplies' })
    expect(ballotProgress({ system: 'rating', ratings: { o1: 1, o2: 2, o3: 3 } }, ids)).toMatchObject({
      complete: true,
      label: '3 options sur 3 notées',
    })
  })

  it('choix unique : exactement une ; plusieurs réponses : au moins une', () => {
    expect(ballotProgress({ system: 'choice', selected: [] }, ids).complete).toBe(false)
    expect(ballotProgress({ system: 'choice', selected: ['o1'] }, ids)).toMatchObject({ complete: true, label: '1 option choisie' })
    expect(ballotProgress({ system: 'choice', selected: ['o1', 'o2'] }, ids, true)).toMatchObject({
      complete: true,
      label: '2 options cochées',
    })
  })

  it('résume le vote enregistré', () => {
    const opts = [option('o1', { label: 'Noir' }), option('o2', { label: 'Blanc' })]
    expect(ballotSummary({ system: 'availability', answers: { o1: 'yes', o2: 'yes', o3: 'no' } }, opts)).toBe('2 Oui, 1 Non')
    expect(ballotSummary({ system: 'choice', selected: ['o2'] }, opts)).toBe('Blanc')
    expect(ballotSummary({ system: 'rating', ratings: { o1: 4 } }, opts)).toBe('1 note donnée')
  })
})

describe('décompte (lecture seule)', () => {
  it('lit le tally figé par la base', () => {
    const tally = parseOptionsTally({
      system: 'rating',
      voters: 5,
      top_option_ids: ['a'],
      options: [
        { option_id: 'a', position: 1, label: 'Morceau A', date_at: null, ratings: 5, sum: 21, average: 4.2, fives: 2 },
        { option_id: 'b', position: 2, label: 'Morceau B', ratings: 5, sum: 19, average: 3.8, fives: 2 },
        { label: 'sans id' },
      ],
    })
    expect(tally.top).toEqual(['a'])
    expect(tally.voters).toBe(5)
    expect(tally.options).toHaveLength(2)
    expect(tally.options[0]).toMatchObject({ option_id: 'a', label: 'Morceau A', average: 4.2, count: 5, fives: 2 })
  })

  it('résiste à un tally illisible', () => {
    const vide = { options: [], top: [], voters: null }
    expect(parseOptionsTally('illisible')).toEqual(vide)
    expect(parseOptionsTally([])).toEqual(vide)
    expect(parseOptionsTally({ options: [null, 3, { label: 'sans id' }] })).toEqual(vide)
  })

  it('résultats provisoires : comptes seulement, dans l’ordre des options', () => {
    const opts = [option('o1', { position: 1 }), option('o2', { position: 2 })]
    const rows = provisionalTally('availability', opts, [
      { availability: { o1: 'yes', o2: 'maybe' } },
      { availability: { o1: 'no', o2: 'yes' } },
      null,
    ])
    expect(rows.map((r) => r.option_id)).toEqual(['o1', 'o2'])
    expect(rows[0]).toMatchObject({ yes: 1, maybe: 0, no: 1, available: 1 })
    expect(rows[1]).toMatchObject({ yes: 1, maybe: 1, no: 0, available: 2 })
    // Aucun gagnant n'est déduit à l'écran.
    expect(rows.every((r) => !('rank' in r))).toBe(true)

    const ratings = provisionalTally('rating', opts, [{ ratings: { o1: 5, o2: 3 } }, { ratings: { o1: 4 } }])
    expect(ratings[0]).toMatchObject({ count: 2, average: 4.5, fives: 1 })
    expect(ratings[1]).toMatchObject({ count: 1, average: 3 })
  })

  it('moyenne à la française, une décimale même ronde', () => {
    expect(formatAverage(4.2)).toBe('4,2')
    expect(formatAverage(4)).toBe('4,0')
    expect(formatAverage(3.8333)).toBe('3,8')
    expect(formatAverage(null)).toBe('–')
  })
})

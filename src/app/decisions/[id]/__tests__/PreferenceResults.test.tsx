import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { DecisionResult } from '@/lib/decisions'

vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }))

import { EachVote, PreferenceVerdict } from '@/app/decisions/[id]/PreferenceResults'

const result = (patch: Partial<DecisionResult>): DecisionResult => ({
  decision_id: 'd1',
  version_id: 'v1',
  version_number: 1,
  vote_system: 'majority_judgment',
  verdict: 'selected',
  tally: {} as never,
  voters_count: 5,
  active_members_count: 5,
  non_voters_count: 0,
  closed_at: '2026-12-12T17:00:00Z',
  close_reason: 'auto_deadline',
  closed_by: null,
  migrated: false,
  created_at: '2026-12-12T17:00:00Z',
  ...patch,
})

const frozen = (option_id: string, position: number) => ({ option_id, position, label: option_id.toUpperCase(), date_at: null })

/** Exemple du cadrage §2 : A et B à égalité sur « Bien », B retenue après départage. */
const MENTIONS = {
  system: 'majority_judgment',
  voters: 5,
  top_option_ids: ['b'],
  best_option_ids: ['b'],
  best_mention: 4,
  winner_support: 3,
  options: [
    { ...frozen('b', 2), rank: 1, majority_mention: 4, profile: [0, 1, 0, 1, 1, 2] },
    { ...frozen('a', 1), rank: 2, majority_mention: 4, profile: [1, 0, 1, 0, 2, 1] },
    { ...frozen('c', 3), rank: 3, majority_mention: 3, profile: [0, 0, 2, 2, 1, 0] },
  ],
}

const verdict = (r: DecisionResult, anonymous = false) =>
  render(
    <PreferenceVerdict
      system={r.vote_system as 'majority_judgment' | 'ranking' | 'elimination'}
      result={r}
      options={[]}
      closedByName={null}
      anonymous={anonymous}
    />
  )

describe('Verdict Mentions (parcours §5.1, spec §6.1)', () => {
  it('gagnante départagée : titre, résumé, détail trié par résultat, profil et texte équivalent', () => {
    verdict(result({ tally: MENTIONS as never }))
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Retenu : B')
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
      'Mention majoritaire : Bien. 3 votants sur 5 la jugent Bien ou mieux. À égalité avec A sur « Bien », départagé en retirant une mention « Bien » à chacune.'
    )
    const detail = screen.getByTestId('mention-results')
    expect(within(detail).getByRole('heading', { name: 'Détail' })).toBeInTheDocument()
    const rows = within(detail).getAllByTestId('option-result-row')
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('B'),
      expect.stringContaining('A'),
      expect.stringContaining('C'),
    ])
    expect(rows[0]).toHaveTextContent('✓ Retenu')
    expect(rows[0]).toHaveTextContent('Très bien 2 · Bien 1 · Assez bien 1 · Insuffisant 1')
    // `i` : index dans l'ordre de l'auteur (B est la 2e option).
    expect(within(rows[0]).getByTestId('mention-profile-1')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Légende des mentions' }).children).toHaveLength(6)
    expect(screen.getByTestId('decision-how-computed')).toBeInTheDocument()
  })

  it('B5 : aucune option retenue, aucune option nommée, pas de rang 1', () => {
    const tally = {
      ...MENTIONS,
      top_option_ids: [],
      best_mention: 1,
      winner_support: null,
      options: MENTIONS.options.map((o) => ({ ...o, majority_mention: 1 })),
    }
    verdict(result({ verdict: 'rejected', tally: tally as never }))
    expect(screen.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'rejected')
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Aucune option retenue')
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
      "Aucune option n'obtient « Passable » ou mieux (meilleure mention : « Insuffisant »)."
    )
    expect(screen.queryByText('✓ Retenu')).toBeNull()
    expect(screen.queryByText(/Rang 1/)).toBeNull()
  })

  it('égalité finale : « à départager », les ex æquo marqués', () => {
    const tally = { ...MENTIONS, top_option_ids: ['a', 'b'], options: MENTIONS.options.map((o) => ({ ...o, rank: o.option_id === 'c' ? 3 : 1 })) }
    verdict(result({ verdict: 'tie', tally: tally as never }))
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Égalité entre A et B (mention « Bien ») — à départager')
    expect(screen.getAllByText('⚖️ Ex æquo')).toHaveLength(2)
  })
})

const RANKING = {
  system: 'ranking',
  voters: 5,
  max_points: 15,
  top_option_ids: ['a'],
  first_places_tiebreak: false,
  options: [
    { ...frozen('a', 1), rank: 1, points: 11, first_places: 2 },
    { ...frozen('b', 2), rank: 2, points: 8, first_places: 1 },
    { ...frozen('c', 3), rank: 2, points: 8, first_places: 2 },
    { ...frozen('d', 4), rank: 4, points: 3, first_places: 0 },
  ],
}

describe('Verdict Classer (parcours §5.2, spec §6.2)', () => {
  it('nominatif : points et 1res places, rang du serveur affiché tel quel (1, 2, 2, 4)', () => {
    verdict(result({ vote_system: 'ranking', tally: RANKING as never }))
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent('11 points sur 15 possibles · 1re place pour 2 votants sur 5.')
    const detail = screen.getByTestId('ranking-results')
    expect(within(detail).getByRole('heading', { name: 'Classement du groupe' })).toBeInTheDocument()
    const rows = within(detail).getAllByTestId('option-result-row')
    expect(rows[1]).toHaveTextContent('2e ex æquo, B, 8 points')
    expect(rows[2]).toHaveTextContent('2e ex æquo, C, 8 points')
    expect(rows[3]).toHaveTextContent('4e, D, 3 points')
    expect(rows[0]).toHaveTextContent('1re place pour 2 votants')
    expect(rows[0]).toHaveTextContent('11 pts')
  })

  it('anonyme (C6-a) : « 11 points sur 15 possibles. » seulement, aucune sous-ligne de 1res places', () => {
    const tally = { ...RANKING, options: RANKING.options.map((o) => ({ ...o, first_places: null })) }
    const { container } = verdict(result({ vote_system: 'ranking', privacy: 'anonymous', tally: tally as never }), true)
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent(/^11 points sur 15 possibles\.$/)
    expect(screen.queryByText(/1re place pour/)).toBeNull()
    expect(container.textContent).not.toMatch(/bulletin|vote de chacun/i)
  })

  it('départage par les 1res places, publié dans les deux modes', () => {
    const tally = {
      ...RANKING,
      first_places_tiebreak: true,
      options: [
        { ...frozen('a', 1), rank: 1, points: 11, first_places: 2 },
        { ...frozen('b', 2), rank: 2, points: 11, first_places: 1 },
        { ...frozen('c', 3), rank: 3, points: 8, first_places: null },
      ],
    }
    verdict(result({ vote_system: 'ranking', privacy: 'anonymous', tally: tally as never }), true)
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent(
      '11 points sur 15 possibles. À égalité avec B, départagé par les 1res places : 2 contre 1.'
    )
  })
})

/** Exemple du cadrage §4 : D puis C éliminées, A l'emporte au 3e tour (3 contre 2). */
const ELIMINATION = {
  system: 'elimination',
  voters: 5,
  top_option_ids: ['a'],
  final_round: 3,
  final_duel: { option_id: 'a', opponent_option_id: 'b', for: 3, against: 2 },
  rounds: [
    {
      round: 1,
      points: [
        { option_id: 'a', points: 11 },
        { option_id: 'b', points: 10 },
        { option_id: 'c', points: 8 },
        { option_id: 'd', points: 1 },
      ],
      eliminated_option_ids: ['d'],
      reason: 'fewest_points',
      duel: null,
    },
    {
      round: 2,
      points: [
        { option_id: 'a', points: 6 },
        { option_id: 'b', points: 5 },
        { option_id: 'c', points: 4 },
      ],
      eliminated_option_ids: ['c'],
      reason: 'fewest_points',
      duel: null,
    },
    {
      round: 3,
      points: [
        { option_id: 'a', points: 3 },
        { option_id: 'b', points: 2 },
      ],
      eliminated_option_ids: ['b'],
      reason: 'final_duel',
      duel: null,
    },
  ],
  options: [frozen('a', 1), frozen('b', 2), frozen('c', 3), frozen('d', 4)],
}

describe('Verdict Élimination (parcours §5.3, spec §6.3)', () => {
  it('frise du dernier tour au premier, le dernier déplié, des points et jamais de « voix »', async () => {
    const user = userEvent.setup()
    const { container } = verdict(result({ vote_system: 'elimination', tally: ELIMINATION as never }))
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('Retenu : A au 3e tour')
    expect(screen.getByTestId('verdict-summary')).toHaveTextContent('3 votants sur 5 la préfèrent à B.')
    const frise = screen.getByRole('list', { name: 'Déroulé des tours, du dernier au premier' })
    const rounds = within(frise).getAllByTestId(/^elimination-round-/)
    expect(rounds.map((r) => r.getAttribute('data-testid'))).toEqual([
      'elimination-round-3',
      'elimination-round-2',
      'elimination-round-1',
    ])
    const last = within(rounds[0]).getAllByRole('button')[0]
    expect(last).toHaveAttribute('aria-expanded', 'true')
    expect(rounds[0]).toHaveTextContent('3 votants sur 5 la placent devant B')
    const second = within(rounds[1]).getByRole('button')
    expect(second).toHaveAttribute('aria-expanded', 'false')
    expect(second).toHaveAccessibleName(/^Tour 2, C est éliminée\./)
    expect(rounds[1]).toHaveTextContent('Tour 2 · C est éliminée')
    expect(rounds[1]).toHaveTextContent('A 6 · B 5 · C 4 pts')
    await user.click(second)
    expect(rounds[1]).toHaveTextContent('Tour 2 · 3 options')
    expect(rounds[1]).toHaveTextContent('Éliminée')
    expect(container.textContent).not.toMatch(/voix|report/i)
  })

  it('anonyme : même écran (frise comprise), sans « bulletin » ni « vote de chacun »', () => {
    const { container } = verdict(
      result({ vote_system: 'elimination', privacy: 'anonymous', tally: ELIMINATION as never }),
      true
    )
    expect(screen.getByTestId('elimination-rounds')).toHaveTextContent('Déroulé des tours')
    expect(container.textContent).not.toMatch(/bulletin|vote de chacun/i)
  })
})

describe('« Voir le vote de chacun » (parcours §5.4)', () => {
  it('replié par défaut, une ligne par votant une fois déplié', async () => {
    const user = userEvent.setup()
    render(<EachVote lines={[{ key: '1', name: 'Ana', line: '1. B · 2. A · 3. C' }]} />)
    expect(screen.queryByTestId('each-vote')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Voir le vote de chacun' }))
    expect(screen.getByTestId('each-vote')).toHaveTextContent('Ana : 1. B · 2. A · 3. C')
  })

  it('rien à montrer : pas de lien', () => {
    render(<EachVote lines={[]} />)
    expect(screen.queryByRole('button', { name: 'Voir le vote de chacun' })).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'

import type { DecisionParticipation } from '@/lib/decisions'
import { ParticipationSummary } from '../ParticipationSummary'

// BAR-159 : sur une décision close, un membre sans vote « n'a pas voté » (plus « en attente »).
const participation: DecisionParticipation = {
  voted: 1,
  total: 3,
  members: [
    { member: { email: 'paul@x.fr', name: 'Paul', authUids: ['uid-paul'] }, status: 'pending', vote: null },
    { member: { email: 'zoe@x.fr', name: 'Zoé', authUids: ['uid-zoe'] }, status: 'pending', vote: null },
    { member: { email: 'ines@x.fr', name: 'Inès', authUids: ['uid-ines'] }, status: 'voted', vote: 'approve' },
  ],
  pendingNames: ['Paul', 'Zoé'],
  complete: true,
}

function memberStatus(name: string) {
  const item = screen.getAllByRole('listitem', { hidden: true }).find((li) => within(li).queryByText(name))
  if (!item) throw new Error(`membre ${name} introuvable`)
  return item
}

describe('ParticipationSummary — membres sans vote (BAR-159)', () => {
  it('décision ouverte : « En attente : … »', () => {
    render(<ParticipationSummary participation={participation} />)
    expect(screen.getByTestId('pending-names')).toHaveTextContent(/^En attente : Paul, Zoé$/)
    expect(memberStatus('Paul')).toHaveTextContent('En attente')
    expect(screen.queryByText(/N'a pas voté/)).not.toBeInTheDocument()
  })

  it('décision close : « N\'a pas voté : … », sans notion d\'attente', () => {
    render(<ParticipationSummary participation={participation} isClosed />)
    expect(screen.getByTestId('pending-names')).toHaveTextContent(/^N'a pas voté : Paul, Zoé$/)
    expect(memberStatus('Paul')).toHaveTextContent("N'a pas voté")
    expect(memberStatus('Inès')).toHaveTextContent('A voté · Approuver')
    expect(screen.queryByText(/En attente/)).not.toBeInTheDocument()
  })
})

// BAR-432 (S2 de Victor) : deux lettres, comme l'en-tête, le profil, les membres et les commentaires.
describe('ParticipationSummary — initiales des avatars', () => {
  it('prénom et nom : deux lettres ; mention entre parenthèses ignorée', () => {
    render(
      <ParticipationSummary
        participation={{
          voted: 1,
          total: 2,
          members: [
            { member: { email: 'nina@x.fr', name: 'Nina Robert (recette)', authUids: ['uid-nina'] }, status: 'voted', vote: 'approve' },
            { member: { email: 'paul@x.fr', name: 'Paul', authUids: ['uid-paul'] }, status: 'pending', vote: null },
          ],
          pendingNames: ['Paul'],
          complete: false,
        }}
      />
    )
    // Un avatar dans la rangée repliée, un dans la liste détaillée.
    expect(screen.getAllByText('NR')).toHaveLength(2)
    expect(screen.getAllByText('P')).toHaveLength(2)
    expect(screen.queryByText('N')).not.toBeInTheDocument()
  })
})

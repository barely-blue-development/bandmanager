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

// BAR-462 (avis de Susan, BAR-461) : avec deux initiales, la pastille de 16 px masquait le bas de la
// 2ᵉ lettre ; dans la rangée empilée, l'avatar suivant coupait la pastille et mangeait la 2ᵉ lettre.
describe('ParticipationSummary — pastille de statut et rangée empilée', () => {
  // 8 membres : 6 avatars + « +2 ». « MW » et « WM » sont les paires que le chevauchement déformait.
  const names = [
    'Marie Weber',
    'William Moreau',
    'Nina Robert',
    'Léo Martin',
    'Sam Durand',
    'Max Petit',
    'Zoé Bernard',
    'Paul Simon',
  ]
  const eight: DecisionParticipation = {
    voted: 4,
    total: 8,
    members: names.map((name, i) => ({
      member: { email: `m${i}@x.fr`, name, authUids: [`uid-${i}`] },
      status: i < 4 ? 'pending' : 'voted',
      vote: i < 4 ? null : 'approve',
    })),
    pendingNames: names.slice(0, 4),
    complete: true,
  }

  it('pastille de 14 px, icône de 10 px, décalée de 4 px vers l’extérieur et au-dessus de l’avatar voisin', () => {
    render(<ParticipationSummary participation={eight} />)
    const dots = screen.getAllByTestId('participation-status-dot')
    // 6 dans la rangée (6 avatars + « +2 ») et 8 dans la liste détaillée.
    expect(dots).toHaveLength(14)
    for (const dot of dots) {
      expect(dot).toHaveClass('h-3.5', 'w-3.5', '-bottom-1', '-right-1', 'z-10', 'ring-2', 'ring-background')
      // Une classe par assertion : `not.toHaveClass(a, b)` passerait dès qu'une seule manque.
      for (const old of ['h-4', 'w-4', '-bottom-0.5', '-right-0.5']) expect(dot).not.toHaveClass(old)
      expect(dot.querySelector('svg')).toHaveClass('h-2.5', 'w-2.5')
    }
  })

  it('rangée empilée : chevauchement de 2 px et pastilles confinées à la rangée (isolate)', () => {
    render(<ParticipationSummary participation={eight} />)
    const row = screen.getByTestId('participation-avatars')
    expect(row).toHaveClass('isolate', '-space-x-0.5')
    expect(row).not.toHaveClass('-space-x-2')
    expect(within(row).getAllByTestId('participation-status-dot')).toHaveLength(6)
    expect(within(row).getByText('+2')).toBeInTheDocument()
    expect(within(row).getByText('MW')).toBeInTheDocument()
    expect(within(row).getByText('WM')).toBeInTheDocument()
  })

  it('décision close : même pastille, avec le tiret de « N’a pas voté »', () => {
    render(<ParticipationSummary participation={eight} isClosed />)
    const pending = within(screen.getByTestId('participation-avatars')).getAllByTestId('participation-status-dot')[0]
    expect(pending).toHaveClass('h-3.5', 'w-3.5', 'bg-muted')
    expect(pending.querySelector('svg')).toHaveClass('lucide-minus', 'h-2.5', 'w-2.5')
  })
})

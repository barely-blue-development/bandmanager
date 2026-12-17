import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { RevoteBanner } from '../RevoteBanner'

describe('RevoteBanner — vote anonyme (BAR-413)', () => {
  it('anonyme : aucun bandeau, le vote précédent n’est jamais cité (un seul tour, A10)', () => {
    const { container } = render(
      <RevoteBanner currentVersion={2} previousVote="approve" previousVersion={1} onShowPrevious={vi.fn()} privacy="anonymous" />
    )
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByTestId('decision-revote-banner')).toBeNull()
    expect(screen.queryByText(/Ton vote précédent/)).toBeNull()
  })

  it('nominatif : bandeau de revote avec le vote précédent et « Voir ce qui a changé »', async () => {
    const onShowPrevious = vi.fn()
    render(
      <RevoteBanner currentVersion={2} previousVote="approve" previousVersion={1} onShowPrevious={onShowPrevious} privacy="nominative" />
    )
    const banner = screen.getByTestId('decision-revote-banner')
    expect(banner).toHaveTextContent('Nouvelle version (V2) — revote')
    expect(banner).toHaveTextContent('Ton vote précédent : Approuver (V1)')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Voir ce qui a changé' }))
    expect(onShowPrevious).toHaveBeenCalledTimes(1)
  })

  it('mode non précisé (appels d’avant le lot 5) : bandeau nominatif inchangé', () => {
    render(<RevoteBanner currentVersion={3} previousVote="reject" previousVersion={2} onShowPrevious={vi.fn()} />)
    expect(screen.getByTestId('decision-revote-banner')).toHaveTextContent('Ton vote précédent : Refuser (V2)')
  })
})

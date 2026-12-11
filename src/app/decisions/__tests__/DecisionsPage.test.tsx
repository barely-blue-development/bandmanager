import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

import type { Decision } from '@/lib/decisions'
import { emptyDraft, loadDraft, saveDraft } from '@/lib/decision-draft'

const listDecisions = vi.fn()
const listAllDecisionVotes = vi.fn()
const listActiveMembers = vi.fn()

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'uid-ines' } }) }))
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  listDecisions: () => listDecisions(),
  listAllDecisionVotes: () => listAllDecisionVotes(),
}))
vi.mock('@/lib/app-users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/app-users')>()),
  listActiveMembers: () => listActiveMembers(),
}))
vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker: vi.fn(), isLoading: false }) }))

import DecisionsPage from '@/app/decisions/DecisionsPage'

function decision(id: string, title: string, status: Decision['status'] = 'open'): Decision {
  return {
    id,
    title,
    description: null,
    template_type: 'binary',
    subject: 'question',
    vote_system: 'approve_reject',
    privacy: 'nominative',
    auto_close_when_all_voted: true,
    client_request_id: null,
    status,
    created_by: 'uid-paul',
    deadline: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  }
}

const members = {
  identitiesComplete: true,
  members: [
    { email: 'ines@x.fr', name: 'Inès', authUids: ['uid-ines'] },
    { email: 'paul@x.fr', name: 'Paul', authUids: ['uid-paul'] },
  ],
}

function renderPage() {
  return render(
    <MemoryRouter>
      <DecisionsPage />
    </MemoryRouter>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  listDecisions.mockReset().mockResolvedValue([
    decision('a', 'Affiche du concert'),
    decision('b', 'Setlist de Nantes'),
    decision('c', 'Ancienne décision', 'closed'),
  ])
  listAllDecisionVotes.mockReset().mockResolvedValue([
    { decision_id: 'b', user_id: 'uid-ines', vote: 'approve' },
    { decision_id: 'b', user_id: 'uid-paul', vote: 'reject' },
  ])
  listActiveMembers.mockReset().mockResolvedValue(members)
})

describe('DecisionsPage', () => {
  it('affiche « À toi de voter », puis « En cours », puis « Clôturées » repliée', async () => {
    renderPage()
    const toVote = await screen.findByRole('region', { name: /À toi de voter/ })
    expect(within(toVote).getByRole('link', { name: /Affiche du concert/ })).toHaveTextContent('0/2 ont voté')

    const inProgress = screen.getByRole('region', { name: /En cours/ })
    const card = within(inProgress).getByRole('link', { name: /Setlist de Nantes/ })
    expect(card).toHaveTextContent('Ton vote : Approuver')
    expect(card).toHaveTextContent('2/2 ont voté')
    expect(within(card).queryByRole('button')).toBeNull()

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings[0]).toMatch(/^À toi de voter/)
    expect(headings[1]).toMatch(/^En cours/)
    expect(headings[2]).toMatch(/^Clôturées/)

    const toggle = screen.getByRole('button', { name: /Clôturées/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('link', { name: /Ancienne décision/ })).toBeNull()
    await userEvent.setup().click(toggle)
    expect(screen.getByRole('link', { name: /Ancienne décision/ })).toBeInTheDocument()
  })

  it("propose Réessayer quand le chargement échoue", async () => {
    listDecisions.mockRejectedValueOnce(new Error('Failed to fetch'))
    renderPage()
    expect(await screen.findByText('Impossible de charger les décisions.')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Réessayer' }))
    expect(await screen.findByRole('link', { name: /Affiche du concert/ })).toBeInTheDocument()
  })

  it('sans brouillon : bouton « Nouvelle décision » vers l’écran plein écran', async () => {
    renderPage()
    await screen.findByRole('region', { name: /À toi de voter/ })
    expect(screen.getByRole('link', { name: 'Nouvelle décision' })).toHaveAttribute('href', '/decisions/new')
    expect(screen.queryByTestId('decision-draft-card')).toBeNull()
  })

  it('avec un brouillon : « Reprendre le brouillon » et carte supprimable (BAR-141)', async () => {
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Affiche de Lyon' })
    renderPage()
    await screen.findByRole('region', { name: /À toi de voter/ })
    expect(screen.getByRole('link', { name: 'Reprendre le brouillon' })).toHaveAttribute('href', '/decisions/new')
    const card = screen.getByTestId('decision-draft-card')
    expect(card).toHaveTextContent('Affiche de Lyon')
    expect(card).toHaveTextContent("modifié à l'instant")

    const user = userEvent.setup()
    await user.click(within(card).getByRole('button', { name: 'Supprimer le brouillon' }))
    await user.click(await screen.findByRole('button', { name: 'Supprimer' }))
    expect(screen.queryByTestId('decision-draft-card')).toBeNull()
    expect(loadDraft('uid-ines')).toBeNull()
    expect(screen.getByRole('link', { name: 'Nouvelle décision' })).toBeInTheDocument()
  })
})

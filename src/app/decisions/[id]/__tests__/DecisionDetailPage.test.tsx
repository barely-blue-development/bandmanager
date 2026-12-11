import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { Decision, DecisionVersion } from '@/lib/decisions'

// BAR-134 : les actions de gestion suivent les droits de la base (créateur ou admin).
const auth = { user: { id: 'uid-ines' }, isAdmin: false }
const upsertDecisionVote = vi.fn()
const getDecision = vi.fn()

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  getDecision: (...args: unknown[]) => getDecision(...args),
  upsertDecisionVote: (...args: unknown[]) => upsertDecisionVote(...args),
  listDecisionVersions: () => Promise.resolve(versions),
  listDecisionVotes: () => Promise.resolve([]),
  listDecisionComments: () => Promise.resolve([]),
}))
vi.mock('@/lib/app-users', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/app-users')>()),
  listAppUsersWithAuthUid: () => Promise.resolve([]),
  listActiveMembers: () => Promise.resolve({ members: [], identitiesComplete: true }),
}))
vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker: vi.fn(), isLoading: false }) }))

import DecisionDetailPage from '@/app/decisions/[id]/DecisionDetailPage'

const decision: Decision = {
  id: 'd1',
  title: 'Setlist de Nantes',
  description: null,
  template_type: 'binary',
  subject: 'question',
  vote_system: 'approve_reject',
  privacy: 'nominative',
  auto_close_when_all_voted: true,
  client_request_id: null,
  status: 'open',
  created_by: 'uid-paul',
  deadline: null,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
}

const version = (id: string, n: number) =>
  ({ id, decision_id: 'd1', version_number: n, is_active: n === 2, created_at: '2026-12-01T10:00:00Z' }) as DecisionVersion
const versions = [version('v1', 1), version('v2', 2)]

async function renderPage() {
  render(
    <MemoryRouter initialEntries={['/decisions/d1']}>
      <Routes>
        <Route path="/decisions/:id" element={<DecisionDetailPage />} />
      </Routes>
    </MemoryRouter>
  )
  await screen.findByRole('heading', { name: 'Setlist de Nantes' })
}

beforeEach(() => {
  auth.user = { id: 'uid-ines' }
  auth.isAdmin = false
  getDecision.mockReset().mockResolvedValue(decision)
  upsertDecisionVote.mockReset().mockResolvedValue(undefined)
})

describe('DecisionDetailPage — actions de gestion (BAR-134)', () => {
  it('un admin non créateur voit le menu ⋯ et les actions sur les versions', async () => {
    auth.isAdmin = true
    await renderPage()
    expect(screen.getByRole('button', { name: "Plus d'actions" })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ajouter une version/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Supprimer la version 2' })).toBeInTheDocument()
  })

  it('un membre non créateur et non admin ne voit pas le menu ⋯', async () => {
    await renderPage()
    expect(screen.queryByRole('button', { name: "Plus d'actions" })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ajouter une version/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Supprimer la version 2' })).not.toBeInTheDocument()
  })

  it('le créateur non admin voit toujours le menu ⋯', async () => {
    auth.user = { id: 'uid-paul' }
    await renderPage()
    expect(screen.getByRole('button', { name: "Plus d'actions" })).toBeInTheDocument()
  })
})

describe('DecisionDetailPage — vote refusé (BAR-136)', () => {
  it('décision close entre-temps : la décision est rechargée et l’écran affiche « Vote clos »', async () => {
    upsertDecisionVote.mockRejectedValueOnce({ code: 'P0001', message: 'decision_closed' })
    await renderPage()
    getDecision.mockResolvedValue({ ...decision, status: 'closed' })

    await userEvent.setup().click(screen.getByRole('button', { name: 'Approuver' }))

    await waitFor(() => expect(screen.getByTestId('my-vote-status')).toHaveTextContent("Vote clos — tu n'as pas voté"))
    expect(screen.getByRole('alert')).toHaveTextContent('Cette décision est close')
    expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument()
  })

  it('échéance passée sans clôture : boutons de vote masqués', async () => {
    getDecision.mockResolvedValue({ ...decision, deadline: '2026-01-01T12:00:00Z' })
    await renderPage()
    expect(screen.getByTestId('my-vote-status')).toHaveTextContent('Vote clos')
    expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument()
  })
})

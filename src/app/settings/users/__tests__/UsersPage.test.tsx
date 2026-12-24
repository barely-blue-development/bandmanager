// BAR-843 : les préréglages de couleur sont partagés avec la page Profil (src/lib/member-colors.ts)
// et nommés pour les lecteurs d'écran (« Couleur Indigo » et non « Couleur #6366f1 »).
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const order = vi.fn()
  return { order, from: vi.fn(() => ({ select: vi.fn(() => ({ order })) })) }
})

vi.mock('@/lib/supabase', () => ({ supabase: { from: mocks.from } }))
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ appUser: { email: 'claire@exemple.fr' }, isAdmin: true }),
}))

import { MEMBER_COLOR_PRESETS } from '@/lib/member-colors'
import { UsersPage } from '../UsersPage'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.order.mockResolvedValue({
    data: [
      { email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true, color: '#3b82f6', created_at: null, updated_at: null },
    ],
    error: null,
  })
})

describe('UsersPage, couleur des membres', () => {
  it('nomme chaque préréglage par son nom de couleur', async () => {
    render(<UsersPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Sélecteur de couleur' }))

    for (const preset of MEMBER_COLOR_PRESETS) {
      expect(screen.getByRole('button', { name: `Couleur ${preset.name}` })).toHaveAttribute('title', preset.name)
    }
    expect(screen.getByRole('button', { name: 'Couleur Indigo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Couleur #6366f1' })).not.toBeInTheDocument()
  })
})

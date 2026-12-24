// BAR-843 : les préréglages de couleur sont partagés avec la page Profil (src/lib/member-colors.ts)
// et nommés pour les lecteurs d'écran (« Couleur Indigo » et non « Couleur #6366f1 »).
// BAR-891 : chaque cible du sélecteur fait au moins 44 px (déclencheur, pastilles, couleur
// personnalisée), dans le Popover de shadcn.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const order = vi.fn()
  const eq = vi.fn()
  const update = vi.fn(() => ({ eq }))
  return { order, eq, update, from: vi.fn(() => ({ select: vi.fn(() => ({ order })), update })) }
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
  mocks.eq.mockResolvedValue({ error: null })
})

const openPicker = async (user: ReturnType<typeof userEvent.setup>) => {
  const trigger = await screen.findByRole('button', { name: 'Sélecteur de couleur' })
  await user.click(trigger)
  return trigger
}

describe('UsersPage, couleur des membres', () => {
  it('nomme chaque préréglage par son nom de couleur', async () => {
    const user = userEvent.setup()
    render(<UsersPage />)
    await openPicker(user)

    for (const preset of MEMBER_COLOR_PRESETS) {
      expect(screen.getByRole('button', { name: `Couleur ${preset.name}` })).toHaveAttribute('title', preset.name)
    }
    expect(screen.getByRole('button', { name: 'Couleur Indigo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Couleur #6366f1' })).not.toBeInTheDocument()
  })

  it('cibles tactiles de 44 px : déclencheur, pastilles et couleur personnalisée (BAR-891)', async () => {
    const user = userEvent.setup()
    render(<UsersPage />)
    const trigger = await openPicker(user)

    expect(trigger).toHaveClass('h-11', 'w-11')
    for (const preset of MEMBER_COLOR_PRESETS) {
      expect(screen.getByRole('button', { name: `Couleur ${preset.name}` })).toHaveClass('h-11', 'w-11')
    }
    expect(screen.getByLabelText('Personnalisée')).toHaveClass('h-11', 'w-11')
  })

  it('la couleur actuelle est annoncée comme choisie', async () => {
    const user = userEvent.setup()
    render(<UsersPage />)
    const trigger = await openPicker(user)

    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Couleur Bleu' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Couleur Indigo' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('une couleur enregistrée en majuscules coche aussi son préréglage, comme le nom sur le profil', async () => {
    mocks.order.mockResolvedValue({
      data: [
        { email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true, color: ' #3B82F6 ', created_at: null, updated_at: null },
      ],
      error: null,
    })
    const user = userEvent.setup()
    render(<UsersPage />)
    await openPicker(user)

    expect(screen.getByRole('button', { name: 'Couleur Bleu' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Personnalisée')).toHaveValue('#3b82f6')
  })

  it('choisir une couleur l’enregistre et referme le sélecteur', async () => {
    const user = userEvent.setup()
    render(<UsersPage />)
    await openPicker(user)

    await user.click(screen.getByRole('button', { name: 'Couleur Framboise' }))

    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ color: '#f43f5e' }))
    expect(mocks.eq).toHaveBeenCalledWith('email', 'max@exemple.fr')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Couleur Framboise' })).not.toBeInTheDocument())
  })

  it('Échap referme le sélecteur et rend le focus au déclencheur', async () => {
    const user = userEvent.setup()
    render(<UsersPage />)
    const trigger = await openPicker(user)

    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Couleur Indigo' })).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()
    expect(mocks.update).not.toHaveBeenCalled()
  })
})

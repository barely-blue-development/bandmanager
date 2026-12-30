// BAR-843 : « Mes données » (écrans 18 et 18 bis) : demande à un administrateur actif, par e-mail.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ listOtherActiveAdmins: vi.fn() }))

const auth = vi.hoisted(() => ({
  appUser: { email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true, color: null } as unknown,
  isAdmin: false,
}))

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

vi.mock('@/lib/profile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/profile')>()),
  listOtherActiveAdmins: mocks.listOtherActiveAdmins,
}))

import { DATA_REQUEST_SUBJECT } from '@/lib/profile'
import { ProfileDataScreen } from '../ProfileDataScreen'

function renderScreen() {
  return render(
    <MemoryRouter initialEntries={['/settings/profile/data']}>
      <Routes>
        <Route path="/settings/profile/data" element={<ProfileDataScreen />} />
        <Route path="/settings/users" element={<p>Page Utilisateurs</p>} />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  auth.isAdmin = false
  auth.appUser = { email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true, color: null }
})

describe('Mes données', () => {
  it('liste les administrateurs actifs avec leur adresse et un « Écrire » prérempli (écran 18)', async () => {
    mocks.listOtherActiveAdmins.mockResolvedValue([
      { name: 'Claire Martin', email: 'claire@exemple.fr' },
      { name: 'Mathieu', email: 'mathieu.leroy.regie-son@exemple.fr' },
    ])
    renderScreen()

    expect(screen.getByRole('heading', { name: 'Mes données' })).toBeInTheDocument()
    const write = await screen.findByRole('link', { name: 'Écrire à Claire Martin' })
    expect(mocks.listOtherActiveAdmins).toHaveBeenCalledWith('max@exemple.fr')
    expect(screen.getByText('mathieu.leroy.regie-son@exemple.fr')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Écrire à Mathieu' })).toBeInTheDocument()

    const href = write.getAttribute('href') ?? ''
    expect(href.startsWith('mailto:claire@exemple.fr?subject=')).toBe(true)
    const params = new URLSearchParams(href.slice(href.indexOf('?') + 1))
    expect(params.get('subject')).toBe(DATA_REQUEST_SUBJECT)
    expect(params.get('body')).toContain('Bonjour Claire,\r\n')
    expect(params.get('body')).toContain('Max — max@exemple.fr')
    expect(write).toHaveAccessibleDescription(/Écrire\s*»\s+ouvre votre messagerie/)
    expect(screen.getByText('Si vous quittez le groupe')).toBeInTheDocument()
  })

  it('seul administrateur : pas de bouton, renvoi vers Utilisateurs (écran 18 bis)', async () => {
    auth.isAdmin = true
    mocks.listOtherActiveAdmins.mockResolvedValue([])
    renderScreen()

    expect(await screen.findByTestId('profile-data-no-admin')).toHaveTextContent(
      'Vous êtes le seul administrateur du groupe.'
    )
    expect(screen.queryByRole('link', { name: /Écrire/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Utilisateurs' }))
    expect(screen.getByText('Page Utilisateurs')).toBeInTheDocument()
  })

  it('membre sans administrateur actif : le dit simplement', async () => {
    mocks.listOtherActiveAdmins.mockResolvedValue([])
    renderScreen()
    expect(await screen.findByTestId('profile-data-no-admin')).toHaveTextContent(
      'Aucun administrateur actif pour l’instant. Parlez-en au groupe.'
    )
  })

  it('liste indisponible : « Réessayer » relit la liste', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.listOtherActiveAdmins.mockRejectedValueOnce(new Error('réseau')).mockResolvedValueOnce([
      { name: 'Claire', email: 'claire@exemple.fr' },
    ])
    renderScreen()

    await userEvent.click(await screen.findByTestId('profile-data-retry'))
    await waitFor(() => expect(screen.getByRole('link', { name: 'Écrire à Claire' })).toBeInTheDocument())
    expect(mocks.listOtherActiveAdmins).toHaveBeenCalledTimes(2)
  })
})

// BAR-1191 : « Réessayer » sur « Accès refusé » relit la fiche du compte, après l'avoir rattaché
// (`linkIdentity`) : un membre ajouté par son admin après sa première connexion entre sans se
// déconnecter.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({
  refreshAppUser: vi.fn(),
  signOut: vi.fn(),
  user: { id: 'user-1', email: 'max@exemple.fr' } as { id: string; email: string } | null,
}))

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ refreshAppUser: auth.refreshAppUser, signOut: auth.signOut, user: auth.user }),
}))

import { SIGN_OUT_FAILED_MESSAGE, SIGN_OUT_SERVER_FAILED_MESSAGE } from '@/lib/sign-out-messages'
import {
  ACCESS_RETRY_FAILED_MESSAGE,
  ACCESS_RETRY_OFFLINE_MESSAGE,
  ACCESS_STILL_DENIED_MESSAGE,
  AccessDeniedPage,
} from '../AccessDeniedPage'

const MAX = { email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true }

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/access-denied']}>
      <Routes>
        <Route path="/access-denied" element={<AccessDeniedPage />} />
        <Route path="/" element={<p>Accueil</p>} />
        <Route path="/login" element={<p>Connexion</p>} />
      </Routes>
    </MemoryRouter>
  )
}

const retryButton = () => screen.getByTestId('access-denied-retry')
const retryStatus = () => screen.getByTestId('access-denied-retry-status')

beforeEach(() => {
  vi.clearAllMocks()
  auth.user = { id: 'user-1', email: 'max@exemple.fr' }
  auth.signOut.mockResolvedValue(undefined)
})

describe('« Accès refusé » (BAR-1191)', () => {
  it('l’adresse du compte, « Réessayer » et « Se déconnecter », en cibles de 44 px', () => {
    renderPage()

    expect(screen.getByRole('heading', { name: 'Accès refusé' })).toBeInTheDocument()
    expect(screen.getByTestId('access-denied-email')).toHaveTextContent('max@exemple.fr')
    expect(screen.getByRole('button', { name: 'Réessayer' })).toHaveClass('h-11')
    expect(screen.getByTestId('signout-button')).toHaveClass('h-11')
    // Rien n'est relu sans le geste : la page s'affiche telle quelle (spec E2E « access denied »).
    expect(auth.refreshAppUser).not.toHaveBeenCalled()
    expect(retryStatus()).toBeEmptyDOMElement()
  })

  it('fiche ajoutée entre-temps : « Réessayer » rattache le compte, relit la fiche et ouvre l’app', async () => {
    const user = userEvent.setup()
    auth.refreshAppUser.mockResolvedValue({ status: 'found', appUser: MAX })
    renderPage()

    await user.click(retryButton())

    expect(auth.refreshAppUser).toHaveBeenCalledWith({ linkIdentity: true })
    expect(await screen.findByText('Accueil')).toBeInTheDocument()
  })

  it('toujours pas de fiche : la page reste, et le dit', async () => {
    const user = userEvent.setup()
    auth.refreshAppUser.mockResolvedValue({ status: 'not_found' })
    renderPage()

    await user.click(retryButton())

    expect(retryStatus()).toHaveTextContent(ACCESS_STILL_DENIED_MESSAGE)
    expect(retryStatus()).toHaveAttribute('role', 'status')
    expect(screen.getByRole('heading', { name: 'Accès refusé' })).toBeInTheDocument()
  })

  it('fiche désactivée : même réponse', async () => {
    const user = userEvent.setup()
    auth.refreshAppUser.mockResolvedValue({ status: 'found', appUser: { ...MAX, is_active: false } })
    renderPage()

    await user.click(retryButton())

    expect(retryStatus()).toHaveTextContent(ACCESS_STILL_DENIED_MESSAGE)
    expect(screen.queryByText('Accueil')).not.toBeInTheDocument()
  })

  it('lecture impossible : « Vérifiez votre connexion » seulement hors ligne avéré', async () => {
    const user = userEvent.setup()
    auth.refreshAppUser.mockResolvedValueOnce({ status: 'error', error: new TypeError('Failed to fetch') })
    auth.refreshAppUser.mockResolvedValueOnce({ status: 'error', error: { code: 'PGRST002', message: 'schema cache' } })
    renderPage()

    await user.click(retryButton())
    expect(retryStatus()).toHaveTextContent(ACCESS_RETRY_OFFLINE_MESSAGE)

    await user.click(retryButton())
    expect(retryStatus()).toHaveTextContent(ACCESS_RETRY_FAILED_MESSAGE)
    expect(screen.getByRole('heading', { name: 'Accès refusé' })).toBeInTheDocument()
  })

  it('pendant la vérification : « Vérification… », les deux boutons inactifs', async () => {
    const user = userEvent.setup()
    let answer: ((value: unknown) => void) | undefined
    auth.refreshAppUser.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderPage()

    await user.click(retryButton())

    expect(retryButton()).toHaveTextContent('Vérification…')
    expect(retryButton()).toBeDisabled()
    expect(screen.getByTestId('signout-button')).toBeDisabled()

    answer?.({ status: 'not_found' })
    expect(await screen.findByText(ACCESS_STILL_DENIED_MESSAGE)).toBeInTheDocument()
    expect(retryButton()).toBeEnabled()
  })

  it('plus de session : « Réessayer » mène à la connexion', async () => {
    const user = userEvent.setup()
    auth.user = null
    auth.refreshAppUser.mockResolvedValue(null)
    renderPage()

    await user.click(retryButton())

    expect(await screen.findByText('Connexion')).toBeInTheDocument()
  })

  it('« Se déconnecter » mène à la connexion', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByTestId('signout-button'))

    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Connexion')).toBeInTheDocument()
  })

  it('déconnexion en échec : la page reste et le dit (hors ligne, puis serveur)', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    auth.signOut.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    auth.signOut.mockRejectedValueOnce(new Error('500'))
    renderPage()

    await user.click(screen.getByTestId('signout-button'))
    expect(await screen.findByRole('alert')).toHaveTextContent(SIGN_OUT_FAILED_MESSAGE)

    await user.click(screen.getByTestId('signout-button'))
    expect(await screen.findByRole('alert')).toHaveTextContent(SIGN_OUT_SERVER_FAILED_MESSAGE)
    expect(screen.getByRole('heading', { name: 'Accès refusé' })).toBeInTheDocument()
  })
})

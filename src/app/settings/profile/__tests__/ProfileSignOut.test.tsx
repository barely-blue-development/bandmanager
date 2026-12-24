// BAR-843 : déconnexion depuis le profil (écran 17, A4). Après un échec, on reste connecté sur
// cet appareil et on ne dit jamais « déconnecté partout ».
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { CircleAlert, WifiOff } from 'lucide-react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ showRetryToast: vi.fn() }))

const auth = vi.hoisted(() => ({ signOut: vi.fn(), signOutEverywhere: vi.fn() }))

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

vi.mock('../profile-toasts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../profile-toasts')>()),
  showRetryToast: mocks.showRetryToast,
}))

import { SignOutEverywhereError } from '@/lib/sign-out-everywhere'
import { ProfileSignOut, SIGN_OUT_MESSAGES } from '../ProfileSignOut'

function renderSignOut() {
  return render(
    <MemoryRouter initialEntries={['/settings/profile']}>
      <Routes>
        <Route path="/settings/profile" element={<ProfileSignOut />} />
        <Route path="/login" element={<p>Page de connexion</p>} />
      </Routes>
    </MemoryRouter>
  )
}

async function confirmEverywhere(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('profile-sign-out-everywhere'))
  await screen.findByRole('alertdialog')
  await user.click(screen.getByTestId('profile-sign-out-everywhere-confirm'))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  auth.signOut.mockResolvedValue(undefined)
  auth.signOutEverywhere.mockResolvedValue(undefined)
})

describe('Se déconnecter', () => {
  it('ferme la session de cet appareil, sans confirmation, puis /login', async () => {
    const user = userEvent.setup()
    renderSignOut()
    await user.click(screen.getByTestId('profile-sign-out'))

    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(auth.signOutEverywhere).not.toHaveBeenCalled()
  })

  it('échec (hors connexion) : on reste sur la page, « Réessayer » relance', async () => {
    const user = userEvent.setup()
    auth.signOut.mockRejectedValueOnce(new Error('Failed to fetch'))
    renderSignOut()
    await user.click(screen.getByTestId('profile-sign-out'))

    await waitFor(() => expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_MESSAGES.failed, expect.any(Function)))
    expect(screen.getByTestId('profile-sign-out')).toBeEnabled()

    await act(async () => (mocks.showRetryToast.mock.calls[0][1] as () => void)())
    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
    expect(auth.signOut).toHaveBeenCalledTimes(2)
  })
})

describe('Se déconnecter de tous les appareils (écran 17)', () => {
  it('confirmation sans la phrase sur les notifications, bouton rouge lisible, puis /login', async () => {
    const user = userEvent.setup()
    renderSignOut()
    await user.click(screen.getByTestId('profile-sign-out-everywhere'))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Se déconnecter de tous les appareils ?')
    expect(dialog).toHaveTextContent(
      'Toutes vos sessions seront fermées, y compris sur cet appareil. Vous devrez vous reconnecter.'
    )
    // A4 : les notifications des autres appareils sont coupées, le paragraphe de la maquette disparaît.
    expect(dialog).not.toHaveTextContent('notifications')
    expect(screen.getByRole('button', { name: 'Annuler' })).toHaveFocus()
    const confirm = screen.getByTestId('profile-sign-out-everywhere-confirm')
    expect(confirm).toHaveTextContent('Se déconnecter partout')
    expect(confirm.className).toContain('bg-red-700')

    await user.click(confirm)
    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
    expect(auth.signOutEverywhere).toHaveBeenCalledWith({ skipLog: false })
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('« Déconnexion… » pendant l’action, boîte gardée ouverte', async () => {
    const user = userEvent.setup()
    let finish: () => void = () => {}
    auth.signOutEverywhere.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
    renderSignOut()
    await confirmEverywhere(user)

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(screen.getByTestId('profile-sign-out-everywhere-confirm')).toHaveTextContent('Déconnexion…')
    expect(screen.getByTestId('profile-sign-out-everywhere-confirm')).toBeDisabled()

    await act(async () => finish())
    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
  })

  it('notifications non coupées : on reste connecté ici, le message le dit, « Réessayer » sans journaliser deux fois', async () => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(new SignOutEverywhereError('push', new Error('500')))
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_MESSAGES.everywhere.push, expect.any(Function), CircleAlert)
    )
    expect(SIGN_OUT_MESSAGES.everywhere.push).toContain('Vos autres appareils sont déconnectés')
    expect(SIGN_OUT_MESSAGES.everywhere.push).not.toMatch(/tous les appareils|partout/)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.queryByText('Page de connexion')).not.toBeInTheDocument()

    await act(async () => (mocks.showRetryToast.mock.calls[0][1] as () => void)())
    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
    expect(auth.signOutEverywhere).toHaveBeenLastCalledWith({ skipLog: true })
  })

  it.each([
    ['others' as const, WifiOff],
    ['local' as const, CircleAlert],
  ])('échec à l’étape « %s » : message de l’étape', async (step, icon) => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(new SignOutEverywhereError(step, new Error('réseau')))
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_MESSAGES.everywhere[step], expect.any(Function), icon)
    )
    expect(screen.queryByText('Page de connexion')).not.toBeInTheDocument()
  })

  it('erreur inattendue (module non chargé hors connexion) : traitée comme « rien n’a changé »', async () => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_MESSAGES.everywhere.others, expect.any(Function), WifiOff)
    )
  })
})

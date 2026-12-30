// BAR-843 : déconnexion depuis le profil (écran 17, A4). Après un échec, on reste connecté sur
// cet appareil et on ne dit jamais « déconnecté partout ».
// BAR-979 : quand rien n'a changé (« Se déconnecter », étape `others`), « Vérifiez votre
// connexion » seulement hors ligne avéré ; sinon le texte serveur (Zoé, BAR-984).
// BAR-998 : ce texte serveur est le même pour les deux déconnexions (Zoé, BAR-999).
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { CircleAlert, CloudOff, WifiOff } from 'lucide-react'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ showRetryToast: vi.fn(), showSaveFailedToast: vi.fn() }))

const auth = vi.hoisted(() => ({ signOut: vi.fn(), signOutEverywhere: vi.fn() }))

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

vi.mock('../profile-toasts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../profile-toasts')>()),
  // Les notifications « Réessayer » passent par le hook (BAR-966) : ses deux fonctions sont simulées.
  useRetryToast: () => ({ showRetryToast: mocks.showRetryToast, showSaveFailedToast: mocks.showSaveFailedToast }),
}))

import { SignOutEverywhereError } from '@/lib/sign-out-everywhere'
import {
  SIGN_OUT_EVERYWHERE_MESSAGES,
  SIGN_OUT_FAILED_MESSAGE,
  SIGN_OUT_SERVER_FAILED_MESSAGE,
} from '@/lib/sign-out-messages'
import { ProfileSignOut } from '../ProfileSignOut'

const NBSP = '\u00a0'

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
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // Navigateur en ligne : c'est l'erreur seule qui dit « hors ligne » ou non (BAR-979).
  vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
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

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_FAILED_MESSAGE, expect.any(Function), WifiOff)
    )
    expect(screen.getByTestId('profile-sign-out')).toBeEnabled()

    await act(async () => (mocks.showRetryToast.mock.calls[0][1] as () => void)())
    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
    expect(auth.signOut).toHaveBeenCalledTimes(2)
  })

  it('échec serveur (503) : texte serveur, CloudOff, « Réessayer » relance', async () => {
    const user = userEvent.setup()
    auth.signOut.mockRejectedValueOnce(new AuthRetryableFetchError('Service Unavailable', 503))
    renderSignOut()
    await user.click(screen.getByTestId('profile-sign-out'))

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_SERVER_FAILED_MESSAGE, expect.any(Function), CloudOff)
    )
    expect(screen.getByTestId('profile-sign-out')).toBeEnabled()

    await act(async () => (mocks.showRetryToast.mock.calls[0][1] as () => void)())
    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
    expect(auth.signOut).toHaveBeenCalledTimes(2)
  })

  it('textes de l’échec : hors ligne (BAR-948) et serveur (Zoé, BAR-984)', () => {
    expect(SIGN_OUT_FAILED_MESSAGE).toBe('La déconnexion n’a pas abouti. Vérifiez votre connexion, puis réessayez.')
    expect(SIGN_OUT_SERVER_FAILED_MESSAGE).toBe('La déconnexion n’a pas abouti. Réessayez dans un instant.')
  })
})

describe('Se déconnecter de tous les appareils (écran 17)', () => {
  it('confirmation : les notifications s’arrêtent partout, bouton rouge lisible, puis /login', async () => {
    const user = userEvent.setup()
    renderSignOut()
    await user.click(screen.getByTestId('profile-sign-out-everywhere'))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Se déconnecter de tous les appareils ?')
    // Texte de Zoé (BAR-948) : ce qui arrive aux notifications est dit dans la même phrase.
    expect(dialog).toHaveTextContent(
      'Toutes vos sessions seront fermées, y compris sur cet appareil, et les notifications s’arrêteront partout. Vous devrez vous reconnecter.'
    )
    // A4 : les notifications sont coupées, le paragraphe « … continueront d’y arriver » de la maquette disparaît.
    expect(dialog).not.toHaveTextContent('continueront')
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
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_EVERYWHERE_MESSAGES.push, expect.any(Function), CircleAlert)
    )
    // Ce qui est fait, puis ce qui reste à faire (Zoé, BAR-948) ; jamais « déconnecté partout ».
    expect(SIGN_OUT_EVERYWHERE_MESSAGES.push).toBe(
      'Vos autres appareils sont déconnectés, mais ils reçoivent encore les notifications. Réessayez pour terminer. Cet appareil reste connecté d’ici là.'
    )
    expect(SIGN_OUT_EVERYWHERE_MESSAGES.push).not.toMatch(/tous les appareils|partout/)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.queryByText('Page de connexion')).not.toBeInTheDocument()

    await act(async () => (mocks.showRetryToast.mock.calls[0][1] as () => void)())
    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
    expect(auth.signOutEverywhere).toHaveBeenLastCalledWith({ skipLog: true })
  })

  it('échec à l’étape « local » : message de l’étape', async () => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(new SignOutEverywhereError('local', new Error('réseau')))
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_EVERYWHERE_MESSAGES.local, expect.any(Function), CircleAlert)
    )
    expect(screen.queryByText('Page de connexion')).not.toBeInTheDocument()
  })

  // Étape `others` : rien n'a changé. « Vérifiez votre connexion » seulement hors ligne avéré (BAR-979).
  it('étape « others », hors ligne (fetch rejeté) : « Vérifiez votre connexion », WifiOff', async () => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(
      new SignOutEverywhereError('others', new AuthRetryableFetchError('Failed to fetch', 0))
    )
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_EVERYWHERE_MESSAGES.others, expect.any(Function), WifiOff)
    )
    expect(screen.queryByText('Page de connexion')).not.toBeInTheDocument()
  })

  it('étape « others », le navigateur se dit hors ligne : « Vérifiez votre connexion », WifiOff', async () => {
    const user = userEvent.setup()
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    auth.signOutEverywhere.mockRejectedValueOnce(
      new SignOutEverywhereError('others', new AuthRetryableFetchError('Service Unavailable', 503))
    )
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_EVERYWHERE_MESSAGES.others, expect.any(Function), WifiOff)
    )
  })

  it('étape « others », serveur indisponible (503) : texte serveur, CloudOff, « Réessayer » sans journaliser deux fois', async () => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(
      new SignOutEverywhereError('others', new AuthRetryableFetchError('Service Unavailable', 503))
    )
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(
        SIGN_OUT_SERVER_FAILED_MESSAGE,
        expect.any(Function),
        CloudOff
      )
    )
    // On n'envoie pas vérifier un réseau qui marche, et rien n'est encore déconnecté.
    expect(SIGN_OUT_SERVER_FAILED_MESSAGE).not.toMatch(/vérifiez votre connexion|partout/i)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.queryByText('Page de connexion')).not.toBeInTheDocument()

    await act(async () => (mocks.showRetryToast.mock.calls[0][1] as () => void)())
    await waitFor(() => expect(screen.getByText('Page de connexion')).toBeInTheDocument())
    expect(auth.signOutEverywhere).toHaveBeenLastCalledWith({ skipLog: true })
  })

  it('étape « others », erreur serveur (500) : texte serveur, CloudOff', async () => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(
      new SignOutEverywhereError('others', new AuthApiError('Internal error', 500, 'unexpected_failure'))
    )
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(
        SIGN_OUT_SERVER_FAILED_MESSAGE,
        expect.any(Function),
        CloudOff
      )
    )
  })

  it('textes des étapes « others » et « local » (Zoé, BAR-948)', () => {
    expect(SIGN_OUT_EVERYWHERE_MESSAGES.others).toBe(
      'La déconnexion de vos appareils n’a pas abouti. Vérifiez votre connexion, puis réessayez.'
    )
    expect(SIGN_OUT_EVERYWHERE_MESSAGES.local).toBe(
      `Vos autres appareils sont déconnectés et ne reçoivent plus de notifications. Il reste à déconnecter cet appareil${NBSP}: réessayez.`
    )
  })

  // BAR-998 : l'ancien texte (« La déconnexion de vos appareils n’a pas abouti… ») prenait
  // 3 lignes à 375 px, la dernière pour « instant. » seul ; celui-ci en prend 2.
  it('texte de l’étape « others » en panne du serveur : celui de « Se déconnecter », mot pour mot (Zoé, BAR-999)', () => {
    expect(SIGN_OUT_SERVER_FAILED_MESSAGE).toBe('La déconnexion n’a pas abouti. Réessayez dans un instant.')
  })

  it('erreur inattendue (module non chargé hors connexion) : traitée comme « rien n’a changé »', async () => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_EVERYWHERE_MESSAGES.others, expect.any(Function), WifiOff)
    )
  })

  it('erreur inattendue (bogue, TypeError) : « rien n’a changé », mais pas « Vérifiez votre connexion »', async () => {
    const user = userEvent.setup()
    auth.signOutEverywhere.mockRejectedValueOnce(new TypeError("Cannot read properties of undefined (reading 'auth')"))
    renderSignOut()
    await confirmEverywhere(user)

    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(
        SIGN_OUT_SERVER_FAILED_MESSAGE,
        expect.any(Function),
        CloudOff
      )
    )
  })
})

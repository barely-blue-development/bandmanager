// BAR-1182 : écran du nouveau mot de passe, ouvert par le lien de l'e-mail « mot de passe oublié ».
// La session du lien ne sert qu'à cela : fermée une fois le mot de passe enregistré, ou par « Annuler ».
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthApiError, AuthRetryableFetchError, AuthWeakPasswordError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  updateUser: vi.fn(),
  showSavedToast: vi.fn(),
  showRetryToast: vi.fn(),
  showSaveFailedToast: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { updateUser: mocks.updateUser } } }))

const auth = vi.hoisted(() => ({
  isLoading: false,
  isAuthenticated: true,
  isPasswordRecovery: true,
  user: { email: 'membre@bandmanager.test' } as unknown,
  signOut: vi.fn(),
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

vi.mock('@/app/settings/profile/profile-toasts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/settings/profile/profile-toasts')>()),
  showSavedToast: mocks.showSavedToast,
  useRetryToast: () => ({ showRetryToast: mocks.showRetryToast, showSaveFailedToast: mocks.showSaveFailedToast }),
}))

import { PASSWORD_MESSAGES } from '@/lib/password-change'
import { SIGN_OUT_FAILED_MESSAGE, SIGN_OUT_SERVER_FAILED_MESSAGE } from '@/lib/sign-out-messages'
import { ResetPasswordPage } from '../ResetPasswordPage'

function LoginProbe() {
  const location = useLocation()
  const state = location.state as { mode?: string; notice?: string; email?: string } | null
  return (
    <p>
      Page de connexion ({state?.mode ?? 'login'}){state?.notice ? ` — ${state.notice} pour ${state.email}` : ''}
    </p>
  )
}

/** Ce que fait la déconnexion du contexte : plus de session, plus de parcours. */
function signedOut() {
  Object.assign(auth, { isAuthenticated: false, isPasswordRecovery: false, user: null })
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/reset-password']}>
      <Routes>
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/concerts" element={<p>Page Concerts</p>} />
        <Route path="/login" element={<LoginProbe />} />
      </Routes>
    </MemoryRouter>
  )
}

const field = (name: 'next' | 'confirm') => screen.getByTestId(`reset-password-${name}`)

async function fillAndSave(user: ReturnType<typeof userEvent.setup>, next: string, confirm = next) {
  if (next) await user.type(field('next'), next)
  if (confirm) await user.type(field('confirm'), confirm)
  await user.click(screen.getByTestId('reset-password-save'))
}

beforeEach(() => {
  vi.clearAllMocks()
  auth.signOut.mockReset()
  auth.signOut.mockImplementation(async () => signedOut())
  Object.assign(auth, {
    isLoading: false,
    isAuthenticated: true,
    isPasswordRecovery: true,
    user: { email: 'membre@bandmanager.test' },
  })
  mocks.updateUser.mockResolvedValue({ data: { user: {} }, error: null })
})

describe('accès à l’écran', () => {
  it('pendant la lecture de la session : chargement, pas de formulaire', () => {
    auth.isLoading = true
    renderPage()
    expect(screen.getByLabelText('Chargement')).toBeInTheDocument()
    expect(screen.queryByTestId('reset-password-form')).not.toBeInTheDocument()
  })

  it('sans session (lien expiré, déjà utilisé ou mal copié) : demander un nouveau lien', async () => {
    signedOut()
    const user = userEvent.setup()
    renderPage()
    expect(screen.getByRole('heading', { name: 'Ce lien n’est plus valide' })).toBeInTheDocument()
    expect(screen.queryByTestId('reset-password-form')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('reset-password-new-link'))
    expect(screen.getByText('Page de connexion (forgot)')).toBeInTheDocument()
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('sans session : « Retour à la connexion »', async () => {
    signedOut()
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByTestId('reset-password-back'))
    expect(screen.getByText('Page de connexion (login)')).toBeInTheDocument()
  })

  it('session ordinaire (page ouverte sans lien) : pas de formulaire, on continue vers l’appli', async () => {
    auth.isPasswordRecovery = false
    const user = userEvent.setup()
    renderPage()
    expect(screen.getByTestId('reset-password-invalid')).toHaveTextContent(
      'Vous êtes connecté : vous pouvez changer votre mot de passe depuis votre profil.'
    )
    expect(screen.queryByTestId('reset-password-form')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('reset-password-continue'))
    expect(screen.getByText('Page Concerts')).toBeInTheDocument()
  })

  it('lien de récupération : le formulaire, pour le compte du lien', () => {
    renderPage()
    expect(screen.getByRole('heading', { name: 'Nouveau mot de passe' })).toBeInTheDocument()
    expect(screen.getByTestId('reset-password-cancel')).toHaveTextContent('Annuler')
    expect(screen.getByText('membre@bandmanager.test')).toBeInTheDocument()
    expect(field('next')).toHaveAttribute('autocomplete', 'new-password')
    expect(field('confirm')).toHaveAttribute('autocomplete', 'new-password')
    expect(field('next')).toHaveAccessibleDescription(/Au moins\s+8\s+caractères\s*\./)
    expect(screen.getByTestId('reset-password-next-toggle')).toHaveAccessibleName('Afficher le mot de passe')
    expect(screen.getByTestId('reset-password-save')).toBeEnabled()
  })
})

describe('règles du mot de passe (celles du profil)', () => {
  it('moins de 8 caractères : message sous le champ, focus dessus, rien n’est envoyé', async () => {
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, '1234567')
    expect(field('next')).toHaveAccessibleDescription(new RegExp(PASSWORD_MESSAGES.tooShort))
    expect(field('next')).toHaveAttribute('aria-invalid', 'true')
    expect(field('next')).toHaveFocus()
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('confirmation différente : message sous « Confirmer »', async () => {
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'Scene-2027!', 'Scene-2028!')
    expect(field('confirm')).toHaveAccessibleDescription(PASSWORD_MESSAGES.mismatch)
    expect(field('confirm')).toHaveFocus()
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })
})

const LOGIN_AFTER_RESET = 'Page de connexion (login) — password-reset pour membre@bandmanager.test'

describe('enregistrement', () => {
  it('succès : nouveau mot de passe sans l’actuel, session du lien fermée, connexion avec l’adresse remplie', async () => {
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'Scene-2027!')
    await waitFor(() => expect(screen.getByText(LOGIN_AFTER_RESET)).toBeInTheDocument())
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'Scene-2027!' })
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(mocks.updateUser.mock.invocationCallOrder[0]).toBeLessThan(auth.signOut.mock.invocationCallOrder[0])
    expect(mocks.showSavedToast).not.toHaveBeenCalled()
  })

  it('succès : le formulaire reste jusqu’à la connexion, sans « Ce lien n’est plus valide »', async () => {
    let invalidShown = false
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid="reset-password-invalid"]')) invalidShown = true
    })
    observer.observe(document.body, { childList: true, subtree: true })
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'Scene-2027!')
    await waitFor(() => expect(screen.getByText(LOGIN_AFTER_RESET)).toBeInTheDocument())
    observer.disconnect()
    expect(invalidShown).toBe(false)
  })

  it.each([
    ['hors ligne avéré', new TypeError('Failed to fetch'), SIGN_OUT_FAILED_MESSAGE],
    ['serveur', new Error('500'), SIGN_OUT_SERVER_FAILED_MESSAGE],
  ])('session pas fermée après l’enregistrement (%s) : c’est dit, « Réessayer » la ferme', async (_label, error, message) => {
    auth.signOut.mockRejectedValueOnce(error)
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'Scene-2027!')

    expect(await screen.findByRole('heading', { name: 'Mot de passe enregistré' })).toBeInTheDocument()
    expect(screen.getByTestId('reset-password-saved-alert')).toHaveTextContent(message)
    expect(screen.queryByTestId('reset-password-form')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('reset-password-saved-retry'))
    await waitFor(() => expect(screen.getByText(LOGIN_AFTER_RESET)).toBeInTheDocument())
    expect(mocks.updateUser).toHaveBeenCalledTimes(1)
    expect(auth.signOut).toHaveBeenCalledTimes(2)
  })

  it('mot de passe trop facile à deviner : sous « Nouveau », saisie gardée', async () => {
    mocks.updateUser.mockResolvedValue({
      data: { user: null },
      error: new AuthWeakPasswordError('Password is known to be weak', 422, ['pwned']),
    })
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'password123')
    await waitFor(() => expect(field('next')).toHaveAccessibleDescription(new RegExp(PASSWORD_MESSAGES.weak)))
    expect(field('next')).toHaveValue('password123')
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('trop de tentatives : message en tête du formulaire', async () => {
    mocks.updateUser.mockResolvedValue({
      data: { user: null },
      error: new AuthApiError('Too many requests', 429, 'over_request_rate_limit'),
    })
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'Scene-2027!')
    expect(await screen.findByTestId('reset-password-alert')).toHaveTextContent(PASSWORD_MESSAGES.rateLimited)
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('session refusée (ordinaire ou expirée) : lien plus valide, session fermée', async () => {
    mocks.updateUser.mockResolvedValue({
      data: { user: null },
      error: new AuthApiError('Current password required when setting new password.', 400, 'current_password_required'),
    })
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'Scene-2027!')
    expect(await screen.findByTestId('reset-password-invalid')).toBeInTheDocument()
    expect(screen.queryByTestId('reset-password-form')).not.toBeInTheDocument()
    expect(auth.signOut).toHaveBeenCalledTimes(1)
  })

  it('session refusée et pas fermée (réseau) : pas de « Continuer », la session est fermée avant la connexion', async () => {
    mocks.updateUser.mockResolvedValue({
      data: { user: null },
      error: new AuthApiError('Session not found', 403, 'session_not_found'),
    })
    auth.signOut.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'Scene-2027!')
    expect(await screen.findByTestId('reset-password-invalid')).toBeInTheDocument()
    expect(screen.queryByTestId('reset-password-continue')).not.toBeInTheDocument()

    await user.click(screen.getByTestId('reset-password-new-link'))
    await waitFor(() => expect(screen.getByText('Page de connexion (forgot)')).toBeInTheDocument())
    expect(auth.signOut).toHaveBeenCalledTimes(2)
  })

  it('hors connexion : notification « Réessayer », qui relance avec la saisie gardée', async () => {
    mocks.updateUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthRetryableFetchError('Failed to fetch', 0) })
    const user = userEvent.setup()
    renderPage()
    await fillAndSave(user, 'Scene-2027!')
    await waitFor(() => expect(mocks.showSaveFailedToast).toHaveBeenCalledWith(true, expect.any(Function)))
    expect(field('next')).toHaveValue('Scene-2027!')

    const retry = mocks.showSaveFailedToast.mock.calls[0][1] as () => void
    await act(async () => retry())
    await waitFor(() => expect(screen.getByText(LOGIN_AFTER_RESET)).toBeInTheDocument())
    expect(mocks.updateUser).toHaveBeenCalledTimes(2)
  })
})

describe('« Annuler » : garder son mot de passe', () => {
  it('la session du lien est fermée, retour à la connexion, rien n’est envoyé', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.type(field('next'), 'Scene-2027!')
    await user.click(screen.getByTestId('reset-password-cancel'))
    await waitFor(() => expect(screen.getByText('Page de connexion (login)')).toBeInTheDocument())
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })

  it('pendant la fermeture : boutons désactivés, formulaire affiché', async () => {
    let finish: () => void = () => undefined
    auth.signOut.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByTestId('reset-password-cancel'))
    expect(screen.getByTestId('reset-password-cancel')).toBeDisabled()
    expect(screen.getByTestId('reset-password-cancel')).toHaveTextContent('Déconnexion…')
    expect(screen.getByTestId('reset-password-save')).toBeDisabled()
    await act(async () => finish())
    await waitFor(() => expect(screen.getByText('Page de connexion (login)')).toBeInTheDocument())
  })

  it('déconnexion en échec : notification « Réessayer » (textes du profil), on reste sur l’écran', async () => {
    auth.signOut.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByTestId('reset-password-cancel'))
    await waitFor(() =>
      expect(mocks.showRetryToast).toHaveBeenCalledWith(SIGN_OUT_FAILED_MESSAGE, expect.any(Function), expect.anything())
    )
    expect(screen.getByTestId('reset-password-cancel')).toBeEnabled()
    expect(screen.getByTestId('reset-password-form')).toBeInTheDocument()

    const retry = mocks.showRetryToast.mock.calls[0][1] as () => void
    await act(async () => retry())
    await waitFor(() => expect(screen.getByText('Page de connexion (login)')).toBeInTheDocument())
    expect(auth.signOut).toHaveBeenCalledTimes(2)
  })
})

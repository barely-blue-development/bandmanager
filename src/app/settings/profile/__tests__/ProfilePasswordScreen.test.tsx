// BAR-843 : changer son mot de passe (écrans 13 à 16, A2 et A3). Contrôles du navigateur avant
// la confirmation, puis un message par code d'erreur d'Auth ; la saisie est toujours gardée.
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  changePassword: vi.fn(),
  showSavedToast: vi.fn(),
  showRetryToast: vi.fn(),
  showSaveFailedToast: vi.fn(),
}))

const auth = vi.hoisted(() => ({
  user: null as unknown,
  appUser: { email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true, color: null } as unknown,
  isAdmin: false,
  refreshAppUser: vi.fn(),
  signOut: vi.fn(),
  signOutEverywhere: vi.fn(),
}))

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

vi.mock('@/lib/password-change', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/password-change')>()),
  changePassword: mocks.changePassword,
}))

vi.mock('../profile-toasts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../profile-toasts')>()),
  showSavedToast: mocks.showSavedToast,
  // Les notifications « Réessayer » passent par le hook (BAR-966) : ses deux fonctions sont simulées.
  useRetryToast: () => ({ showRetryToast: mocks.showRetryToast, showSaveFailedToast: mocks.showSaveFailedToast }),
}))

import { PASSWORD_CHANGED_MESSAGE, PASSWORD_MESSAGES } from '@/lib/password-change'
import { ProfilePasswordScreen } from '../ProfilePasswordScreen'

function renderScreen() {
  return render(
    <MemoryRouter initialEntries={['/settings/profile', '/settings/profile/password']} initialIndex={1}>
      <Routes>
        <Route path="/settings/profile" element={<p>Page Profil</p>} />
        <Route path="/settings/profile/password" element={<ProfilePasswordScreen />} />
      </Routes>
    </MemoryRouter>
  )
}

const field = (name: 'current' | 'next' | 'confirm') => screen.getByTestId(`profile-password-${name}`)

async function fill(user: ReturnType<typeof userEvent.setup>, current: string, next: string, confirm = next) {
  if (current) await user.type(field('current'), current)
  if (next) await user.type(field('next'), next)
  if (confirm) await user.type(field('confirm'), confirm)
}

async function confirmChange(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('profile-password-save'))
  await screen.findByRole('alertdialog')
  await user.click(screen.getByTestId('profile-password-dialog-confirm'))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  auth.user = { email: 'max@exemple.fr', identities: [{ provider: 'email' }], app_metadata: {}, user_metadata: {} }
  mocks.changePassword.mockResolvedValue(undefined)
})

describe('Changer mon mot de passe', () => {
  it('compte Google seul : la route est fermée, retour au profil (A2)', () => {
    auth.user = { email: 'max@exemple.fr', identities: [{ provider: 'google' }], app_metadata: {}, user_metadata: {} }
    renderScreen()
    expect(screen.getByText('Page Profil')).toBeInTheDocument()
    expect(screen.queryByTestId('profile-password-form')).not.toBeInTheDocument()
  })

  it('affiche la règle avant la saisie et des champs reconnus par les gestionnaires de mots de passe', () => {
    renderScreen()
    expect(screen.getByRole('heading', { name: 'Changer mon mot de passe' })).toBeInTheDocument()
    expect(field('current')).toHaveAttribute('autocomplete', 'current-password')
    expect(field('next')).toHaveAttribute('autocomplete', 'new-password')
    expect(field('confirm')).toHaveAttribute('autocomplete', 'new-password')
    expect(field('next')).toHaveAccessibleDescription(/Au moins\s+8\s+caractères\s*\./)
    // « Changer le mot de passe » n'est jamais désactivé hors envoi.
    expect(screen.getByTestId('profile-password-save')).toBeEnabled()
  })

  it('bouton œil : affiche puis masque la saisie, état annoncé (aria-pressed)', async () => {
    const user = userEvent.setup()
    renderScreen()
    const toggle = screen.getByTestId('profile-password-next-toggle')
    expect(field('next')).toHaveAttribute('type', 'password')
    expect(toggle).toHaveAccessibleName('Afficher le mot de passe')
    expect(toggle).toHaveAttribute('aria-pressed', 'false')

    await user.click(toggle)
    expect(field('next')).toHaveAttribute('type', 'text')
    expect(toggle).toHaveAccessibleName('Masquer le mot de passe')
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
  })

  it('contrôles du navigateur : pas de confirmation, focus sur le premier champ en erreur', async () => {
    const user = userEvent.setup()
    renderScreen()
    await fill(user, 'ancienmdp1', 'court', 'autre')
    await user.click(screen.getByTestId('profile-password-save'))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByText(PASSWORD_MESSAGES.tooShort)).toBeInTheDocument()
    expect(screen.getByText(PASSWORD_MESSAGES.mismatch)).toBeInTheDocument()
    expect(field('next')).toHaveFocus()
    expect(field('next')).toHaveAttribute('aria-invalid', 'true')
    expect(mocks.changePassword).not.toHaveBeenCalled()

    // Le message d'un champ disparaît dès qu'on y tape.
    await user.type(field('next'), 'x')
    expect(screen.queryByText(PASSWORD_MESSAGES.tooShort)).not.toBeInTheDocument()
    expect(screen.getByText(PASSWORD_MESSAGES.mismatch)).toBeInTheDocument()
  })

  it('le nouveau mot de passe doit différer de l’actuel, et l’actuel est obligatoire', async () => {
    const user = userEvent.setup()
    renderScreen()
    await fill(user, '', 'Scene-2027!')
    await user.click(screen.getByTestId('profile-password-save'))
    expect(screen.getByText(PASSWORD_MESSAGES.currentRequired)).toBeInTheDocument()
    expect(field('current')).toHaveFocus()

    await user.type(field('current'), 'Scene-2027!')
    await user.click(screen.getByTestId('profile-password-save'))
    expect(screen.getByText(PASSWORD_MESSAGES.same)).toBeInTheDocument()
    expect(field('next')).toHaveFocus()
    expect(mocks.changePassword).not.toHaveBeenCalled()
  })

  it('confirmation (les autres appareils seront déconnectés), puis vérification par Supabase et retour au profil', async () => {
    const user = userEvent.setup()
    renderScreen()
    await fill(user, 'ancienmdp1', 'Scene-2027!')
    await user.click(screen.getByTestId('profile-password-save'))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Changer le mot de passe ?')
    // Auth ferme les sessions des autres appareils : annoncé avant l'action (écran 15, Zoé, BAR-948).
    expect(dialog).toHaveTextContent(
      'Vous utiliserez le nouveau mot de passe à votre prochaine connexion. Vos autres appareils seront déconnectés.'
    )
    // Focus initial sur « Annuler » (Radix).
    expect(screen.getByRole('button', { name: 'Annuler' })).toHaveFocus()

    await user.click(screen.getByTestId('profile-password-dialog-confirm'))
    await waitFor(() => expect(screen.getByText('Page Profil')).toBeInTheDocument())
    expect(mocks.changePassword).toHaveBeenCalledWith('ancienmdp1', 'Scene-2027!')
    expect(mocks.showSavedToast).toHaveBeenCalledWith(PASSWORD_CHANGED_MESSAGE)
  })

  it('« Annuler » referme la confirmation sans rien envoyer', async () => {
    const user = userEvent.setup()
    renderScreen()
    await fill(user, 'ancienmdp1', 'Scene-2027!')
    await user.click(screen.getByTestId('profile-password-save'))
    await user.click(await screen.findByRole('button', { name: 'Annuler' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(mocks.changePassword).not.toHaveBeenCalled()
  })

  it.each([
    ['current_password_invalid'],
    ['current_password_mismatch'],
  ])('mot de passe actuel faux (%s) : message sous « Actuel », focus dessus, saisie gardée', async (code) => {
    const user = userEvent.setup()
    mocks.changePassword.mockRejectedValueOnce(new AuthApiError('Current password required when setting new password.', 400, code))
    renderScreen()
    await fill(user, 'mauvais-mdp', 'Scene-2027!')
    await confirmChange(user)

    expect(await screen.findByText('Mot de passe actuel incorrect.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await waitFor(() => expect(field('current')).toHaveFocus())
    expect(field('current')).toHaveAttribute('aria-invalid', 'true')
    expect(field('current')).toHaveValue('mauvais-mdp')
    expect(field('next')).toHaveValue('Scene-2027!')
    expect(field('confirm')).toHaveValue('Scene-2027!')
  })

  it.each([
    ['same_password', PASSWORD_MESSAGES.same],
    ['weak_password', PASSWORD_MESSAGES.weak],
  ])('refus du nouveau mot de passe (%s) : message sous « Nouveau »', async (code, message) => {
    const user = userEvent.setup()
    mocks.changePassword.mockRejectedValueOnce(new AuthApiError('refus', 422, code))
    renderScreen()
    await fill(user, 'ancienmdp1', 'Scene-2027!')
    await confirmChange(user)

    expect(await screen.findByText(message)).toBeInTheDocument()
    await waitFor(() => expect(field('next')).toHaveFocus())
  })

  it('limite de tentatives (429) : message général en tête, focus sur le bouton (écran 14 bis)', async () => {
    const user = userEvent.setup()
    mocks.changePassword.mockRejectedValueOnce(new AuthApiError('Request rate limit reached', 429, 'over_request_rate_limit'))
    renderScreen()
    await fill(user, 'ancienmdp1', 'Scene-2027!')
    await confirmChange(user)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(PASSWORD_MESSAGES.rateLimited)
    await waitFor(() => expect(screen.getByTestId('profile-password-save')).toHaveFocus())
    expect(field('current')).toHaveValue('ancienmdp1')

    // Le message disparaît au prochain envoi.
    await user.click(screen.getByTestId('profile-password-save'))
    expect(screen.queryByText(PASSWORD_MESSAGES.rateLimited)).not.toBeInTheDocument()
  })

  it('hors connexion : saisie gardée, « Réessayer » relance l’envoi sans nouvelle confirmation (écran 16)', async () => {
    const user = userEvent.setup()
    mocks.changePassword.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0))
    renderScreen()
    await fill(user, 'ancienmdp1', 'Scene-2027!')
    await confirmChange(user)

    await waitFor(() => expect(mocks.showSaveFailedToast).toHaveBeenCalledWith(true, expect.any(Function)))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(field('next')).toHaveValue('Scene-2027!')

    const retry = mocks.showSaveFailedToast.mock.calls[0][1] as () => void
    await act(async () => retry())

    await waitFor(() => expect(screen.getByText('Page Profil')).toBeInTheDocument())
    expect(mocks.changePassword).toHaveBeenCalledTimes(2)
    expect(mocks.changePassword).toHaveBeenLastCalledWith('ancienmdp1', 'Scene-2027!')
  })

  it('erreur serveur (503) : « n’a pas abouti », pas « Pas de connexion » ; saisie gardée', async () => {
    const user = userEvent.setup()
    mocks.changePassword.mockRejectedValueOnce(new AuthRetryableFetchError('Service Unavailable', 503))
    renderScreen()
    await fill(user, 'ancienmdp1', 'Scene-2027!')
    await confirmChange(user)

    await waitFor(() => expect(mocks.showSaveFailedToast).toHaveBeenCalledWith(false, expect.any(Function)))
    expect(field('current')).toHaveValue('ancienmdp1')
    expect(field('next')).toHaveValue('Scene-2027!')
    expect(screen.queryByText('Page Profil')).not.toBeInTheDocument()
  })
})

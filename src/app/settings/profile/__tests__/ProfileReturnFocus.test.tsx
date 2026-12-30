// BAR-997 : au retour vers le profil après un enregistrement, le focus revient sur la ligne
// modifiée (spec BAR-838, A7), quelle que soit la façon dont l'écran d'édition a été ouvert :
// depuis la ligne, par un lien direct, ou après un rechargement de la page qui a vidé la mémoire
// mais gardé l'historique.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes, type InitialEntry } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  updateOwnProfile: vi.fn(),
  fetchPreviousLogin: vi.fn(),
  getPushNotificationStatus: vi.fn(),
  changePassword: vi.fn(),
  showSavedToast: vi.fn(),
  showRetryToast: vi.fn(),
  showSaveFailedToast: vi.fn(),
}))

const auth = vi.hoisted(() => ({
  user: { email: 'max@exemple.fr', identities: [{ provider: 'email' }], app_metadata: {}, user_metadata: {} } as unknown,
  appUser: null as unknown,
  isAdmin: false,
  refreshAppUser: vi.fn(),
  signOut: vi.fn(),
  signOutEverywhere: vi.fn(),
}))

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

vi.mock('@/lib/profile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/profile')>()),
  updateOwnProfile: mocks.updateOwnProfile,
  fetchPreviousLogin: mocks.fetchPreviousLogin,
}))

vi.mock('@/lib/push-notifications', () => ({ getPushNotificationStatus: mocks.getPushNotificationStatus }))

vi.mock('@/lib/password-change', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/password-change')>()),
  changePassword: mocks.changePassword,
}))

vi.mock('../profile-toasts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../profile-toasts')>()),
  showSavedToast: mocks.showSavedToast,
  useRetryToast: () => ({ showRetryToast: mocks.showRetryToast, showSaveFailedToast: mocks.showSaveFailedToast }),
}))

import { FROM_PROFILE_STATE } from '../profile-return'
import { ProfileRoutes } from '../ProfileRoutes'

type User = ReturnType<typeof userEvent.setup>

function renderProfile(initialEntries: InitialEntry[], initialIndex = initialEntries.length - 1) {
  return render(
    <MemoryRouter initialEntries={initialEntries} initialIndex={initialIndex}>
      {/* Lien retour de l'en-tête (SettingsLayout, non monté ici). */}
      <Link to="/settings/profile">Retour au profil</Link>
      <Routes>
        <Route path="/settings/profile/*" element={<ProfileRoutes />} />
      </Routes>
    </MemoryRouter>
  )
}

const row = (name: string) => screen.getByTestId(`profile-row-${name}`)

/** Une modification par écran, puis « Enregistrer ». */
const EDITS: Record<'name' | 'instruments' | 'phone', (user: User) => Promise<void>> = {
  name: async (user) => {
    await user.clear(screen.getByTestId('profile-name-input'))
    await user.type(screen.getByTestId('profile-name-input'), 'Maxou')
    await user.click(screen.getByTestId('profile-name-save'))
  },
  instruments: async (user) => {
    await user.click(screen.getByTestId('profile-instrument-basse'))
    await user.click(screen.getByTestId('profile-instruments-save'))
  },
  phone: async (user) => {
    await user.clear(screen.getByTestId('profile-phone-input'))
    await user.type(screen.getByTestId('profile-phone-input'), '06 98 76 54 32')
    await user.click(screen.getByTestId('profile-phone-save'))
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  auth.appUser = {
    email: 'max@exemple.fr',
    name: 'Max',
    role: 'member',
    is_active: true,
    color: null,
    instruments: ['Guitare'],
    phone: '+33612345678',
    created_at: null,
    updated_at: null,
  }
  mocks.updateOwnProfile.mockResolvedValue(undefined)
  auth.refreshAppUser.mockResolvedValue(undefined)
  mocks.fetchPreviousLogin.mockResolvedValue(null)
  mocks.getPushNotificationStatus.mockResolvedValue({ supported: true, subscribed: false, permission: 'default' })
  mocks.changePassword.mockResolvedValue(undefined)
})

describe('Retour au profil : focus sur la ligne modifiée (A7, BAR-997)', () => {
  it.each(['name', 'instruments', 'phone'] as const)(
    'écran « %s » ouvert par un lien direct : après l’enregistrement, focus sur sa ligne',
    async (key) => {
      const user = userEvent.setup()
      renderProfile([`/settings/profile/${key}`])
      // L'écran d'édition remonte en haut à son ouverture : seul le retour nous intéresse.
      vi.mocked(window.scrollTo).mockClear()
      await EDITS[key](user)

      expect(await screen.findByTestId('profile-page')).toBeInTheDocument()
      expect(mocks.showSavedToast).toHaveBeenCalled()
      expect(row(key)).toHaveFocus()
      // Aucune position mémorisée à rendre : seul le focus amène la ligne dans la vue.
      expect(window.scrollTo).not.toHaveBeenCalled()
    }
  )

  it('mot de passe ouvert par un lien direct : après le changement, focus sur « Changer mon mot de passe »', async () => {
    const user = userEvent.setup()
    renderProfile(['/settings/profile/password'])
    await user.type(screen.getByTestId('profile-password-current'), 'ancienmdp1')
    await user.type(screen.getByTestId('profile-password-next'), 'nouveaumdp2')
    await user.type(screen.getByTestId('profile-password-confirm'), 'nouveaumdp2')
    await user.click(screen.getByTestId('profile-password-save'))
    await user.click(await screen.findByTestId('profile-password-dialog-confirm'))

    expect(await screen.findByTestId('profile-page')).toBeInTheDocument()
    expect(mocks.changePassword).toHaveBeenCalledWith('ancienmdp1', 'nouveaumdp2')
    await waitFor(() => expect(row('password')).toHaveFocus())
  })

  it('page rechargée sur l’écran Nom (historique gardé, mémoire perdue) : retour en arrière et focus sur la ligne', async () => {
    const user = userEvent.setup()
    // L'entrée « Nom » garde `fromProfile` dans l'historique, mais ProfileRoutes repart à zéro.
    renderProfile(['/settings/profile', { pathname: '/settings/profile/name', state: FROM_PROFILE_STATE }])
    await EDITS.name(user)

    expect(await screen.findByTestId('profile-page')).toBeInTheDocument()
    expect(row('name')).toHaveFocus()
  })

  it('témoin : écran ouvert depuis la ligne, position de défilement rendue et focus sur la ligne', async () => {
    const user = userEvent.setup()
    renderProfile(['/settings/profile'])
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(320)
    await user.click(row('phone'))
    scrollY.mockReturnValue(0)
    await EDITS.phone(user)

    expect(await screen.findByTestId('profile-page')).toBeInTheDocument()
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 320 })
    expect(row('phone')).toHaveFocus()
    scrollY.mockRestore()
  })

  it('lien direct puis retour sans enregistrer : rien n’a été modifié, aucune ligne ne prend le focus', async () => {
    const user = userEvent.setup()
    renderProfile(['/settings/profile/name'])
    await user.click(screen.getByRole('link', { name: 'Retour au profil' }))

    expect(screen.getByTestId('profile-page')).toBeInTheDocument()
    for (const key of ['name', 'instruments', 'phone', 'password', 'data']) expect(row(key)).not.toHaveFocus()
  })
})

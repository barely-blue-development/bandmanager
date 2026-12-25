// BAR-966 : notifications « Réessayer » réelles (Toaster de l'app, Radix) dans les parcours du
// profil. Elles ne se ferment plus seules : elles se ferment avec l'écran ou le formulaire qui
// les a affichées, y compris au bureau, où l'édition sur place ne change pas d'URL (écran 19).
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  updateOwnProfile: vi.fn(),
  fetchPreviousLogin: vi.fn(),
  getPushNotificationStatus: vi.fn(),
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

import { Toaster } from '@/components/ui/toaster'
import { ProfileRoutes } from '../ProfileRoutes'
import { OFFLINE_INPUT_KEPT, SAVE_FAILED_INPUT_KEPT } from '../profile-toasts'

function setDesktop(matches: boolean) {
  vi.mocked(window.matchMedia).mockImplementation(
    (query: string) =>
      ({
        matches: matches && query === '(min-width: 768px)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }) as unknown as MediaQueryList
  )
}

function renderProfile(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {/* Lien retour de l'en-tête (SettingsLayout, non monté ici). */}
      <Link to="/settings/profile">Retour au profil</Link>
      <Routes>
        <Route path="/settings/profile/*" element={<ProfileRoutes />} />
      </Routes>
      <Toaster />
    </MemoryRouter>
  )
}

/** La notification ouverte (Radix retire du DOM une notification fermée). */
const shownToast = () => screen.queryByTestId('toast')

/** Saisit un nom et l'envoie, sur l'écran d'édition ou sur place. */
async function submitName(user: ReturnType<typeof userEvent.setup>, name: string) {
  const input = screen.getByTestId('profile-name-input')
  await user.clear(input)
  await user.type(input, name)
  await user.click(screen.getByTestId('profile-name-save'))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setDesktop(false)
  auth.appUser = { email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true, color: null, instruments: [], phone: null, created_at: null, updated_at: null }
  mocks.updateOwnProfile.mockResolvedValue(undefined)
  auth.refreshAppUser.mockResolvedValue(undefined)
  mocks.fetchPreviousLogin.mockResolvedValue(null)
  mocks.getPushNotificationStatus.mockResolvedValue({ supported: true, subscribed: false, permission: 'default' })
})

afterEach(() => {
  vi.useRealTimers()
  setDesktop(false)
})

describe('Notification « Réessayer » du profil (BAR-966)', () => {
  it('témoin : « Enregistré » se ferme seule après 5 s', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderProfile('/settings/profile/name')
    await submitName(user, 'Maxou')

    await waitFor(() => expect(shownToast()).toHaveTextContent('Enregistré'))
    act(() => vi.advanceTimersByTime(6000))
    await waitFor(() => expect(shownToast()).not.toBeInTheDocument())
  })

  it('téléphone (écran 16) : reste affichée après 5 s, croix « Fermer », fermée au retour vers le profil', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mocks.updateOwnProfile.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderProfile('/settings/profile/name')
    await submitName(user, 'Maxou')

    await waitFor(() => expect(shownToast()).toHaveTextContent(OFFLINE_INPUT_KEPT))
    act(() => vi.advanceTimersByTime(60_000))
    const toast = shownToast()
    expect(toast).toHaveTextContent(OFFLINE_INPUT_KEPT)
    expect(within(toast as HTMLElement).getByRole('button', { name: 'Fermer' })).toBeInTheDocument()
    expect(within(toast as HTMLElement).getByRole('button', { name: 'Réessayer' })).toBeInTheDocument()

    await user.click(screen.getByRole('link', { name: 'Retour au profil' }))
    expect(screen.getByTestId('profile-page')).toBeInTheDocument()
    await waitFor(() => expect(shownToast()).not.toBeInTheDocument())
  })

  it('téléphone (écran 16) : « Réessayer » réussi, retour au profil et « Enregistré » se ferme seule après 5 s (BAR-975)', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    // Le réseau revient : le nouvel envoi prend 1 s, la notification « Réessayer » a disparu avant.
    mocks.updateOwnProfile
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(() => new Promise<void>((resolve) => setTimeout(resolve, 1000)))
    renderProfile('/settings/profile/name')
    await submitName(user, 'Maxou')
    await waitFor(() => expect(shownToast()).toHaveTextContent(OFFLINE_INPUT_KEPT))

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    await waitFor(() => expect(shownToast()).not.toBeInTheDocument())
    act(() => vi.advanceTimersByTime(1000))
    await waitFor(() => expect(shownToast()).toHaveTextContent('Enregistré'))
    expect(await screen.findByTestId('profile-page')).toBeInTheDocument()
    expect(mocks.updateOwnProfile).toHaveBeenCalledTimes(2)

    // Sans toucher ailleurs : le focus n'est pas resté dans la liste des notifications, qui
    // mettait en pause le minuteur de « Enregistré ».
    act(() => vi.advanceTimersByTime(6000))
    await waitFor(() => expect(shownToast()).not.toBeInTheDocument())
  })

  it('écran Nom ouvert par un lien direct : après « Réessayer » et un envoi lent, le focus revient sur la ligne « Nom affiché » (A7, BAR-997)', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mocks.updateOwnProfile
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(() => new Promise<void>((resolve) => setTimeout(resolve, 1500)))
    renderProfile('/settings/profile/name')
    await submitName(user, 'Maxou')
    await waitFor(() => expect(shownToast()).toHaveTextContent(OFFLINE_INPUT_KEPT))

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    act(() => vi.advanceTimersByTime(1500))
    expect(await screen.findByTestId('profile-page')).toBeInTheDocument()
    expect(screen.getByTestId('profile-row-name')).toHaveFocus()
  })

  it('témoin : écran Nom ouvert depuis la ligne, l’envoi lent ne fait perdre ni le focus ni la position (BAR-997)', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mocks.updateOwnProfile
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce(() => new Promise<void>((resolve) => setTimeout(resolve, 1500)))
    renderProfile('/settings/profile')
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(240)
    await user.click(screen.getByTestId('profile-row-name'))
    scrollY.mockReturnValue(0)
    await submitName(user, 'Maxou')
    await waitFor(() => expect(shownToast()).toHaveTextContent(OFFLINE_INPUT_KEPT))

    await user.click(screen.getByRole('button', { name: 'Réessayer' }))
    act(() => vi.advanceTimersByTime(1500))
    expect(await screen.findByTestId('profile-page')).toBeInTheDocument()
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 240 })
    expect(screen.getByTestId('profile-row-name')).toHaveFocus()
    scrollY.mockRestore()
  })

  it('bureau (écran 19) : « Annuler » après un échec sur place ferme la notification', async () => {
    setDesktop(true)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mocks.updateOwnProfile.mockRejectedValueOnce({ code: '', message: 'Internal Server Error' })
    renderProfile('/settings/profile')
    await user.click(screen.getByTestId('profile-row-name'))
    await submitName(user, 'Maxou')
    await waitFor(() => expect(shownToast()).toHaveTextContent(SAVE_FAILED_INPUT_KEPT))

    // Sans changement d'URL : la saisie n'est plus gardée, « Réessayer » n'aurait rien à relancer.
    await user.click(screen.getByTestId('profile-name-cancel'))
    expect(screen.queryByTestId('profile-name-form')).not.toBeInTheDocument()
    await waitFor(() => expect(shownToast()).not.toBeInTheDocument())
  })

  it('bureau (écran 19) : ouvrir une autre ligne ferme la notification de la première', async () => {
    setDesktop(true)
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mocks.updateOwnProfile.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderProfile('/settings/profile')
    await user.click(screen.getByTestId('profile-row-name'))
    await submitName(user, 'Maxou')
    await waitFor(() => expect(shownToast()).toHaveTextContent(OFFLINE_INPUT_KEPT))

    await user.click(screen.getByTestId('profile-row-phone'))
    expect(screen.getByTestId('profile-phone-form')).toBeInTheDocument()
    await waitFor(() => expect(shownToast()).not.toBeInTheDocument())
  })
})

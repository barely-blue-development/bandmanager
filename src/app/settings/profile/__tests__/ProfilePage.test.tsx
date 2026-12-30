// BAR-843 : page Paramètres > Profil (spec BAR-838 révision 2, écrans 01 à 12, 16 et 19).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const NBSP = '\u00a0'

type TestAppUser = {
  email: string
  name: string | null
  role: 'admin' | 'member'
  is_active: boolean
  color: string | null
  instruments: string[]
  phone: string | null
  created_at: string | null
  updated_at: string | null
  /** Groupe du compte (multi-groupe, BAR-1173). */
  band?: { id: string; slug: string; name: string } | null
}

const mocks = vi.hoisted(() => ({
  updateOwnProfile: vi.fn(),
  fetchPreviousLogin: vi.fn(),
  getPushNotificationStatus: vi.fn(),
  showSavedToast: vi.fn(),
  showRetryToast: vi.fn(),
  showSaveFailedToast: vi.fn(),
}))

const auth = vi.hoisted(() => ({
  user: null as unknown,
  appUser: null as TestAppUser | null,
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

vi.mock('../profile-toasts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../profile-toasts')>()),
  showSavedToast: mocks.showSavedToast,
  // Les notifications « Réessayer » passent par le hook (BAR-966) : ses deux fonctions sont simulées.
  useRetryToast: () => ({ showRetryToast: mocks.showRetryToast, showSaveFailedToast: mocks.showSaveFailedToast }),
}))

import { formatPreviousLogin } from '@/lib/profile'
import { ProfileRoutes } from '../ProfileRoutes'

const MAX: TestAppUser = {
  email: 'max@exemple.fr',
  name: 'Max',
  role: 'member',
  is_active: true,
  color: '#3b82f6',
  instruments: ['Guitare', 'Chant'],
  phone: '+33612345678',
  created_at: null,
  updated_at: null,
}

const emailUser = { email: MAX.email, identities: [{ provider: 'email' }], app_metadata: {}, user_metadata: {} }
const googleUser = { email: MAX.email, identities: [{ provider: 'google' }], app_metadata: {}, user_metadata: {} }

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

function profileTree(path = '/settings/profile') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/settings/profile/*" element={<ProfileRoutes />} />
        <Route path="/settings/users" element={<p>Page Utilisateurs</p>} />
        <Route path="/login" element={<p>Page de connexion</p>} />
      </Routes>
    </MemoryRouter>
  )
}

function renderProfile(path = '/settings/profile') {
  return render(profileTree(path))
}

const row = (name: string) => screen.getByTestId(`profile-row-${name}`)

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * Nom accessible d'une ligne : « libellé, valeur » (A7). jsdom calcule les noms sans CSS et
 * ajoute des espaces autour des `span` : on tolère les espaces autour de la virgule.
 */
const rowName = (label: string, value: string) => new RegExp(`^${escape(label)}\\s*,\\s*${escape(value)}$`)
/** Même tolérance pour les descriptions (lien en ligne suivi d'un point). */
const loose = (text: string) => new RegExp(text.split(' ').map(escape).join('\\s+').replace(/\\\.$/, '\\s*\\.'))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  setDesktop(false)
  localStorage.clear()
  localStorage.setItem('theme', 'system')
  auth.user = emailUser
  auth.appUser = { ...MAX }
  auth.isAdmin = false
  // Enregistrement : la base renvoie la fiche modifiée, relue par refreshAppUser.
  let saved: Partial<TestAppUser> = {}
  mocks.updateOwnProfile.mockImplementation(async (_email: string, patch: Partial<TestAppUser>) => {
    saved = { ...saved, ...patch }
  })
  auth.refreshAppUser.mockImplementation(async () => {
    auth.appUser = { ...(auth.appUser as TestAppUser), ...saved }
  })
  mocks.fetchPreviousLogin.mockResolvedValue(null)
  mocks.getPushNotificationStatus.mockResolvedValue({ supported: true, subscribed: false, permission: 'default' })
})

afterEach(() => {
  setDesktop(false)
})

describe('Page Profil (écrans 01 à 03)', () => {
  it('affiche les lignes d’un membre avec un compte e-mail (écran 01)', async () => {
    localStorage.setItem('band_name', 'Les Barely Blue')
    const previous = '2026-12-20T21:14:00.000Z'
    mocks.fetchPreviousLogin.mockResolvedValue(previous)
    mocks.getPushNotificationStatus.mockResolvedValue({ supported: true, subscribed: true, permission: 'granted' })

    renderProfile()

    const identity = screen.getByTestId('profile-identity')
    expect(within(identity).getByText('Max')).toBeInTheDocument()
    expect(within(identity).getByText('Guitare, Chant')).toBeInTheDocument()

    expect(row('group')).toHaveTextContent('Les Barely Blue')
    expect(row('role')).toHaveTextContent('Membre')
    // Nom accessible des lignes : libellé et valeur (A7).
    expect(screen.getByRole('link', { name: rowName('Nom affiché', 'Max') })).toHaveAttribute('href', '/settings/profile/name')
    expect(row('color')).toHaveTextContent('Bleu')
    expect(screen.getByText('Couleur attribuée par un administrateur.')).toBeInTheDocument()
    expect(screen.queryByTestId('profile-color-users-link')).not.toBeInTheDocument()
    expect(row('instruments')).toHaveTextContent('Guitare, Chant')
    // Numéro affiché avec des espaces insécables : il ne se coupe pas à 375 px.
    expect(row('phone').textContent).toContain(`06${NBSP}12${NBSP}34${NBSP}56${NBSP}78`)
    expect(row('phone')).toHaveAccessibleDescription('Votre téléphone est visible par tous les membres du groupe.')
    expect(row('email')).toHaveTextContent(MAX.email)
    expect(row('sign-in')).toHaveTextContent('E-mail et mot de passe')
    expect(row('password')).toHaveAttribute('href', '/settings/profile/password')
    expect(row('theme')).toHaveTextContent('Système')
    expect(row('data')).toHaveAttribute('href', '/settings/profile/data')

    // toHaveTextContent normalise les espaces de l'élément (insécables compris), pas l'attendu.
    const shown = formatPreviousLogin(previous).replace(/\s+/g, ' ')
    await waitFor(() => expect(row('previous-login')).toHaveTextContent(shown))
    expect(mocks.fetchPreviousLogin).toHaveBeenCalledWith(MAX.email)
    await waitFor(() => expect(row('notifications')).toHaveTextContent('Activées'))
  })

  // BAR-1173 : le groupe vient du compte (`app_users.band_id` → `bands`), plus de l'appareil.
  it('ligne Groupe : le groupe du compte, avant le nom saisi sur l’appareil', () => {
    localStorage.setItem('band_name', 'Nom saisi sur cet appareil')
    auth.appUser = { ...MAX, band: { id: 'b2', slug: 'demo', name: 'Démo' } }

    renderProfile()

    expect(row('group')).toHaveTextContent('Démo')
    expect(row('group')).not.toHaveTextContent('Nom saisi sur cet appareil')
  })

  it('état vide d’un compte Google : « Ajouter », pas de mot de passe (écran 02)', async () => {
    auth.user = googleUser
    auth.appUser = { ...MAX, name: 'Camille Bernard', color: null, instruments: [], phone: null }

    renderProfile()

    expect(row('group')).toHaveTextContent('Non renseigné')
    expect(row('color')).toHaveTextContent('Non attribuée')
    expect(screen.getByText('Aucune couleur pour l’instant. Un administrateur peut vous en attribuer une.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: rowName('Instrument(s)', 'Ajouter') })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: rowName('Téléphone', 'Ajouter') })).toBeInTheDocument()
    expect(row('sign-in')).toHaveTextContent('Google')
    expect(screen.queryByTestId('profile-row-password')).not.toBeInTheDocument()
    await waitFor(() => expect(row('previous-login')).toHaveTextContent('Aucune'))
    await waitFor(() => expect(row('notifications')).toHaveTextContent('Désactivées'))
  })

  it('administrateur : badge et lien vers Utilisateurs pour la couleur (écran 03)', async () => {
    auth.isAdmin = true
    auth.appUser = { ...MAX, role: 'admin' }
    renderProfile()

    expect(row('role')).toHaveTextContent('Administrateur')
    expect(row('color')).toHaveAccessibleDescription(
      loose('Couleur attribuée par un administrateur. Vous pouvez la changer dans Utilisateurs.')
    )
    await userEvent.click(screen.getByTestId('profile-color-users-link'))
    expect(screen.getByText('Page Utilisateurs')).toBeInTheDocument()
  })

  it('administrateur sans couleur : il peut s’en attribuer une dans Utilisateurs (Zoé, BAR-948)', async () => {
    auth.isAdmin = true
    auth.appUser = { ...MAX, role: 'admin', color: null }
    renderProfile()
    // Lignes chargées à part : le test finit une fois leurs réponses arrivées.
    await waitFor(() => expect(row('previous-login')).not.toHaveTextContent('Chargement…'))
    await waitFor(() => expect(row('notifications')).not.toHaveTextContent('Chargement…'))

    expect(row('color')).toHaveTextContent('Non attribuée')
    expect(row('color')).toHaveAccessibleDescription(
      loose('Aucune couleur pour l’instant. Vous pouvez vous en attribuer une dans Utilisateurs.')
    )
    // Pas de « Un administrateur peut vous en attribuer une » : c'est lui, l'administrateur.
    expect(screen.queryByText(/Un administrateur peut/)).not.toBeInTheDocument()
    expect(screen.getByTestId('profile-color-users-link')).toHaveAttribute('href', '/settings/users')
  })

  it('une donnée qui manque affiche « Indisponible », le reste de la page aussi s’affiche', async () => {
    mocks.fetchPreviousLogin.mockRejectedValue(new Error('réseau'))
    mocks.getPushNotificationStatus.mockRejectedValue(new Error('réseau'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    renderProfile()

    await waitFor(() => expect(row('previous-login')).toHaveTextContent('Indisponible'))
    await waitFor(() => expect(row('notifications')).toHaveTextContent('Indisponible'))
    expect(row('name')).toHaveTextContent('Max')
  })

  it('changement de compte : la connexion précédente de l’ancien compte ne reste pas affichée', async () => {
    const previous = '2026-12-20T21:14:00.000Z'
    mocks.fetchPreviousLogin.mockResolvedValueOnce(previous)
    const view = renderProfile()
    const shown = formatPreviousLogin(previous).replace(/\s+/g, ' ')
    await waitFor(() => expect(row('previous-login')).toHaveTextContent(shown))

    // Autre compte : sa réponse n'est pas encore arrivée.
    let resolve: (value: string | null) => void = () => {}
    mocks.fetchPreviousLogin.mockReturnValueOnce(new Promise<string | null>((r) => (resolve = r)))
    auth.appUser = { ...MAX, email: 'lea@exemple.fr', name: 'Léa' }
    view.rerender(profileTree())

    expect(row('previous-login')).toHaveTextContent('Chargement…')
    expect(row('previous-login')).not.toHaveTextContent(shown)
    expect(mocks.fetchPreviousLogin).toHaveBeenLastCalledWith('lea@exemple.fr')

    await act(async () => resolve(null))
    expect(row('previous-login')).toHaveTextContent('Aucune')
  })

  it('les routes inconnues du profil reviennent à la page', () => {
    renderProfile('/settings/profile/inconnue')
    expect(screen.getByTestId('profile-page')).toBeInTheDocument()
  })
})

describe('Nom affiché (écrans 07, 08, 06 et 16)', () => {
  it('enregistre, revient au profil et remet le focus sur la ligne', async () => {
    const user = userEvent.setup()
    renderProfile()

    await user.click(row('name'))
    const input = screen.getByTestId('profile-name-input')
    const save = screen.getByTestId('profile-name-save')
    expect(input).toHaveValue('Max')
    expect(input).toHaveFocus()
    // Valeur inchangée : seul cas où « Enregistrer » est désactivé.
    expect(save).toBeDisabled()
    expect(screen.getByText('3/40')).toBeInTheDocument()

    await user.clear(input)
    await user.type(input, '  Maxou  ')
    expect(save).toBeEnabled()
    await user.click(save)

    await waitFor(() => expect(screen.getByTestId('profile-page')).toBeInTheDocument())
    expect(mocks.updateOwnProfile).toHaveBeenCalledWith(MAX.email, { name: 'Maxou' })
    expect(auth.refreshAppUser).toHaveBeenCalled()
    expect(mocks.showSavedToast).toHaveBeenCalledWith()
    expect(row('name')).toHaveTextContent('Maxou')
    expect(row('name')).toHaveFocus()
  })

  it('nom vidé : erreur à l’envoi, focus dans le champ, message effacé à la frappe', async () => {
    const user = userEvent.setup()
    renderProfile('/settings/profile/name')

    const input = screen.getByTestId('profile-name-input')
    await user.clear(input)
    const save = screen.getByTestId('profile-name-save')
    // Un nom vidé laisse le bouton actif : le toucher affiche l'erreur.
    expect(save).toBeEnabled()
    await user.click(save)

    expect(screen.getByText('Le nom ne peut pas être vide.')).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(expect.stringContaining('Le nom ne peut pas être vide.'))
    expect(input).toHaveFocus()
    expect(mocks.updateOwnProfile).not.toHaveBeenCalled()

    await user.type(input, 'M')
    expect(screen.queryByText('Le nom ne peut pas être vide.')).not.toBeInTheDocument()
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('hors connexion : on reste sur l’écran, la saisie est gardée, « Réessayer » relance l’envoi', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.updateOwnProfile.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    renderProfile('/settings/profile/name')

    const input = screen.getByTestId('profile-name-input')
    await user.clear(input)
    await user.type(input, 'Maxou')
    await user.click(screen.getByTestId('profile-name-save'))

    // Hors ligne avéré : « Pas de connexion » (écran 16).
    await waitFor(() => expect(mocks.showSaveFailedToast).toHaveBeenCalledWith(true, expect.any(Function)))
    expect(screen.getByTestId('profile-name-input')).toHaveValue('Maxou')
    expect(screen.getByTestId('profile-name-save')).toBeEnabled()

    const retry = mocks.showSaveFailedToast.mock.calls[0][1] as () => void
    await act(async () => retry())

    await waitFor(() => expect(screen.getByTestId('profile-page')).toBeInTheDocument())
    expect(mocks.updateOwnProfile).toHaveBeenCalledTimes(2)
    expect(mocks.updateOwnProfile).toHaveBeenLastCalledWith(MAX.email, { name: 'Maxou' })
  })

  it('erreur serveur : « n’a pas abouti », pas « Pas de connexion » ; la saisie est gardée (Zoé, BAR-948)', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.updateOwnProfile.mockRejectedValueOnce({ code: '', message: 'Internal Server Error', details: null, hint: null })
    renderProfile('/settings/profile/name')

    const input = screen.getByTestId('profile-name-input')
    await user.clear(input)
    await user.type(input, 'Maxou')
    await user.click(screen.getByTestId('profile-name-save'))

    await waitFor(() => expect(mocks.showSaveFailedToast).toHaveBeenCalledWith(false, expect.any(Function)))
    expect(screen.getByTestId('profile-name-input')).toHaveValue('Maxou')
    expect(screen.queryByTestId('profile-page')).not.toBeInTheDocument()
  })
})

describe('Instrument(s) (écrans 09 et 10)', () => {
  it('« Autre » ouvre un champ et y met le focus ; vide, il bloque l’envoi', async () => {
    const user = userEvent.setup()
    auth.appUser = { ...MAX, instruments: ['Basse'] }
    renderProfile('/settings/profile/instruments')

    expect(screen.getByTestId('profile-instrument-basse')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('profile-instrument-chant')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('profile-instruments-save')).toBeDisabled()

    await user.click(screen.getByTestId('profile-instrument-autre'))
    const other = screen.getByTestId('profile-instruments-other-input')
    expect(other).toHaveFocus()
    expect(other).toHaveAccessibleDescription('Un seul instrument, 30 caractères au plus.')

    await user.click(screen.getByTestId('profile-instruments-save'))
    // getByText normalise les espaces du DOM (insécables compris), pas la chaîne cherchée.
    expect(screen.getByText('Précisez l’instrument ou désélectionnez « Autre ».')).toBeInTheDocument()
    expect(other).toHaveFocus()
    expect(other).toHaveAttribute('aria-invalid', 'true')
    expect(mocks.updateOwnProfile).not.toHaveBeenCalled()
  })

  it('enregistre les puces dans l’ordre de la liste, puis « Autre » tel que saisi', async () => {
    const user = userEvent.setup()
    auth.appUser = { ...MAX, instruments: [] }
    renderProfile('/settings/profile/instruments')

    await user.click(screen.getByTestId('profile-instrument-lumiere'))
    await user.click(screen.getByTestId('profile-instrument-chant'))
    await user.click(screen.getByTestId('profile-instrument-autre'))
    await user.type(screen.getByTestId('profile-instruments-other-input'), ' Saxophone ')
    await user.click(screen.getByTestId('profile-instruments-save'))

    await waitFor(() =>
      expect(mocks.updateOwnProfile).toHaveBeenCalledWith(MAX.email, { instruments: ['Chant', 'Lumière', 'Saxophone'] })
    )
    await waitFor(() => expect(row('instruments')).toHaveTextContent('Chant, Lumière, Saxophone'))
  })

  it('aucune sélection est permise : la ligne affiche alors « Ajouter »', async () => {
    const user = userEvent.setup()
    auth.appUser = { ...MAX, instruments: ['Basse'] }
    renderProfile('/settings/profile/instruments')

    await user.click(screen.getByTestId('profile-instrument-basse'))
    await user.click(screen.getByTestId('profile-instruments-save'))

    await waitFor(() => expect(mocks.updateOwnProfile).toHaveBeenCalledWith(MAX.email, { instruments: [] }))
    await waitFor(() => expect(screen.getByRole('link', { name: rowName('Instrument(s)', 'Ajouter') })).toBeInTheDocument())
  })
})

describe('Téléphone (écrans 11 et 12)', () => {
  it('refuse un numéro incomplet avec un seul message, puis enregistre en E.164', async () => {
    const user = userEvent.setup()
    auth.appUser = { ...MAX, phone: null }
    renderProfile('/settings/profile/phone')

    const input = screen.getByTestId('profile-phone-input')
    expect(input).toHaveAttribute('type', 'tel')
    expect(input).toHaveAttribute('placeholder', `06${NBSP}12${NBSP}34${NBSP}56${NBSP}78`)
    expect(input).toHaveAccessibleDescription(loose('Visible par tous les membres du groupe.'))

    await user.type(input, '06 12 34')
    await user.click(screen.getByTestId('profile-phone-save'))
    expect(screen.getByText('Numéro non reconnu. Exemple : 06 12 34 56 78 ou +33 6 12 34 56 78.')).toBeInTheDocument()
    expect(input).toHaveFocus()
    expect(mocks.updateOwnProfile).not.toHaveBeenCalled()

    await user.type(input, ' 56 78')
    await user.click(screen.getByTestId('profile-phone-save'))
    await waitFor(() => expect(mocks.updateOwnProfile).toHaveBeenCalledWith(MAX.email, { phone: '+33612345678' }))
  })

  it('vider le champ puis enregistrer retire le numéro', async () => {
    const user = userEvent.setup()
    renderProfile('/settings/profile/phone')

    const input = screen.getByTestId('profile-phone-input')
    expect(input).toHaveValue('06 12 34 56 78')
    expect(screen.getByTestId('profile-phone-save')).toBeDisabled()
    await user.clear(input)
    await user.click(screen.getByTestId('profile-phone-save'))

    await waitFor(() => expect(mocks.updateOwnProfile).toHaveBeenCalledWith(MAX.email, { phone: null }))
    await waitFor(() => expect(screen.getByRole('link', { name: rowName('Téléphone', 'Ajouter') })).toBeInTheDocument())
  })
})

describe('Refus de la base (BAR-842) : messages lisibles, saisie gardée', () => {
  // Erreur PostgREST telle que la renvoie supabase-js : le détail recopie la ligne refusée.
  const refusal = (code: string) => ({
    code,
    message: 'new row for relation "app_users" violates check constraint "app_users_name_check"',
    details: 'Failing row contains (max@exemple.fr, Max, +33612345678)',
    hint: null,
  })

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('23514 sur le nom : message sous le champ, focus dans le champ, rien n’est journalisé de la ligne', async () => {
    const user = userEvent.setup()
    mocks.updateOwnProfile.mockRejectedValueOnce(refusal('23514'))
    renderProfile('/settings/profile/name')

    const input = screen.getByTestId('profile-name-input')
    await user.clear(input)
    await user.type(input, 'Maxou')
    await user.click(screen.getByTestId('profile-name-save'))

    expect(await screen.findByText('Le nom doit faire de 1 à 40 caractères.')).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('Maxou')
    expect(screen.queryByText(/23514/)).not.toBeInTheDocument()
    expect(mocks.showSaveFailedToast).not.toHaveBeenCalled()
    expect(screen.queryByTestId('profile-page')).not.toBeInTheDocument()
    // Journal : code et message seulement, jamais le détail (e-mail, téléphone).
    expect(console.error).toHaveBeenCalledWith('[Profil] enregistrement impossible', {
      code: '23514',
      message: expect.any(String),
    })
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('Failing row')
  })

  it('23514 sur le téléphone : le message du format, sous le champ', async () => {
    const user = userEvent.setup()
    mocks.updateOwnProfile.mockRejectedValueOnce(refusal('23514'))
    auth.appUser = { ...MAX, phone: null }
    renderProfile('/settings/profile/phone')

    const input = screen.getByTestId('profile-phone-input')
    await user.type(input, '06 12 34 56 78')
    await user.click(screen.getByTestId('profile-phone-save'))

    expect(
      await screen.findByText('Numéro non reconnu. Exemple : 06 12 34 56 78 ou +33 6 12 34 56 78.')
    ).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveFocus()
    expect(mocks.showSaveFailedToast).not.toHaveBeenCalled()
  })

  it('23514 sur les instruments : message général en tête du formulaire', async () => {
    const user = userEvent.setup()
    mocks.updateOwnProfile.mockRejectedValueOnce(refusal('23514'))
    renderProfile('/settings/profile/instruments')

    await user.click(screen.getByTestId('profile-instrument-basse'))
    await user.click(screen.getByTestId('profile-instruments-save'))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Liste refusée : 10 instruments au plus, de 1 à 30 caractères chacun.')
    expect(screen.getByTestId('profile-instrument-basse')).toHaveAttribute('aria-pressed', 'true')
    expect(mocks.showSaveFailedToast).not.toHaveBeenCalled()
  })

  it('42501 : message général, sans « Réessayer » ; il disparaît au prochain envoi', async () => {
    const user = userEvent.setup()
    mocks.updateOwnProfile.mockRejectedValueOnce(refusal('42501'))
    renderProfile('/settings/profile/name')

    const input = screen.getByTestId('profile-name-input')
    await user.clear(input)
    await user.type(input, 'Maxou')
    await user.click(screen.getByTestId('profile-name-save'))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Modification refusée : vous n’avez pas les droits nécessaires. Si c’est une erreur, parlez-en à un administrateur du groupe.'
    )
    expect(screen.getByTestId('profile-name-form')).toContainElement(alert)
    expect(alert).not.toHaveTextContent(/42501/)
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(input).toHaveValue('Maxou')
    expect(mocks.showSaveFailedToast).not.toHaveBeenCalled()

    await user.click(screen.getByTestId('profile-name-save'))
    await waitFor(() => expect(screen.getByTestId('profile-page')).toBeInTheDocument())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(mocks.updateOwnProfile).toHaveBeenCalledTimes(2)
  })
})

describe('Bureau : modification sur place (écran 19)', () => {
  beforeEach(() => setDesktop(true))

  it('ouvre la ligne sur place, Échap annule et rend le focus à la ligne', async () => {
    const user = userEvent.setup()
    renderProfile()

    await user.click(row('name'))
    const form = screen.getByTestId('profile-name-form')
    expect(screen.getByTestId('profile-page')).toContainElement(form)
    expect(screen.queryByTestId('profile-row-name')).not.toBeInTheDocument()
    expect(within(form).getByText('3/40 · visible sur les votes, le matériel, les encaissements')).toBeInTheDocument()

    fireEvent.keyDown(screen.getByTestId('profile-name-input'), { key: 'Escape' })
    expect(screen.queryByTestId('profile-name-form')).not.toBeInTheDocument()
    expect(row('name')).toHaveFocus()
    expect(mocks.updateOwnProfile).not.toHaveBeenCalled()
  })

  it('une seule ligne ouverte à la fois ; « Enregistrer » referme et met la ligne à jour', async () => {
    const user = userEvent.setup()
    renderProfile()

    await user.click(row('name'))
    await user.click(row('phone'))
    expect(screen.queryByTestId('profile-name-form')).not.toBeInTheDocument()
    const input = screen.getByTestId('profile-phone-input')

    await user.clear(input)
    await user.type(input, '+32 470 12 34 56')
    await user.click(screen.getByTestId('profile-phone-save'))

    await waitFor(() => expect(screen.queryByTestId('profile-phone-form')).not.toBeInTheDocument())
    expect(mocks.updateOwnProfile).toHaveBeenCalledWith(MAX.email, { phone: '+32470123456' })
    expect(mocks.showSavedToast).toHaveBeenCalled()
    expect(row('phone').textContent).toContain(`+32${NBSP}470${NBSP}12${NBSP}34${NBSP}56`)
    expect(row('phone')).toHaveFocus()
  })

  it('« Annuler » referme sans enregistrer ; le mot de passe garde sa route', async () => {
    const user = userEvent.setup()
    renderProfile()

    await user.click(row('instruments'))
    await user.click(screen.getByTestId('profile-instruments-cancel'))
    expect(screen.queryByTestId('profile-instruments-form')).not.toBeInTheDocument()

    await user.click(row('password'))
    expect(screen.getByTestId('profile-password-form')).toBeInTheDocument()
  })
})

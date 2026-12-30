import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { SIGN_OUT_FAILED_MESSAGE, SIGN_OUT_SERVER_FAILED_MESSAGE } from '@/lib/sign-out-messages'
import { ProtectedRoute } from '../ProtectedRoute'
import { PROFILE_LOAD_OFFLINE_MESSAGE, PROFILE_LOAD_SERVER_MESSAGE, PROFILE_RETRY_FAILED_MESSAGE } from '../ProfileLoadError'

// État d'authentification modifiable d'un test à l'autre (et pendant un test : relecture réussie).
const auth = vi.hoisted(() => ({
  isLoading: false,
  isAuthenticated: true,
  isActive: true,
  isAdmin: false,
  profileLoadFailed: false,
  profileLoadOffline: false,
  isPasswordRecovery: false,
  band: null as { id: string; slug: string; name: string } | null,
  refreshAppUser: vi.fn(),
  signOut: vi.fn(),
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

// Multi-groupe (BAR-1173) : groupe de l'adresse simulé, et navigation vers une autre adresse espionnée.
const hostBandState = vi.hoisted(() => ({
  current: { kind: 'root', slug: 'barely-blue' } as
    | { kind: 'root' | 'subdomain'; slug: string }
    | { kind: 'unknown' }
    | { kind: 'dev'; slug: string; chosen: boolean },
}))
vi.mock('@/hooks/useHostBand', () => ({ useHostBand: () => hostBandState.current }))
const replaceLocation = vi.hoisted(() => vi.fn())
vi.mock('@/lib/bands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bands')>()),
  replaceLocation,
}))

function renderAt(path: string, { requireAdmin = false } = {}) {
  // Un nouvel élément à chaque rendu : `rerender` avec le même objet ne relirait pas `useAuth`.
  const tree = () => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/settings/*"
          element={
            <ProtectedRoute requireAdmin={requireAdmin}>
              <p>Page protégée</p>
            </ProtectedRoute>
          }
        />
        <Route path="/" element={<p>Accueil</p>} />
        <Route path="/login" element={<p>Page de connexion</p>} />
        <Route path="/access-denied" element={<p>Accès refusé</p>} />
        <Route path="/reset-password" element={<p>Nouveau mot de passe</p>} />
      </Routes>
    </MemoryRouter>
  )
  const view = render(tree())
  return { ...view, rerenderTree: () => view.rerender(tree()) }
}

describe('ProtectedRoute', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(auth, {
      isLoading: false,
      isAuthenticated: true,
      isActive: true,
      isAdmin: false,
      profileLoadFailed: false,
      profileLoadOffline: false,
      isPasswordRecovery: false,
      band: null,
    })
    hostBandState.current = { kind: 'root', slug: 'barely-blue' }
    auth.refreshAppUser.mockResolvedValue(undefined)
    auth.signOut.mockResolvedValue(undefined)
  })

  it('lien « mot de passe oublié » revenu sur une page de l’appli : le nouveau mot de passe d’abord (BAR-1182)', () => {
    // Adresse de retour non autorisée : Supabase renvoie vers la Site URL, donc vers « / » et ses pages.
    auth.isPasswordRecovery = true
    renderAt('/settings/profile')
    expect(screen.getByText('Nouveau mot de passe')).toBeInTheDocument()
    expect(screen.queryByText('Page protégée')).not.toBeInTheDocument()
  })

  it('parcours noté mais aucune session : page de connexion, comme sans lien', () => {
    Object.assign(auth, { isPasswordRecovery: true, isAuthenticated: false })
    renderAt('/settings/profile')
    expect(screen.getByText('Page de connexion')).toBeInTheDocument()
  })

  it('compte actif : affiche la page', () => {
    renderAt('/settings/profile')
    expect(screen.getByText('Page protégée')).toBeInTheDocument()
  })

  it('non connecté : renvoie vers la connexion', () => {
    Object.assign(auth, { isAuthenticated: false, isActive: false })
    renderAt('/settings/profile')
    expect(screen.getByText('Page de connexion')).toBeInTheDocument()
  })

  it('compte inactif ou introuvable : « Accès refusé »', () => {
    Object.assign(auth, { isActive: false })
    renderAt('/settings/profile')
    expect(screen.getByText('Accès refusé')).toBeInTheDocument()
  })

  it('page admin pour un membre : renvoie à l’accueil', () => {
    renderAt('/settings/users', { requireAdmin: true })
    expect(screen.getByText('Accueil')).toBeInTheDocument()
  })

  describe('profil illisible (écran 05, BAR-843, recette BAR-905)', () => {
    beforeEach(() => {
      Object.assign(auth, { isActive: false, profileLoadFailed: true })
    })

    it('affiche l’écran 05 : ni la page, ni « Accès refusé », et l’adresse ne change pas', () => {
      renderAt('/settings/profile')

      expect(screen.getByTestId('profile-load-error')).toBeInTheDocument()
      // Repère de l'appli, comme dans l'en-tête (Susan, BAR-947).
      expect(screen.getByText('Band Manager')).toBeInTheDocument()
      // Seul le message est annoncé, sans le bouton (Zoé, BAR-948).
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('Impossible de charger votre profil')
      expect(within(alert).queryByRole('button')).not.toBeInTheDocument()
      // Zone d'annonce présente dès l'affichage, vide tant qu'aucun essai n'a échoué.
      expect(screen.getByRole('status')).toBeEmptyDOMElement()
      expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeInTheDocument()
      // Une erreur de lecture n'ouvre jamais l'accès (Charles, BAR-906)…
      expect(screen.queryByText('Page protégée')).not.toBeInTheDocument()
      // …et ce n'est pas un refus.
      expect(screen.queryByText('Accès refusé')).not.toBeInTheDocument()
    })

    // BAR-998 : la carte dit la cause du dernier échec de lecture (Zoé, BAR-999).
    it('hors ligne avéré : « Vérifiez votre connexion, puis réessayez. », avec WifiOff', () => {
      Object.assign(auth, { profileLoadOffline: true })
      const { container } = renderAt('/settings/profile')

      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('Impossible de charger votre profil')
      expect(alert).toHaveTextContent(PROFILE_LOAD_OFFLINE_MESSAGE)
      expect(alert).not.toHaveTextContent(PROFILE_LOAD_SERVER_MESSAGE)
      expect(PROFILE_LOAD_OFFLINE_MESSAGE).toBe('Vérifiez votre connexion, puis réessayez.')
      // Icône décorative : c'est le texte qui porte le sens.
      const card = screen.getByTestId('profile-load-error')
      expect(card.querySelector('.lucide-wifi-off')).toHaveAttribute('aria-hidden', 'true')
      expect(container.querySelector('.lucide-cloud-off')).not.toBeInTheDocument()
    })

    it('autre échec (503, 500, délai dépassé) : « Le service ne répond pas pour l’instant. », avec CloudOff', () => {
      const { container } = renderAt('/settings/profile')

      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('Impossible de charger votre profil')
      expect(alert).toHaveTextContent(PROFILE_LOAD_SERVER_MESSAGE)
      expect(PROFILE_LOAD_SERVER_MESSAGE).toBe('Le service ne répond pas pour l’instant.')
      // On n'envoie pas vérifier un réseau qui marche, et la carte ne redit pas « Réessayez » :
      // le bouton porte l'action, le texte sous le bouton dit quand réessayer.
      expect(screen.queryByText(/vérifiez votre connexion/i)).not.toBeInTheDocument()
      expect(alert).not.toHaveTextContent(/réessayez/i)
      const card = screen.getByTestId('profile-load-error')
      expect(card.querySelector('.lucide-cloud-off')).toHaveAttribute('aria-hidden', 'true')
      expect(container.querySelector('.lucide-wifi-off')).not.toBeInTheDocument()
    })

    it('après « Réessayer », la carte suit la cause du dernier échec : hors ligne, puis 503', async () => {
      Object.assign(auth, { profileLoadOffline: true })
      // Le réseau revient, mais le serveur répond 503 : AuthContext retient la nouvelle cause.
      auth.refreshAppUser.mockImplementationOnce(async () => {
        auth.profileLoadOffline = false
      })
      renderAt('/settings/profile')
      expect(screen.getByRole('alert')).toHaveTextContent(PROFILE_LOAD_OFFLINE_MESSAGE)

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
      })

      expect(screen.getByRole('alert')).toHaveTextContent(PROFILE_LOAD_SERVER_MESSAGE)
      expect(screen.getByTestId('profile-load-error').querySelector('.lucide-cloud-off')).toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent(PROFILE_RETRY_FAILED_MESSAGE)
    })

    it('vaut aussi pour une page réservée aux admins', () => {
      renderAt('/settings/users', { requireAdmin: true })
      expect(screen.getByTestId('profile-load-error')).toBeInTheDocument()
      expect(screen.queryByText('Accueil')).not.toBeInTheDocument()
    })

    it('« Réessayer » relit le profil : « Nouvel essai… » pendant l’essai, puis l’issue est annoncée', async () => {
      let finish: (() => void) | undefined
      auth.refreshAppUser.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
      renderAt('/settings/profile')

      fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))

      expect(auth.refreshAppUser).toHaveBeenCalledTimes(1)
      // Libellé pendant l'essai, comme « Déconnexion… » (Zoé, BAR-948).
      expect(screen.getByRole('button', { name: 'Nouvel essai…' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeDisabled()
      expect(screen.getByRole('status')).toBeEmptyDOMElement()

      // L'écran est toujours là après l'essai : la lecture a encore échoué, et on le dit.
      await act(async () => finish?.())
      expect(screen.getByRole('button', { name: 'Réessayer' })).toBeEnabled()
      expect(screen.getByRole('status')).toHaveTextContent(PROFILE_RETRY_FAILED_MESSAGE)
      expect(PROFILE_RETRY_FAILED_MESSAGE).toBe('Toujours impossible. Réessayez dans un instant.')
    })

    it('nouvel essai après un échec : le message s’efface pendant l’essai, puis revient', async () => {
      renderAt('/settings/profile')
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
      })
      expect(screen.getByRole('status')).toHaveTextContent(PROFILE_RETRY_FAILED_MESSAGE)

      let finish: (() => void) | undefined
      auth.refreshAppUser.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
      fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
      // Vidée puis remplie : le lecteur d'écran annonce le message à chaque essai manqué.
      expect(screen.getByRole('status')).toBeEmptyDOMElement()

      await act(async () => finish?.())
      expect(screen.getByRole('status')).toHaveTextContent(PROFILE_RETRY_FAILED_MESSAGE)
      expect(auth.refreshAppUser).toHaveBeenCalledTimes(2)
    })

    it('la page s’affiche dès que le profil est relu (relecture automatique ou « Réessayer »)', () => {
      const { rerenderTree } = renderAt('/settings/profile')
      expect(screen.queryByText('Page protégée')).not.toBeInTheDocument()

      Object.assign(auth, { isActive: true, profileLoadFailed: false })
      rerenderTree()

      expect(screen.getByText('Page protégée')).toBeInTheDocument()
      expect(screen.queryByTestId('profile-load-error')).not.toBeInTheDocument()
    })

    it('« Se déconnecter » ferme la session puis mène à la connexion', async () => {
      renderAt('/settings/profile')

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }))
      })

      expect(auth.signOut).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Page de connexion')).toBeInTheDocument()
    })

    it('« Se déconnecter » en échec (hors ligne) : le dit, et reste sur l’écran 05', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      Object.assign(auth, { profileLoadOffline: true })
      auth.signOut.mockRejectedValueOnce(new Error('Failed to fetch'))
      renderAt('/settings/profile')

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }))
      })

      expect(screen.getByText(SIGN_OUT_FAILED_MESSAGE)).toBeInTheDocument()
      expect(screen.getByTestId('profile-load-error')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeEnabled()
      consoleError.mockRestore()
    })

    // BAR-979 : « Vérifiez votre connexion » seulement hors ligne avéré (Zoé, BAR-984).
    it('« Se déconnecter » en échec serveur (503) : texte serveur, même annonce, reste sur l’écran 05', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
      auth.signOut.mockRejectedValueOnce(new AuthRetryableFetchError('Service Unavailable', 503))
      renderAt('/settings/profile')

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }))
      })

      const alerts = screen.getAllByRole('alert')
      expect(alerts.some((alert) => alert.textContent === SIGN_OUT_SERVER_FAILED_MESSAGE)).toBe(true)
      expect(screen.queryByText(SIGN_OUT_FAILED_MESSAGE)).not.toBeInTheDocument()
      // BAR-998 : la carte et le message de déconnexion ne se contredisent plus (Zoé, BAR-999).
      expect(alerts[0]).toHaveTextContent(PROFILE_LOAD_SERVER_MESSAGE)
      expect(screen.queryByText(/vérifiez votre connexion/i)).not.toBeInTheDocument()
      expect(screen.getByTestId('profile-load-error')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeEnabled()
      onLine.mockRestore()
      consoleError.mockRestore()
    })
  })

  // BAR-1173 : un compte connecté sur l'adresse d'un autre groupe est renvoyé vers la sienne.
  // Confort seulement : la RLS borne déjà les données au groupe du compte.
  describe('adresse d’un autre groupe (multi-groupe, BAR-1173)', () => {
    const DEMO = { id: 'b2', slug: 'demo', name: 'Démo' }
    const BARELY_BLUE = { id: 'b1', slug: 'barely-blue', name: 'Barely Blue' }

    it('compte Démo sur band-manager.org : redirigé vers demo.band-manager.org, même chemin, sans afficher la page', () => {
      auth.band = DEMO
      renderAt('/settings/profile')

      expect(replaceLocation).toHaveBeenCalledWith('https://demo.band-manager.org/settings/profile?autre-groupe=1')
      expect(screen.queryByText('Page protégée')).not.toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent('Ouverture de l’adresse de votre groupe…')
    })

    it('compte Barely Blue sur demo.band-manager.org : redirigé vers band-manager.org', () => {
      auth.band = BARELY_BLUE
      hostBandState.current = { kind: 'subdomain', slug: 'demo' }
      renderAt('/settings/profile')
      expect(replaceLocation).toHaveBeenCalledWith('https://band-manager.org/settings/profile?autre-groupe=1')
    })

    it('compte sur l’adresse de son groupe : la page, sans redirection (Barely Blue : rien ne change)', () => {
      auth.band = BARELY_BLUE
      renderAt('/settings/profile')
      expect(screen.getByText('Page protégée')).toBeInTheDocument()

      auth.band = DEMO
      hostBandState.current = { kind: 'subdomain', slug: 'demo' }
      renderAt('/settings/profile')
      expect(screen.getAllByText('Page protégée')).toHaveLength(2)
      expect(replaceLocation).not.toHaveBeenCalled()
    })

    it('groupe du compte illisible : la page, sans redirection', () => {
      hostBandState.current = { kind: 'subdomain', slug: 'demo' }
      renderAt('/settings/profile')
      expect(screen.getByText('Page protégée')).toBeInTheDocument()
      expect(replaceLocation).not.toHaveBeenCalled()
    })

    it('préversion réglée sur Démo, compte Barely Blue : même origine, ?groupe=barely-blue', () => {
      auth.band = BARELY_BLUE
      hostBandState.current = { kind: 'dev', slug: 'demo', chosen: true }
      renderAt('/settings/profile')
      expect(replaceLocation).toHaveBeenCalledWith(`${window.location.origin}/settings/profile?groupe=barely-blue`)
    })

    it('ni redirection ni page tant que le compte n’est pas établi (chargement, inactif, profil illisible)', () => {
      auth.band = DEMO
      Object.assign(auth, { isActive: false })
      renderAt('/settings/profile')
      expect(screen.getByText('Accès refusé')).toBeInTheDocument()

      Object.assign(auth, { isActive: true, isLoading: true })
      renderAt('/settings/profile')

      Object.assign(auth, { isLoading: false, profileLoadFailed: true })
      renderAt('/settings/profile')
      expect(screen.getByTestId('profile-load-error')).toBeInTheDocument()

      expect(replaceLocation).not.toHaveBeenCalled()
    })

    it('la redirection passe avant le contrôle administrateur', () => {
      auth.band = DEMO
      renderAt('/settings/users', { requireAdmin: true })
      expect(replaceLocation).toHaveBeenCalledWith('https://demo.band-manager.org/settings/users?autre-groupe=1')
      expect(screen.queryByText('Accueil')).not.toBeInTheDocument()
    })

    it('lien « mot de passe oublié » ouvert sur l’adresse d’un autre groupe : on y reste, nouveau mot de passe d’abord (BAR-1182)', () => {
      // Adresse du groupe non autorisée dans Supabase Auth : le lien revient sur band-manager.org.
      // La session ne suit pas d'une adresse à l'autre : un renvoi ferait perdre le lien, à usage unique.
      Object.assign(auth, { band: DEMO, isPasswordRecovery: true })
      renderAt('/settings/profile')
      expect(screen.getByText('Nouveau mot de passe')).toBeInTheDocument()
      expect(replaceLocation).not.toHaveBeenCalled()
    })
  })
})

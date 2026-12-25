import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ProtectedRoute } from '../ProtectedRoute'
import { SIGN_OUT_FAILED_MESSAGE } from '../ProfileLoadError'

// État d'authentification modifiable d'un test à l'autre (et pendant un test : relecture réussie).
const auth = vi.hoisted(() => ({
  isLoading: false,
  isAuthenticated: true,
  isActive: true,
  isAdmin: false,
  profileLoadFailed: false,
  refreshAppUser: vi.fn(),
  signOut: vi.fn(),
}))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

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
    })
    auth.refreshAppUser.mockResolvedValue(undefined)
    auth.signOut.mockResolvedValue(undefined)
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
      expect(screen.getByRole('alert')).toHaveTextContent('Impossible de charger votre profil')
      expect(screen.getByRole('alert')).toHaveTextContent('Vérifiez votre connexion, puis réessayez.')
      expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Se déconnecter' })).toBeInTheDocument()
      // Une erreur de lecture n'ouvre jamais l'accès (Charles, BAR-906)…
      expect(screen.queryByText('Page protégée')).not.toBeInTheDocument()
      // …et ce n'est pas un refus.
      expect(screen.queryByText('Accès refusé')).not.toBeInTheDocument()
    })

    it('vaut aussi pour une page réservée aux admins', () => {
      renderAt('/settings/users', { requireAdmin: true })
      expect(screen.getByTestId('profile-load-error')).toBeInTheDocument()
      expect(screen.queryByText('Accueil')).not.toBeInTheDocument()
    })

    it('« Réessayer » relit le profil ; le bouton attend la réponse', async () => {
      let finish: (() => void) | undefined
      auth.refreshAppUser.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
      renderAt('/settings/profile')

      fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))

      expect(auth.refreshAppUser).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: 'Réessayer' })).toBeDisabled()
      await act(async () => finish?.())
      expect(screen.getByRole('button', { name: 'Réessayer' })).toBeEnabled()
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
  })
})

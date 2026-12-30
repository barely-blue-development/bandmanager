import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const auth = vi.hoisted(() => ({
  signInWithEmail: vi.fn(),
  signInWithGoogle: vi.fn(),
  signUpWithEmail: vi.fn(),
  isLoading: false,
  isAuthenticated: true,
  isActive: false,
  profileLoadFailed: false,
  isPasswordRecovery: false,
}))
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/components/pwa/OfflineStatusRow', () => ({ BuildStatusLine: () => null }))
import { LoginPage } from '../LoginPage'

function renderLogin() {
  render(
    <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: { pathname: '/settings/profile' } } }]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/settings/profile" element={<p>Page demandée</p>} />
        <Route path="/access-denied" element={<p>Accès refusé</p>} />
        <Route path="/reset-password" element={<p>Nouveau mot de passe</p>} />
      </Routes>
    </MemoryRouter>
  )
}

describe('LoginPage : redirection après connexion', () => {
  beforeEach(() => {
    Object.assign(auth, { isAuthenticated: true, isActive: false, profileLoadFailed: false, isPasswordRecovery: false })
  })

  it('compte actif : vers la page demandée', () => {
    Object.assign(auth, { isActive: true })
    renderLogin()
    expect(screen.getByText('Page demandée')).toBeInTheDocument()
  })

  it('compte inactif ou introuvable : « Accès refusé »', () => {
    renderLogin()
    expect(screen.getByText('Accès refusé')).toBeInTheDocument()
  })

  it('lien « mot de passe oublié » revenu ici : vers l’écran du nouveau mot de passe (BAR-1182)', () => {
    Object.assign(auth, { isActive: true, isPasswordRecovery: true })
    renderLogin()
    expect(screen.getByText('Nouveau mot de passe')).toBeInTheDocument()
    expect(screen.queryByText('Page demandée')).not.toBeInTheDocument()
  })

  it('profil illisible (réseau, serveur) : vers la page demandée, où ProtectedRoute affiche l’écran 05 (BAR-843)', () => {
    Object.assign(auth, { profileLoadFailed: true })
    renderLogin()
    expect(screen.getByText('Page demandée')).toBeInTheDocument()
    expect(screen.queryByText('Accès refusé')).not.toBeInTheDocument()
  })
})

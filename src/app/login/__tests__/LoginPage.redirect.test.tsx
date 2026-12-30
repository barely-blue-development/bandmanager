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
      </Routes>
    </MemoryRouter>
  )
}

describe('LoginPage : redirection après connexion', () => {
  beforeEach(() => {
    Object.assign(auth, { isAuthenticated: true, isActive: false, profileLoadFailed: false })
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

  it('profil illisible (réseau, serveur) : vers la page demandée, où ProtectedRoute affiche l’écran 05 (BAR-843)', () => {
    Object.assign(auth, { profileLoadFailed: true })
    renderLogin()
    expect(screen.getByText('Page demandée')).toBeInTheDocument()
    expect(screen.queryByText('Accès refusé')).not.toBeInTheDocument()
  })
})

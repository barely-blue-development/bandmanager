import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthError } from '@supabase/supabase-js'

const signInWithEmail = vi.fn()
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ signInWithEmail, signInWithGoogle: vi.fn(), signUpWithEmail: vi.fn(),
    isAuthenticated: false, isActive: false, isLoading: false }),
}))
vi.mock('@/components/pwa/OfflineStatusRow', () => ({ BuildStatusLine: () => null }))
import { LoginPage } from '../LoginPage'

describe('BAR-73 recette — /login pour un non-membre', () => {
  it("affiche le message clair, jamais l'erreur GoTrue brute", async () => {
    signInWithEmail.mockRejectedValue(new AuthError('Database error granting user', 500))
    render(<MemoryRouter initialEntries={['/login']}><LoginPage /></MemoryRouter>)
    fireEvent.change(document.querySelector('input[type="email"]')!, { target: { value: 'intrus@bandmanager.test' } })
    fireEvent.change(document.querySelector('input[type="password"]')!, { target: { value: 'motdepasse123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))
    expect(await screen.findByText(/Ce compte n'a pas accès à BandManager/)).toBeTruthy()
    expect(screen.queryByText(/Database error/i)).toBeNull()
  })
})

// BAR-406 : l'avatar de l'en-tête affichait « NR( » pour un nom avec une mention entre parenthèses.
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let auth: {
  user: { email?: string; user_metadata?: Record<string, unknown> } | null
  appUser: { name: string | null; role: string } | null
  signOut: () => void
}

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth }))

import { Header } from '../Header'

beforeEach(() => {
  auth = { user: { email: 'nina@example.com', user_metadata: {} }, appUser: null, signOut: vi.fn() }
})

describe('Header — initiales de l’avatar', () => {
  it('deux initiales, sans la mention entre parenthèses', () => {
    auth.appUser = { name: 'Nina Robert (recette)', role: 'member' }
    render(<Header />)
    expect(screen.getByText('NR')).toBeInTheDocument()
    expect(screen.queryByText('NR(')).not.toBeInTheDocument()
  })

  it('premier et dernier mot pour un nom composé', () => {
    auth.appUser = { name: 'Marie de La Tour', role: 'admin' }
    render(<Header />)
    expect(screen.getByText('MT')).toBeInTheDocument()
  })

  it('sans nom : première lettre de l’e-mail', () => {
    render(<Header />)
    expect(screen.getByText('N')).toBeInTheDocument()
  })
})

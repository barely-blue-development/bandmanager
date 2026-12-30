// BAR-406 : l'avatar de l'en-tête affichait « NR( » pour un nom avec une mention entre parenthèses.
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let auth: {
  user: { email?: string; user_metadata?: Record<string, unknown> } | null
  appUser: { name: string | null; role: string } | null
  band?: { id: string; slug: string; name: string } | null
  signOut: () => void
}

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => auth }))

import { Header } from '../Header'

beforeEach(() => {
  auth = { user: { email: 'nina@example.com', user_metadata: {} }, appUser: null, signOut: vi.fn() }
  // Liens de la bêta (BAR-1186) : valeurs explicites, un .env local ne change pas les tests.
  vi.stubEnv('VITE_BETA_FEEDBACK_URL', '')
  vi.stubEnv('VITE_BETA_TERMS_URL', '')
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

// BAR-843 (revue de Susan, BAR-947) : le rôle s'affichait en valeur brute (« Member »), à côté
// du badge « Membre » de la page Profil au bureau.
describe('Header — rôle', () => {
  it.each([
    ['member', 'Membre'],
    ['admin', 'Administrateur'],
  ])('rôle « %s » : « %s », jamais la valeur de la base', (role, label) => {
    auth.appUser = { name: 'Nina Robert', role }
    render(<Header />)
    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByText(new RegExp(`^${role}$`, 'i'))).not.toBeInTheDocument()
  })

  it('profil pas encore chargé : pas de rôle affiché', () => {
    render(<Header />)
    expect(screen.queryByText('Membre')).not.toBeInTheDocument()
    expect(screen.queryByText('Administrateur')).not.toBeInTheDocument()
  })
})

// BAR-1186 : menu « Bêta » de l'en-tête, au téléphone comme au bureau (l'en-tête est commun).
describe('Header — menu Bêta', () => {
  it('sans adresse configurée : en-tête inchangé, pas de menu Bêta', () => {
    render(<Header />)
    expect(screen.queryByTestId('beta-menu-trigger')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(screen.getByRole('button')).toHaveAttribute('title', 'Se déconnecter')
  })

  it('adresse du formulaire configurée : menu Bêta avant l’avatar et la déconnexion', () => {
    vi.stubEnv('VITE_BETA_FEEDBACK_URL', 'https://forms.gle/AbC123exemple')
    render(<Header />)
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.getAttribute('data-testid') ?? b.getAttribute('title'))).toEqual([
      'beta-menu-trigger',
      'Se déconnecter',
    ])
  })
})

// BAR-1231 : la déconnexion forçait `h-8 w-8` (32 px) sur un bouton `size="icon"` de 44 px. Seul
// le minimum de 44 px de Button (`touch-target`) gardait la cible : la surcharge est retirée.
describe('Header — déconnexion', () => {
  it('cible de 44 × 44 px, icône de 16 px, title et nom accessible « Se déconnecter »', () => {
    render(<Header />)
    const logout = screen.getByRole('button', { name: 'Se déconnecter' })
    expect(logout).toHaveAttribute('title', 'Se déconnecter')
    expect(logout).toHaveClass('h-11', 'w-11', 'touch-target')
    expect(logout).not.toHaveClass('h-8')
    expect(logout).not.toHaveClass('w-8')
    expect(logout.querySelector('svg')).toHaveClass('h-4', 'w-4')
  })

  it('un toucher déconnecte', () => {
    render(<Header />)
    fireEvent.click(screen.getByRole('button', { name: 'Se déconnecter' }))
    expect(auth.signOut).toHaveBeenCalledTimes(1)
  })
})

// BAR-1173 : multi-groupe, le nom du groupe du compte connecté est visible dans l'en-tête.
describe('Header — groupe du compte', () => {
  it('affiche le nom du groupe du compte', () => {
    auth.appUser = { name: 'Nina Robert', role: 'member' }
    auth.band = { id: 'b2', slug: 'demo', name: 'Démo' }
    render(<Header />)
    expect(screen.getByTestId('header-band-name')).toHaveTextContent('Démo')
    expect(screen.queryByText('Band Manager')).not.toBeInTheDocument()
  })

  it('groupe pas encore connu ou illisible : le nom du produit, comme avant', () => {
    auth.band = null
    render(<Header />)
    expect(screen.getByTestId('header-band-name')).toHaveTextContent('Band Manager')
  })
})

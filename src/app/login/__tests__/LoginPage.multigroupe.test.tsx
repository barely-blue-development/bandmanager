// BAR-1173 : la page de connexion de `<slug>.band-manager.org` nomme le groupe de l'adresse ;
// celle de `band-manager.org` et de `www` ne change pas. Après une redirection depuis l'adresse
// d'un autre groupe, une phrase explique pourquoi se reconnecter.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router-dom'

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    signInWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
    signUpWithEmail: vi.fn(),
    isLoading: false,
    isAuthenticated: false,
    isActive: false,
    profileLoadFailed: false,
  }),
}))
vi.mock('@/components/pwa/OfflineStatusRow', () => ({ BuildStatusLine: () => null }))

const bands = vi.hoisted(() => ({
  hostBand: { kind: 'root', slug: 'barely-blue' } as
    | { kind: 'root' | 'subdomain'; slug: string }
    | { kind: 'unknown' }
    | { kind: 'dev'; slug: string; chosen: boolean },
  fetchPublicBandName: vi.fn(),
}))
vi.mock('@/lib/bands', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bands')>()),
  currentHostBand: () => bands.hostBand,
  fetchPublicBandName: bands.fetchPublicBandName,
}))

import { LoginPage } from '../LoginPage'

const DEFAULT_DESCRIPTION = 'Connectez-vous pour accéder à votre espace de gestion.'

function renderLogin(entry: InitialEntry = '/login') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('LoginPage — groupe de l’adresse (BAR-1173)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    bands.hostBand = { kind: 'root', slug: 'barely-blue' }
    bands.fetchPublicBandName.mockResolvedValue('Démo')
  })

  it('band-manager.org et www : page inchangée, aucune requête', () => {
    renderLogin()
    expect(screen.getByText(DEFAULT_DESCRIPTION)).toBeInTheDocument()
    expect(screen.queryByTestId('login-band-name')).not.toBeInTheDocument()
    expect(bands.fetchPublicBandName).not.toHaveBeenCalled()
  })

  it('demo.band-manager.org : « Connectez-vous à l’espace de Démo. »', async () => {
    bands.hostBand = { kind: 'subdomain', slug: 'demo' }
    renderLogin()

    expect(await screen.findByTestId('login-band-name')).toHaveTextContent('Démo')
    expect(screen.getByText(/Connectez-vous à l’espace de/)).toHaveTextContent('Connectez-vous à l’espace de Démo.')
    expect(bands.fetchPublicBandName).toHaveBeenCalledWith('demo')
    expect(screen.queryByText(DEFAULT_DESCRIPTION)).not.toBeInTheDocument()
  })

  it('préversion réglée sur un groupe (?groupe=demo) : même accueil', async () => {
    bands.hostBand = { kind: 'dev', slug: 'demo', chosen: true }
    renderLogin()
    expect(await screen.findByTestId('login-band-name')).toHaveTextContent('Démo')
  })

  it('préversion sans groupe choisi : comme band-manager.org', () => {
    bands.hostBand = { kind: 'dev', slug: 'barely-blue', chosen: false }
    renderLogin()
    expect(screen.getByText(DEFAULT_DESCRIPTION)).toBeInTheDocument()
    expect(bands.fetchPublicBandName).not.toHaveBeenCalled()
  })

  it('nom introuvable (slug inconnu, fonction absente) : page de band-manager.org', async () => {
    bands.hostBand = { kind: 'subdomain', slug: 'inconnu' }
    bands.fetchPublicBandName.mockResolvedValue(null)
    renderLogin()
    // Laisse la lecture du nom aboutir (à null) avant de regarder la page.
    await act(async () => {})
    expect(bands.fetchPublicBandName).toHaveBeenCalledWith('inconnu')
    expect(screen.getByText(DEFAULT_DESCRIPTION)).toBeInTheDocument()
    expect(screen.queryByTestId('login-band-name')).not.toBeInTheDocument()
  })

  it('arrivée depuis l’adresse d’un autre groupe (page demandée avec ?autre-groupe=1) : la raison de la nouvelle connexion', async () => {
    bands.hostBand = { kind: 'subdomain', slug: 'demo' }
    renderLogin({ pathname: '/login', state: { from: { pathname: '/concerts', search: '?autre-groupe=1' } } })

    const notice = await screen.findByTestId('login-band-redirect-notice')
    await screen.findByTestId('login-band-name')
    expect(notice).toHaveTextContent(
      'Votre compte appartient au groupe Démo. Vous êtes maintenant sur son adresse : connectez-vous à nouveau.'
    )
    expect(notice).toHaveAttribute('role', 'status')
  })

  it('marqueur sur /login même, nom pas encore connu : phrase générique', () => {
    bands.hostBand = { kind: 'subdomain', slug: 'demo' }
    bands.fetchPublicBandName.mockReturnValue(new Promise(() => {}))
    renderLogin('/login?autre-groupe=1')
    expect(screen.getByTestId('login-band-redirect-notice')).toHaveTextContent(
      'Votre compte appartient à un autre groupe. Vous êtes maintenant sur l’adresse de ce groupe : connectez-vous à nouveau.'
    )
  })

  it('sans marqueur : pas de phrase', async () => {
    bands.hostBand = { kind: 'subdomain', slug: 'demo' }
    renderLogin({ pathname: '/login', state: { from: { pathname: '/concerts', search: '' } } })
    await screen.findByTestId('login-band-name')
    expect(screen.queryByTestId('login-band-redirect-notice')).not.toBeInTheDocument()
  })

  it('création de compte : ni phrase ni nom, le texte habituel', async () => {
    bands.hostBand = { kind: 'subdomain', slug: 'demo' }
    renderLogin('/login?autre-groupe=1')
    await screen.findByTestId('login-band-name')
    fireEvent.click(screen.getByRole('button', { name: 'Créer un compte gratuitement' }))
    expect(screen.getByText('Rejoignez-nous et commencez à organiser vos tournées.')).toBeInTheDocument()
    expect(screen.queryByTestId('login-band-name')).not.toBeInTheDocument()
    expect(screen.queryByTestId('login-band-redirect-notice')).not.toBeInTheDocument()
  })
})

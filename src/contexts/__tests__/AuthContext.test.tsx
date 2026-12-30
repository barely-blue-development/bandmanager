import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { AuthProvider, useAuth } from '../AuthContext'

const mockState = vi.hoisted(() => {
  const getSessionMock = vi.fn().mockResolvedValue({ data: { session: null } })
  const signInWithOAuthMock = vi.fn()
  const signUpMock = vi.fn().mockResolvedValue({ data: {}, error: null })
  const signOutMock = vi.fn().mockResolvedValue({ error: null })
  const rpcMock = vi.fn().mockResolvedValue({ data: null, error: null })
  const singleMock = vi.fn().mockResolvedValue({ data: null, error: null })
  const eqMock = vi.fn().mockReturnValue({ single: singleMock })
  const selectMock = vi.fn().mockReturnValue({ eq: eqMock })
  const upsertMock = vi.fn().mockResolvedValue({ error: null })
  const fromMock = vi.fn().mockImplementation(() => ({
    select: selectMock,
    upsert: upsertMock,
  }))

  return {
    getSessionMock,
    signInWithOAuthMock,
    signUpMock,
    signOutMock,
    rpcMock,
    singleMock,
    eqMock,
    selectMock,
    upsertMock,
    fromMock,
    authStateChangeCallback: undefined as ((event: string, session: unknown) => Promise<void>) | undefined,
    onAuthStateChangeMock: vi.fn().mockImplementation((callback) => {
      mockState.authStateChangeCallback = callback
      return {
        data: { subscription: { unsubscribe: vi.fn() } },
      }
    }),
  }
})

// Mock Supabase
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mockState.getSessionMock,
      onAuthStateChange: mockState.onAuthStateChangeMock,
      signInWithOAuth: mockState.signInWithOAuthMock,
      signUp: mockState.signUpMock,
      signOut: mockState.signOutMock,
    },
    from: mockState.fromMock,
    rpc: mockState.rpcMock,
  },
}))

// « Se déconnecter de tous les appareils » (BAR-843, A4) : la séquence vit dans son module,
// chargé à la demande par AuthContext.
const signOutEverywhereRun = vi.hoisted(() => vi.fn())
vi.mock('@/lib/sign-out-everywhere', () => ({ signOutEverywhere: signOutEverywhereRun }))

function TestComponent() {
  const { isLoading, isAuthenticated } = useAuth()
  return (
    <div>
      <span data-testid="loading">{isLoading.toString()}</span>
      <span data-testid="authenticated">{isAuthenticated.toString()}</span>
    </div>
  )
}

describe('AuthContext', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockState.authStateChangeCallback = undefined
    mockState.getSessionMock.mockResolvedValue({ data: { session: null } })
    mockState.singleMock.mockResolvedValue({ data: null, error: null })
    mockState.upsertMock.mockResolvedValue({ error: null })
    mockState.signOutMock.mockResolvedValue({ error: null })
    mockState.rpcMock.mockResolvedValue({ data: null, error: null })
  })

  it('provides auth state', async () => {
    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('false')
    })

    expect(screen.getByTestId('authenticated')).toHaveTextContent('false')
  })

  it('throws error when used outside provider', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    
    expect(() => {
      render(<TestComponent />)
    }).toThrow('useAuth must be used within an AuthProvider')

    consoleError.mockRestore()
  })

  it('does not block auth state changes on follow-up Supabase sync work', async () => {
    let resolveUpsert: ((value: { error: null }) => void) | undefined
    const pendingUpsert = new Promise<{ error: null }>((resolve) => {
      resolveUpsert = resolve
    })
    mockState.upsertMock.mockReturnValueOnce(pendingUpsert)

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('false')
    })

    expect(mockState.authStateChangeCallback).toBeDefined()

    const session = {
      user: {
        id: 'user-1',
        email: 'artist@example.com',
      },
    }

    const callbackSettled = vi.fn()

    await act(async () => {
      mockState.authStateChangeCallback?.('SIGNED_IN', session).then(callbackSettled)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(callbackSettled).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('loading')).toHaveTextContent('true')
    await waitFor(() => {
      expect(screen.getByTestId('authenticated')).toHaveTextContent('true')
    })

    expect(mockState.upsertMock).toHaveBeenCalledTimes(1)

    resolveUpsert?.({ error: null })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('false')
    })
  })

  describe('retour au premier plan (BAR-254)', () => {
    const activeUser = { id: 'app-1', email: 'artist@example.com', is_active: true, role: 'member' }

    function LoadingTrace({ trace }: { trace: boolean[] }) {
      const { isLoading } = useAuth()
      trace.push(isLoading)
      return <span data-testid="loading">{isLoading.toString()}</span>
    }

    async function signedIn(trace: boolean[]) {
      mockState.getSessionMock.mockResolvedValue({
        data: { session: { user: { id: 'user-1', email: 'artist@example.com' } } },
      })
      mockState.singleMock.mockResolvedValue({ data: activeUser, error: null })
      render(
        <AuthProvider>
          <LoadingTrace trace={trace} />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
      trace.length = 0
    }

    it('un SIGNED_IN ré-émis pour le même compte ne repasse pas en chargement', async () => {
      const trace: boolean[] = []
      await signedIn(trace)
      // Rafraîchissement du profil encore en cours (réseau mobile).
      let resolveFetch: ((value: { data: typeof activeUser; error: null }) => void) | undefined
      mockState.singleMock.mockReturnValueOnce(new Promise((resolve) => (resolveFetch = resolve)))

      await act(async () => {
        await mockState.authStateChangeCallback?.('SIGNED_IN', { user: { id: 'user-1', email: 'artist@example.com' } })
      })
      // Le profil applicatif est tout de même rafraîchi en arrière-plan.
      await waitFor(() => expect(mockState.singleMock).toHaveBeenCalledTimes(2))
      await act(async () => {
        resolveFetch?.({ data: activeUser, error: null })
      })

      // ProtectedRoute démonterait la page (et son brouillon) si isLoading passait à true.
      expect(trace).not.toContain(true)
    })

    it('un SIGNED_IN pour un autre compte repasse en chargement', async () => {
      const trace: boolean[] = []
      await signedIn(trace)

      await act(async () => {
        await mockState.authStateChangeCallback?.('SIGNED_IN', { user: { id: 'user-2', email: 'other@example.com' } })
      })

      expect(trace).toContain(true)
      await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
    })

    it('après une déconnexion, la reconnexion du même compte repasse en chargement', async () => {
      const trace: boolean[] = []
      await signedIn(trace)

      await act(async () => {
        await mockState.authStateChangeCallback?.('SIGNED_OUT', null)
      })
      trace.length = 0
      await act(async () => {
        await mockState.authStateChangeCallback?.('SIGNED_IN', { user: { id: 'user-1', email: 'artist@example.com' } })
      })

      expect(trace).toContain(true)
    })
  })

  describe('relecture du profil : réseau, refus et changement de compte (BAR-267)', () => {
    const userA = { id: 'user-1', email: 'artist@example.com' }
    const userB = { id: 'user-2', email: 'other@example.com' }
    const profileA = { id: 'app-1', email: 'artist@example.com', is_active: true, role: 'member' }
    const profileB = { id: 'app-2', email: 'other@example.com', is_active: true, role: 'member' }
    // Forme renvoyée par postgrest-js quand fetch échoue (hors ligne) : pas de throw, une erreur sans code.
    const networkError = { data: null, error: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' } }

    function Probe({ trace }: { trace: boolean[] }) {
      const { isLoading, isActive, appUser } = useAuth()
      trace.push(isLoading)
      return (
        <div>
          <span data-testid="loading">{isLoading.toString()}</span>
          <span data-testid="active">{isActive.toString()}</span>
          <span data-testid="profile">{appUser?.email ?? 'none'}</span>
        </div>
      )
    }

    async function signedInAsA(trace: boolean[]) {
      mockState.getSessionMock.mockResolvedValue({ data: { session: { user: userA } } })
      mockState.singleMock.mockResolvedValue({ data: profileA, error: null })
      render(
        <AuthProvider>
          <Probe trace={trace} />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('true'))
      trace.length = 0
    }

    async function emit(event: string, session: unknown) {
      await act(async () => {
        await mockState.authStateChangeCallback?.(event, session)
      })
    }

    it('retour au premier plan hors ligne : le profil connu est conservé, sans chargement bloquant', async () => {
      const trace: boolean[] = []
      await signedInAsA(trace)
      const callsBefore = mockState.singleMock.mock.calls.length
      mockState.singleMock.mockResolvedValue(networkError)
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

      await emit('SIGNED_IN', { user: userA })
      await waitFor(() => expect(mockState.singleMock.mock.calls.length).toBe(callsBefore + 1))
      await act(async () => {
        await Promise.resolve()
      })

      expect(screen.getByTestId('active')).toHaveTextContent('true')
      expect(screen.getByTestId('profile')).toHaveTextContent('artist@example.com')
      expect(trace).not.toContain(true)
      consoleError.mockRestore()
    })

    it('hors ligne : le profil est relu au retour du réseau', async () => {
      const trace: boolean[] = []
      await signedInAsA(trace)
      mockState.singleMock.mockResolvedValue(networkError)
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

      await emit('SIGNED_IN', { user: userA })
      const callsWhileOffline = mockState.singleMock.mock.calls.length

      // Entre-temps, un admin a désactivé le compte : la relecture au retour du réseau l'applique.
      mockState.singleMock.mockResolvedValue({ data: { ...profileA, is_active: false }, error: null })
      await act(async () => {
        window.dispatchEvent(new Event('online'))
      })

      await waitFor(() => expect(mockState.singleMock.mock.calls.length).toBe(callsWhileOffline + 1))
      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('false'))
      consoleError.mockRestore()
    })

    it('profil réellement désactivé : toujours refusé', async () => {
      const trace: boolean[] = []
      await signedInAsA(trace)
      mockState.singleMock.mockResolvedValue({ data: { ...profileA, is_active: false }, error: null })

      await emit('SIGNED_IN', { user: userA })

      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('false'))
    })

    it('profil introuvable (PGRST116) : toujours refusé', async () => {
      const trace: boolean[] = []
      await signedInAsA(trace)
      mockState.singleMock.mockResolvedValue({
        data: null,
        error: { message: 'JSON object requested, multiple (or no) rows returned', details: '', hint: '', code: 'PGRST116' },
      })

      await emit('SIGNED_IN', { user: userA })

      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('false'))
      expect(screen.getByTestId('profile')).toHaveTextContent('none')
    })

    it('erreur réseau pour un autre compte : le profil de l’ancien compte n’est jamais conservé', async () => {
      const trace: boolean[] = []
      await signedInAsA(trace)
      mockState.singleMock.mockResolvedValue(networkError)
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

      await emit('SIGNED_IN', { user: userB })

      await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
      expect(screen.getByTestId('profile')).toHaveTextContent('none')
      expect(screen.getByTestId('active')).toHaveTextContent('false')
      consoleError.mockRestore()
    })

    it('changement de compte pendant une relecture : la réponse périmée est ignorée', async () => {
      const trace: boolean[] = []
      await signedInAsA(trace)
      const callsBefore = mockState.singleMock.mock.calls.length

      // Relecture du profil A encore en vol (réseau mobile lent)…
      let resolveStaleA: ((value: { data: typeof profileA; error: null }) => void) | undefined
      mockState.singleMock.mockReturnValueOnce(new Promise((resolve) => (resolveStaleA = resolve)))
      await emit('SIGNED_IN', { user: userA })
      await waitFor(() => expect(mockState.singleMock.mock.calls.length).toBe(callsBefore + 1))

      // …quand le compte B se connecte, et sa lecture aboutit en premier.
      mockState.singleMock.mockResolvedValueOnce({ data: profileB, error: null })
      await emit('SIGNED_IN', { user: userB })
      await waitFor(() => expect(screen.getByTestId('profile')).toHaveTextContent('other@example.com'))

      await act(async () => {
        resolveStaleA?.({ data: profileA, error: null })
      })

      expect(screen.getByTestId('profile')).toHaveTextContent('other@example.com')
    })

    it('déconnexion pendant une relecture : la réponse arrivée après n’est pas appliquée', async () => {
      const trace: boolean[] = []
      await signedInAsA(trace)
      const callsBefore = mockState.singleMock.mock.calls.length

      let resolveStaleA: ((value: { data: typeof profileA; error: null }) => void) | undefined
      mockState.singleMock.mockReturnValueOnce(new Promise((resolve) => (resolveStaleA = resolve)))
      await emit('SIGNED_IN', { user: userA })
      await waitFor(() => expect(mockState.singleMock.mock.calls.length).toBe(callsBefore + 1))

      await emit('SIGNED_OUT', null)
      await act(async () => {
        resolveStaleA?.({ data: profileA, error: null })
      })

      expect(screen.getByTestId('profile')).toHaveTextContent('none')
    })

    describe('G20 — données du compte dans le navigateur (BAR-1170, BAR-1173)', () => {
      const accountKeys = ['bm:decision-draft:user-1', 'bm_publication_draft:user-1:new', 'drive_picker_last_folder']

      beforeEach(() => {
        localStorage.clear()
      })

      it('déconnexion (ici, partout ou session révoquée) : brouillons et dossier Drive effacés, thème gardé', async () => {
        const trace: boolean[] = []
        await signedInAsA(trace)
        for (const key of accountKeys) localStorage.setItem(key, '{}')
        localStorage.setItem('theme', 'dark')

        await emit('SIGNED_OUT', null)

        for (const key of accountKeys) expect(localStorage.getItem(key), key).toBeNull()
        expect(localStorage.getItem('theme')).toBe('dark')
      })

      it('rafraîchissement du jeton ou retour au premier plan : rien n’est effacé', async () => {
        const trace: boolean[] = []
        await signedInAsA(trace)
        for (const key of accountKeys) localStorage.setItem(key, '{}')

        await emit('TOKEN_REFRESHED', { user: userA })
        await emit('SIGNED_IN', { user: userA })

        for (const key of accountKeys) expect(localStorage.getItem(key), key).toBe('{}')
      })
    })
  })

  describe('profil illisible sans profil connu : écran 05, ni accès ni refus (BAR-843, recette BAR-905)', () => {
    const userA = { id: 'user-1', email: 'artist@example.com' }
    const profileA = { id: 'app-1', email: 'artist@example.com', is_active: true, role: 'member' }
    const networkError = { data: null, error: { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' } }
    // PostgREST sans base joignable : 503 (après les nouveaux essais de postgrest-js).
    const serverError = {
      data: null,
      error: {
        message: 'Could not query the database for the schema cache. Retrying.',
        details: null,
        hint: null,
        code: 'PGRST002',
      },
    }
    let refresh: ReturnType<typeof useAuth>['refreshAppUser'] | undefined
    let consoleError: ReturnType<typeof vi.spyOn> | undefined

    function Probe({ trace }: { trace: boolean[] }) {
      const { isLoading, isActive, appUser, profileLoadFailed, profileLoadOffline, refreshAppUser } = useAuth()
      refresh = refreshAppUser
      trace.push(isLoading)
      return (
        <div>
          <span data-testid="loading">{isLoading.toString()}</span>
          <span data-testid="active">{isActive.toString()}</span>
          <span data-testid="profile">{appUser?.email ?? 'none'}</span>
          <span data-testid="load-failed">{profileLoadFailed.toString()}</span>
          <span data-testid="load-offline">{profileLoadOffline.toString()}</span>
        </div>
      )
    }

    // Ouverture de l'appli (session déjà en mémoire) avec la lecture du profil en échec.
    async function coldStartOffline(trace: boolean[] = [], failure: typeof networkError | typeof serverError = networkError) {
      mockState.getSessionMock.mockResolvedValue({ data: { session: { user: userA } } })
      mockState.singleMock.mockResolvedValue(failure)
      render(
        <AuthProvider>
          <Probe trace={trace} />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
    }

    async function emit(event: string, session: unknown) {
      await act(async () => {
        await mockState.authStateChangeCallback?.(event, session)
      })
    }

    beforeEach(() => {
      refresh = undefined
      consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
      consoleError?.mockRestore()
    })

    it('au démarrage, une erreur de lecture signale « profil illisible », pas un compte inactif', async () => {
      await coldStartOffline()

      expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
      expect(screen.getByTestId('active')).toHaveTextContent('false')
      expect(screen.getByTestId('profile')).toHaveTextContent('none')
    })

    // BAR-998 : l'écran 05 dit « Vérifiez votre connexion » seulement hors ligne avéré (Zoé, BAR-999).
    describe('cause du dernier échec (écran 05, BAR-998)', () => {
      it('fetch rejeté (postgrest-js) : hors ligne avéré', async () => {
        await coldStartOffline()

        expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
        expect(screen.getByTestId('load-offline')).toHaveTextContent('true')
      })

      it('serveur indisponible (503) : profil illisible, mais pas hors ligne', async () => {
        await coldStartOffline([], serverError)

        expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
        expect(screen.getByTestId('load-offline')).toHaveTextContent('false')
        expect(screen.getByTestId('active')).toHaveTextContent('false')
      })

      it('le navigateur se dit hors ligne : hors ligne avéré, quelle que soit l’erreur', async () => {
        const onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
        await coldStartOffline([], serverError)

        expect(screen.getByTestId('load-offline')).toHaveTextContent('true')
        onLine.mockRestore()
      })

      it('hors ligne au départ, réseau revenu, puis 503 : la relecture automatique passe au texte serveur', async () => {
        await coldStartOffline()
        mockState.singleMock.mockResolvedValue(serverError)

        await act(async () => {
          window.dispatchEvent(new Event('online'))
        })

        await waitFor(() => expect(screen.getByTestId('load-offline')).toHaveTextContent('false'))
        expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
        expect(screen.getByTestId('active')).toHaveTextContent('false')
      })

      it('« Réessayer » suit la cause du dernier échec : 503, puis hors ligne, puis 503', async () => {
        await coldStartOffline([], serverError)
        expect(screen.getByTestId('load-offline')).toHaveTextContent('false')

        mockState.singleMock.mockResolvedValue(networkError)
        await act(async () => {
          await refresh?.()
        })
        expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
        expect(screen.getByTestId('load-offline')).toHaveTextContent('true')

        mockState.singleMock.mockResolvedValue(serverError)
        await act(async () => {
          await refresh?.()
        })
        expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
        expect(screen.getByTestId('load-offline')).toHaveTextContent('false')
      })

      it('lecture réussie après un échec hors ligne : ni profil illisible, ni hors ligne', async () => {
        await coldStartOffline()
        mockState.singleMock.mockResolvedValue({ data: profileA, error: null })

        await act(async () => {
          await refresh?.()
        })

        expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
        expect(screen.getByTestId('load-offline')).toHaveTextContent('false')
      })

      it('profil déjà connu : « Réessayer » en échec hors ligne ne signale ni profil illisible, ni hors ligne', async () => {
        mockState.getSessionMock.mockResolvedValue({ data: { session: { user: userA } } })
        mockState.singleMock.mockResolvedValue({ data: profileA, error: null })
        render(
          <AuthProvider>
            <Probe trace={[]} />
          </AuthProvider>
        )
        await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('true'))
        mockState.singleMock.mockResolvedValue(networkError)

        await act(async () => {
          await refresh?.()
        })

        expect(screen.getByTestId('active')).toHaveTextContent('true')
        expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
        expect(screen.getByTestId('load-offline')).toHaveTextContent('false')
      })
    })

    it('se rétablit seul au retour du réseau', async () => {
      await coldStartOffline()
      mockState.singleMock.mockResolvedValue({ data: profileA, error: null })

      await act(async () => {
        window.dispatchEvent(new Event('online'))
      })

      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('true'))
      expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
    })

    it('« Réessayer » (refreshAppUser) relit le profil, et le compte est ensuite connu', async () => {
      const trace: boolean[] = []
      await coldStartOffline(trace)
      mockState.singleMock.mockResolvedValue({ data: profileA, error: null })

      await act(async () => {
        await refresh?.()
      })

      expect(screen.getByTestId('active')).toHaveTextContent('true')
      expect(screen.getByTestId('load-failed')).toHaveTextContent('false')

      // Profil résolu pour ce compte : le SIGNED_IN ré-émis au retour au premier plan ne
      // repasse pas en chargement (BAR-254), et une erreur réseau garde le profil (BAR-267).
      trace.length = 0
      mockState.singleMock.mockResolvedValue(networkError)
      await emit('SIGNED_IN', { user: userA })
      await act(async () => {
        await Promise.resolve()
      })
      expect(trace).not.toContain(true)
      expect(screen.getByTestId('active')).toHaveTextContent('true')
      expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
    })

    it('« Réessayer » encore en échec : l’écran 05 reste, l’accès reste fermé', async () => {
      await coldStartOffline()

      await act(async () => {
        await refresh?.()
      })

      expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
      expect(screen.getByTestId('active')).toHaveTextContent('false')
    })

    it('relecture qui trouve un compte désactivé : refus, plus « profil illisible »', async () => {
      await coldStartOffline()
      mockState.singleMock.mockResolvedValue({ data: { ...profileA, is_active: false }, error: null })

      await act(async () => {
        await refresh?.()
      })

      expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
      expect(screen.getByTestId('active')).toHaveTextContent('false')
    })

    it('profil introuvable (PGRST116) au démarrage : refus, pas « profil illisible »', async () => {
      mockState.getSessionMock.mockResolvedValue({ data: { session: { user: userA } } })
      mockState.singleMock.mockResolvedValue({
        data: null,
        error: { message: 'JSON object requested, multiple (or no) rows returned', details: '', hint: '', code: 'PGRST116' },
      })
      render(
        <AuthProvider>
          <Probe trace={[]} />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))

      expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
      expect(screen.getByTestId('active')).toHaveTextContent('false')
    })

    it('profil déjà connu : une erreur réseau ne signale pas « profil illisible » (BAR-267)', async () => {
      mockState.getSessionMock.mockResolvedValue({ data: { session: { user: userA } } })
      mockState.singleMock.mockResolvedValue({ data: profileA, error: null })
      render(
        <AuthProvider>
          <Probe trace={[]} />
        </AuthProvider>
      )
      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('true'))
      mockState.singleMock.mockResolvedValue(networkError)

      await emit('SIGNED_IN', { user: userA })
      await act(async () => {
        await Promise.resolve()
      })

      expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
      expect(screen.getByTestId('active')).toHaveTextContent('true')
    })

    it('la déconnexion efface l’état « profil illisible »', async () => {
      await coldStartOffline()
      expect(screen.getByTestId('load-offline')).toHaveTextContent('true')

      await emit('SIGNED_OUT', null)

      expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
      expect(screen.getByTestId('load-offline')).toHaveTextContent('false')
    })

    // Garde par jeton de `refreshAppUser` (recommandation de Charles, BAR-944) : « Réessayer »
    // pose aussi `resolvedUserIdRef` et remet « profil illisible » à faux. Sans la garde, une
    // réponse arrivée après un changement de session ouvrirait l'accès avec le profil de A.
    // Par défaut, la relecture de A aboutit ; `answerLate(échec)` la fait échouer.
    type ProfileRead = { data: typeof profileA; error: null } | typeof networkError | typeof serverError
    async function slowRefreshOfA() {
      const callsBefore = mockState.singleMock.mock.calls.length
      let resolveLate: ((value: ProfileRead) => void) | undefined
      mockState.singleMock.mockReturnValueOnce(new Promise((resolve) => (resolveLate = resolve)))
      let pending: Promise<unknown> | undefined
      act(() => {
        pending = refresh?.()
      })
      await waitFor(() => expect(mockState.singleMock.mock.calls.length).toBe(callsBefore + 1))
      return async (answer: ProfileRead = { data: profileA, error: null }) => {
        await act(async () => {
          resolveLate?.(answer)
          await pending
        })
      }
    }

    it('« Réessayer » en cours, puis déconnexion : la réponse arrivée après est ignorée', async () => {
      await coldStartOffline()
      const answerLate = await slowRefreshOfA()

      await emit('SIGNED_OUT', null)
      await answerLate()

      expect(screen.getByTestId('profile')).toHaveTextContent('none')
      expect(screen.getByTestId('active')).toHaveTextContent('false')
      expect(screen.getByTestId('load-failed')).toHaveTextContent('false')
    })

    it('« Réessayer » en cours, puis connexion d’un autre compte : le profil de A n’est jamais appliqué', async () => {
      const userB = { id: 'user-2', email: 'other@example.com' }
      await coldStartOffline()
      const answerLate = await slowRefreshOfA()
      const callsBeforeB = mockState.singleMock.mock.calls.length

      // Le compte B se connecte ; sa lecture échoue aussi (réseau) : écran 05 pour B.
      await emit('SIGNED_IN', { user: userB })
      await waitFor(() => expect(mockState.singleMock.mock.calls.length).toBe(callsBeforeB + 1))
      await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
      await answerLate()

      expect(screen.getByTestId('profile')).toHaveTextContent('none')
      expect(screen.getByTestId('active')).toHaveTextContent('false')
      expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
    })

    // Même garde quand la réponse périmée est un échec (Charles, BAR-1008) : la garde passe avant
    // le traitement de l'erreur. Sinon, l'écran 05 de B prendrait la cause d'un échec de A.
    it('« Réessayer » en cours, puis connexion d’un autre compte : un échec de A arrivé après ne change pas la cause affichée à B', async () => {
      const userB = { id: 'user-2', email: 'other@example.com' }
      await coldStartOffline()
      const answerLate = await slowRefreshOfA()

      // Le compte B se connecte ; le serveur ne répond pas : écran 05 pour B, texte serveur.
      mockState.singleMock.mockResolvedValue(serverError)
      await emit('SIGNED_IN', { user: userB })
      await waitFor(() => expect(screen.getByTestId('load-offline')).toHaveTextContent('false'))
      expect(screen.getByTestId('load-failed')).toHaveTextContent('true')

      // La relecture de A échoue hors ligne, mais après la connexion de B : ignorée.
      await answerLate(networkError)

      expect(screen.getByTestId('load-failed')).toHaveTextContent('true')
      expect(screen.getByTestId('load-offline')).toHaveTextContent('false')
      expect(screen.getByTestId('profile')).toHaveTextContent('none')
      expect(screen.getByTestId('active')).toHaveTextContent('false')
    })
  })

  // « Réessayer » sur « Accès refusé » (BAR-1191) : un compte connecté avant d'être ajouté n'a pas
  // d'identité (la clé étrangère vers `app_users` l'a refusée), et sans elle la RLS lui cache sa
  // fiche. La relecture rattache donc d'abord le compte, comme une connexion.
  describe('« Réessayer » sur « Accès refusé » : rattacher le compte, puis relire (BAR-1191)', () => {
    const userA = { id: 'user-1', email: 'artist@example.com' }
    const profileA = { id: 'app-1', email: 'artist@example.com', is_active: true, role: 'member' }
    const notFound = {
      data: null,
      error: { message: 'JSON object requested, multiple (or no) rows returned', details: '', hint: '', code: 'PGRST116' },
    }
    let refresh: ReturnType<typeof useAuth>['refreshAppUser'] | undefined
    let consoleError: ReturnType<typeof vi.spyOn> | undefined

    function Probe() {
      const { isActive, refreshAppUser } = useAuth()
      refresh = refreshAppUser
      return <span data-testid="active">{isActive.toString()}</span>
    }

    // Compte connecté, sans fiche lisible : « Accès refusé ».
    async function startRefused() {
      mockState.getSessionMock.mockResolvedValue({ data: { session: { user: userA } } })
      mockState.singleMock.mockResolvedValue(notFound)
      render(
        <AuthProvider>
          <Probe />
        </AuthProvider>
      )
      await waitFor(() => expect(mockState.singleMock).toHaveBeenCalled())
      await waitFor(() => expect(screen.getByTestId('active')).toHaveTextContent('false'))
      mockState.upsertMock.mockClear()
      mockState.singleMock.mockClear()
      mockState.fromMock.mockClear()
    }

    beforeEach(() => {
      refresh = undefined
      consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
      consoleError?.mockRestore()
    })

    it('fiche ajoutée entre-temps : rattache le compte, puis relit la fiche, et l’accès s’ouvre', async () => {
      await startRefused()
      mockState.singleMock.mockResolvedValue({ data: profileA, error: null })

      let result: Awaited<ReturnType<NonNullable<typeof refresh>>> | undefined
      await act(async () => {
        result = await refresh?.({ linkIdentity: true })
      })

      expect(mockState.fromMock).toHaveBeenCalledWith('app_user_identities')
      expect(mockState.upsertMock).toHaveBeenCalledTimes(1)
      expect(mockState.upsertMock).toHaveBeenCalledWith(
        { auth_uid: userA.id, email: userA.email, last_login_at: expect.any(String), updated_at: expect.any(String) },
        { onConflict: 'auth_uid' }
      )
      expect(mockState.upsertMock.mock.invocationCallOrder[0]).toBeLessThan(
        mockState.singleMock.mock.invocationCallOrder[0]
      )
      expect(result).toEqual({ status: 'found', appUser: expect.objectContaining({ email: userA.email, is_active: true }) })
      expect(screen.getByTestId('active')).toHaveTextContent('true')
    })

    it('fiche toujours absente : le rattachement échoue, la fiche est relue quand même, l’accès reste fermé', async () => {
      await startRefused()
      mockState.upsertMock.mockResolvedValueOnce({
        error: { code: '23503', message: 'insert or update on table "app_user_identities" violates foreign key constraint' },
      })

      let result: Awaited<ReturnType<NonNullable<typeof refresh>>> | undefined
      await act(async () => {
        result = await refresh?.({ linkIdentity: true })
      })

      expect(mockState.singleMock).toHaveBeenCalledTimes(1)
      expect(result).toEqual({ status: 'not_found' })
      expect(screen.getByTestId('active')).toHaveTextContent('false')
      expect(consoleError).toHaveBeenCalledWith('[AuthContext] identity upsert failed (refresh)', expect.anything())
    })

    it('sans `linkIdentity` (écran 05), la relecture ne touche pas aux identités', async () => {
      await startRefused()
      mockState.singleMock.mockResolvedValue({ data: profileA, error: null })

      await act(async () => {
        await refresh?.()
      })

      expect(mockState.upsertMock).not.toHaveBeenCalled()
      expect(mockState.fromMock).not.toHaveBeenCalledWith('app_user_identities')
      expect(screen.getByTestId('active')).toHaveTextContent('true')
    })
  })

  describe('signOut (journal d’activité BAR-51/52)', () => {
    let signOut: (() => Promise<void>) | undefined
    function SignOutProbe() {
      signOut = useAuth().signOut
      return null
    }

    async function renderProvider() {
      render(
        <AuthProvider>
          <SignOutProbe />
        </AuthProvider>
      )
      await waitFor(() => expect(signOut).toBeDefined())
    }

    it('journalise la déconnexion avant de fermer la session', async () => {
      await renderProvider()
      await act(async () => {
        await signOut?.()
      })

      expect(mockState.rpcMock).toHaveBeenCalledWith('log_sign_out')
      expect(mockState.signOutMock).toHaveBeenCalledTimes(1)
      expect(mockState.rpcMock.mock.invocationCallOrder[0]).toBeLessThan(
        mockState.signOutMock.mock.invocationCallOrder[0]
      )
    })

    it('ne ferme que la session de cet appareil (scope local, BAR-843)', async () => {
      await renderProvider()
      await act(async () => {
        await signOut?.()
      })

      // Sans argument, supabase-js prend `global` : tous les appareils seraient déconnectés.
      expect(mockState.signOutMock).toHaveBeenCalledWith({ scope: 'local' })
    })

    it('déconnecte quand même si la journalisation échoue', async () => {
      mockState.rpcMock.mockRejectedValueOnce(new Error('réseau'))
      await renderProvider()
      await act(async () => {
        await signOut?.()
      })

      expect(mockState.signOutMock).toHaveBeenCalledTimes(1)
    })
  })
  describe('signOutEverywhere (BAR-843, A4)', () => {
    let signOutEverywhere: ((options?: { skipLog?: boolean }) => Promise<void>) | undefined
    function Probe() {
      signOutEverywhere = useAuth().signOutEverywhere
      return null
    }

    async function renderProvider() {
      render(
        <AuthProvider>
          <Probe />
        </AuthProvider>
      )
      await waitFor(() => expect(signOutEverywhere).toBeDefined())
    }

    beforeEach(() => {
      signOutEverywhereRun.mockReset()
      signOutEverywhereRun.mockResolvedValue(undefined)
    })

    it('délègue la séquence au module dédié, avec ses options', async () => {
      await renderProvider()
      await act(async () => {
        await signOutEverywhere?.({ skipLog: true })
      })

      expect(signOutEverywhereRun).toHaveBeenCalledWith({ skipLog: true })
      // La séquence fait elle-même ses appels à Auth (autres sessions, puis cet appareil).
      expect(mockState.signOutMock).not.toHaveBeenCalled()
    })

    it('propage l’échec : l’écran peut proposer « Réessayer », la session reste ouverte', async () => {
      signOutEverywhereRun.mockRejectedValueOnce(new Error('push'))
      await renderProvider()

      await expect(signOutEverywhere?.()).rejects.toThrow('push')
      expect(mockState.signOutMock).not.toHaveBeenCalled()
    })
  })

  describe('mot de passe oublié et liens d’e-mail (BAR-1182)', () => {
    const recoveryUser = { id: 'user-1', email: 'artist@example.com' }
    /** Jeton d'accès non signé : seul son contenu compte pour l'aiguillage. */
    function accessToken(amr: unknown) {
      const encode = (value: unknown) =>
        btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: 'user-1', email: 'artist@example.com', amr })}.signature`
    }
    const sessionWith = (method: string) => ({
      user: recoveryUser,
      access_token: accessToken([{ method, timestamp: 1767052800 }]),
    })
    let auth: ReturnType<typeof useAuth> | undefined
    function Probe() {
      auth = useAuth()
      return <span data-testid="recovery">{String(auth.isPasswordRecovery)}</span>
    }

    async function renderProvider() {
      render(
        <AuthProvider>
          <Probe />
        </AuthProvider>
      )
      await waitFor(() => expect(auth?.isLoading).toBe(false))
    }

    beforeEach(() => {
      window.sessionStorage.clear()
      mockState.singleMock.mockResolvedValue({
        data: { email: 'artist@example.com', is_active: true, role: 'member' },
        error: null,
      })
    })

    afterEach(() => {
      window.sessionStorage.clear()
    })

    it('inscription : le lien de confirmation revient sur /login du domaine en cours', async () => {
      await renderProvider()
      await act(async () => {
        await auth?.signUpWithEmail('nouveau@bandmanager.test', 'Scene-2027!')
      })
      expect(mockState.signUpMock).toHaveBeenCalledWith({
        email: 'nouveau@bandmanager.test',
        password: 'Scene-2027!',
        options: { emailRedirectTo: `${window.location.origin}/login` },
      })
    })

    it('événement PASSWORD_RECOVERY : parcours en cours, noté dans l’onglet', async () => {
      mockState.getSessionMock.mockResolvedValue({ data: { session: { user: recoveryUser } } })
      await renderProvider()
      expect(screen.getByTestId('recovery')).toHaveTextContent('false')

      await act(async () => {
        await mockState.authStateChangeCallback?.('PASSWORD_RECOVERY', { user: recoveryUser })
      })

      expect(screen.getByTestId('recovery')).toHaveTextContent('true')
      expect(window.sessionStorage.getItem('bm:password-recovery')).toBe('1')
    })

    it('lien noté avant le client Supabase (abonnement tardif) : parcours en cours dès le départ', async () => {
      window.sessionStorage.setItem('bm:password-recovery', '1')
      mockState.getSessionMock.mockResolvedValue({ data: { session: { user: recoveryUser } } })
      await renderProvider()
      expect(screen.getByTestId('recovery')).toHaveTextContent('true')
    })

    it('lien refusé (aucune session au départ) : plus de parcours en cours', async () => {
      window.sessionStorage.setItem('bm:password-recovery', '1')
      await renderProvider()
      expect(screen.getByTestId('recovery')).toHaveTextContent('false')
      expect(window.sessionStorage.getItem('bm:password-recovery')).toBeNull()
    })

    it.each(['otp', 'recovery', 'magiclink'])(
      'session ouverte par un lien d’e-mail (méthode %s) : écran du nouveau mot de passe, même sans l’indicateur de l’onglet',
      async (method) => {
        // Lien ouvert, onglet fermé sans enregistrer, appli rouverte : seule la session le dit.
        mockState.getSessionMock.mockResolvedValue({ data: { session: sessionWith(method) } })
        await renderProvider()
        expect(screen.getByTestId('recovery')).toHaveTextContent('true')
        expect(window.sessionStorage.getItem('bm:password-recovery')).toBeNull()
      }
    )

    it.each(['password', 'oauth'])('session ordinaire (méthode %s) : l’appli, même si l’onglet garde l’indicateur', async (method) => {
      window.sessionStorage.setItem('bm:password-recovery', '1')
      mockState.getSessionMock.mockResolvedValue({ data: { session: sessionWith(method) } })
      await renderProvider()
      expect(screen.getByTestId('recovery')).toHaveTextContent('false')
    })

    it('session renouvelée (TOKEN_REFRESHED) : elle reste une session de lien d’e-mail', async () => {
      mockState.getSessionMock.mockResolvedValue({ data: { session: sessionWith('otp') } })
      await renderProvider()
      await act(async () => {
        await mockState.authStateChangeCallback?.('TOKEN_REFRESHED', sessionWith('otp'))
      })
      expect(screen.getByTestId('recovery')).toHaveTextContent('true')
    })

    it('jeton sans claim amr ou illisible : on s’en tient à l’indicateur de l’onglet', async () => {
      window.sessionStorage.setItem('bm:password-recovery', '1')
      mockState.getSessionMock.mockResolvedValue({
        data: { session: { user: recoveryUser, access_token: accessToken(undefined) } },
      })
      await renderProvider()
      expect(screen.getByTestId('recovery')).toHaveTextContent('true')

      await act(async () => {
        await mockState.authStateChangeCallback?.('TOKEN_REFRESHED', { user: recoveryUser, access_token: 'pas-un-jwt' })
      })
      expect(screen.getByTestId('recovery')).toHaveTextContent('true')
    })

    it('déconnexion d’une session de lien d’e-mail : fin du parcours', async () => {
      mockState.getSessionMock.mockResolvedValue({ data: { session: sessionWith('otp') } })
      await renderProvider()
      expect(screen.getByTestId('recovery')).toHaveTextContent('true')

      await act(async () => {
        await auth?.signOut()
      })
      expect(mockState.signOutMock).toHaveBeenCalledWith({ scope: 'local' })
      await act(async () => {
        await mockState.authStateChangeCallback?.('SIGNED_OUT', null)
      })
      expect(screen.getByTestId('recovery')).toHaveTextContent('false')
    })

    it('session fermée (SIGNED_OUT) ou déconnexion : fin du parcours', async () => {
      window.sessionStorage.setItem('bm:password-recovery', '1')
      mockState.getSessionMock.mockResolvedValue({ data: { session: { user: recoveryUser } } })
      await renderProvider()

      await act(async () => {
        await mockState.authStateChangeCallback?.('SIGNED_OUT', null)
      })
      expect(screen.getByTestId('recovery')).toHaveTextContent('false')

      window.sessionStorage.setItem('bm:password-recovery', '1')
      await act(async () => {
        await mockState.authStateChangeCallback?.('PASSWORD_RECOVERY', { user: recoveryUser })
      })
      expect(screen.getByTestId('recovery')).toHaveTextContent('true')
      await act(async () => {
        await auth?.signOut()
      })
      expect(screen.getByTestId('recovery')).toHaveTextContent('false')
      expect(window.sessionStorage.getItem('bm:password-recovery')).toBeNull()
    })
  })
})

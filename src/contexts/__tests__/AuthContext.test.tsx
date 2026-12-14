import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { AuthProvider, useAuth } from '../AuthContext'

const mockState = vi.hoisted(() => {
  const getSessionMock = vi.fn().mockResolvedValue({ data: { session: null } })
  const signInWithOAuthMock = vi.fn()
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
      signOut: mockState.signOutMock,
    },
    from: mockState.fromMock,
    rpc: mockState.rpcMock,
  },
}))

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

    it('déconnecte quand même si la journalisation échoue', async () => {
      mockState.rpcMock.mockRejectedValueOnce(new Error('réseau'))
      await renderProvider()
      await act(async () => {
        await signOut?.()
      })

      expect(mockState.signOutMock).toHaveBeenCalledTimes(1)
    })
  })
})

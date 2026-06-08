import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { AuthProvider, useAuth } from '../AuthContext'

const mockState = vi.hoisted(() => {
  const getSessionMock = vi.fn().mockResolvedValue({ data: { session: null } })
  const signInWithOAuthMock = vi.fn()
  const signOutMock = vi.fn()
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
})

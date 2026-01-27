import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { User, Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from '@/lib/supabase'

interface AppUser {
  email: string
  name: string | null
  role: 'admin' | 'member'
  is_active: boolean
}

type FetchAppUserParams = {
  authUid: string
  email: string
}

interface AuthContextType {
  user: User | null
  session: Session | null
  appUser: AppUser | null
  loading: boolean
  error: string | null
  signInWithGoogle: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [appUser, setAppUser] = useState<AppUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const isMountedRef = useRef(true)
  const inFlightFetchRef = useRef<Promise<void> | null>(null)
  const lastFetchKeyRef = useRef<string | null>(null)
  const appUserRef = useRef<AppUser | null>(null)
  const lastSuccessfulFetchKeyRef = useRef<string | null>(null)
  const lastSuccessfulFetchAtRef = useRef<number>(0)
  const lastAuthEventKeyRef = useRef<string | null>(null)
  const lastAuthEventAtRef = useRef<number>(0)
  const retryTimerRef = useRef<number | null>(null)
  const retryCountRef = useRef<number>(0)
  const authEpochRef = useRef<number>(0)

  useEffect(() => {
    appUserRef.current = appUser
  }, [appUser])

  const getCachedAppUser = (email: string): AppUser | null => {
    try {
      const raw = window.localStorage.getItem(`bandmanager:appUser:${email}`)
      if (!raw) return null
      const parsed = JSON.parse(raw) as { appUser: AppUser; cachedAt: number }
      if (!parsed?.appUser?.email) return null
      // Keep cache reasonably fresh (24h).
      if (typeof parsed.cachedAt === 'number' && Date.now() - parsed.cachedAt > 24 * 60 * 60 * 1000) return null
      return parsed.appUser
    } catch {
      return null
    }
  }

  const setCachedAppUser = (email: string, value: AppUser) => {
    try {
      window.localStorage.setItem(
        `bandmanager:appUser:${email}`,
        JSON.stringify({ appUser: value, cachedAt: Date.now() })
      )
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    isMountedRef.current = true
    let initialized = false

    const safeSetLoading = (value: boolean) => {
      if (isMountedRef.current) setLoading(value)
    }

    const safeSetError = (value: string | null) => {
      if (isMountedRef.current) setError(value)
    }

    // Get initial session
    const initSession = async () => {
      try {
        if (!isSupabaseConfigured) {
          setSession(null)
          setUser(null)
          setAppUser(null)
          safeSetLoading(false)
          initialized = true
          return
        }

        const { data: { session } } = await supabase.auth.getSession()
        if (!isMountedRef.current) return

        setSession(session)
        setUser(session?.user ?? null)
        // Mark initialization as done *before* any network calls, so we don't
        // duplicate work if INITIAL_SESSION fires while we're still fetching.
        initialized = true

        if (session?.user) {
          if (!session.user.email) {
            safeSetError('Email manquant dans la session. Impossible de terminer la connexion.')
            safeSetLoading(false)
            return
          }
          safeSetError(null)
          const cached = getCachedAppUser(session.user.email)
          if (cached) {
            setAppUser(cached)
            safeSetLoading(false)
            // Refresh in background.
            ensureAppUserLoaded({ authUid: session.user.id, email: session.user.email }).catch(() => {})
          } else {
            // Fire-and-forget here; the auth subscription will also run and we de-dup inside.
            // Keeping init fast helps avoid racing GoTrue initialization.
            ensureAppUserLoaded({ authUid: session.user.id, email: session.user.email }).finally(() => {
              safeSetLoading(false)
            })
          }
        } else {
          safeSetError(null)
          safeSetLoading(false)
        }
      } catch (error) {
        safeSetError('Erreur lors de la récupération de session.')
        safeSetLoading(false)
      }
    }

    initSession()

    if (!isSupabaseConfigured) {
      // No auth subscription when the client isn't configured.
      return () => {
        isMountedRef.current = false
      }
    }

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!isMountedRef.current) return

      // De-dup noisy auth events that can happen during recover/refresh.
      const eventKey = `${event}:${session?.user?.id ?? 'no-user'}:${session?.access_token ? session.access_token.slice(-12) : 'no-token'}`
      const now = Date.now()
      if (lastAuthEventKeyRef.current === eventKey && now - lastAuthEventAtRef.current < 1500) {
        return
      }
      lastAuthEventKeyRef.current = eventKey
      lastAuthEventAtRef.current = now

      // Skip if this is the initial session and we already handled it
      if (event === 'INITIAL_SESSION' && initialized) {
        return
      }

      setSession(session)
      setUser(session?.user ?? null)
      if (session?.user) {
        if (!session.user.email) {
          safeSetError('Email manquant dans la session. Impossible de terminer la connexion.')
          safeSetLoading(false)
          return
        }
        const cached = session.user.email ? getCachedAppUser(session.user.email) : null
        if (cached) setAppUser(cached)
        safeSetLoading(!cached)
        safeSetError(null)
        await ensureAppUserLoaded({ authUid: session.user.id, email: session.user.email })
        safeSetLoading(false)
      } else {
        // Cancel any pending retries / in-flight app user loads.
        if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
        retryCountRef.current = 0
        inFlightFetchRef.current = null
        lastFetchKeyRef.current = null
        setAppUser(null)
        safeSetError(null)
        safeSetLoading(false)
      }
    })

    return () => {
      isMountedRef.current = false
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
      subscription.unsubscribe()
    }
  }, [])

  const ensureAppUserLoaded = async ({ authUid, email }: FetchAppUserParams) => {
    const epochAtStart = authEpochRef.current
    const isStale = () => epochAtStart !== authEpochRef.current

    if (isStale()) return

    const fetchKey = `${authUid}:${email}`

    // If we already have a loaded app user for this same session, don't refetch
    // on repeated SIGNED_IN/refresh events.
    if (appUserRef.current?.email === email && lastSuccessfulFetchKeyRef.current === fetchKey) {
      const now = Date.now()
      if (now - lastSuccessfulFetchAtRef.current < 60_000) {
        return
      }
    }

    // De-dup concurrent fetches for the same user.
    if (inFlightFetchRef.current && lastFetchKeyRef.current === fetchKey) {
      await inFlightFetchRef.current
      return
    }

    lastFetchKeyRef.current = fetchKey

    const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

    const scheduleRetry = (_reason: unknown) => {
      if (isStale()) return
      if (retryTimerRef.current !== null) return
      retryCountRef.current = Math.min(retryCountRef.current + 1, 5)
      const delay = Math.min(1000 * 2 ** (retryCountRef.current - 1), 15000)
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null
        ensureAppUserLoaded({ authUid, email }).catch(() => {})
      }, delay)
    }

    const HARD_TIMEOUT_MS = 25_000

    const task = (async () => {

      try {
        // Small delay to avoid racing GoTrue recover/refresh, which can abort in-flight requests.
        await sleep(250)

        if (isStale()) return

        const fetchAppUser = async () => {
          return await supabase.from('app_users').select('*').eq('email', email).maybeSingle()
        }

        // Fast path: try to read app user first.
        // The DB trigger `auth.users` → `handle_new_auth_user()` should create/update
        // the identity mapping; so the client should not upsert into app_user_identities.
        let appUserResult = await fetchAppUser()
        let { data, error } = appUserResult

        // If we didn't get the row yet (often first login), the trigger might still be running.
        // Poll a couple times before giving up.
        if (!error && !data) {
          for (const delay of [250, 500, 1000]) {
            if (isStale()) return
            await sleep(delay)
            appUserResult = await fetchAppUser()
            data = appUserResult.data
            error = appUserResult.error
            if (error || data) break
          }
        }

        if (isStale()) return

        if (error) {
          // Supabase may abort requests during auth recovery/refresh; retry with backoff.
          const message = (error as any)?.message ?? ''
          const details = (error as any)?.details ?? ''
          const code = (error as any)?.code ?? ''
          const isAbort = message.includes('AbortError') || details.includes('AbortError')
          const isNetworkish =
            isAbort ||
            message.includes('Failed to fetch') ||
            message.includes('NetworkError') ||
            details.includes('Failed to fetch') ||
            details.includes('NetworkError') ||
            code === 'FETCH_ERROR'

          if (isNetworkish) {
            scheduleRetry({ message, details, code })
          }

          // Don't wipe a previously-loaded appUser on transient errors.
          if (isMountedRef.current && !appUserRef.current) setAppUser(null)
          if (isMountedRef.current) {
            setError(
              "Connexion OK, mais impossible de charger votre profil (base de données / droits). Réessayez dans quelques secondes."
            )
          }
          return
        }

        // `maybeSingle()` retourne `null` si aucun user n'existe encore.
        if (isMountedRef.current) {
          setAppUser(data ?? null)
          if (data) {
            lastSuccessfulFetchKeyRef.current = fetchKey
            lastSuccessfulFetchAtRef.current = Date.now()
            retryCountRef.current = 0
            setCachedAppUser(email, data)
            setError(null)
          }
        }
      } catch (error) {
        if (isStale()) return
        console.error('[Auth] Exception in fetchAppUser:', error)
        if (isMountedRef.current) {
          // Don't wipe a previously-loaded appUser on transient network timeouts.
          if (!appUserRef.current) {
            setAppUser(null)
            setError(
              "Impossible de contacter Supabase (base de données). Si le projet est en veille, attendez 10-30s puis réessayez."
            )
          }
        }

        const message = (error as any)?.message ?? ''
        const name = (error as any)?.name ?? ''
        const isAbort = message.includes('AbortError') || name === 'AbortError'
        const isNetworkish =
          isAbort || message.includes('Failed to fetch') || message.includes('NetworkError') || name === 'TypeError'

        if (isNetworkish) {
          scheduleRetry({ message, name })
        }
      }
    })()

    inFlightFetchRef.current = task
    // Always settle within a bounded time to avoid infinite spinners.
    let hardTimedOut = false
    const hardTimeoutHandle = window.setTimeout(() => {
      hardTimedOut = true
      if (inFlightFetchRef.current === task) inFlightFetchRef.current = null
      scheduleRetry({ type: 'hard-timeout', fetchKey })
    }, HARD_TIMEOUT_MS)

    try {
      const winner = await Promise.race([
        task.then(() => 'task' as const),
        new Promise<'timeout'>((resolve) => window.setTimeout(() => resolve('timeout'), HARD_TIMEOUT_MS)),
      ])

      if (winner === 'timeout' || hardTimedOut) {
        // Prevent unhandled rejections from the detached task.
        task.catch(() => {})
        if (isMountedRef.current && !appUserRef.current) {
          setError('Connexion en cours… (réseau lent). Réessayez dans quelques secondes.')
        }
      }
    } finally {
      window.clearTimeout(hardTimeoutHandle)
      if (inFlightFetchRef.current === task) inFlightFetchRef.current = null
    }
  }

  const signInWithGoogle = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        scopes: 'email profile https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly',
        redirectTo: `${window.location.origin}/`,
      },
    })
    if (error) {
      console.error('Error signing in:', error)
      throw error
    }
  }

  const signOut = async () => {
    // Invalidate any in-flight profile loads/retries immediately.
    authEpochRef.current += 1
    if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
    retryTimerRef.current = null
    retryCountRef.current = 0
    inFlightFetchRef.current = null
    lastFetchKeyRef.current = null

    const emailToClear = user?.email ?? session?.user?.email ?? appUserRef.current?.email ?? null

    try {
      if (isSupabaseConfigured) {
        // Prefer local sign-out to avoid network dependency (fast UX).
        try {
          await supabase.auth.signOut({ scope: 'local' } as any)
        } catch (error) {
          console.error('Error signing out (local):', error)
        }

        // Best-effort token revocation; don't block UI.
        supabase.auth.signOut().catch(() => {})
      }
    } catch (error) {
      // Don't block logout UX on transient network/auth errors.
      console.error('Error signing out:', error)
    } finally {
      if (emailToClear) {
        try {
          window.localStorage.removeItem(`bandmanager:appUser:${emailToClear}`)
        } catch {
          // ignore
        }
      }
      setUser(null)
      setSession(null)
      setAppUser(null)
      setLoading(false)
      setError(null)
    }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        appUser,
        loading,
        error,
        signInWithGoogle,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

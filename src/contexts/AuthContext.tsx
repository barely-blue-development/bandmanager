import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from 'react'
import { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import type { AppUser } from '@/lib/app-users'
import { getE2EAppUser, getE2EUser, isE2EMode } from '@/lib/e2e'
import { logSignOut } from '@/lib/activity-log-sign-out'

function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException ? error.name === 'AbortError' : (error as { name?: string } | null)?.name === 'AbortError'
  )
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

interface AuthState {
  session: Session | null
  user: User | null
  appUser: AppUser | null
  isLoading: boolean
  isAuthenticated: boolean
  isActive: boolean
  isAdmin: boolean
}

interface AuthContextType extends AuthState {
  signInWithGoogle: () => Promise<void>
  signInWithEmail: (email: string, password: string) => Promise<void>
  signUpWithEmail: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  refreshAppUser: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [appUser, setAppUser] = useState<AppUser | null>(null)
  const [isAuthLoading, setIsAuthLoading] = useState(true)
  const [isAppUserResolved, setIsAppUserResolved] = useState(false)
  // Compte (auth uid) dont le profil applicatif est déjà résolu. auth-js ré-émet
  // SIGNED_IN à chaque retour au premier plan (onglet OAuth du sélecteur Drive,
  // changement d'appli) : pour ce même compte, on rafraîchit en arrière-plan sans
  // repasser en chargement, sinon ProtectedRoute démonte la page et perd son état (BAR-254).
  const resolvedUserIdRef = useRef<string | null>(null)

  const safeSetIsLoading = useCallback((value: boolean) => {
    setIsAuthLoading(value)
  }, [])

  const fetchAppUser = useCallback(async (email: string): Promise<AppUser | null> => {
    try {
      const { data, error } = await supabase
        .from('app_users')
        .select('*')
        .eq('email', email)
        .single()

      if (error) {
        console.error('Error fetching app user:', error)
        return null
      }

      return data as AppUser
    } catch (error) {
      console.error('Error fetching app user:', error)
      return null
    }
  }, [])

  const refreshAppUser = useCallback(async () => {
    if (user?.email) {
      const userData = await fetchAppUser(user.email)
      setAppUser(userData)
    }
  }, [user?.email, fetchAppUser])

  useEffect(() => {
    let cancelled = false

    const syncSessionDependencies = async (
      reason: string,
      session: Session | null,
      options?: { upsertIdentity?: boolean },
    ) => {
      const currentUser = session?.user ?? null
      const email = currentUser?.email ?? null
      if (!currentUser || !email) {
        if (!cancelled) setAppUser(null)
        if (!cancelled) setIsAppUserResolved(true)
        return
      }

      const startedAt = Date.now()
      console.debug(`[AuthContext] syncSessionDependencies start (${reason})`, {
        event: reason,
        email,
        upsertIdentity: options?.upsertIdentity ?? false,
      })

      try {
        if (options?.upsertIdentity) {
          const { error: identityError } = await supabase.from('app_user_identities').upsert(
            {
              auth_uid: currentUser.id,
              email,
              last_login_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'auth_uid' }
          )

          if (identityError) {
            console.error(`[AuthContext] identity upsert failed (${reason})`, identityError)
          }
        }

        const userData = await fetchAppUser(email)
        if (!cancelled) {
          setAppUser(userData)
          setIsAppUserResolved(true)
          resolvedUserIdRef.current = currentUser.id
        }

        console.debug(`[AuthContext] syncSessionDependencies complete (${reason}) in ${Date.now() - startedAt}ms`)
      } catch (error) {
        console.error(`[AuthContext] syncSessionDependencies failed (${reason})`, error)
        if (!cancelled) {
          resolvedUserIdRef.current = null
          setAppUser(null)
          setIsAppUserResolved(true)
        }
      }
    }

    if (typeof window !== 'undefined' && isE2EMode()) {
      const e2eUser = getE2EUser()
      setSession({ user: e2eUser } as unknown as Session)
      setUser(e2eUser)
      setAppUser(getE2EAppUser())
      setIsAppUserResolved(true)
      safeSetIsLoading(false)
      return
    }

    // Get initial session
    ; (async () => {
      try {
        const getSessionWithRetry = async (attempt: number): Promise<Session | null> => {
          try {
            const {
              data: { session },
              error,
            } = await supabase.auth.getSession()

            if (error) {
              console.error('Error getting initial session:', error)
            }

            return session
          } catch (error) {
            if (isAbortError(error) && attempt < 2) {
              await sleep(100 * (attempt + 1))
              return getSessionWithRetry(attempt + 1)
            }
            throw error
          }
        }

        const session = await getSessionWithRetry(0)

        if (cancelled) return

        setSession(session)
        setUser(session?.user ?? null)

        if (session?.user?.email) {
          setIsAppUserResolved(false)
          await syncSessionDependencies('initial-session', session, { upsertIdentity: true })
        } else {
          setIsAppUserResolved(true)
        }
      } catch (error) {
        if (isAbortError(error)) {
          console.warn('Auth initialization aborted; continuing without resetting state.')
        } else {
          console.error('Auth initialization failed:', error)
        }
        if (!cancelled) {
          // Only reset state on non-abort failures; AbortError can happen transiently
          // when multiple auth clients compete for a navigator lock.
          if (!isAbortError(error)) {
            setSession(null)
            setUser(null)
            setAppUser(null)
            setIsAppUserResolved(true)
          }
        }
      } finally {
        if (!cancelled) safeSetIsLoading(false)
      }
    })()

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      try {
        if (cancelled) return

        console.debug(`[AuthContext] onAuthStateChange ${event}`, {
          hasSession: !!session,
          email: session?.user?.email ?? null,
        })

        setSession(session)
        setUser(session?.user ?? null)

        if (!session?.user?.email) {
          resolvedUserIdRef.current = null
          setAppUser(null)
          setIsAppUserResolved(true)
          return
        }

        const shouldRefreshAppUser = event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'USER_UPDATED'
        if (!shouldRefreshAppUser) {
          setIsAppUserResolved(true)
          return
        }

        if (resolvedUserIdRef.current !== session.user.id) {
          setIsAppUserResolved(false)
        }

        queueMicrotask(() => {
          void syncSessionDependencies(`auth-change:${event}`, session, {
            upsertIdentity: event === 'SIGNED_IN',
          })
        })
      } catch (error) {
        console.error('Auth state change handler failed:', error)
        if (!cancelled) {
          setAppUser(null)
        }
      } finally {
        if (!cancelled) safeSetIsLoading(false)
      }
    })

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [fetchAppUser, safeSetIsLoading])

  const signInWithGoogle = async () => {
    if (typeof window !== 'undefined' && isE2EMode()) {
      // In E2E mode, we don't run real OAuth.
      return
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/`,
        scopes: 'email profile',
      },
    })
    if (error) throw error
  }

  const signInWithEmail = async (email: string, password: string) => {
    if (typeof window !== 'undefined' && isE2EMode()) return
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    })
    if (error) throw error
  }

  const signUpWithEmail = async (email: string, password: string) => {
    if (typeof window !== 'undefined' && isE2EMode()) return
    const { error } = await supabase.auth.signUp({
      email,
      password,
    })
    if (error) throw error
  }

  const signOut = async () => {
    if (typeof window !== 'undefined' && isE2EMode()) {
      // Clear the e2e mode flag by wiping sessionStorage.
      window.sessionStorage.clear()
      setSession(null)
      setUser(null)
      setAppUser(null)
      return
    }
    // Journal d'activité (BAR-51) : best-effort, ne bloque jamais la déconnexion.
    await logSignOut()
    const { error } = await supabase.auth.signOut()
    if (error) throw error
    resolvedUserIdRef.current = null
    setAppUser(null)
  }

  const isAuthenticated = (typeof window !== 'undefined' && isE2EMode()) || (!!session && !!user)
  const isLoading = isAuthLoading || (!!user?.email && !isAppUserResolved)
  const isActive = !!appUser?.is_active
  const isAdmin = appUser?.role === 'admin'

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        appUser,
        isLoading,
        isAuthenticated,
        isActive,
        isAdmin,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        signOut,
        refreshAppUser,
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

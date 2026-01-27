import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react'
import { Session, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { AppUser } from '../types/supabase'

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
  signOut: () => Promise<void>
  refreshAppUser: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [appUser, setAppUser] = useState<AppUser | null>(null)
  const [isLoading, setIsLoading] = useState(true)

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
    // Get initial session
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      setSession(session)
      setUser(session?.user ?? null)
      
      if (session?.user?.email) {
        const userData = await fetchAppUser(session.user.email)
        setAppUser(userData)
        
        // Update or create identity
        await supabase.from('app_user_identities').upsert({
          auth_uid: session.user.id,
          email: session.user.email,
          last_login_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }, { onConflict: 'auth_uid' })
      }
      
      setIsLoading(false)
    })

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      setSession(session)
      setUser(session?.user ?? null)
      
      if (session?.user?.email) {
        const userData = await fetchAppUser(session.user.email)
        setAppUser(userData)
        
        if (event === 'SIGNED_IN') {
          await supabase.from('app_user_identities').upsert({
            auth_uid: session.user.id,
            email: session.user.email,
            last_login_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }, { onConflict: 'auth_uid' })
        }
      } else {
        setAppUser(null)
      }
      
      setIsLoading(false)
    })

    return () => subscription.unsubscribe()
  }, [fetchAppUser])

  const signInWithGoogle = async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/`,
        scopes: 'email profile',
      },
    })
    if (error) throw error
  }

  const signOut = async () => {
    const { error } = await supabase.auth.signOut()
    if (error) throw error
    setAppUser(null)
  }

  const isAuthenticated = !!session && !!user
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

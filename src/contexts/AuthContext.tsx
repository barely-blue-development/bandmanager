import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback, type ReactNode } from 'react'
import { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { fetchAppUserByEmail, upsertOwnIdentity, type AppUserLookup, type AppUserProfile } from '@/lib/app-users'
import type { Band } from '@/lib/bands'
import { getE2EAppUser, getE2EProfileLoadError, getE2EUser, isE2EMode } from '@/lib/e2e'
import { logSignOut } from '@/lib/activity-log-sign-out'
import { purgeAccountDeviceData } from '@/lib/account-device-data'
import { isOfflineError } from '@/lib/network-errors'
import {
  authRedirectUrl,
  clearPasswordRecovery,
  EMAIL_CONFIRMATION_PATH,
  hasPendingPasswordRecovery,
  isEmailLinkSession,
  markPasswordRecovery,
} from '@/lib/auth-links'

function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException ? error.name === 'AbortError' : (error as { name?: string } | null)?.name === 'AbortError'
  )
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/** Délai avant de relire le profil après une erreur réseau, si l'événement `online` n'arrive pas avant. */
const PROFILE_RETRY_DELAY_MS = 30_000

/**
 * Cause du dernier échec de lecture du profil, quand aucun profil n'est connu pour ce compte
 * (écran 05) : `offline` pour un hors ligne avéré (`isOfflineError`), `server` pour tout autre
 * échec (5xx, délai dépassé, cas inconnu). Zoé, BAR-999.
 */
type ProfileLoadFailure = 'offline' | 'server'

function profileLoadFailureOf(error: unknown): ProfileLoadFailure {
  return isOfflineError(error) ? 'offline' : 'server'
}

interface AuthState {
  session: Session | null
  user: User | null
  appUser: AppUserProfile | null
  /**
   * Groupe du compte connecté (`app_users.band_id` → `bands`, lu avec le profil, BAR-1173), ou
   * `null` s'il n'est pas lisible. Sert à l'affichage et à la redirection vers l'adresse du
   * groupe ; l'accès aux données ne dépend que de la RLS, jamais de cette valeur.
   */
  band: Band | null
  isLoading: boolean
  isAuthenticated: boolean
  isActive: boolean
  isAdmin: boolean
  /**
   * La lecture du profil a échoué (réseau, serveur) et aucun profil n'est connu pour ce compte :
   * on ne sait pas s'il est actif. Ce n'est pas un refus : ProtectedRoute affiche l'écran 05,
   * jamais l'appli ni « Accès refusé » (BAR-843, recette BAR-905). Repasse à `false` dès qu'une
   * lecture aboutit (relecture automatique ou `refreshAppUser`).
   */
  profileLoadFailed: boolean
  /**
   * Le dernier échec de lecture du profil est un hors ligne avéré (`isOfflineError`) : l'écran 05
   * dit alors « Vérifiez votre connexion », et sinon que le service ne répond pas (Zoé, BAR-999).
   * Suit le dernier échec (relecture automatique ou `refreshAppUser`). Faux hors écran 05.
   */
  profileLoadOffline: boolean
  /**
   * La session a été ouverte par un lien d'e-mail, « mot de passe oublié » en tête (BAR-1182) :
   * elle ne sert qu'à choisir un nouveau mot de passe. ProtectedRoute et la page de connexion
   * mènent donc à cet écran, dans tous les onglets et même si Supabase a renvoyé le lien vers la
   * Site URL. Lu dans le jeton d'accès (`isEmailLinkSession`) ; à défaut (harnais E2E), dans
   * l'indicateur de l'onglet, posé à l'ouverture du lien ou sur l'événement PASSWORD_RECOVERY.
   * Finit avec la session : l'écran la ferme une fois le mot de passe enregistré.
   */
  isPasswordRecovery: boolean
}

interface AuthContextType extends AuthState {
  signInWithGoogle: () => Promise<void>
  signInWithEmail: (email: string, password: string) => Promise<void>
  signUpWithEmail: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  /**
   * « Se déconnecter de tous les appareils » (BAR-843, A4) : autres sessions, notifications
   * push de tous les appareils, puis cet appareil. Lève `SignOutEverywhereError` (étape en
   * échec) : on reste alors connecté sur cet appareil.
   */
  signOutEverywhere: (options?: { skipLog?: boolean }) => Promise<void>
  /**
   * Relit la fiche du compte connecté (« Réessayer » de l'écran 05 et d'« Accès refusé »). Renvoie
   * le résultat de la lecture, ou `null` sans session, ou si une lecture plus récente l'a remplacée.
   */
  refreshAppUser: (options?: RefreshAppUserOptions) => Promise<AppUserLookup | null>
}

interface RefreshAppUserOptions {
  /**
   * Recrée d'abord l'identité du compte (`upsertOwnIdentity`), comme à la connexion : un compte
   * connecté avant d'être ajouté n'en a pas, et la RLS ne lui montre alors pas sa fiche (BAR-1191).
   */
  linkIdentity?: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [appUser, setAppUser] = useState<AppUserProfile | null>(null)
  // `null` tant que le profil est lu (ou qu'il n'y a pas de session) ; sinon la cause du dernier échec.
  const [profileLoadFailure, setProfileLoadFailure] = useState<ProfileLoadFailure | null>(null)
  const [isAuthLoading, setIsAuthLoading] = useState(true)
  const [isAppUserResolved, setIsAppUserResolved] = useState(false)
  // Indicateur « mot de passe oublié » de l'onglet (voir `isPasswordRecovery`).
  const [recoveryFlag, setRecoveryFlag] = useState(hasPendingPasswordRecovery)
  // Compte (auth uid) dont le profil applicatif est déjà résolu. auth-js ré-émet
  // SIGNED_IN à chaque retour au premier plan (onglet OAuth du sélecteur Drive,
  // changement d'appli) : pour ce même compte, on rafraîchit en arrière-plan sans
  // repasser en chargement, sinon ProtectedRoute démonte la page et perd son état (BAR-254).
  const resolvedUserIdRef = useRef<string | null>(null)
  // Jeton de la dernière lecture du profil (BAR-267, note sécurité PR #99) : toute réponse
  // portant un jeton plus ancien est ignorée. Empêche une relecture lente du compte A
  // d'écraser le profil du compte B connecté entre-temps (ou de « reconnecter » après SIGNED_OUT).
  const syncTokenRef = useRef(0)

  const safeSetIsLoading = useCallback((value: boolean) => {
    setIsAuthLoading(value)
  }, [])

  const fetchAppUser = useCallback(async (email: string): Promise<AppUserLookup> => {
    const result = await fetchAppUserByEmail(email)
    if (result.status === 'error') console.error('Error fetching app user:', result.error)
    return result
  }, [])

  const endPasswordRecovery = useCallback(() => {
    clearPasswordRecovery()
    setRecoveryFlag(false)
  }, [])

  const refreshAppUser = useCallback(
    async (options?: RefreshAppUserOptions): Promise<AppUserLookup | null> => {
      if (!user?.email) return null
      const userId = user.id
      const email = user.email
      const token = syncTokenRef.current
      // « Réessayer » d'« Accès refusé » (BAR-1191) : l'identité d'abord, comme à la connexion. Sans
      // elle (compte connecté avant l'ajout de sa fiche), la RLS ne montre pas la fiche au compte.
      if (options?.linkIdentity) {
        const { error: identityError } = await upsertOwnIdentity(userId, email)
        if (identityError) console.error('[AuthContext] identity upsert failed (refresh)', identityError)
        if (token !== syncTokenRef.current) return null
      }
      const result = await fetchAppUser(email)
      // Réponse périmée (compte changé, déconnexion) : ignorée.
      if (token !== syncTokenRef.current) return null
      if (result.status === 'error') {
        // Erreur réseau / serveur : on garde l'état connu (le profil, ou l'écran 05). L'écran 05
        // prend la cause de ce nouvel échec : hors ligne, puis réseau revenu mais serveur en panne,
        // il passe au texte serveur (Zoé, BAR-999).
        const failure = profileLoadFailureOf(result.error)
        setProfileLoadFailure((current) => (current ? failure : current))
        return result
      }
      // Profil résolu pour ce compte : un SIGNED_IN ré-émis ne repasse plus en chargement (BAR-254).
      resolvedUserIdRef.current = userId
      setAppUser(result.status === 'found' ? result.appUser : null)
      setProfileLoadFailure(null)
      return result
    },
    [user?.id, user?.email, fetchAppUser]
  )

  useEffect(() => {
    let cancelled = false
    let cancelProfileRetry: (() => void) | null = null

    const clearProfileRetry = () => {
      cancelProfileRetry?.()
      cancelProfileRetry = null
    }

    // Relit le profil au retour du réseau (ou après un délai), sans bloquer l'interface.
    const scheduleProfileRetry = (session: Session) => {
      clearProfileRetry()
      if (typeof window === 'undefined') return
      const retry = () => {
        clearProfileRetry()
        void syncSessionDependencies('profile-retry', session)
      }
      const timer = window.setTimeout(retry, PROFILE_RETRY_DELAY_MS)
      window.addEventListener('online', retry)
      cancelProfileRetry = () => {
        window.clearTimeout(timer)
        window.removeEventListener('online', retry)
      }
    }

    // Invalide toute lecture du profil en vol (déconnexion, changement de compte, démontage).
    const invalidateProfileSync = () => {
      syncTokenRef.current += 1
      clearProfileRetry()
    }

    const syncSessionDependencies = async (
      reason: string,
      session: Session | null,
      options?: { upsertIdentity?: boolean },
    ) => {
      const currentUser = session?.user ?? null
      const email = currentUser?.email ?? null
      if (!session || !currentUser || !email) {
        invalidateProfileSync()
        if (!cancelled) setAppUser(null)
        if (!cancelled) setProfileLoadFailure(null)
        if (!cancelled) setIsAppUserResolved(true)
        return
      }

      const token = ++syncTokenRef.current
      clearProfileRetry()
      const isStale = () => cancelled || token !== syncTokenRef.current

      // Applique le résultat de la lecture. Seule une erreur réseau / serveur sur le compte
      // dont le profil est déjà connu conserve ce profil ; « introuvable » et « inactif »
      // restent des refus. Le profil d'un autre compte n'est jamais conservé.
      const applyLookup = (result: AppUserLookup) => {
        if (result.status === 'error') {
          if (resolvedUserIdRef.current !== currentUser.id) {
            // Aucun profil connu pour ce compte : ni accès ni refus, l'écran 05 (BAR-843), qui dit
            // la cause de ce dernier échec (Zoé, BAR-999).
            resolvedUserIdRef.current = null
            setAppUser(null)
            setProfileLoadFailure(profileLoadFailureOf(result.error))
          }
          setIsAppUserResolved(true)
          scheduleProfileRetry(session)
          return
        }
        setAppUser(result.status === 'found' ? result.appUser : null)
        setProfileLoadFailure(null)
        setIsAppUserResolved(true)
        resolvedUserIdRef.current = currentUser.id
      }

      const startedAt = Date.now()
      console.debug(`[AuthContext] syncSessionDependencies start (${reason})`, {
        event: reason,
        email,
        upsertIdentity: options?.upsertIdentity ?? false,
      })

      try {
        if (options?.upsertIdentity) {
          const { error: identityError } = await upsertOwnIdentity(currentUser.id, email)
          if (identityError) {
            console.error(`[AuthContext] identity upsert failed (${reason})`, identityError)
          }
        }

        const result = await fetchAppUser(email)
        if (isStale()) {
          console.debug(`[AuthContext] syncSessionDependencies stale response ignored (${reason})`)
          return
        }
        applyLookup(result)

        console.debug(`[AuthContext] syncSessionDependencies complete (${reason}) in ${Date.now() - startedAt}ms`)
      } catch (error) {
        console.error(`[AuthContext] syncSessionDependencies failed (${reason})`, error)
        if (!isStale()) applyLookup({ status: 'error', error })
      }
    }

    if (typeof window !== 'undefined' && isE2EMode()) {
      const e2eUser = getE2EUser()
      setSession({ user: e2eUser } as unknown as Session)
      setUser(e2eUser)
      // Harnais : lecture du profil en échec tant que la clé est posée (écran 05, BAR-843).
      const profileError = getE2EProfileLoadError()
      setAppUser(profileError ? null : getE2EAppUser())
      setProfileLoadFailure(profileError ? profileLoadFailureOf(profileError) : null)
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
          // Aucune session (lien « mot de passe oublié » refusé, session expirée) : plus de parcours en cours.
          endPasswordRecovery()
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
            setProfileLoadFailure(null)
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

        // G20 (BAR-1170, BAR-1173) : à la déconnexion (ici, partout, ou session révoquée), les
        // brouillons et données de ce compte quittent le navigateur avant tout autre compte.
        if (event === 'SIGNED_OUT') purgeAccountDeviceData()

        if (!session?.user?.email) {
          invalidateProfileSync()
          resolvedUserIdRef.current = null
          setAppUser(null)
          setProfileLoadFailure(null)
          setIsAppUserResolved(true)
          endPasswordRecovery()
          return
        }

        // Lien « mot de passe oublié » (BAR-1182) : l'écran du nouveau mot de passe d'abord.
        if (event === 'PASSWORD_RECOVERY') {
          markPasswordRecovery()
          setRecoveryFlag(true)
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
      invalidateProfileSync()
      subscription.unsubscribe()
    }
  }, [fetchAppUser, safeSetIsLoading, endPasswordRecovery])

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
      // Le lien de confirmation revient sur le domaine où l'on s'est inscrit (`www`, sous-domaine du
      // groupe), pas sur la Site URL (BAR-1182). L'adresse doit être autorisée dans Supabase Auth.
      options: { emailRedirectTo: authRedirectUrl(EMAIL_CONFIRMATION_PATH) },
    })
    if (error) throw error
  }

  const signOut = async () => {
    if (typeof window !== 'undefined' && isE2EMode()) {
      // Clear the e2e mode flag by wiping sessionStorage.
      window.sessionStorage.clear()
      purgeAccountDeviceData()
      setSession(null)
      setUser(null)
      setAppUser(null)
      setProfileLoadFailure(null)
      setRecoveryFlag(false)
      return
    }
    // Journal d'activité (BAR-51) : best-effort, ne bloque jamais la déconnexion.
    await logSignOut()
    // `local` : « Se déconnecter » ne ferme que la session de cet appareil (BAR-843). Sans
    // argument, supabase-js prend `global` et fermait aussi les autres appareils ; c'est
    // désormais le rôle du bouton « Se déconnecter de tous les appareils » (Paramètres > Profil).
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) throw error
    syncTokenRef.current += 1
    resolvedUserIdRef.current = null
    setAppUser(null)
    setProfileLoadFailure(null)
    endPasswordRecovery()
  }

  const signOutEverywhere = async (options?: { skipLog?: boolean }) => {
    if (typeof window !== 'undefined' && isE2EMode()) {
      window.sessionStorage.clear()
      purgeAccountDeviceData()
      setSession(null)
      setUser(null)
      setAppUser(null)
      setProfileLoadFailure(null)
      setRecoveryFlag(false)
      return
    }
    // Import dynamique : le module (et celui des notifications push) reste hors du chunk
    // d'entrée. La page Profil, seule à s'en servir, l'importe aussi (`SignOutEverywhereError`) :
    // son petit chunk se charge donc avec elle, pas au clic sur le bouton.
    const { signOutEverywhere: run } = await import('@/lib/sign-out-everywhere')
    await run(options)
    syncTokenRef.current += 1
    resolvedUserIdRef.current = null
    setAppUser(null)
    setProfileLoadFailure(null)
    endPasswordRecovery()
  }

  const isAuthenticated = (typeof window !== 'undefined' && isE2EMode()) || (!!session && !!user)
  const isLoading = isAuthLoading || (!!user?.email && !isAppUserResolved)
  const isActive = !!appUser?.is_active
  const isAdmin = appUser?.role === 'admin'
  const profileLoadFailed = profileLoadFailure !== null
  const profileLoadOffline = profileLoadFailure === 'offline'
  // La session décide dès que son jeton se lit ; sinon (harnais E2E), l'indicateur de l'onglet.
  const emailLinkSession = useMemo(() => isEmailLinkSession(session?.access_token), [session?.access_token])
  const isPasswordRecovery = emailLinkSession ?? recoveryFlag
  const band = appUser?.band ?? null

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        appUser,
        band,
        isLoading,
        isAuthenticated,
        isActive,
        isAdmin,
        profileLoadFailed,
        profileLoadOffline,
        isPasswordRecovery,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        signOut,
        signOutEverywhere,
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

import { useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '../../components/ui/card'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { 
  Loader2, 
  Music, 
  CalendarRange, 
  MapPin, 
  Users, 
  Guitar, 
  BarChart3,
  CheckCircle2
} from 'lucide-react'
import { BuildStatusLine } from '@/components/pwa/OfflineStatusRow'
import { messageErreurConnexion } from '@/lib/auth-errors'
import {
  APP_HOME_PATH,
  clearEmailConfirmed,
  hasAuthLinkError,
  readEmailConfirmed,
  RESET_PASSWORD_PATH,
} from '@/lib/auth-links'
import { ForgotPasswordForm } from './ForgotPasswordForm'
import { hasBandRedirectMarker } from '@/lib/bands'
import { useHostBand, usePublicBandName } from '@/hooks/useHostBand'

const features = [
  {
    title: 'Planification Simplifiée',
    description: 'Gérez vos dates de concerts, répétitions et tournées facilement sur un calendrier unifié et moderne.',
    icon: CalendarRange,
    color: 'text-blue-500',
    bgColor: 'bg-blue-500/10'
  },
  {
    title: 'Cartographie',
    description: 'Visualisez stratégiquement vos prestataires, salles et anciens lieux de concerts sur une carte interactive.',
    icon: MapPin,
    color: 'text-rose-500',
    bgColor: 'bg-rose-500/10'
  },
  {
    title: 'Gestion de Réseau',
    description: 'Centralisez vos annuaires, contacts professionnels et prestataires techniques en un seul endroit.',
    icon: Users,
    color: 'text-amber-500',
    bgColor: 'bg-amber-500/10'
  },
  {
    title: 'Inventaire Matériel',
    description: 'Suivez le backline et les ressources logistiques de tous les membres du groupe.',
    icon: Guitar,
    color: 'text-emerald-500',
    bgColor: 'bg-emerald-500/10'
  },
  {
    title: 'Statistiques Détaillées',
    description: 'Suivez l\'évolution de vos concerts avec des rapports et statistiques compréhensibles par tous.',
    icon: BarChart3,
    color: 'text-purple-500',
    bgColor: 'bg-purple-500/10'
  }
]

type Mode = 'login' | 'signup' | 'forgot'

const CARD_TEXT: Record<Mode, { title: string; description: string }> = {
  login: { title: 'Connexion', description: 'Connectez-vous pour accéder à votre espace de gestion.' },
  signup: { title: 'Créer un compte', description: 'Rejoignez-nous et commencez à organiser vos tournées.' },
  forgot: {
    title: 'Mot de passe oublié',
    description: 'Indiquez l’adresse e-mail de votre compte\u00a0: vous recevrez un lien pour choisir un nouveau mot de passe.',
  },
}

/**
 * Lien d'e-mail (confirmation d'inscription, mot de passe oublié) refusé par Supabase et revenu ici
 * (BAR-1182). « Mot de passe oublié ? » envoie un nouveau lien, qui confirme aussi une adresse pas
 * encore confirmée.
 */
export const AUTH_LINK_INVALID_MESSAGE =
  'Ce lien n’est plus valide\u00a0: il a déjà servi ou il a expiré. Connectez-vous, ou passez par «\u00a0Mot de passe oublié\u00a0?\u00a0» pour en recevoir un nouveau.'

/**
 * Nouveau mot de passe enregistré depuis le lien « mot de passe oublié » (BAR-1182) : la session
 * du lien est fermée, comme celles des autres appareils. On se reconnecte avec ce mot de passe.
 */
export const PASSWORD_RESET_NOTICE =
  'Mot de passe enregistré, et tous vos appareils sont déconnectés. Connectez-vous avec le nouveau mot de passe.'

/** Lien de confirmation d'inscription ouvert (BAR-1182) : la session qu'il ouvre n'est pas gardée. */
export const EMAIL_CONFIRMED_NOTICE = 'Adresse e-mail confirmée. Connectez-vous avec votre mot de passe.'

export interface LoginLocationState {
  /** Page demandée avant la connexion ; `search` porte la marque du renvoi d'adresse (BAR-1173). */
  from?: { pathname: string; search?: string }
  /** `forgot` : ouvrir directement « Mot de passe oublié » (lien expiré, écran du nouveau mot de passe). */
  mode?: Mode
  /** `password-reset` : nouveau mot de passe enregistré, dit au-dessus du formulaire (BAR-1182). */
  notice?: 'password-reset'
  /** Adresse remplie d'avance dans le formulaire. */
  email?: string
}

/** Message de réussite et adresse à l'arrivée sur la page : nouveau mot de passe, adresse confirmée. */
function arrivalNotice(state: LoginLocationState | null): { message: string; email: string } | null {
  if (state?.notice === 'password-reset') return { message: PASSWORD_RESET_NOTICE, email: state.email ?? '' }
  const confirmed = readEmailConfirmed()
  return confirmed === null ? null : { message: EMAIL_CONFIRMED_NOTICE, email: confirmed }
}

export function LoginPage() {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    isAuthenticated,
    isActive,
    isLoading,
    profileLoadFailed,
    isPasswordRecovery,
  } = useAuth()

  const location = useLocation()
  const navigate = useNavigate()
  const locationState = location.state as LoginLocationState | null

  const [mode, setMode] = useState<Mode>(() => (locationState?.mode === 'forgot' ? 'forgot' : 'login'))
  const isLoginMode = mode === 'login'
  const [notice] = useState(() => arrivalNotice(locationState))
  const [email, setEmail] = useState(() => notice?.email ?? '')
  const [password, setPassword] = useState('')

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(() => (hasAuthLinkError(location) ? AUTH_LINK_INVALID_MESSAGE : null))
  const [successMsg, setSuccessMsg] = useState<string | null>(() => notice?.message ?? null)

  // Messages d'arrivée lus une seule fois (gardés dans `notice`) : ils ne reviennent ni à la prochaine
  // visite ni au rechargement de la page. La note du lien de confirmation quitte le stockage de l'onglet.
  useEffect(() => {
    clearEmailConfirmed()
  }, [])

  // « Mot de passe enregistré » quitte l'historique, que le navigateur rend tel quel au rechargement.
  // Cet état d'arrivée ne porte que le message et l'adresse : rien d'autre à garder.
  const { pathname, search, hash } = location
  const arrivedWithNotice = locationState?.notice !== undefined
  useEffect(() => {
    if (arrivedWithNotice) navigate({ pathname, search, hash }, { replace: true, state: null })
  }, [arrivedWithNotice, navigate, pathname, search, hash])

  const from = locationState?.from?.pathname || APP_HOME_PATH

  // Multi-groupe (BAR-1173) : sur l'adresse d'un groupe (`<slug>.band-manager.org`, ou groupe
  // choisi en préversion), la carte nomme ce groupe. `band-manager.org` et `www` : rien ne change.
  const hostBand = useHostBand()
  const hostBandName = usePublicBandName(hostBand)
  // Arrivée depuis l'adresse d'un autre groupe, où ce compte s'était connecté : la session ne
  // suit pas d'une adresse à l'autre, d'où une nouvelle connexion à expliquer.
  const redirectedFromOtherBand = hasBandRedirectMarker(search) || hasBandRedirectMarker(locationState?.from?.search)

  const switchMode = (next: Mode) => {
    setMode(next)
    setError(null)
    setSuccessMsg(null)
  }

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email || !password) {
      setError('Veuillez remplir tous les champs.')
      return
    }

    setIsSubmitting(true)
    setError(null)
    setSuccessMsg(null)

    try {
      if (isLoginMode) {
        await signInWithEmail(email, password)
      } else {
        await signUpWithEmail(email, password)
        // Sign up often requires email verification depending on Supabase settings
        setSuccessMsg('Compte créé avec succès ! Vérifiez votre boîte mail si nécessaire, ou connectez-vous.')
        setMode('login') // Switch to login mode
      }
    } catch (err) {
      setError(messageErreurConnexion(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleGoogleSignIn = async () => {
    setIsGoogleSubmitting(true)
    setError(null)
    setSuccessMsg(null)
    try {
      await signInWithGoogle()
    } catch (err) {
      setError(messageErreurConnexion(err, 'Erreur de connexion Google.'))
      setIsGoogleSubmitting(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  // Session ouverte par un lien d'e-mail : l'écran du nouveau mot de passe d'abord (BAR-1182).
  if (isAuthenticated && isPasswordRecovery) {
    return <Navigate to={RESET_PASSWORD_PATH} replace />
  }

  // Profil illisible (réseau, serveur) : ce n'est pas un refus. ProtectedRoute affiche l'écran 05
  // sur la page demandée, jamais « Accès refusé » (BAR-843, recette BAR-905).
  if (isAuthenticated && (isActive || profileLoadFailed)) {
    return <Navigate to={from} replace />
  }

  if (isAuthenticated && !isActive) {
    return <Navigate to="/access-denied" replace />
  }

  return (
    <div className="flex min-h-screen flex-col bg-background selection:bg-primary/20">
      {/* Header */}
      <header className="absolute inset-x-0 top-0 z-50 flex items-center justify-between p-6">
        <div className="flex items-center gap-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-lg">
            <Music className="h-6 w-6" />
          </div>
          <span className="text-xl font-bold tracking-tight">BandManager</span>
        </div>
      </header>

      {/* Hero Section with Split Layout */}
      <main className="flex-1">
        <div className="relative isolate">
          {/* Background decorations */}
          <div className="absolute inset-x-0 -top-40 -z-10 transform-gpu overflow-hidden blur-3xl sm:-top-80" aria-hidden="true">
            <div className="relative left-[calc(50%-11rem)] aspect-[1155/678] w-[36.125rem] -translate-x-1/2 rotate-[30deg] bg-gradient-to-tr from-primary to-purple-500 opacity-20 sm:left-[calc(50%-30rem)] sm:w-[72.1875rem]" style={{ clipPath: 'polygon(74.1% 44.1%, 100% 61.6%, 97.5% 26.9%, 85.5% 0.1%, 80.7% 2%, 72.5% 32.5%, 60.2% 62.4%, 52.4% 68.1%, 47.5% 58.3%, 45.2% 34.5%, 27.5% 76.7%, 0.1% 64.9%, 17.9% 100%, 27.6% 76.8%, 76.1% 97.7%, 74.1% 44.1%)' }}></div>
          </div>

          <div className="mx-auto max-w-7xl px-6 pb-24 pt-32 sm:pt-40 lg:px-8 lg:pt-48">
            <div className="mx-auto max-w-2xl lg:mx-0 lg:flex lg:max-w-none lg:items-center lg:gap-x-16">
              
              {/* Left Column: Copy & Presentation */}
              <div className="w-full lg:max-w-2xl lg:shrink-0 xl:max-w-2xl mb-16 lg:mb-0">
                <h1 className="text-4xl font-extrabold tracking-tight sm:text-6xl lg:text-7xl">
                  Gérez votre groupe de musique <span className="bg-gradient-to-r from-primary to-purple-500 bg-clip-text text-transparent">sans fausse note</span>
                </h1>
                <p className="mt-6 text-lg leading-8 text-muted-foreground sm:text-xl">
                  BandManager est l'outil tout-en-un conçu pour les musiciens et les managers. Planifiez vos concerts, organisez votre matériel et suivez vos statistiques sur une plateforme unique et élégante.
                </p>
                <div className="mt-10 flex flex-col gap-4 sm:flex-row sm:items-center">
                  <div className="flex items-center gap-x-2 text-sm font-semibold leading-6 text-muted-foreground">
                    <CheckCircle2 className="h-5 w-5 text-primary" />
                    Simple et intuitif
                  </div>
                  <div className="hidden sm:block text-muted-foreground">•</div>
                  <div className="flex items-center gap-x-2 text-sm font-semibold leading-6 text-muted-foreground">
                    <CheckCircle2 className="h-5 w-5 text-primary" />
                    Temps réel
                  </div>
                  <div className="hidden sm:block text-muted-foreground">•</div>
                  <div className="flex items-center gap-x-2 text-sm font-semibold leading-6 text-muted-foreground">
                    <CheckCircle2 className="h-5 w-5 text-primary" />
                    Conçu pour les pros
                  </div>
                </div>
              </div>

              {/* Right Column: Authentication Card */}
              <div className="w-full lg:max-w-md xl:max-w-lg">
                <Card className="border-border/50 bg-card/60 shadow-2xl backdrop-blur-xl">
                  <CardHeader>
                    <CardTitle className="text-2xl">{CARD_TEXT[mode].title}</CardTitle>
                    <CardDescription>
                      {isLoginMode && hostBandName ? (
                        <>
                          Connectez-vous à l’espace de{' '}
                          <span className="font-semibold text-foreground" data-testid="login-band-name">
                            {hostBandName}
                          </span>
                          .
                        </>
                      ) : (
                        CARD_TEXT[mode].description
                      )}
                    </CardDescription>
                  </CardHeader>
                  {mode === 'forgot' ? (
                    <>
                      <CardContent>
                        <ForgotPasswordForm email={email} onEmailChange={setEmail} />
                      </CardContent>
                      <CardFooter className="flex flex-col items-center border-t border-border/50 p-6">
                        <Button
                          variant="link"
                          onClick={() => switchMode('login')}
                          data-testid="forgot-password-back"
                        >
                          Retour à la connexion
                        </Button>
                      </CardFooter>
                    </>
                  ) : (
                    <>
                      <CardContent>
                        {redirectedFromOtherBand && isLoginMode && (
                          <div
                            className="mb-4 rounded-md bg-muted p-3 text-sm text-foreground"
                            role="status"
                            data-testid="login-band-redirect-notice"
                          >
                            {hostBandName
                              ? `Votre compte appartient au groupe ${hostBandName}. Vous êtes maintenant sur son adresse : connectez-vous à nouveau.`
                              : 'Votre compte appartient à un autre groupe. Vous êtes maintenant sur l’adresse de ce groupe : connectez-vous à nouveau.'}
                          </div>
                        )}
                        {error && (
                          <div className="mb-4 rounded-md bg-destructive/10 p-3 text-sm font-medium text-destructive">
                            {error}
                          </div>
                        )}
                        {successMsg && (
                          <div className="mb-4 rounded-md bg-emerald-500/10 p-3 text-sm font-medium text-emerald-600 dark:text-emerald-400">
                            {successMsg}
                          </div>
                        )}

                        <form onSubmit={handleEmailSubmit} className="space-y-4">
                          <div className="space-y-2">
                            <Label htmlFor="email">Adresse email</Label>
                            <Input 
                              id="email" 
                              type="email" 
                              placeholder="vous@exemple.com"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              required
                              className="bg-background/50"
                            />
                          </div>
                          <div className="space-y-2">
                            {isLoginMode ? (
                              // Lien à droite du libellé : cible de 44 px de haut (8 px de débord en haut et en bas, dans
                              // l'espace entre les champs), texte aligné sur le bord droit du champ.
                              <div className="flex items-center justify-between gap-2">
                                <Label htmlFor="password">Mot de passe</Label>
                                <Button
                                  type="button"
                                  variant="link"
                                  size="sm"
                                  onClick={() => switchMode('forgot')}
                                  className="-my-2 -mr-3 h-11 px-3"
                                  data-testid="login-forgot-password"
                                >
                                  Mot de passe oublié{'\u00a0'}?
                                </Button>
                              </div>
                            ) : (
                              <Label htmlFor="password">Mot de passe</Label>
                            )}
                            <Input 
                              id="password" 
                              type="password" 
                              placeholder="••••••••"
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              required
                              className="bg-background/50"
                            />
                          </div>
                      
                          <Button 
                            type="submit" 
                            className="w-full transition-all" 
                            size="lg"
                            disabled={isSubmitting || isGoogleSubmitting}
                          >
                            {isSubmitting ? (
                              <><Loader2 className="h-4 w-4 animate-spin" />Patientez...</>
                            ) : (
                              isLoginMode ? 'Se connecter' : 'S\'inscrire'
                            )}
                          </Button>
                        </form>

                        <div className="relative my-6">
                          <div className="absolute inset-0 flex items-center">
                            <span className="w-full border-t" />
                          </div>
                          <div className="relative flex justify-center text-xs uppercase">
                            <span className="bg-card px-2 text-muted-foreground">Ou</span>
                          </div>
                        </div>

                        <Button
                          onClick={handleGoogleSignIn}
                          disabled={isSubmitting || isGoogleSubmitting}
                          variant="outline"
                          className="w-full bg-background/50 hover:bg-background/80"
                          size="lg"
                        >
                          {isGoogleSubmitting ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <svg className="h-4 w-4" viewBox="0 0 24 24">
                              <path fill="currentColor" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                              <path fill="currentColor" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                              <path fill="currentColor" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                              <path fill="currentColor" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                            </svg>
                          )}
                          Continuer avec Google
                        </Button>
                      </CardContent>
                      <CardFooter className="flex flex-col items-center border-t border-border/50 p-6">
                        <p className="text-sm text-muted-foreground">
                          {isLoginMode ? "Vous n'avez pas de compte ?" : "Vous avez déjà un compte ?"}
                        </p>
                        <Button 
                          variant="link" 
                          onClick={() => switchMode(isLoginMode ? 'signup' : 'login')}
                          className="mt-1"
                        >
                          {isLoginMode ? "Créer un compte gratuitement" : "Connectez-vous ici"}
                        </Button>
                      </CardFooter>
                    </>
                  )}
                </Card>
              </div>
            </div>
          </div>
        </div>

        {/* Features Section */}
        <div className="bg-muted/50 py-24 sm:py-32">
          <div className="mx-auto max-w-7xl px-6 lg:px-8">
            <div className="mx-auto max-w-2xl lg:text-center">
              <h2 className="text-base font-semibold leading-7 text-primary">Fonctionnalités Clés</h2>
              <p className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl text-foreground">
                Tout ce dont votre groupe a besoin
              </p>
              <p className="mt-6 text-lg leading-8 text-muted-foreground">
                Oubliez les feuilles de calcul éparpillées et les emails perdus. Centralisez l'organisation de votre musique.
              </p>
            </div>
            
            <div className="mx-auto mt-16 max-w-2xl sm:mt-20 lg:mt-24 lg:max-w-none">
              <dl className="grid max-w-xl grid-cols-1 gap-x-12 gap-y-16 lg:max-w-none lg:grid-cols-3">
                {features.map((feature) => (
                  <div key={feature.title} className="flex flex-col rounded-2xl bg-card p-8 shadow-sm transition-all hover:shadow-md border border-border/50">
                    <dt className="flex items-center gap-x-3 text-lg font-semibold leading-7 text-foreground">
                      <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${feature.bgColor} ${feature.color}`}>
                        <feature.icon className="h-6 w-6" aria-hidden="true" />
                      </div>
                      {feature.title}
                    </dt>
                    <dd className="mt-4 flex flex-auto flex-col text-base leading-7 text-muted-foreground">
                      <p className="flex-auto">{feature.description}</p>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      </main>

      {/* Footer minimaliste */}
      <footer className="border-t bg-background py-8 text-center text-sm text-muted-foreground">
        <p>© {new Date().getFullYear()} BandManager. Conçu pour les musiciens.</p>
        <BuildStatusLine />
      </footer>
    </div>
  )
}

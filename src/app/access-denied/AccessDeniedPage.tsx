// « Accès refusé » : le compte connecté n'a pas de fiche active (ProtectedRoute, LoginPage).
// « Réessayer » relit la fiche (BAR-1191) : un membre ajouté par son admin après sa première
// connexion entre sans se déconnecter. La relecture rattache d'abord le compte à la fiche
// (`linkIdentity`), comme une connexion : sans ce rattachement, la base ne lui montre pas sa
// fiche, même une fois ajoutée. Libellé « Réessayer » fixé avec Léa (kit du testeur, BAR-326).
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleAlert, Loader2, LogOut, RotateCw, ShieldX } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card'
import { isOfflineError } from '@/lib/network-errors'
import { SIGN_OUT_FAILED_MESSAGE, SIGN_OUT_SERVER_FAILED_MESSAGE } from '@/lib/sign-out-messages'
import { cn } from '@/lib/utils'

/** Après « Réessayer » : la fiche est relue, mais toujours absente ou désactivée. */
export const ACCESS_STILL_DENIED_MESSAGE = 'Toujours pas d’accès avec cette adresse.'

/** Après « Réessayer » : la fiche n'a pas pu être relue, hors ligne avéré. */
export const ACCESS_RETRY_OFFLINE_MESSAGE = 'Vérification impossible. Vérifiez votre connexion, puis réessayez.'

/** Après « Réessayer » : la fiche n'a pas pu être relue (serveur, délai dépassé…). */
export const ACCESS_RETRY_FAILED_MESSAGE = 'La vérification n’a pas abouti. Réessayez dans un instant.'

export function AccessDeniedPage() {
  const { signOut, user, refreshAppUser } = useAuth()
  const navigate = useNavigate()
  const [retrying, setRetrying] = useState(false)
  const [retryStatus, setRetryStatus] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)

  const retry = async () => {
    setRetrying(true)
    setRetryStatus(null)
    let status: string | null = null
    try {
      const result = await refreshAppUser({ linkIdentity: true })
      if (result === null) {
        // Plus de session (déconnecté ailleurs) : retour à la connexion. Sinon, une connexion
        // ou une déconnexion est en cours : AuthContext décide de la suite.
        // Voulu : `user` est celui du rendu du clic, la valeur même qu'a lue `refreshAppUser`.
        if (!user) navigate('/login', { replace: true })
        return
      }
      if (result.status === 'found' && result.appUser.is_active) {
        navigate('/', { replace: true })
        return
      }
      if (result.status === 'error') {
        status = isOfflineError(result.error) ? ACCESS_RETRY_OFFLINE_MESSAGE : ACCESS_RETRY_FAILED_MESSAGE
      } else {
        status = ACCESS_STILL_DENIED_MESSAGE
      }
    } catch (error) {
      console.error('[Accès refusé] relecture impossible', error)
      status = isOfflineError(error) ? ACCESS_RETRY_OFFLINE_MESSAGE : ACCESS_RETRY_FAILED_MESSAGE
    } finally {
      setRetrying(false)
      setRetryStatus(status)
    }
  }

  // Comme l'écran 05 : un échec de la déconnexion est dit, et elle mène à la page de connexion.
  const signOutHere = async () => {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await signOut()
    } catch (error) {
      console.error('[Accès refusé] déconnexion impossible', error)
      setSigningOut(false)
      setSignOutError(isOfflineError(error) ? SIGN_OUT_FAILED_MESSAGE : SIGN_OUT_SERVER_FAILED_MESSAGE)
      return
    }
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-destructive/10">
            <ShieldX className="h-8 w-8 text-destructive" aria-hidden="true" />
          </div>
          <CardTitle className="text-2xl">Accès refusé</CardTitle>
          <CardDescription>Ce compte n’a pas accès à BandManager.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
            <p>Connecté en tant que&nbsp;:</p>
            <p className="break-words font-medium text-foreground" data-testid="access-denied-email">
              {user?.email}
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            Demandez à un administrateur de votre groupe de vous ajouter avec cette adresse, ou de réactiver votre compte,
            puis réessayez.
          </p>
          <div>
            <Button
              className="w-full"
              onClick={() => void retry()}
              disabled={retrying || signingOut}
              data-testid="access-denied-retry"
            >
              {retrying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Vérification…
                </>
              ) : (
                <>
                  <RotateCw className="h-4 w-4" aria-hidden="true" />
                  Réessayer
                </>
              )}
            </Button>
            {/* Zone d'annonce toujours présente (vide au départ), comme sur l'écran 05 : le
                résultat de chaque essai y est annoncé. */}
            <p
              role="status"
              className={cn('text-center text-sm text-muted-foreground', retryStatus && 'mt-3')}
              data-testid="access-denied-retry-status"
            >
              {retryStatus}
            </p>
          </div>
          <div className="space-y-2">
            <Button
              onClick={() => void signOutHere()}
              variant="outline"
              className="w-full"
              disabled={retrying || signingOut}
              data-testid="signout-button"
            >
              {signingOut ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Déconnexion…
                </>
              ) : (
                <>
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Se déconnecter
                </>
              )}
            </Button>
            {signOutError && (
              <p role="alert" className="flex items-start gap-1.5 text-sm text-red-700 dark:text-red-400">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{signOutError}</span>
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// Écran 05 (spec BAR-838 § 4) : le profil du compte connecté n'a pas pu être lu (réseau, serveur).
// ProtectedRoute l'affiche en plein écran à la place de l'appli, quelle que soit la page : sans
// profil, on ne sait ni si le compte est actif ni s'il est admin. Ce n'est pas un refus : jamais
// « Accès refusé » (BAR-843, recette BAR-905). L'écran disparaît dès qu'une lecture aboutit :
// « Réessayer », ou la relecture automatique d'AuthContext (retour du réseau, ou 30 s).
// Plein écran validé par Susan et Zoé (BAR-947, BAR-948), avec le repère de marque de l'en-tête.
// La carte suit la cause du dernier échec de lecture, hors ligne avéré ou non (Zoé, BAR-999).
// Il reste dans le chunk d'entrée : hors ligne, un chunk à la demande pourrait ne pas se charger.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleAlert, CloudOff, Loader2, LogOut, Music, RotateCw, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/contexts/AuthContext'
import { isOfflineError } from '@/lib/network-errors'
import { SIGN_OUT_FAILED_MESSAGE, SIGN_OUT_SERVER_FAILED_MESSAGE } from '@/lib/sign-out-messages'
import { cn } from '@/lib/utils'

/** Seconde ligne de la carte, hors ligne avéré (Zoé, BAR-948). */
export const PROFILE_LOAD_OFFLINE_MESSAGE = 'Vérifiez votre connexion, puis réessayez.'

/**
 * Seconde ligne de la carte, pour tout autre échec (503, 500, délai dépassé…) : elle dit ce qui
 * se passe. Le bouton « Réessayer » porte l'action, et le texte sous le bouton dit quand
 * réessayer : rien n'est répété (Zoé, BAR-999).
 */
export const PROFILE_LOAD_SERVER_MESSAGE = 'Le service ne répond pas pour l’instant.'

/** Après un « Réessayer » encore en échec : dit que l'essai a bien eu lieu (Zoé, BAR-948). */
export const PROFILE_RETRY_FAILED_MESSAGE = 'Toujours impossible. Réessayez dans un instant.'

export function ProfileLoadError() {
  const { profileLoadOffline, refreshAppUser, signOut } = useAuth()
  const navigate = useNavigate()
  const [retrying, setRetrying] = useState(false)
  const [retryFailed, setRetryFailed] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)

  // Une lecture qui aboutit démonte l'écran (ProtectedRoute affiche alors la page, ou le refus) :
  // si l'écran est encore là après l'essai, c'est que la lecture a encore échoué.
  const retry = async () => {
    setRetrying(true)
    setRetryFailed(false)
    try {
      await refreshAppUser()
    } finally {
      setRetrying(false)
      setRetryFailed(true)
    }
  }

  // Hors ligne, la déconnexion échoue elle aussi (Supabase garde alors la session) : on le dit.
  // « Vérifiez votre connexion » seulement hors ligne avéré ; sinon le texte serveur (Zoé,
  // BAR-984). L'icône et l'annonce (`role="alert"`) ne changent pas selon l'échec.
  const signOutHere = async () => {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await signOut()
    } catch (error) {
      console.error('[Profil] déconnexion impossible', error)
      setSigningOut(false)
      setSignOutError(isOfflineError(error) ? SIGN_OUT_FAILED_MESSAGE : SIGN_OUT_SERVER_FAILED_MESSAGE)
      return
    }
    navigate('/login', { replace: true })
  }

  // `WifiOff` hors ligne avéré, `CloudOff` sinon, comme dans les notifications : l'icône veut dire
  // la même chose partout. Elle reste décorative, c'est le texte qui porte le sens (Zoé, BAR-999).
  const CauseIcon = profileLoadOffline ? WifiOff : CloudOff

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm space-y-6" data-testid="profile-load-error">
        {/* Repère de l'appli, comme dans l'en-tête (Susan, BAR-947). */}
        <div className="flex items-center justify-center gap-2">
          <Music className="h-6 w-6 text-primary" aria-hidden="true" />
          <span className="font-semibold">Band Manager</span>
        </div>

        <div className="flex flex-col items-center gap-3 rounded-lg border p-6 text-center">
          <CauseIcon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
          {/* Seul le message est annoncé, sans le bouton (Zoé, BAR-948). */}
          <div role="alert" className="space-y-1">
            <p className="font-medium">Impossible de charger votre profil</p>
            <p className="text-sm text-muted-foreground">
              {profileLoadOffline ? PROFILE_LOAD_OFFLINE_MESSAGE : PROFILE_LOAD_SERVER_MESSAGE}
            </p>
          </div>
          <div className="w-full">
            <Button
              variant="outline"
              className="w-full"
              onClick={() => void retry()}
              disabled={retrying || signingOut}
              data-testid="profile-load-retry"
            >
              {retrying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Nouvel essai…
                </>
              ) : (
                <>
                  <RotateCw className="h-4 w-4" aria-hidden="true" />
                  Réessayer
                </>
              )}
            </Button>
            {/* Zone d'annonce toujours présente (vide au départ) : le texte s'y inscrit après
                chaque essai manqué, et le lecteur d'écran l'annonce à chaque fois. */}
            <p
              role="status"
              className={cn('text-sm text-muted-foreground', retryFailed && 'mt-3')}
              data-testid="profile-load-retry-status"
            >
              {retryFailed ? PROFILE_RETRY_FAILED_MESSAGE : null}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Button
            variant="outline"
            className="w-full"
            onClick={() => void signOutHere()}
            disabled={retrying || signingOut}
            data-testid="profile-load-sign-out"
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
      </div>
    </div>
  )
}

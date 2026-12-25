// Écran 05 (spec BAR-838 § 4) : le profil du compte connecté n'a pas pu être lu (réseau, serveur).
// ProtectedRoute l'affiche en plein écran à la place de l'appli, quelle que soit la page : sans
// profil, on ne sait ni si le compte est actif ni s'il est admin. Ce n'est pas un refus : jamais
// « Accès refusé » (BAR-843, recette BAR-905). L'écran disparaît dès qu'une lecture aboutit :
// « Réessayer », ou la relecture automatique d'AuthContext (retour du réseau, ou 30 s).
// Il reste dans le chunk d'entrée : hors ligne, un chunk à la demande pourrait ne pas se charger.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleAlert, CloudOff, Loader2, LogOut, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/contexts/AuthContext'

/** Même texte que l'échec de « Se déconnecter » sur la page Profil (`SIGN_OUT_MESSAGES.failed`). */
export const SIGN_OUT_FAILED_MESSAGE = 'La déconnexion n’a pas abouti. Vérifiez votre connexion, puis réessayez.'

export function ProfileLoadError() {
  const { refreshAppUser, signOut } = useAuth()
  const navigate = useNavigate()
  const [retrying, setRetrying] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutFailed, setSignOutFailed] = useState(false)

  // Une lecture qui aboutit démonte l'écran ; un nouvel échec le laisse tel quel.
  const retry = async () => {
    setRetrying(true)
    try {
      await refreshAppUser()
    } finally {
      setRetrying(false)
    }
  }

  // Hors ligne, la déconnexion échoue elle aussi (Supabase garde alors la session) : on le dit.
  const signOutHere = async () => {
    setSigningOut(true)
    setSignOutFailed(false)
    try {
      await signOut()
    } catch (error) {
      console.error('[Profil] déconnexion impossible', error)
      setSigningOut(false)
      setSignOutFailed(true)
      return
    }
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm space-y-6" data-testid="profile-load-error">
        <div role="alert" className="flex flex-col items-center gap-3 rounded-lg border p-6 text-center">
          <CloudOff className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">Impossible de charger votre profil</p>
            <p className="text-sm text-muted-foreground">Vérifiez votre connexion, puis réessayez.</p>
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => void retry()}
            disabled={retrying || signingOut}
            data-testid="profile-load-retry"
          >
            {retrying ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCw className="h-4 w-4" aria-hidden="true" />
            )}
            Réessayer
          </Button>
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
          {signOutFailed && (
            <p role="alert" className="flex items-start gap-1.5 text-sm text-red-700 dark:text-red-400">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{SIGN_OUT_FAILED_MESSAGE}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

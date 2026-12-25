// Déconnexion depuis le profil (spec BAR-838 § 2 et 4, écran 17 ; BAR-843 A4).
// « Se déconnecter » ferme la session de cet appareil ; « Se déconnecter de tous les appareils »
// ferme aussi les autres sessions et coupe les notifications push de tous les appareils.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleAlert, CloudOff, Loader2, LogOut, WifiOff, type LucideIcon } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/contexts/AuthContext'
import { isOfflineError } from '@/lib/network-errors'
import { SignOutEverywhereError } from '@/lib/sign-out-everywhere'
import {
  SIGN_OUT_EVERYWHERE_MESSAGES,
  SIGN_OUT_FAILED_MESSAGE,
  SIGN_OUT_SERVER_FAILED_MESSAGE,
} from '@/lib/sign-out-messages'
import { useRetryToast } from './profile-toasts'

const NBSP = '\u00a0'

/** Rouge lisible (AA) dans les deux thèmes (spec § 5) : `bg-red-700` en clair, `destructive` en sombre. */
const DANGER_ACTION =
  'bg-red-700 text-white hover:bg-red-800 dark:bg-destructive dark:text-destructive-foreground dark:hover:bg-destructive/90'

interface Failure {
  message: string
  icon: LucideIcon
}

/**
 * Échec sans rien de changé : « Vérifiez votre connexion » et `WifiOff` seulement hors ligne
 * avéré ; sinon le texte serveur et `CloudOff`, comme pour les enregistrements. En cas de
 * doute, le texte serveur (Zoé, BAR-948 et BAR-984 ; Victor, BAR-979).
 */
function nothingChangedFailure(error: unknown, offlineMessage: string, serverMessage: string): Failure {
  return isOfflineError(error) ? { message: offlineMessage, icon: WifiOff } : { message: serverMessage, icon: CloudOff }
}

/**
 * Échec de « Se déconnecter de tous les appareils ». Aux étapes `push` et `local`, le texte dit
 * ce qui est fait, puis ce qui reste à faire. À l'étape `others`, rien n'a changé. Une erreur
 * inattendue (module non chargé…) survient avant toute déconnexion : on la traite comme `others`.
 * Hors coupure avérée, c'est le texte serveur de « Se déconnecter », mot pour mot (Zoé, BAR-999).
 */
function signOutEverywhereFailure(error: unknown): Failure {
  if (error instanceof SignOutEverywhereError && error.step !== 'others') {
    return { message: SIGN_OUT_EVERYWHERE_MESSAGES[error.step], icon: CircleAlert }
  }
  const reason = error instanceof SignOutEverywhereError ? error.reason : error
  return nothingChangedFailure(reason, SIGN_OUT_EVERYWHERE_MESSAGES.others, SIGN_OUT_SERVER_FAILED_MESSAGE)
}

export function ProfileSignOut() {
  const { signOut, signOutEverywhere } = useAuth()
  const navigate = useNavigate()
  const { showRetryToast } = useRetryToast()
  const [signingOut, setSigningOut] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [signingOutEverywhere, setSigningOutEverywhere] = useState(false)
  const busy = signingOut || signingOutEverywhere

  const signOutHere = async () => {
    setSigningOut(true)
    try {
      await signOut()
    } catch (error) {
      console.error('[Profil] déconnexion impossible', error)
      const { message, icon } = nothingChangedFailure(error, SIGN_OUT_FAILED_MESSAGE, SIGN_OUT_SERVER_FAILED_MESSAGE)
      setSigningOut(false)
      showRetryToast(message, () => void signOutHere(), icon)
      return
    }
    navigate('/login', { replace: true })
  }

  // `skipLog` : une reprise ne réécrit pas la déconnexion dans le journal d'activité.
  const signOutAll = async (skipLog: boolean) => {
    setSigningOutEverywhere(true)
    try {
      await signOutEverywhere({ skipLog })
    } catch (error) {
      console.error('[Profil] déconnexion de tous les appareils incomplète', error)
      const { message, icon } = signOutEverywhereFailure(error)
      setSigningOutEverywhere(false)
      setDialogOpen(false)
      showRetryToast(message, () => void signOutAll(true), icon)
      return
    }
    navigate('/login', { replace: true })
  }

  const pendingLabel = (
    <>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      Déconnexion…
    </>
  )

  return (
    <div className="space-y-2 pt-2">
      <Button
        variant="outline"
        className="w-full"
        onClick={() => void signOutHere()}
        disabled={busy}
        data-testid="profile-sign-out"
      >
        {signingOut ? (
          pendingLabel
        ) : (
          <>
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Se déconnecter
          </>
        )}
      </Button>

      <Button
        variant="ghost"
        className="w-full text-red-700 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/40 dark:hover:text-red-400"
        onClick={() => setDialogOpen(true)}
        disabled={busy}
        data-testid="profile-sign-out-everywhere"
      >
        {signingOutEverywhere && !dialogOpen ? pendingLabel : 'Se déconnecter de tous les appareils'}
      </Button>

      <AlertDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!signingOutEverywhere) setDialogOpen(open)
        }}
      >
        <AlertDialogContent data-testid="profile-sign-out-everywhere-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Se déconnecter de tous les appareils{NBSP}?</AlertDialogTitle>
            <AlertDialogDescription>
              Toutes vos sessions seront fermées, y compris sur cet appareil, et les notifications s’arrêteront partout.
              Vous devrez vous reconnecter.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={signingOutEverywhere}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              className={DANGER_ACTION}
              disabled={signingOutEverywhere}
              onClick={(event) => {
                // La boîte reste ouverte pendant la déconnexion (« Déconnexion… »).
                event.preventDefault()
                void signOutAll(false)
              }}
              data-testid="profile-sign-out-everywhere-confirm"
            >
              {signingOutEverywhere ? pendingLabel : 'Se déconnecter partout'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

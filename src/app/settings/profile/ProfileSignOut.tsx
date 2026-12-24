// Déconnexion depuis le profil (spec BAR-838 § 2 et 4, écran 17 ; BAR-843 A4).
// « Se déconnecter » ferme la session de cet appareil ; « Se déconnecter de tous les appareils »
// ferme aussi les autres sessions et coupe les notifications push de tous les appareils.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleAlert, Loader2, LogOut, WifiOff } from 'lucide-react'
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
import { SignOutEverywhereError, type SignOutEverywhereStep } from '@/lib/sign-out-everywhere'
import { showRetryToast } from './profile-toasts'

const NBSP = '\u00a0'

/** Rouge lisible (AA) dans les deux thèmes (spec § 5) : `bg-red-700` en clair, `destructive` en sombre. */
const DANGER_ACTION =
  'bg-red-700 text-white hover:bg-red-800 dark:bg-destructive dark:text-destructive-foreground dark:hover:bg-destructive/90'

/**
 * Messages d'échec (textes proposés à Susan et Zoé, absents de la spec). Après un échec de la
 * coupure des notifications, on ne dit jamais « déconnecté partout » (A4).
 */
export const SIGN_OUT_MESSAGES = {
  failed: 'La déconnexion n’a pas abouti. Vérifiez votre connexion, puis réessayez.',
  everywhere: {
    others: 'La déconnexion de vos appareils n’a pas abouti. Vérifiez votre connexion, puis réessayez.',
    push: `Vos autres appareils sont déconnectés, mais leurs notifications n’ont pas pu être coupées. Cet appareil reste connecté${NBSP}: réessayez.`,
    local: 'Vos autres appareils sont déconnectés et leurs notifications coupées, mais pas cet appareil. Réessayez.',
  } satisfies Record<SignOutEverywhereStep, string>,
} as const

export function ProfileSignOut({ everywhere = true }: { everywhere?: boolean }) {
  const { signOut, signOutEverywhere } = useAuth()
  const navigate = useNavigate()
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
      setSigningOut(false)
      showRetryToast(SIGN_OUT_MESSAGES.failed, () => void signOutHere())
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
      const step: SignOutEverywhereStep = error instanceof SignOutEverywhereError ? error.step : 'others'
      setSigningOutEverywhere(false)
      setDialogOpen(false)
      showRetryToast(SIGN_OUT_MESSAGES.everywhere[step], () => void signOutAll(true), step === 'others' ? WifiOff : CircleAlert)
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

      {everywhere && (
        <>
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
                  Toutes vos sessions seront fermées, y compris sur cet appareil. Vous devrez vous reconnecter.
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
        </>
      )}
    </div>
  )
}

// Notifications des écrans du profil (spec BAR-838 § 3, écrans 06, 14 et 16). Fichier sans
// composant exporté : seulement des fonctions d'affichage (Fast Refresh).
import { CircleCheck, CloudOff, WifiOff, type LucideIcon } from 'lucide-react'
import { ToastAction } from '@/components/ui/toast'
import { toast } from '@/hooks/use-toast'
import { ToastLine } from './profile-ui'

/** Notification de succès (écran 06), au-dessus de la barre de navigation. */
export function showSavedToast(title = 'Enregistré') {
  toast({ title: <ToastLine icon={CircleCheck} iconClassName="text-green-700 dark:text-green-400">{title}</ToastLine> })
}

/** Écran 16 : hors ligne avéré, la saisie est gardée. */
export const OFFLINE_INPUT_KEPT = 'Pas de connexion. Votre saisie est gardée.'

/** Tout autre échec d'enregistrement : serveur, délai dépassé, cas inconnu (Zoé, BAR-948). */
export const SAVE_FAILED_INPUT_KEPT = 'L’enregistrement n’a pas abouti. Votre saisie est gardée.'

/**
 * Notification d'échec avec « Réessayer » (écran 16). Variante `default` : la variante
 * `destructive` échoue au contraste en clair. Icône `WifiOff` par défaut (hors connexion).
 */
export function showRetryToast(message: string, retry: () => void, icon: LucideIcon = WifiOff) {
  toast({
    title: <ToastLine icon={icon} iconClassName="text-muted-foreground">{message}</ToastLine>,
    action: (
      <ToastAction altText="Réessayer" onClick={retry}>
        Réessayer
      </ToastAction>
    ),
  })
}

/**
 * Échec d'un enregistrement, saisie gardée. « Pas de connexion » et `WifiOff` seulement hors
 * ligne avéré ; sinon « n'a pas abouti » et `CloudOff`, qui ne font pas chercher une panne
 * de réseau (Zoé et Susan, BAR-948 et BAR-947).
 */
export function showSaveFailedToast(offline: boolean, retry: () => void) {
  if (offline) showRetryToast(OFFLINE_INPUT_KEPT, retry, WifiOff)
  else showRetryToast(SAVE_FAILED_INPUT_KEPT, retry, CloudOff)
}

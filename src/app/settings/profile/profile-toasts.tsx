// Notifications des écrans du profil (spec BAR-838 § 3, écrans 06 et 16). Fichier sans
// composant exporté : seulement des fonctions d'affichage (Fast Refresh).
import { CircleCheck, WifiOff, type LucideIcon } from 'lucide-react'
import { ToastAction } from '@/components/ui/toast'
import { toast } from '@/hooks/use-toast'
import { ToastLine } from './profile-ui'

/** Notification de succès (écran 06), au-dessus de la barre de navigation. */
export function showSavedToast(title = 'Enregistré') {
  toast({ title: <ToastLine icon={CircleCheck} iconClassName="text-green-700 dark:text-green-400">{title}</ToastLine> })
}

/** Message de l'écran 16 : hors connexion ou erreur serveur, la saisie est gardée. */
export const OFFLINE_INPUT_KEPT = 'Pas de connexion. Votre saisie est gardée.'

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

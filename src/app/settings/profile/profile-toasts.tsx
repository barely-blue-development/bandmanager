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

/** Fermeture de la dernière notification « Réessayer » affichée (voir `dismissRetryToast`). */
let dismissLastRetryToast: (() => void) | null = null

/**
 * Notification d'échec avec « Réessayer » (écran 16). Variante `default` : la variante
 * `destructive` échoue au contraste en clair. Icône `WifiOff` par défaut (hors connexion).
 *
 * Elle reste affichée jusqu'à une action (« Réessayer », croix, glissement, Échap) : 5 s ne
 * suffisent pas pour lire le message puis toucher « Réessayer » (WCAG 2.2.1). La classe
 * `persistent` rend la croix visible et tactile (44 px), sans glissement obligatoire
 * (WCAG 2.5.7), et place « Réessayer » sous le texte, aligné sur lui : à 375 px, le message
 * n'avait que 140 px de large entre l'icône et le bouton, soit 9 lignes (Susan, BAR-966).
 */
export function showRetryToast(message: string, retry: () => void, icon: LucideIcon = WifiOff) {
  const { dismiss } = toast({
    duration: Infinity,
    className: 'persistent flex-col items-stretch gap-3 space-x-0 p-4 pr-12 sm:p-6 sm:pr-12',
    title: <ToastLine icon={icon} iconClassName="text-muted-foreground">{message}</ToastLine>,
    action: (
      // ml-8 : icône de 20 px + écart de 12 px (ToastLine), « Réessayer » commence avec le texte.
      // `!` : la marge de `space-x-0` (sélecteur d'enfants, plus spécifique) l'écraserait.
      <ToastAction altText="Réessayer" onClick={retry} className="!ml-8 self-start">
        Réessayer
      </ToastAction>
    ),
  })
  dismissLastRetryToast = dismiss
}

/**
 * Ferme la notification « Réessayer » encore affichée. Appelée à chaque changement d'écran du
 * profil (ProfileRoutes) : la notification ne se ferme plus seule, elle ne doit pas suivre
 * l'utilisateur sur un écran où « Réessayer » n'a plus de sens.
 */
export function dismissRetryToast() {
  dismissLastRetryToast?.()
  dismissLastRetryToast = null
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

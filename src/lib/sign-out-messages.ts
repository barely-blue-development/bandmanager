/**
 * Textes des échecs de déconnexion (BAR-843, validés par Zoé sur BAR-948 ; échecs serveur sur
 * BAR-984 et BAR-999). Ils servent à la page Profil et à l'écran 05 (`ProfileLoadError`, dans le
 * chunk d'entrée) : ce module ne contient que des textes, sans dépendance.
 *
 * Quand rien n'a changé, « Vérifiez votre connexion » n'est dit que hors ligne avéré
 * (`isOfflineError`) ; tout autre échec (5xx, délai dépassé, cas inconnu) a son texte serveur.
 */
import type { SignOutEverywhereStep } from '@/lib/sign-out-everywhere'

const NBSP = '\u00a0'

/** « Se déconnecter » (cet appareil), hors ligne avéré : même texte sur la page Profil et sur l'écran 05. */
export const SIGN_OUT_FAILED_MESSAGE = 'La déconnexion n’a pas abouti. Vérifiez votre connexion, puis réessayez.'

/**
 * Tout autre échec, quand rien n'a changé : « Se déconnecter » (cet appareil), page Profil et
 * écran 05 (BAR-984), et « Se déconnecter de tous les appareils » à l'étape `others` (BAR-999).
 * Un seul texte pour les deux : il tient sur 2 lignes dans une notification à 375 px. La
 * personne vient de choisir la déconnexion, elle sait de laquelle il s'agit.
 */
export const SIGN_OUT_SERVER_FAILED_MESSAGE = 'La déconnexion n’a pas abouti. Réessayez dans un instant.'

/**
 * « Se déconnecter de tous les appareils », selon l'étape en échec : ce qui est fait, puis ce
 * qui reste à faire. Tant que les notifications ne sont pas coupées, on ne dit jamais
 * « déconnecté partout » (A4).
 */
export const SIGN_OUT_EVERYWHERE_MESSAGES = {
  others: 'La déconnexion de vos appareils n’a pas abouti. Vérifiez votre connexion, puis réessayez.',
  push: 'Vos autres appareils sont déconnectés, mais ils reçoivent encore les notifications. Réessayez pour terminer. Cet appareil reste connecté d’ici là.',
  local: `Vos autres appareils sont déconnectés et ne reçoivent plus de notifications. Il reste à déconnecter cet appareil${NBSP}: réessayez.`,
} as const satisfies Record<SignOutEverywhereStep, string>

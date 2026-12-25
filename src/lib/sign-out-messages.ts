/**
 * Textes des échecs de déconnexion (BAR-843, validés par Zoé sur BAR-948). Ils servent à la
 * page Profil et à l'écran 05 (`ProfileLoadError`, dans le chunk d'entrée) : ce module ne
 * contient que des textes, sans dépendance.
 */
import type { SignOutEverywhereStep } from '@/lib/sign-out-everywhere'

const NBSP = '\u00a0'

/** « Se déconnecter » (cet appareil) : même texte sur la page Profil et sur l'écran 05. */
export const SIGN_OUT_FAILED_MESSAGE = 'La déconnexion n’a pas abouti. Vérifiez votre connexion, puis réessayez.'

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

/**
 * Étape `others` en échec sans coupure avérée : serveur, délai dépassé, cas inconnu (BAR-979).
 * Rien n'a changé, comme hors ligne, mais on n'envoie pas vérifier un réseau qui marche. Le
 * texte `others` ci-dessus reste celui du hors ligne avéré (`isOfflineError`).
 */
export const SIGN_OUT_EVERYWHERE_SERVER_FAILED_MESSAGE =
  'La déconnexion de vos appareils n’a pas abouti. Réessayez dans un instant.'

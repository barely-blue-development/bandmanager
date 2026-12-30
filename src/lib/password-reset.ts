/**
 * « Mot de passe oublié » (BAR-1182, parent BAR-1177) : demande d'un lien par e-mail depuis
 * `/login`. Le lien revient sur l'écran du nouveau mot de passe (`RESET_PASSWORD_PATH`), qui
 * l'enregistre avec `setNewPassword` (`password-change.ts`).
 *
 * Module chargé avec la page de connexion (chunk d'entrée) : il ne dépend ni de
 * `password-change.ts` ni des écrans du profil, chargés à la demande.
 */
import { isAuthError, isAuthRetryableFetchError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'
import { isOfflineError } from '@/lib/network-errors'
import { authRedirectUrl, RESET_PASSWORD_PATH } from '@/lib/auth-links'

export const RESET_REQUEST_MESSAGES = {
  emailRequired: 'Saisissez votre adresse e-mail.',
  emailInvalid: 'Adresse e-mail invalide.',
  offline: 'Pas de connexion. Vérifiez votre accès à Internet, puis réessayez.',
  unavailable: 'La demande n’a pas abouti. Réessayez dans un instant.',
} as const

/**
 * Envoie le lien « mot de passe oublié ». Le lien revient sur l'écran du nouveau mot de passe,
 * sur le domaine en cours (domaine principal, `www` ou sous-domaine du groupe). Lève l'erreur
 * d'Auth telle quelle ; la page la classe avec `classifyResetRequestError`.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  if (isE2EMode()) return
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: authRedirectUrl(RESET_PASSWORD_PATH),
  })
  if (error) throw error
}

/**
 * Suite d'une demande de lien :
 * - `sent` : le message neutre, **le même que le compte existe ou non** (pas d'énumération).
 *   Supabase répond 200 pour une adresse inconnue ; pour une adresse connue, il peut aussi
 *   répondre 429 (nouvelle demande trop rapprochée) ou 500 (échec de l'envoi). Toute réponse du
 *   serveur donne donc ce message, sauf une adresse mal formée.
 * - `invalid-email` : adresse refusée pour sa forme, quel que soit le compte.
 * - `offline` / `unavailable` : la demande n'a pas reçu de réponse (hors ligne avéré, ou passerelle
 *   en 502, 503 ou 504) : rien n'est parti, on le dit.
 */
export type ResetRequestOutcome = 'sent' | 'invalid-email' | 'offline' | 'unavailable'

const INVALID_EMAIL_CODES = new Set(['validation_failed', 'email_address_invalid'])

export function classifyResetRequestError(error: unknown): ResetRequestOutcome {
  if (isOfflineError(error)) return 'offline'
  if (isAuthRetryableFetchError(error)) return 'unavailable'
  if (isAuthError(error) && error.code && INVALID_EMAIL_CODES.has(error.code)) return 'invalid-email'
  return 'sent'
}

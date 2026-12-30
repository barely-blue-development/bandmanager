/**
 * « Mot de passe oublié » (BAR-1182, parent BAR-1177) : demande d'un lien par e-mail depuis
 * `/login`, puis choix du nouveau mot de passe sur l'écran où revient ce lien
 * (`RESET_PASSWORD_PATH`).
 *
 * Le lien ouvre une session de récupération (méthode `recovery`). Supabase Auth n'y exige pas le
 * mot de passe actuel, alors qu'il l'exige pour toute autre session (réglage de BAR-845 ;
 * `Session.IsRecovery()` dans GoTrue). Une session ordinaire ne peut donc pas passer par cet écran
 * pour éviter la vérification du profil. Le nouveau mot de passe suit les règles du profil
 * (`validateNewPassword`, `classifyPasswordChangeError`).
 */
import { isAuthError, isAuthRetryableFetchError, isAuthSessionMissingError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'
import { isOfflineError } from '@/lib/network-errors'
import { authRedirectUrl, RESET_PASSWORD_PATH } from '@/lib/auth-links'
import { classifyPasswordChangeError } from '@/lib/password-change'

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

/** Enregistre le nouveau mot de passe dans la session ouverte par le lien. Lève l'erreur d'Auth telle quelle. */
export async function setNewPassword(password: string): Promise<void> {
  if (isE2EMode()) return
  const { error } = await supabase.auth.updateUser({ password })
  if (error) throw error
}

/**
 * Refus du nouveau mot de passe, traduit pour l'écran :
 * - `field` : sous « Nouveau mot de passe » (trop facile à deviner, identique à l'actuel) ;
 * - `form` : en tête du formulaire (trop de tentatives) ;
 * - `link` : la session ne permet pas (ou plus) de choisir un mot de passe sans l'actuel : lien
 *   expiré, session fermée entre-temps, ou session ordinaire. L'écran propose un nouveau lien ;
 * - `retry` : hors connexion, erreur serveur ou refus inconnu, la saisie est gardée.
 */
export type NewPasswordFailure =
  | { kind: 'field'; field: 'next'; message: string }
  | { kind: 'form'; message: string }
  | { kind: 'link' }
  | { kind: 'retry'; offline: boolean }

const LINK_ERROR_CODES = new Set([
  // Session ordinaire : Auth exige alors le mot de passe actuel (BAR-845).
  'current_password_required',
  'current_password_invalid',
  'current_password_mismatch',
  // « Secure password change » (inactif, BAR-845) : un nouveau lien ouvre une session récente.
  'reauthentication_needed',
  // Session fermée ou expirée entre l'ouverture du lien et l'envoi.
  'session_not_found',
  'session_expired',
  'refresh_token_not_found',
  'refresh_token_already_used',
  'bad_jwt',
  'no_authorization',
  'user_not_found',
])

export function classifyNewPasswordError(error: unknown): NewPasswordFailure {
  if (isAuthSessionMissingError(error)) return { kind: 'link' }
  if (isAuthError(error)) {
    if (error.code && LINK_ERROR_CODES.has(error.code)) return { kind: 'link' }
    if (error.status === 401 || error.status === 403) return { kind: 'link' }
  }
  const failure = classifyPasswordChangeError(error)
  if (failure.kind !== 'field') return failure
  // Les refus sur le mot de passe actuel sont écartés plus haut : il ne reste que « nouveau ».
  return failure.field === 'next' ? { kind: 'field', field: 'next', message: failure.message } : { kind: 'link' }
}

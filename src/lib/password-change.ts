/**
 * Changement de mot de passe depuis Paramètres > Profil (BAR-843, écrans 13 à 15).
 *
 * Le mot de passe actuel est vérifié par Supabase Auth, côté serveur (avis de Charles,
 * BAR-844) : `updateUser({ password, current_password })` avec le réglage
 * `security_update_password_require_current_password` actif (BAR-845). Jamais de
 * `signInWithPassword`, ni comme vérification, ni comme repli : il ouvrirait une seconde
 * session et compterait dans la limite de tentatives de l'écran de connexion.
 *
 * Ordre (spec révision 2) : contrôles locaux, puis confirmation, puis appel au serveur.
 */
import { isAuthError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'
import { isOfflineError } from '@/lib/network-errors'

/** Longueur minimale (A3), alignée sur le réglage Auth « longueur minimale » (BAR-842). */
export const PASSWORD_MIN_LENGTH = 8

export const PASSWORD_MESSAGES = {
  currentRequired: 'Saisissez votre mot de passe actuel.',
  currentInvalid: 'Mot de passe actuel incorrect.',
  tooShort: `Au moins ${PASSWORD_MIN_LENGTH} caractères.`,
  mismatch: 'Les deux mots de passe ne correspondent pas.',
  same: 'Le nouveau mot de passe doit être différent de l’actuel.',
  weak: 'Ce mot de passe est trop facile à deviner. Choisissez-en un plus long ou moins courant.',
  rateLimited: 'Trop de tentatives. Réessayez dans quelques minutes.',
  reauthenticationNeeded: 'Par sécurité, déconnectez-vous puis reconnectez-vous avant de changer votre mot de passe.',
} as const

export type PasswordField = 'current' | 'next' | 'confirm'

export interface PasswordChangeInput {
  current: string
  next: string
  confirm: string
}

export type PasswordFieldErrors = Partial<Record<PasswordField, string>>

/** Ordre des champs à l'écran : le focus va sur le premier champ en erreur. */
export const PASSWORD_FIELDS: readonly PasswordField[] = ['current', 'next', 'confirm']

/**
 * Règles du nouveau mot de passe, communes au changement depuis le profil et à la
 * réinitialisation par e-mail (BAR-1182) : longueur minimale et confirmation identique.
 * Les mots de passe ne sont jamais rognés.
 */
export function validateNewPassword(next: string, confirm: string): Pick<PasswordFieldErrors, 'next' | 'confirm'> {
  const errors: Pick<PasswordFieldErrors, 'next' | 'confirm'> = {}
  if (next.length < PASSWORD_MIN_LENGTH) errors.next = PASSWORD_MESSAGES.tooShort
  if (confirm !== next) errors.confirm = PASSWORD_MESSAGES.mismatch
  return errors
}

/**
 * Contrôles faits dans le navigateur, avant la confirmation : on ne confirme pas une
 * action qui va échouer. Les mots de passe ne sont jamais rognés.
 */
export function validatePasswordChange({ current, next, confirm }: PasswordChangeInput): PasswordFieldErrors {
  const errors: PasswordFieldErrors = validateNewPassword(next, confirm)
  if (!current) errors.current = PASSWORD_MESSAGES.currentRequired
  if (!errors.next && next === current) errors.next = PASSWORD_MESSAGES.same
  return errors
}

/**
 * Refus du serveur, traduit pour l'écran :
 * - `field` : message sous un champ (le focus y va) ;
 * - `form` : message général en tête du formulaire (écran 14 bis) ;
 * - `retry` : hors connexion, erreur serveur ou refus inconnu → notification « Réessayer ».
 *   `offline` : hors ligne avéré (écran 16) ; sinon, « L'enregistrement n'a pas abouti ».
 * La saisie est gardée dans tous les cas.
 */
export type PasswordChangeFailure =
  | { kind: 'field'; field: Exclude<PasswordField, 'confirm'>; message: string }
  | { kind: 'form'; message: string }
  | { kind: 'retry'; offline: boolean }

/**
 * Le message affiché dépend du code d'erreur d'Auth, jamais de son texte : sans mot de
 * passe actuel ou avec un faux, Auth renvoie le même message (HTTP 400). Le code d'un
 * mot de passe actuel faux est `current_password_invalid` (rejeu BAR-862) ;
 * `current_password_mismatch`, nom de la constante côté serveur, reste accepté.
 */
export function classifyPasswordChangeError(error: unknown): PasswordChangeFailure {
  const code = isAuthError(error) ? error.code : undefined
  const status = isAuthError(error) ? error.status : undefined
  switch (code) {
    case 'current_password_invalid':
    case 'current_password_mismatch':
      return { kind: 'field', field: 'current', message: PASSWORD_MESSAGES.currentInvalid }
    case 'current_password_required':
      return { kind: 'field', field: 'current', message: PASSWORD_MESSAGES.currentRequired }
    case 'same_password':
      return { kind: 'field', field: 'next', message: PASSWORD_MESSAGES.same }
    case 'weak_password':
      return { kind: 'field', field: 'next', message: PASSWORD_MESSAGES.weak }
    case 'over_request_rate_limit':
      return { kind: 'form', message: PASSWORD_MESSAGES.rateLimited }
    // « Secure password change » actif et session de plus de 24 h : inactif en test et en prod
    // (BAR-845), traité au cas où il serait activé.
    case 'reauthentication_needed':
      return { kind: 'form', message: PASSWORD_MESSAGES.reauthenticationNeeded }
  }
  if (status === 429) return { kind: 'form', message: PASSWORD_MESSAGES.rateLimited }
  return { kind: 'retry', offline: isOfflineError(error) }
}

/**
 * Notification après le changement (Zoé, BAR-948) : Supabase Auth ferme aussi les sessions
 * des autres appareils quand le mot de passe change (`LogoutAllExceptMe`, BAR-844).
 */
export const PASSWORD_CHANGED_MESSAGE = 'Mot de passe changé. Vos autres appareils sont déconnectés.'

/** Change le mot de passe du compte connecté. Lève l'erreur d'Auth telle quelle. */
export async function changePassword(current: string, next: string): Promise<void> {
  if (isE2EMode()) return
  const { error } = await supabase.auth.updateUser({ password: next, current_password: current })
  if (error) throw error
}

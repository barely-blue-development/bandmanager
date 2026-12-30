/**
 * Membres du groupe, gérés par son admin (Paramètres › Utilisateurs) : ajout d'une fiche
 * (BAR-1191), statut, rôle et couleur.
 *
 * Les droits sont posés par la base : seul un admin actif écrit dans `app_users`, et seulement
 * dans son groupe (« Admins can manage all users » et la politique restrictive `band_isolation`,
 * BAR-1168). Le front n'envoie jamais le groupe (G18) : la base prend son défaut,
 * `current_band_id()`, le groupe de l'admin connecté.
 *
 * L'app n'envoie aucune invitation : l'admin transmet lui-même l'adresse du groupe. Le membre se
 * connecte ensuite par Google ou par e-mail avec l'adresse saisie ici.
 */
import { supabase } from '@/lib/supabase'
import type { AppUser } from '@/lib/app-users'
import { PROFILE_SAVE_MESSAGES, validateDisplayName, type E2EProfileOverrides, type FieldValidation } from '@/lib/profile'
import { isOfflineError } from '@/lib/network-errors'
import {
  E2E_OTHER_BAND_EMAIL,
  E2E_PROFILE_KEY,
  e2eStorageGet,
  e2eStorageSet,
  getE2EAppUser,
  getE2EMembers,
  isE2EMode,
  newE2EMember,
  setE2EMembers,
} from '@/lib/e2e'

export type MemberRole = NonNullable<AppUser['role']>

/** Longueur maximale d'une adresse (RFC 5321), comme `creer_groupe` (BAR-1193). */
export const MEMBER_EMAIL_MAX_LENGTH = 254

/**
 * Textes du formulaire « Ajouter un membre ». `emailTaken` est le même que l'adresse ait déjà une
 * fiche dans ce groupe ou dans un autre (G2) : il ne dit pas qu'un autre groupe existe.
 */
export const ADD_MEMBER_MESSAGES = {
  emailRequired: 'Saisissez l’adresse e-mail.',
  emailInvalid: 'Adresse e-mail invalide.',
  emailTaken: 'Cette adresse ne peut pas être ajoutée. Vérifiez-la ou utilisez-en une autre.',
  nameRejected: PROFILE_SAVE_MESSAGES.invalid.name,
  forbidden: 'Ajout refusé\u00a0: vous n’avez pas les droits nécessaires.',
  offline: 'Pas de connexion. Vérifiez votre accès à Internet, puis réessayez.',
  unavailable: 'L’ajout n’a pas abouti. Réessayez dans un instant.',
} as const

// Espaces (début, fin, milieu, insécables) et caractères invisibles d'un copier-coller.
const BLANKS = /[\s\u200b-\u200d\u2060\ufeff]+/g

/**
 * Adresse saisie → adresse enregistrée : sans aucun espace et en minuscules. Supabase Auth range
 * l'adresse du compte en minuscules, et la fiche se retrouve par égalité exacte
 * (`fetchAppUserByEmail`) : « Max@Exemple.fr » s'enregistre donc « max@exemple.fr ».
 */
export function normalizeMemberEmail(raw: string): string {
  return raw.replace(BLANKS, '').toLowerCase()
}

// Une seule arobase, une partie locale et un domaine avec au moins un point, sans espace.
const EMAIL_SHAPE = /^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/

/** Adresse saisie → adresse à enregistrer (normalisée), ou le message à afficher sous le champ. */
export function validateMemberEmail(raw: string): FieldValidation<string> {
  const value = normalizeMemberEmail(raw)
  if (!value) return { ok: false, message: ADD_MEMBER_MESSAGES.emailRequired }
  if (value.length > MEMBER_EMAIL_MAX_LENGTH || !EMAIL_SHAPE.test(value)) {
    return { ok: false, message: ADD_MEMBER_MESSAGES.emailInvalid }
  }
  return { ok: true, value }
}

export interface NewMemberInput {
  name: string
  email: string
  role: MemberRole
}

export type NewMemberErrors = Partial<Record<'name' | 'email', string>>

/** Saisie du formulaire → fiche à enregistrer (nom sans espaces autour, adresse normalisée), ou les erreurs. */
export function validateNewMember(input: NewMemberInput): { ok: true; value: NewMemberInput } | { ok: false; errors: NewMemberErrors } {
  const name = validateDisplayName(input.name)
  const email = validateMemberEmail(input.email)
  if (name.ok && email.ok) return { ok: true, value: { name: name.value, email: email.value, role: input.role } }
  return {
    ok: false,
    errors: {
      ...(name.ok ? {} : { name: name.message }),
      ...(email.ok ? {} : { email: email.message }),
    },
  }
}

/**
 * - `added` : fiche active créée dans le groupe de l'admin ;
 * - `email_taken` : l'adresse a déjà une fiche, dans ce groupe ou dans un autre (G2 : une adresse
 *   n'appartient qu'à un groupe). La clé primaire `app_users.email` vaut pour toute la base.
 */
export type AddMemberResult = { status: 'added'; member: AppUser } | { status: 'email_taken' }

const errorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : undefined

/**
 * Crée la fiche d'un membre, active, dans le groupe de l'admin connecté. La saisie doit avoir
 * passé `validateNewMember`. Lève l'erreur de la base pour tout autre refus
 * (`classifyAddMemberError`).
 */
export async function addMember(input: NewMemberInput): Promise<AddMemberResult> {
  const row = { email: input.email, name: input.name, role: input.role, is_active: true }

  if (isE2EMode()) {
    const members = getE2EMembers()
    const taken = [getE2EAppUser().email, ...members.map((m) => m.email), E2E_OTHER_BAND_EMAIL]
    if (taken.some((email) => normalizeMemberEmail(email) === row.email)) return { status: 'email_taken' }
    const member = newE2EMember(row)
    setE2EMembers([...members, member])
    return { status: 'added', member }
  }

  const { data, error } = await supabase.from('app_users').insert(row).select('*').single()
  if (error) {
    // 23505 : clé primaire `app_users_pkey`, unique dans toute la base. Même réponse que la fiche
    // soit visible par l'admin (son groupe) ou non (un autre groupe).
    if (errorCode(error) === '23505') return { status: 'email_taken' }
    throw error
  }
  return { status: 'added', member: data as AppUser }
}

/**
 * Contrainte de l'adresse en base (BAR-1316) : en minuscules, sans caractère blanc. Elle répond
 * 23514, comme celle du nom : seul le message de la base, qui la nomme, les distingue.
 */
const EMAIL_CONSTRAINT = 'app_users_email_normalisee'

const errorMessage = (error: unknown): string => {
  const message = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
  return typeof message === 'string' ? message : ''
}

/**
 * Échec d'un ajout (hors adresse déjà inscrite) → ce que montre le formulaire, la saisie gardée :
 * - `email` : contrainte de l'adresse (23514 sur `app_users_email_normalisee`). Le formulaire
 *   normalise l'adresse avant l'envoi : c'est un écart entre sa normalisation et celle de la base ;
 * - `name` : contrainte du nom (autre 23514, ou 23502), le même écart pour le nom ;
 * - `form` : droits refusés (42501 : plus admin, ou compte désactivé entre-temps), hors ligne
 *   avéré, ou tout autre échec.
 */
export type AddMemberFailure =
  | { field: 'email'; message: string }
  | { field: 'name'; message: string }
  | { field: 'form'; message: string }

export function classifyAddMemberError(error: unknown): AddMemberFailure {
  if (isOfflineError(error)) return { field: 'form', message: ADD_MEMBER_MESSAGES.offline }
  switch (errorCode(error)) {
    case '23514':
      if (errorMessage(error).includes(EMAIL_CONSTRAINT)) {
        return { field: 'email', message: ADD_MEMBER_MESSAGES.emailInvalid }
      }
      return { field: 'name', message: ADD_MEMBER_MESSAGES.nameRejected }
    case '23502':
      return { field: 'name', message: ADD_MEMBER_MESSAGES.nameRejected }
    case '42501':
      return { field: 'form', message: ADD_MEMBER_MESSAGES.forbidden }
    default:
      return { field: 'form', message: ADD_MEMBER_MESSAGES.unavailable }
  }
}

// ---------------------------------------------------------------------------
// Statut, rôle et couleur d'un membre (réservés aux admins par la base)
// ---------------------------------------------------------------------------

type MemberPatch = Partial<Pick<AppUser, 'is_active' | 'role' | 'color'>>

/** Harnais E2E : la fiche du compte connecté garde ses valeurs dans le profil simulé. */
function updateE2EMember(email: string, patch: MemberPatch) {
  if (email === getE2EAppUser().email) {
    e2eStorageSet<E2EProfileOverrides>(E2E_PROFILE_KEY, { ...e2eStorageGet<E2EProfileOverrides>(E2E_PROFILE_KEY, {}), ...patch })
    return
  }
  setE2EMembers(getE2EMembers().map((m) => (m.email === email ? { ...m, ...patch } : m)))
}

async function updateMember(email: string, patch: MemberPatch) {
  if (isE2EMode()) {
    updateE2EMember(email, patch)
    return
  }
  const { error } = await supabase
    .from('app_users')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('email', email)
  if (error) throw error
}

export function setMemberActive(email: string, isActive: boolean) {
  return updateMember(email, { is_active: isActive })
}

export function setMemberRole(email: string, role: MemberRole) {
  return updateMember(email, { role })
}

export function setMemberColor(email: string, color: string) {
  return updateMember(email, { color })
}

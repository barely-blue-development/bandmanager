/**
 * Profil du membre connecté (BAR-843, Paramètres > Profil, spec BAR-838 révision 2).
 *
 * Règles de saisie (nom, instruments), lecture de la connexion précédente, mise à jour
 * de sa propre fiche `app_users` et liste des administrateurs pour « Mes données ».
 * Le téléphone a son propre module (`phone.ts`), les couleurs aussi (`member-colors.ts`).
 */
import type { User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { E2E_ADMINS_KEY, E2E_PREVIOUS_LOGIN_KEY, E2E_PROFILE_KEY, e2eStorageGet, e2eStorageSet, isE2EMode } from '@/lib/e2e'
import { memberDisplayName, type AppUser } from '@/lib/app-users'
import { PARIS_TIME_ZONE } from '@/lib/paris-time'
import { PHONE_ERROR_MESSAGE } from '@/lib/phone'
import type { Database } from '@/types/supabase'

const NBSP = '\u00a0'

/**
 * Colonnes ajoutées par la migration de BAR-842 (Karim) : `app_users.instruments`,
 * `app_users.phone` et `app_user_identities.previous_login_at`. Tant que
 * `src/types/supabase.ts` n'est pas régénéré avec elles, elles sont déclarées ici,
 * et seulement ici. À retirer au profit des types générés à la fusion de BAR-842.
 */
export interface ProfileColumns {
  instruments: string[] | null
  phone: string | null
}

export type ProfileAppUser = AppUser & Partial<ProfileColumns>

type IdentityRow = Database['public']['Tables']['app_user_identities']['Row'] & {
  previous_login_at?: string | null
}

type AppUserUpdate = Database['public']['Tables']['app_users']['Update']

// ---------------------------------------------------------------------------
// Nom affiché (écrans 07 et 08)
// ---------------------------------------------------------------------------

/** Longueur maximale du nom, alignée sur la contrainte SQL de BAR-842 (A5). */
export const NAME_MAX_LENGTH = 40

export const NAME_EMPTY_MESSAGE = 'Le nom ne peut pas être vide.'

export type FieldValidation<T> = { ok: true; value: T } | { ok: false; message: string }

/** Nom saisi → nom enregistré : espaces de début et de fin retirés, 1 à 40 caractères. */
export function validateDisplayName(raw: string): FieldValidation<string> {
  const value = raw.trim()
  if (!value) return { ok: false, message: NAME_EMPTY_MESSAGE }
  if (value.length > NAME_MAX_LENGTH) return { ok: false, message: `${NAME_MAX_LENGTH} caractères au plus.` }
  return { ok: true, value }
}

// ---------------------------------------------------------------------------
// Instrument(s) (écrans 09 et 10)
// ---------------------------------------------------------------------------

/** Puces proposées, dans l'ordre de la maquette ; « Autre » s'ajoute à la fin. */
export const INSTRUMENT_OPTIONS = ['Chant', 'Guitare', 'Basse', 'Batterie', 'Claviers', 'Son', 'Lumière', 'Manager'] as const

/** Longueur maximale de « Autre », alignée sur la contrainte SQL de BAR-842 (A5). */
export const OTHER_INSTRUMENT_MAX_LENGTH = 30

/** Nombre maximal d'instruments, aligné sur la contrainte SQL de BAR-842. */
export const INSTRUMENTS_MAX = 10

export const OTHER_INSTRUMENT_EMPTY_MESSAGE = `Précisez l’instrument ou désélectionnez «${NBSP}Autre${NBSP}».`

export const INSTRUMENTS_TOO_MANY_MESSAGE = `${INSTRUMENTS_MAX} instruments au plus.`

const optionMatching = (value: string) =>
  INSTRUMENT_OPTIONS.find((option) => option.localeCompare(value.trim(), 'fr', { sensitivity: 'base' }) === 0)

/**
 * Liste enregistrée → état des puces : les instruments proposés, et le premier
 * instrument hors liste, qui remplit « Autre » (un seul instrument libre).
 */
export function splitInstruments(list: readonly string[] | null | undefined): {
  selected: string[]
  other: string | null
} {
  const selected = new Set<string>()
  let other: string | null = null
  for (const value of list ?? []) {
    const option = optionMatching(value)
    if (option) selected.add(option)
    else if (other === null && value.trim()) other = value.trim()
  }
  return { selected: INSTRUMENT_OPTIONS.filter((option) => selected.has(option)), other }
}

/**
 * Puces + « Autre » → liste enregistrée : instruments proposés dans l'ordre de la
 * liste, puis « Autre » tel que saisi (espaces retirés). Aucune sélection est permis.
 * Un « Autre » qui reprend un instrument proposé (« guitare ») compte pour la puce.
 */
export function buildInstruments(
  selected: Iterable<string>,
  otherChecked: boolean,
  otherText: string
): FieldValidation<string[]> {
  const chosen = new Set(selected)
  const other = otherText.trim()
  if (otherChecked && !other) return { ok: false, message: OTHER_INSTRUMENT_EMPTY_MESSAGE }
  if (other.length > OTHER_INSTRUMENT_MAX_LENGTH) {
    return { ok: false, message: `${OTHER_INSTRUMENT_MAX_LENGTH} caractères au plus.` }
  }
  const otherOption = otherChecked ? optionMatching(other) : undefined
  if (otherOption) chosen.add(otherOption)
  const value: string[] = INSTRUMENT_OPTIONS.filter((option) => chosen.has(option))
  if (otherChecked && !otherOption) value.push(other)
  return validateInstrumentList(value)
}

/**
 * Liste prête à enregistrer → mêmes règles que la contrainte `app_users_instruments_check`
 * de la base (BAR-842) : 10 instruments au plus, chacun non vide et de 30 caractères au
 * plus. Les puces actuelles plafonnent à 9 ; le contrôle garde le formulaire juste si la
 * liste s'allonge.
 */
export function validateInstrumentList(list: readonly string[]): FieldValidation<string[]> {
  if (list.length > INSTRUMENTS_MAX) return { ok: false, message: INSTRUMENTS_TOO_MANY_MESSAGE }
  for (const value of list) {
    if (!value.trim()) return { ok: false, message: OTHER_INSTRUMENT_EMPTY_MESSAGE }
    if (value.length > OTHER_INSTRUMENT_MAX_LENGTH) {
      return { ok: false, message: `${OTHER_INSTRUMENT_MAX_LENGTH} caractères au plus.` }
    }
  }
  return { ok: true, value: [...list] }
}

/** Instruments affichés sur une ligne (« Guitare, Chant »), chaîne vide s'il n'y en a pas. */
export function formatInstruments(list: readonly string[] | null | undefined): string {
  return (list ?? []).filter((value) => value.trim()).join(', ')
}

// ---------------------------------------------------------------------------
// Enregistrement de sa propre fiche
// ---------------------------------------------------------------------------

export interface ProfilePatch {
  name?: string
  instruments?: string[]
  phone?: string | null
}

/** Champ enregistré par un formulaire du profil : un seul par envoi. */
export type ProfileField = keyof ProfilePatch

/** Valeurs modifiées en mode E2E (harnais `?__e2e`), relues par `getE2EAppUser()`. */
export type E2EProfileOverrides = ProfilePatch & Partial<Pick<AppUser, 'color' | 'role'>>

/** Code de l'erreur levée quand la mise à jour ne touche aucune ligne (droits de la base). */
export const PROFILE_NOT_UPDATED = 'profile_not_updated'

/**
 * Met à jour la fiche du membre connecté. Les droits sont posés par la base : un
 * membre ne modifie que sa propre fiche, et ni sa couleur, ni son rôle, ni son statut
 * (`app_users_protect_sensitive_columns`, BAR-842). `updated_at` est tenu par un trigger.
 * Lève l'erreur de PostgREST (avec son `code`) si la base refuse, et une erreur de code
 * `PROFILE_NOT_UPDATED` si aucune ligne n'est modifiée.
 */
export async function updateOwnProfile(email: string, patch: ProfilePatch): Promise<void> {
  if (isE2EMode()) {
    e2eStorageSet<E2EProfileOverrides>(E2E_PROFILE_KEY, { ...e2eStorageGet<E2EProfileOverrides>(E2E_PROFILE_KEY, {}), ...patch })
    return
  }
  // BAR-842 : `instruments` et `phone` ne sont pas encore dans les types générés.
  const { data, error } = await supabase
    .from('app_users')
    .update(patch as AppUserUpdate)
    .eq('email', email)
    .select('email')
  if (error) throw error
  if (!data || data.length === 0) throw Object.assign(new Error('Profil non mis à jour.'), { code: PROFILE_NOT_UPDATED })
}

/**
 * Messages d'un refus de la base, sans code brut. Les contraintes (23514) reprennent les
 * règles du formulaire, que la saisie a déjà passées : le refus signale un écart entre le
 * navigateur et la base, et le message redit la règle.
 */
export const PROFILE_SAVE_MESSAGES = {
  invalid: {
    name: `Nom refusé${NBSP}: de 1 à ${NAME_MAX_LENGTH} caractères.`,
    instruments: `Instruments refusés${NBSP}: ${INSTRUMENTS_MAX} au plus, de 1 à ${OTHER_INSTRUMENT_MAX_LENGTH} caractères chacun.`,
    phone: PHONE_ERROR_MESSAGE,
  } satisfies Record<ProfileField, string>,
  forbidden: `Modification refusée${NBSP}: vous n’avez pas les droits nécessaires. Si c’est une erreur, parlez-en à un administrateur du groupe.`,
} as const

/**
 * Échec d'enregistrement → ce que montre le formulaire (même découpage que le mot de passe,
 * `classifyPasswordChangeError`) ; la saisie est gardée dans tous les cas :
 * - `field` : message sous le champ, qui reçoit le focus ;
 * - `form` : message général en tête du formulaire ;
 * - `retry` : réseau, serveur, refus inconnu → notification « Réessayer » (écran 16).
 */
export type ProfileSaveFailure = { kind: 'field'; message: string } | { kind: 'form'; message: string } | { kind: 'retry' }

const errorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : undefined

/**
 * Codes de PostgreSQL relayés par PostgREST : 23514 (contrainte CHECK : nom, instruments,
 * téléphone), 23502 (NOT NULL : nom absent), 42501 (droit refusé, par exemple la couleur,
 * réservée aux admins). Aucune ligne modifiée compte comme un droit refusé.
 */
export function classifyProfileSaveError(error: unknown, field: ProfileField): ProfileSaveFailure {
  switch (errorCode(error)) {
    case '23514':
    case '23502': {
      const message = PROFILE_SAVE_MESSAGES.invalid[field]
      // Les instruments n'ont pas un champ unique sous lequel placer le message.
      return field === 'instruments' ? { kind: 'form', message } : { kind: 'field', message }
    }
    case '42501':
    case PROFILE_NOT_UPDATED:
      return { kind: 'form', message: PROFILE_SAVE_MESSAGES.forbidden }
    default:
      return { kind: 'retry' }
  }
}

// ---------------------------------------------------------------------------
// Connexion précédente (A1)
// ---------------------------------------------------------------------------

/** Plus récente des connexions précédentes, toutes identités du membre confondues. */
export function latestPreviousLogin(rows: ReadonlyArray<{ previous_login_at?: string | null }>): string | null {
  let latest: { iso: string; time: number } | null = null
  for (const row of rows) {
    const iso = row.previous_login_at
    if (!iso) continue
    const time = new Date(iso).getTime()
    if (Number.isNaN(time)) continue
    if (!latest || time > latest.time) latest = { iso, time }
  }
  return latest?.iso ?? null
}

/**
 * Connexion précédente du membre : `app_user_identities.previous_login_at`, tenue par
 * un trigger de la base (BAR-842). `last_login_at` ne convient pas : `AuthContext` la
 * réécrit à chaque ouverture de l'appli, elle vaudrait toujours « à l'instant ».
 */
export async function fetchPreviousLogin(email: string): Promise<string | null> {
  if (isE2EMode()) return e2eStorageGet<string | null>(E2E_PREVIOUS_LOGIN_KEY, null)
  const { data, error } = await supabase.from('app_user_identities').select('*').eq('email', email)
  if (error) throw error
  return latestPreviousLogin((data ?? []) as IdentityRow[])
}

const PARIS_PARTS = new Intl.DateTimeFormat('fr-FR', {
  timeZone: PARIS_TIME_ZONE,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h23',
})

const PARIS_CALENDAR_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: PARIS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const DAY_MS = 24 * 60 * 60 * 1000

function parisParts(instant: Date) {
  const parts = PARIS_PARTS.formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return {
    day: get('day'),
    month: get('month'),
    year: get('year'),
    hour: String(Number(get('hour'))),
    minute: get('minute'),
  }
}

/** Jour calendaire de Paris d'un instant, en jours depuis l'époque (pour compter les jours d'écart). */
function parisDayNumber(instant: Date): number {
  const parts = PARIS_CALENDAR_DAY.formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value)
  return Date.UTC(get('year'), get('month') - 1, get('day')) / DAY_MS
}

/**
 * Connexion précédente à l'heure de Paris (BAR-335), courte pour tenir à 375 px :
 * « Aujourd’hui, 9 h 05 », « Hier, 22 h 14 », « 12 déc., 18 h 30 » (année ajoutée si
 * elle diffère de celle de `now`). Espaces insécables autour du « h ». Sans valeur :
 * « Aucune ». `now` est un paramètre : les tests ne dépendent pas de la date du jour.
 */
export function formatPreviousLogin(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return 'Aucune'
  const instant = new Date(iso)
  if (Number.isNaN(instant.getTime())) return 'Aucune'
  const parts = parisParts(instant)
  const time = `${parts.hour}${NBSP}h${NBSP}${parts.minute}`
  const daysAgo = parisDayNumber(now) - parisDayNumber(instant)
  if (daysAgo === 0) return `Aujourd’hui, ${time}`
  if (daysAgo === 1) return `Hier, ${time}`
  const year = parts.year === parisParts(now).year ? '' : ` ${parts.year}`
  return `${parts.day} ${parts.month}${year}, ${time}`
}

// ---------------------------------------------------------------------------
// Moyens de connexion
// ---------------------------------------------------------------------------

export interface SignInMethods {
  google: boolean
  email: boolean
}

/**
 * Identités du compte Supabase Auth. `email` = le compte a un mot de passe : c'est la
 * condition d'affichage de « Changer mon mot de passe » (avis de Charles, BAR-844). Un
 * compte Google seul n'a pas de mot de passe à vérifier : l'interface ne lui en propose pas.
 */
export function signInMethods(user: Pick<User, 'identities' | 'app_metadata'> | null | undefined): SignInMethods {
  const providers = new Set<string>((user?.identities ?? []).map((identity) => identity.provider))
  if (providers.size === 0) {
    const fromMetadata = user?.app_metadata?.providers
    if (Array.isArray(fromMetadata)) fromMetadata.forEach((provider) => providers.add(String(provider)))
  }
  return { google: providers.has('google'), email: providers.has('email') }
}

/** Libellé de la ligne « Connexion ». */
export function signInMethodsLabel(methods: SignInMethods): string | null {
  if (methods.google && methods.email) return 'Google · E-mail'
  if (methods.google) return 'Google'
  if (methods.email) return 'E-mail et mot de passe'
  return null
}

// ---------------------------------------------------------------------------
// Mes données (écrans 18 et 18 bis)
// ---------------------------------------------------------------------------

export interface GroupAdmin {
  email: string
  name: string | null
}

/** Administrateurs actifs du groupe, hors le membre connecté. */
export async function listOtherActiveAdmins(selfEmail: string): Promise<GroupAdmin[]> {
  if (isE2EMode()) return e2eStorageGet<GroupAdmin[]>(E2E_ADMINS_KEY, [])
  const { data, error } = await supabase
    .from('app_users')
    .select('email, name')
    .eq('role', 'admin')
    .eq('is_active', true)
    .neq('email', selfEmail)
    .order('name', { ascending: true })
  if (error) throw error
  return data ?? []
}

export const DATA_REQUEST_SUBJECT = 'BandManager — demande concernant mes données'

/**
 * Lien `mailto:` prérempli vers un administrateur. Objet et corps sont encodés
 * (`encodeURIComponent`), retours à la ligne en `\r\n` (RFC 6068).
 */
export function buildDataRequestMailto(admin: GroupAdmin, me: Pick<AppUser, 'name' | 'email'>): string {
  const firstName = admin.name?.trim().split(/\s+/)[0]
  const body = [
    firstName ? `Bonjour ${firstName},` : 'Bonjour,',
    '',
    'Je souhaite recevoir une copie de mes données BandManager / la suppression de mes données BandManager (rayez la mention inutile).',
    '',
    `${memberDisplayName(me)} — ${me.email}`,
  ].join('\r\n')
  return `mailto:${admin.email}?subject=${encodeURIComponent(DATA_REQUEST_SUBJECT)}&body=${encodeURIComponent(body)}`
}

import type { User } from '@supabase/supabase-js'
import type { AppUser, AppUserProfile } from '@/lib/app-users'
import type { Band } from '@/lib/bands'
import type { E2EProfileOverrides } from '@/lib/profile'

const E2E_SESSION_KEY = 'bm_e2e'

export function isE2EMode() {
  if (!import.meta.env.DEV) return false

  try {
    const url = new URL(window.location.href)
    if (url.searchParams.has('__e2e')) {
      window.sessionStorage.setItem(E2E_SESSION_KEY, '1')
    }
    return window.sessionStorage.getItem(E2E_SESSION_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Groupe des données du harnais E2E (multi-groupe, BAR-1168) : toutes les lignes
 * simulées appartiennent à ce groupe (Barely Blue côté front, BAR-1173).
 */
export const E2E_BAND_ID = '00000000-0000-0000-0000-0000000000b1'

/**
 * Champs du profil modifiés dans le harnais (Paramètres > Profil, BAR-843). `{ "is_active": false }`
 * simule un compte refusé : « Accès refusé », puis « Réessayer » relit la fiche (BAR-1191).
 */
export const E2E_PROFILE_KEY = 'bm_e2e_profile'
/** Connexion précédente du harnais (ISO), absente par défaut (« Aucune »). */
export const E2E_PREVIOUS_LOGIN_KEY = 'bm_e2e_previous_login'
/** Moyens de connexion du compte du harnais (`['email']` par défaut, `['google']`…). */
export const E2E_SIGN_IN_PROVIDERS_KEY = 'bm_e2e_providers'
/** Autres administrateurs actifs, pour « Mes données » (aucun par défaut). */
export const E2E_ADMINS_KEY = 'bm_e2e_admins'
/**
 * Lecture du profil en échec (réseau, serveur) tant que la clé vaut `true` : l'appli affiche
 * l'écran 05 au lieu des pages (BAR-843). Retirer la clé puis « Réessayer » relit le profil.
 */
export const E2E_PROFILE_LOAD_ERROR_KEY = 'bm_e2e_profile_load_error'

/**
 * Erreur de la lecture du profil tant que la clé de l'écran 05 est posée, sinon `null` : la même
 * pour la lecture au démarrage et pour « Réessayer ». Ce n'est pas un fetch rejeté : l'écran 05
 * affiche le texte serveur, et « Vérifiez votre connexion » seulement si le navigateur se dit
 * hors ligne (`isOfflineError`, BAR-998).
 */
export function getE2EProfileLoadError(): Error | null {
  if (e2eStorageGet<boolean>(E2E_PROFILE_LOAD_ERROR_KEY, false) !== true) return null
  return new Error('E2E : lecture du profil en échec')
}

export function getE2EUser(): User {
  // Compte e-mail + mot de passe par défaut : la page Profil propose « Changer mon mot de passe » (BAR-843).
  const providers = e2eStorageGet<string[]>(E2E_SIGN_IN_PROVIDERS_KEY, ['email'])
  return {
    id: '00000000-0000-0000-0000-000000000001',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'e2e@example.com',
    app_metadata: { provider: providers[0], providers },
    user_metadata: { full_name: 'E2E User' },
    created_at: new Date().toISOString(),
    identities: providers.map((provider) => ({ provider })),
    factors: [],
  } as unknown as User
}

/**
 * Groupe du compte du harnais (multi-groupe, BAR-1173) : Barely Blue, le groupe de
 * `band-manager.org` et de `localhost` sans `?groupe=`. Aucune redirection dans le harnais.
 */
export const E2E_BAND: Band = {
  id: E2E_BAND_ID,
  slug: 'barely-blue',
  name: 'Barely Blue',
}

export function getE2EAppUser(): AppUserProfile {
  return {
    // Comme le défaut de la base (`current_band_id()`) : le groupe du compte du harnais.
    band_id: E2E_BAND_ID,
    email: 'e2e@example.com',
    name: 'E2E User',
    role: 'admin',
    is_active: true,
    color: null,
    instruments: [],
    phone: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...e2eStorageGet<E2EProfileOverrides>(E2E_PROFILE_KEY, {}),
    band: E2E_BAND,
  }
}

/**
 * Membres actifs du harnais (lot 5, BAR-413) : le membre connecté et quatre autres, pour
 * que la participation d'un vote anonyme se lise comme en vrai (« 2/5 ont voté »).
 */
export const E2E_OTHER_MEMBERS = [
  { email: 'leo@example.com', name: 'Léo' },
  { email: 'max@example.com', name: 'Max' },
  { email: 'nina@example.com', name: 'Nina' },
  { email: 'sam@example.com', name: 'Sam' },
] as const

/**
 * Fiches ajoutées dans le harnais depuis Paramètres › Utilisateurs (BAR-1191), en plus de celle
 * du compte connecté. Aucune par défaut : les autres pages du harnais ne changent pas.
 */
export const E2E_MEMBERS_KEY = 'bm_e2e_members'

/**
 * Adresse qui a déjà une fiche dans un autre groupe (G2) : son ajout est refusé avec le même
 * message neutre qu'une adresse du groupe (BAR-1191).
 */
export const E2E_OTHER_BAND_EMAIL = 'ailleurs@example.com'

export function getE2EMembers(): AppUser[] {
  return e2eStorageGet<AppUser[]>(E2E_MEMBERS_KEY, [])
}

export function setE2EMembers(members: AppUser[]) {
  e2eStorageSet(E2E_MEMBERS_KEY, members)
}

/** Nouvelle fiche du harnais, active, dans le groupe du compte du harnais (le défaut de la base). */
export function newE2EMember(input: Pick<AppUser, 'email' | 'name' | 'role'>): AppUser {
  const now = new Date().toISOString()
  return {
    band_id: E2E_BAND_ID,
    email: input.email,
    name: input.name,
    role: input.role,
    is_active: true,
    color: null,
    instruments: [],
    phone: null,
    created_at: now,
    updated_at: now,
  }
}

export function e2eStorageGet<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function e2eStorageSet<T>(key: string, value: T) {
  window.localStorage.setItem(key, JSON.stringify(value))
}

export function e2eUuid() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  // Fallback (good enough for dev/tests)
  return `e2e-${Math.random().toString(16).slice(2)}-${Date.now()}`
}

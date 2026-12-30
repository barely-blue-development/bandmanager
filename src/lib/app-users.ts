import { supabase } from '@/lib/supabase'
import { toBand, type Band } from '@/lib/bands'
import { E2E_OTHER_MEMBERS, getE2EAppUser, getE2EMembers, getE2EProfileLoadError, isE2EMode } from '@/lib/e2e'
import type { Database } from '@/types/supabase'

export type AppUser = Database['public']['Tables']['app_users']['Row']

/**
 * Profil du compte connecté : sa fiche `app_users` et son groupe (`band_id` → `bands`, BAR-1173).
 * `band` vaut `null` (ou manque) quand le groupe n'est pas lisible : rien ne s'affiche alors, et
 * rien ne redirige. L'accès aux données ne dépend que de la RLS.
 */
export type AppUserProfile = AppUser & { band?: Band | null }

export interface AppUserWithAuthUid extends AppUser {
  auth_uid: string
}

export async function listAppUsers() {
  if (isE2EMode()) {
    // Le compte du harnais, puis les fiches ajoutées depuis Paramètres › Utilisateurs (BAR-1191).
    return [getE2EAppUser() as unknown as AppUser, ...getE2EMembers()]
  }

  const { data, error } = await supabase.from('app_users').select('*').order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as AppUser[]
}

export async function listAppUsersWithAuthUid(): Promise<AppUserWithAuthUid[]> {
  if (isE2EMode()) {
    return [{ ...getE2EAppUser(), auth_uid: '00000000-0000-0000-0000-000000000001' } as unknown as AppUserWithAuthUid]
  }

  const [usersRes, identitiesRes] = await Promise.all([
    supabase.from('app_users').select('*').order('created_at', { ascending: true }),
    supabase.from('app_user_identities').select('auth_uid, email'),
  ])
  if (usersRes.error) throw usersRes.error
  if (identitiesRes.error) throw identitiesRes.error

  const userMap = new Map((usersRes.data ?? []).map((u) => [u.email, u as AppUser]))
  return (identitiesRes.data ?? []).flatMap((i) => {
    const user = userMap.get(i.email)
    if (!user) return []
    return [{ ...user, auth_uid: i.auth_uid }]
  })
}

/**
 * Résultat de la lecture du profil applicatif du compte connecté (BAR-267).
 * - `found` : profil lu (actif ou non — `is_active` décide de l'accès) ;
 * - `not_found` : aucun profil pour cet e-mail → refus légitime ;
 * - `error` : erreur réseau / serveur → on ne sait pas, on ne doit pas refuser l'accès.
 */
export type AppUserLookup =
  | { status: 'found'; appUser: AppUserProfile }
  | { status: 'not_found' }
  | { status: 'error'; error: unknown }

/** Code PostgREST de `.single()` quand la requête ne renvoie pas exactement une ligne. */
const NO_SINGLE_ROW_CODE = 'PGRST116'
/** Code PostgREST d'une relation inconnue : base pas encore multi-groupe (pas de `bands`). */
const UNKNOWN_RELATIONSHIP_CODE = 'PGRST200'

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code
}

/**
 * Fiche du compte et son groupe en une seule requête (BAR-1173). Si la base n'a pas encore la
 * relation `app_users.band_id → bands` (mise en production dans le désordre), on relit la fiche
 * seule : le groupe reste inconnu, mais l'accès ne change pas.
 *
 * La relation est désignée par sa clé (`!app_users_band_id_fkey`) : PostgREST relie aussi
 * `app_users` et `bands` par trois tables de jonction (`custom_dictionary`,
 * `decision_participations`, `publication_votes`, dont les clés composites `(…, band_id)`
 * datent de BAR-1168). Sans la clé, il refuse l'embarquement (PGRST201) et aucun compte
 * n'entre dans l'app. Garde-fou sur le schéma réel : `src/test/rls/bar1173_embarquements.test.ts`.
 */
async function selectProfile(email: string) {
  const withBand = await supabase
    .from('app_users')
    .select('*, band:bands!app_users_band_id_fkey(id, slug, name)')
    .eq('email', email)
    .single()
  if (errorCode(withBand.error) !== UNKNOWN_RELATIONSHIP_CODE) return withBand
  return supabase.from('app_users').select('*').eq('email', email).single()
}

export async function fetchAppUserByEmail(email: string): Promise<AppUserLookup> {
  // Harnais E2E : `refreshAppUser()` relit le profil modifié dans le stockage local, ou échoue
  // tant que la clé de l'écran 05 est posée (BAR-843).
  if (isE2EMode()) {
    const e2eError = getE2EProfileLoadError()
    if (e2eError) return { status: 'error', error: e2eError }
    return { status: 'found', appUser: getE2EAppUser() }
  }
  try {
    const { data, error } = await selectProfile(email)
    if (error) {
      if (errorCode(error) === NO_SINGLE_ROW_CODE) return { status: 'not_found' }
      return { status: 'error', error }
    }
    if (!data) return { status: 'not_found' }
    const { band, ...row } = data as unknown as AppUser & { band?: unknown }
    return { status: 'found', appUser: { ...row, band: toBand(band) } }
  } catch (error) {
    return { status: 'error', error }
  }
}

/**
 * Rattache le compte Auth connecté à sa fiche (`app_user_identities`) : la RLS retrouve l'e-mail
 * du compte par cette ligne (`get_user_email()`, `current_band_id()`). Fait à chaque connexion,
 * et par « Réessayer » sur « Accès refusé » (BAR-1191) : tant que la fiche n'existe pas, la clé
 * étrangère vers `app_users` refuse la ligne. Un compte connecté avant d'être ajouté n'a donc
 * pas d'identité, et sans elle la RLS ne lui montre pas sa fiche, même une fois ajoutée.
 * Renvoie l'erreur sans la lever : la lecture de la fiche suit dans tous les cas.
 */
export async function upsertOwnIdentity(authUid: string, email: string): Promise<{ error: unknown }> {
  if (isE2EMode()) return { error: null }
  try {
    const now = new Date().toISOString()
    const { error } = await supabase
      .from('app_user_identities')
      .upsert({ auth_uid: authUid, email, last_login_at: now, updated_at: now }, { onConflict: 'auth_uid' })
    return { error: error ?? null }
  } catch (error) {
    return { error }
  }
}

/** Membre actif du groupe, avec les uid d'authentification qui lui sont rattachés (peut être vide). */
export interface ActiveMember {
  email: string
  name: string
  authUids: string[]
}

export interface ActiveMembersResult {
  members: ActiveMember[]
  /**
   * `true` quand la correspondance uid → membre est lisible pour tout le groupe
   * (admin, ou RLS élargie — cf. BAR-109). Sinon, seul le membre courant est identifiable :
   * on ne peut pas affirmer qu'un autre membre « n'a pas voté ».
   */
  identitiesComplete: boolean
}

/**
 * Libellé du rôle à l'écran (profil, en-tête) : jamais la valeur brute de la base
 * (« member », « admin »), spec BAR-838 § 2 et revue de Susan (BAR-947).
 */
export function roleLabel(role: AppUser['role'] | undefined): string {
  return role === 'admin' ? 'Administrateur' : 'Membre'
}

/** Nom affiché d'un membre : nom complet (sans espaces superflus), sinon partie locale de l'e-mail. */
export function memberDisplayName(user: Pick<AppUser, 'name' | 'email'>): string {
  const name = user.name?.trim()
  if (name) return name
  return user.email.split('@')[0]
}

export function buildActiveMembers(
  users: Pick<AppUser, 'email' | 'name' | 'is_active'>[],
  identities: { auth_uid: string; email: string }[]
): ActiveMembersResult {
  const active = users.filter((u) => u.is_active)
  const uidsByEmail = new Map<string, string[]>()
  for (const i of identities) {
    const list = uidsByEmail.get(i.email) ?? []
    list.push(i.auth_uid)
    uidsByEmail.set(i.email, list)
  }
  const members = active.map((u) => ({
    email: u.email,
    name: memberDisplayName(u),
    authUids: uidsByEmail.get(u.email) ?? [],
  }))
  const visibleEmails = new Set(identities.map((i) => i.email))
  return { members, identitiesComplete: active.length <= 1 || visibleEmails.size > 1 }
}

/**
 * Membres actifs du groupe (dénominateur de la participation aux décisions).
 * Lecture seule avec les droits existants : `app_users` est lisible par tout membre actif ;
 * `app_user_identities` ne l'est aujourd'hui que pour sa propre ligne (hors admin).
 */
export async function listActiveMembers(): Promise<ActiveMembersResult> {
  if (isE2EMode()) {
    const others = E2E_OTHER_MEMBERS.map((m, i) => ({
      user: { email: m.email, name: m.name, is_active: true },
      identity: { auth_uid: `00000000-0000-0000-0000-00000000010${i}`, email: m.email },
    }))
    return buildActiveMembers(
      [getE2EAppUser(), ...others.map((o) => o.user)],
      [{ auth_uid: '00000000-0000-0000-0000-000000000001', email: getE2EAppUser().email }, ...others.map((o) => o.identity)]
    )
  }

  const [usersRes, identitiesRes] = await Promise.all([
    supabase.from('app_users').select('email, name, is_active').eq('is_active', true).order('name', { ascending: true }),
    supabase.from('app_user_identities').select('auth_uid, email'),
  ])
  if (usersRes.error) throw usersRes.error
  if (identitiesRes.error) throw identitiesRes.error
  return buildActiveMembers(usersRes.data ?? [], identitiesRes.data ?? [])
}

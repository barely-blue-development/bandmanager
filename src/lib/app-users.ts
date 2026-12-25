import { supabase } from '@/lib/supabase'
import { E2E_OTHER_MEMBERS, getE2EAppUser, isE2EMode, isE2EProfileLoadFailing } from '@/lib/e2e'
import type { Database } from '@/types/supabase'

export type AppUser = Database['public']['Tables']['app_users']['Row']

export interface AppUserWithAuthUid extends AppUser {
  auth_uid: string
}

export async function listAppUsers() {
  if (isE2EMode()) {
    return [getE2EAppUser() as unknown as AppUser]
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
  | { status: 'found'; appUser: AppUser }
  | { status: 'not_found' }
  | { status: 'error'; error: unknown }

/** Code PostgREST de `.single()` quand la requête ne renvoie pas exactement une ligne. */
const NO_SINGLE_ROW_CODE = 'PGRST116'

export async function fetchAppUserByEmail(email: string): Promise<AppUserLookup> {
  // Harnais E2E : `refreshAppUser()` relit le profil modifié dans le stockage local, ou échoue
  // comme hors ligne tant que la clé de l'écran 05 est posée (BAR-843).
  if (isE2EMode()) {
    if (isE2EProfileLoadFailing()) return { status: 'error', error: new Error('E2E : lecture du profil en échec') }
    return { status: 'found', appUser: getE2EAppUser() }
  }
  try {
    const { data, error } = await supabase.from('app_users').select('*').eq('email', email).single()
    if (error) {
      if ((error as { code?: string }).code === NO_SINGLE_ROW_CODE) return { status: 'not_found' }
      return { status: 'error', error }
    }
    if (!data) return { status: 'not_found' }
    return { status: 'found', appUser: data as AppUser }
  } catch (error) {
    return { status: 'error', error }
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

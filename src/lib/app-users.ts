import { supabase } from '@/lib/supabase'
import { getE2EAppUser, isE2EMode } from '@/lib/e2e'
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

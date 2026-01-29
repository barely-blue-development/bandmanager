import { supabase } from '@/lib/supabase'
import { getE2EAppUser, isE2EMode } from '@/lib/e2e'
import type { Database } from '@/types/supabase'

export type AppUser = Database['public']['Tables']['app_users']['Row']

export async function listAppUsers() {
  if (isE2EMode()) {
    return [getE2EAppUser() as unknown as AppUser]
  }

  const { data, error } = await supabase.from('app_users').select('*').order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as AppUser[]
}

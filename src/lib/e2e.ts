import type { User } from '@supabase/supabase-js'
import type { AppUser } from '@/lib/app-users'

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

export function getE2EUser(): User {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'e2e@example.com',
    app_metadata: {},
    user_metadata: { full_name: 'E2E User' },
    created_at: new Date().toISOString(),
    identities: [],
    factors: [],
  } as unknown as User
}

export function getE2EAppUser(): AppUser {
  return {
    email: 'e2e@example.com',
    name: 'E2E User',
    role: 'admin',
    is_active: true,
    color: null,
    instruments: [],
    phone: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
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

import { createClient } from '@supabase/supabase-js'
import type { Database } from '../types/supabase'

// Avoid navigator.locks usage entirely.
// In dev (HMR/reloads) and in some PWA/browser scenarios, the default lock implementation
// can surface as unhandled AbortError rejections and/or block auth initialization.
async function lockNoOp<R>(_name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> {
  return await fn()
}

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_API_KEY

if (!supabaseUrl) {
  throw new Error('Missing VITE_SUPABASE_URL environment variable')
}

if (!supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_ANON_KEY environment variable')
}

type SupabaseClientType = ReturnType<typeof createClient<Database>>

declare global {
  // eslint-disable-next-line no-var
  var __bandmanager_supabase__: SupabaseClientType | undefined
}

const createSupabaseClient = (): SupabaseClientType =>
  createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      lock: lockNoOp,
      lockAcquireTimeout: 0,
    },
  })

export const supabase: SupabaseClientType = globalThis.__bandmanager_supabase__ ?? createSupabaseClient()

// In dev/HMR, ensure we don't create multiple auth clients (which can fight over navigator.locks).
if (import.meta.env.DEV) {
  globalThis.__bandmanager_supabase__ = supabase
}

export type { Database }

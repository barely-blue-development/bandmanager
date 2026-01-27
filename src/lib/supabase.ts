import { createClient } from '@supabase/supabase-js'
import type { Database } from '../types/supabase'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey)

if (!isSupabaseConfigured) {
  console.warn(
    'Supabase URL or Anon Key not found. Please set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY environment variables.'
  )
}

const isRetryableMethod = (method?: string) => {
  const m = (method ?? 'GET').toUpperCase()
  return m === 'GET' || m === 'HEAD'
}

const isRetryableBody = (body: unknown) => {
  // Supabase typically uses stringified JSON bodies; those are safe to replay once.
  return body == null || typeof body === 'string'
}

const createFetchWithTimeout = (timeoutMs: number): typeof fetch => {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const attempt = async () => {
      const controller = new AbortController()
      const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs)

      // If the caller already provided a signal, propagate its abort.
      if (init?.signal) {
        if (init.signal.aborted) controller.abort()
        else init.signal.addEventListener('abort', () => controller.abort(), { once: true })
      }

      try {
        return await fetch(input, { ...init, signal: controller.signal })
      } finally {
        clearTimeout(timeoutHandle)
      }
    }

    try {
      return await attempt()
    } catch (error) {
      const method = (init?.method ?? 'GET').toUpperCase()
      const retryable = isRetryableMethod(method) || isRetryableBody(init?.body)
      const message = (error as any)?.message ?? ''
      const isAbort = message.includes('AbortError') || (error as any)?.name === 'AbortError'

      if (!retryable || !isAbort) throw error

      // One retry on abort (covers cold start / flaky network during auth recovery).
      return await attempt()
    }
  }
}

export const supabase = createClient<Database>(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key',
  {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      // Avoid leaking access tokens in the URL fragment during OAuth redirects.
      // PKCE is the recommended flow for SPAs.
      flowType: 'pkce',
    },
    global: {
      fetch: createFetchWithTimeout(45_000),
    },
  }
)

export type { Database }

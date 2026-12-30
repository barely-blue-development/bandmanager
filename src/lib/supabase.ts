import { createClient, type SupabaseClient, type SupabaseClientOptions } from '@supabase/supabase-js'
import { asyncMutexLock } from './supabase-lock'
import { markEmailConfirmed, markPasswordRecovery, readAccessTokenClaims, readEmailLinkSession } from './auth-links'
import type { Database } from '../types/supabase'

// ─── Async mutex (per lock name) ─────────────────────────────────────────────
//
// Replaces navigator.locks. The original lockNoOp had NO mutual exclusion,
// which allowed concurrent auth operations (auto-refresh timer + explicit
// request) to corrupt GoTrueClient's internal _refreshingDeferred, causing
// all subsequent Supabase requests to hang forever.
//
// This mutex serialises per-name operations like navigator.locks would,
// without relying on the Web Locks API (AbortError-prone in HMR/PWA).
//
// Important: Supabase expects lock timeouts to apply to ACQUISITION only.
// Timing out the callback itself breaks visibility-change session recovery by
// rejecting inside GoTrueClient's critical section.

// ─── Fetch with timeout ───────────────────────────────────────────────────────
//
// Prevents any individual HTTP request from hanging indefinitely.
// If a Supabase request (including auth token refresh) does not complete
// within FETCH_TIMEOUT_MS, it is aborted and an error is thrown.
// Without this, a stalled auth refresh blocks ALL subsequent requests.

const FETCH_TIMEOUT_MS = 20_000 // 20 s
const LOCK_ACQUIRE_TIMEOUT_MS = FETCH_TIMEOUT_MS + 5_000

async function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url

  // Forward any existing abort signal
  const existing = init?.signal
  let forwardAbort: (() => void) | undefined
  if (existing) {
    if (existing.aborted) {
      controller.abort(existing.reason)
    } else {
      forwardAbort = () => controller.abort(existing.reason)
      existing.addEventListener('abort', forwardAbort, { once: true })
    }
  }

  const timer = setTimeout(() => {
    console.error(`[supabase:fetch] TIMEOUT after ${FETCH_TIMEOUT_MS}ms —`, url)
    controller.abort(new Error(`Supabase fetch timeout after ${FETCH_TIMEOUT_MS}ms`))
  }, FETCH_TIMEOUT_MS)

  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    if (existing && forwardAbort) {
      existing.removeEventListener('abort', forwardAbort)
    }
  }
}

// ─── Supabase env vars ────────────────────────────────────────────────────────

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_API_KEY

if (!supabaseUrl) {
  throw new Error('Missing VITE_SUPABASE_URL environment variable')
}

if (!supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_ANON_KEY environment variable')
}

type SchemaName = 'public'
type SupabaseClientType = SupabaseClient<Database, SchemaName>
type SupabaseAuthOptionsWithLockTimeout = NonNullable<SupabaseClientOptions<SchemaName>['auth']> & {
  lockAcquireTimeout: number
}

declare global {
  var __bandmanager_supabase__: SupabaseClientType | undefined
}

// ─── GET deduplication ────────────────────────────────────────────────────────
//
// Collapses identical concurrent GET /rest/v1/ requests into a single
// network call to avoid redundant round-trips during simultaneous renders.

interface CachedResponse {
  body: ArrayBuffer
  status: number
  statusText: string
  headers: [string, string][]
}

const pendingGets = new Map<string, Promise<CachedResponse>>()

// ─── Custom fetch ─────────────────────────────────────────────────────────────

const deduplicatedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url

  // Non-REST calls (auth, storage, …): just add timeout, no deduplication.
  if (!url.includes('/rest/v1/')) {
    return fetchWithTimeout(input, init)
  }

  const method = init?.method ?? 'GET'

  // Mutations: add timeout, rebuild Response so the body can be read again.
  if (method !== 'GET') {
    const res = await fetchWithTimeout(input, init)
    const nullBodyStatuses = new Set([101, 204, 205, 304])
    if (nullBodyStatuses.has(res.status)) {
      return new Response(null, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      })
    }
    const body = await res.arrayBuffer()
    return new Response(body.slice(0), {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    })
  }

  // GET: deduplicate identical concurrent requests.
  const key = url
  const pending = pendingGets.get(key)
  if (pending) {
    console.debug(`[supabase:dedup] waiting for in-flight GET`, key)
    try {
      const cached = await pending
      return new Response(cached.body.slice(0), {
        status: cached.status,
        statusText: cached.statusText,
        headers: new Headers(cached.headers),
      })
    } catch {
      // Pending request failed; fall through to a fresh fetch.
    }
  }

  const executeFetch = async (): Promise<CachedResponse> => {
    const res = await fetchWithTimeout(input, init)
    const body = await res.arrayBuffer()
    return {
      body,
      status: res.status,
      statusText: res.statusText,
      headers: Array.from(res.headers.entries()),
    }
  }

  const promise = executeFetch()
  pendingGets.set(key, promise)

  try {
    const cached = await promise
    return new Response(cached.body.slice(0), {
      status: cached.status,
      statusText: cached.statusText,
      headers: new Headers(cached.headers),
    })
  } finally {
    setTimeout(() => pendingGets.delete(key), 50)
  }
}

// ─── Supabase client ──────────────────────────────────────────────────────────

// Liens d'e-mail (BAR-1182), lus avant la création du client, qui lit puis retire les jetons de l'URL.
const landingEmailLink = typeof window !== 'undefined' ? readEmailLinkSession(window.location.href) : null

// « Mot de passe oublié » : noté pour l'écran du nouveau mot de passe. L'événement PASSWORD_RECOVERY
// ne suffit pas : il n'est émis qu'une fois, aux abonnés déjà inscrits, et AuthProvider peut
// s'abonner après lui sur un téléphone lent.
if (landingEmailLink?.type === 'recovery') {
  markPasswordRecovery()
}

// Confirmation d'inscription : l'adresse est confirmée dès l'ouverture du lien. La session qu'il
// ouvre n'est pas gardée : ses jetons sortent de l'URL avant que le client ne les lise, et elle est
// fermée côté serveur juste après la création du client. On se connecte ensuite avec son mot de
// passe ; la page de connexion le dit, adresse remplie. Si un compte est déjà connecté sur
// l'appareil, sa session reste ouverte : l'adresse est confirmée, et la note est lue sans être
// affichée (la page de connexion renvoie aussitôt vers l'appli).
const signupLinkToClose = landingEmailLink?.type === 'signup' ? landingEmailLink.accessToken : null
if (signupLinkToClose) {
  markEmailConfirmed(readAccessTokenClaims(signupLinkToClose)?.email ?? null)
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
}

const authOptions: SupabaseAuthOptionsWithLockTimeout = {
  autoRefreshToken: true,
  persistSession: true,
  detectSessionInUrl: true,
  lock: asyncMutexLock,
  lockAcquireTimeout: LOCK_ACQUIRE_TIMEOUT_MS,
}

const clientOptions: SupabaseClientOptions<SchemaName> = {
  auth: authOptions,
  global: {
    fetch: deduplicatedFetch,
  },
}

const createSupabaseClient = (): SupabaseClientType =>
  createClient<Database, SchemaName>(supabaseUrl, supabaseAnonKey, clientOptions)

export const supabase: SupabaseClientType =
  globalThis.__bandmanager_supabase__ ?? createSupabaseClient()

// In dev/HMR, reuse the same client instance across hot reloads.
if (import.meta.env.DEV) {
  globalThis.__bandmanager_supabase__ = supabase
}

// Session du lien de confirmation d'inscription (voir plus haut) : fermée côté serveur avec son
// propre jeton, comme le fait `signOut({ scope: 'local' })`, sans passer par le stockage du client.
// Sans réseau, elle reste ouverte côté serveur, mais ses jetons n'ont été gardés nulle part.
if (signupLinkToClose) {
  void supabase.auth.admin.signOut(signupLinkToClose, 'local').catch(() => undefined)
}

export type { Database }

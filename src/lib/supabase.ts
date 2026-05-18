import { createClient } from '@supabase/supabase-js'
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
// FN_TIMEOUT_MS: if fn() never resolves (e.g. a network fetch that slips past
// fetchWithTimeout, or a GoTrueClient internal await that never settles), we
// force-release the lock so queued callers are not blocked forever.
// The timed-out fn() may still be running in the background — this is accepted
// because the alternative (infinite spinner / blank page) is worse.

const MUTEX_FN_TIMEOUT_MS = 15_000

const _lockChains = new Map<string, Promise<void>>()

async function asyncMutexLock<R>(
  name: string,
  _acquireTimeout: number,
  fn: () => Promise<R>,
): Promise<R> {
  const prev = _lockChains.get(name) ?? Promise.resolve()

  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })

  // Our entry in the queue: wait for prev to finish, then hold until we release.
  const ours = prev.catch(() => { }).then(() => held)
  _lockChains.set(name, ours)

  try {
    let waited = false
    const waitStart = Date.now()
    const slowWarnTimer = setTimeout(() => {
      waited = true
      console.warn(`[supabase:mutex] lock "${name}" waiting for previous op — ${Date.now() - waitStart}ms elapsed`)
    }, 1_000)

    await prev.catch(() => { })
    clearTimeout(slowWarnTimer)
    if (waited) {
      console.warn(`[supabase:mutex] lock "${name}" acquired after ${Date.now() - waitStart}ms`)
    }

    const fnStart = Date.now()
    const fnWatchdog = setTimeout(() => {
      console.error(`[supabase:mutex] lock "${name}" fn() running for ${Date.now() - fnStart}ms — auth op likely hung inside`)
    }, 5_000)

    // Safety net: if fn() never settles (network hang that bypasses fetchWithTimeout,
    // or a GoTrueClient internal await), force-release the lock after MUTEX_FN_TIMEOUT_MS
    // so all queued callers are unblocked rather than spinning forever.
    let fnTimeoutTimer: ReturnType<typeof setTimeout> | undefined
    const fnTimeoutPromise = new Promise<never>((_, reject) => {
      fnTimeoutTimer = setTimeout(() => {
        console.error(`[supabase:mutex] lock "${name}" fn() TIMED OUT after ${MUTEX_FN_TIMEOUT_MS}ms — force-releasing lock`)
        reject(new Error(`supabase mutex fn() timed out for lock "${name}"`))
      }, MUTEX_FN_TIMEOUT_MS)
    })

    try {
      return await Promise.race([fn(), fnTimeoutPromise])
    } finally {
      clearTimeout(fnWatchdog)
      clearTimeout(fnTimeoutTimer)
    }
  } finally {
    release()
    if (_lockChains.get(name) === ours) {
      _lockChains.delete(name)
    }
  }
}

// ─── Fetch with timeout ───────────────────────────────────────────────────────
//
// Prevents any individual HTTP request from hanging indefinitely.
// If a Supabase request (including auth token refresh) does not complete
// within FETCH_TIMEOUT_MS, it is aborted and an error is thrown.
// Without this, a stalled auth refresh blocks ALL subsequent requests.

const FETCH_TIMEOUT_MS = 20_000 // 20 s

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

type SupabaseClientType = ReturnType<typeof createClient<Database>>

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

const createSupabaseClient = (): SupabaseClientType =>
  createClient<Database>(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      lock: asyncMutexLock,
    },
    global: {
      fetch: deduplicatedFetch,
    },
  })

export const supabase: SupabaseClientType =
  globalThis.__bandmanager_supabase__ ?? createSupabaseClient()

// In dev/HMR, reuse the same client instance across hot reloads.
if (import.meta.env.DEV) {
  globalThis.__bandmanager_supabase__ = supabase
}

export type { Database }

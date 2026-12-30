// gmail-sync : synchronise les aperçus des fils Gmail récents dans gmail_threads.
// Code récupéré depuis la production (version 10, déployée hors dépôt) et
// versionné pour BAR-6. Seuls le contrôle d'accès, le CORS et (BAR-22) la
// source du jeton Gmail ont changé :
// - déployer avec verify_jwt = true ;
// - JWT de session + membre actif via _shared/auth.ts, puis seulement ensuite
//   client service-role ;
// - jeton Gmail lu dans integration_tokens via _shared/gmailToken.ts (plus
//   de GMAIL_REFRESH_TOKEN) ;
// - CORS limité aux origines autorisées.
// BAR-1172 (G13, G14) : jeton, lecture et écriture des fils du groupe de
// l'appelant seulement (client borné au groupe) ; upsert sur (band_id, thread_id).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { corsHeadersFor, jsonResponse, requireMember } from '../_shared/auth.ts'
import { GMAIL_NOT_CONNECTED, getGmailAccessToken, gmailOAuthEnv, type TokenStore } from '../_shared/gmailToken.ts'

type GmailHeader = { name?: string; value?: string }

type GmailPayload = {
  mimeType?: string
  headers?: GmailHeader[]
}

type GmailMessageApi = {
  id: string
  internalDate?: string
  payload?: GmailPayload
}

type GmailThreadApi = {
  id: string
  snippet?: string
  messages?: GmailMessageApi[]
}

type GmailThreadPreview = {
  thread_id: string
  subject: string | null
  snippet: string | null
  from_email: string | null
  last_message_date: string | null
  message_count: number
}

const GOOGLE_REQUEST_TIMEOUT_MS = 15_000
const OVERALL_SYNC_BUDGET_MS = 25_000
const THREAD_FETCH_CONCURRENCY = 5

function createRequestId() {
  try {
    return crypto.randomUUID()
  } catch {
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`
  }
}

async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error('FETCH_TIMEOUT')
    }
    throw e
  } finally {
    clearTimeout(timeoutId)
  }
}

function asIsoFromMillis(ms: string | number | null | undefined) {
  if (ms == null) return null
  const n = typeof ms === 'string' ? Number(ms) : ms
  if (!Number.isFinite(n)) return null
  return new Date(n).toISOString()
}

function getHeader(headers: GmailHeader[] | null | undefined, name: string): string | null {
  const found = (headers ?? []).find((h) => (h.name ?? '').toLowerCase() === name.toLowerCase())
  return found?.value ?? null
}

function parseEmailFromHeader(value: string | null): string | null {
  if (!value) return null
  const m = value.match(/<([^>]+)>/)
  if (m?.[1]) return m[1].trim()
  const v = value.trim()
  if (v.includes('@')) return v
  return null
}

async function gmailFetchJson<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${accessToken}` } }, GOOGLE_REQUEST_TIMEOUT_MS)

  if (res.status === 401 || res.status === 403) {
    throw new Error('GMAIL_AUTH')
  }
  if (res.status === 429) {
    throw new Error('GMAIL_RATE_LIMIT')
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`GMAIL_API_ERROR (${res.status}): ${text || res.statusText}`)
  }

  return (await res.json()) as T
}

function buildPreviews(threads: GmailThreadApi[]): GmailThreadPreview[] {
  const previews: GmailThreadPreview[] = []

  for (const thread of threads) {
    const messages = thread.messages ?? []
    const last = messages[messages.length - 1]
    const headers = last?.payload?.headers

    previews.push({
      thread_id: thread.id,
      subject: getHeader(headers, 'Subject'),
      from_email: parseEmailFromHeader(getHeader(headers, 'From')),
      snippet: thread.snippet ?? null,
      last_message_date: asIsoFromMillis(last?.internalDate) ?? null,
      message_count: messages.length,
    })
  }

  previews.sort((a, b) => ((a.last_message_date ?? '') < (b.last_message_date ?? '') ? 1 : -1))
  return previews
}

Deno.serve(async (req: Request) => {
  const requestId = createRequestId()
  const start = Date.now()

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeadersFor(req) })
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed', requestId }, 405)
  }

  const auth = await requireMember(req)
  if (!auth.ok) return auth.response
  const db = auth.db

  try {
    console.log(`[gmail-sync:${requestId}] start caller=${auth.caller.authUid}`)

    // BAR-22 : jeton lu dans integration_tokens (source unique, écrite par
    // gmail-auth), avec le client service-role obtenu après requireMember().
    // BAR-1172 (G14) : jeton du groupe de l'appelant seulement (client borné au groupe).
    const accessToken = await getGmailAccessToken(auth.db as unknown as TokenStore, {
      ...gmailOAuthEnv((k) => Deno.env.get(k)),
      timeoutMs: GOOGLE_REQUEST_TIMEOUT_MS,
    })

    // Keep sync bounded to reduce API usage.
    const threadsListUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/threads')
    threadsListUrl.searchParams.set('q', 'newer_than:90d')
    threadsListUrl.searchParams.set('maxResults', '25')
    threadsListUrl.searchParams.set('fields', 'threads/id')

    const list = await gmailFetchJson<{ threads?: Array<{ id: string }> }>(threadsListUrl.toString(), accessToken)
    const ids = (list.threads ?? []).map((t) => t.id)

    console.log(`[gmail-sync:${requestId}] threads to fetch: ${ids.length}`)

    const threadApis: GmailThreadApi[] = []

    for (let i = 0; i < ids.length; i += THREAD_FETCH_CONCURRENCY) {
      if (Date.now() - start > OVERALL_SYNC_BUDGET_MS) {
        console.log(`[gmail-sync:${requestId}] budget reached, returning partial results (${threadApis.length})`)
        break
      }

      const batch = ids.slice(i, i + THREAD_FETCH_CONCURRENCY)
      const results = await Promise.allSettled(
        batch.map(async (id) => {
          const threadUrl = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}`)
          threadUrl.searchParams.set('format', 'metadata')
          threadUrl.searchParams.set('metadataHeaders', 'Subject')
          threadUrl.searchParams.append('metadataHeaders', 'From')
          threadUrl.searchParams.set('fields', 'id,snippet,messages(id,internalDate,payload/headers)')
          return await gmailFetchJson<GmailThreadApi>(threadUrl.toString(), accessToken)
        })
      )

      for (const r of results) {
        if (r.status === 'fulfilled') threadApis.push(r.value)
        else {
          const msg = r.reason instanceof Error ? r.reason.message : String(r.reason)
          if (msg === 'GMAIL_AUTH' || msg === 'GMAIL_RATE_LIMIT') throw new Error(msg)
          if (msg === 'FETCH_TIMEOUT') {
            console.log(`[gmail-sync:${requestId}] one thread fetch timeout`)
            continue
          }
          console.log(`[gmail-sync:${requestId}] one thread fetch failed: ${msg}`)
        }
      }
    }

    const previews = buildPreviews(threadApis)

    console.log(`[gmail-sync:${requestId}] previews built: ${previews.length}`)

    // Preserve existing link state.
    const existingByThreadId = new Map<string, { contact_email: string | null; is_processed: boolean }>()
    if (previews.length > 0) {
      const { data, error } = await db
        .from('gmail_threads')
        .select('thread_id,contact_email,is_processed')
        .in(
          'thread_id',
          previews.map((t) => t.thread_id)
        )

      if (error) throw new Error(error.message)
      for (const row of data ?? []) {
        existingByThreadId.set(row.thread_id, {
          contact_email: row.contact_email,
          is_processed: row.is_processed,
        })
      }
    }

    const payload = previews.map((t) => {
      const existing = existingByThreadId.get(t.thread_id)
      return {
        thread_id: t.thread_id,
        subject: t.subject,
        snippet: t.snippet,
        from_email: t.from_email,
        last_message_date: t.last_message_date,
        message_count: t.message_count,
        contact_email: existing?.contact_email ?? null,
        is_processed: existing?.is_processed ?? false,
      }
    })

    const { error: upsertError } = await db
      .from('gmail_threads')
      .upsert(payload, { onConflict: 'band_id,thread_id' })

    if (upsertError) throw new Error(upsertError.message)

    console.log(`[gmail-sync:${requestId}] done in ${Date.now() - start}ms`)

    return jsonResponse(req, { threads: previews })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.log(`[gmail-sync:${requestId}] error: ${msg}`)

    if (msg === 'FETCH_TIMEOUT') {
      return jsonResponse(req, { error: 'Google API timeout', requestId }, 504)
    }
    if (msg === 'GMAIL_AUTH') {
      return jsonResponse(req, { error: 'Gmail auth failed', requestId }, 401)
    }
    if (msg === GMAIL_NOT_CONNECTED) {
      return jsonResponse(req, { error: 'Gmail not connected', requestId }, 409)
    }
    if (msg === 'GMAIL_RATE_LIMIT') {
      return jsonResponse(req, { error: 'Gmail rate limit', requestId }, 429)
    }
    return jsonResponse(req, { error: 'Internal error', requestId }, 500)
  }
})

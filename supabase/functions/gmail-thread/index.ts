// gmail-thread : lecture complète d'un fil Gmail.
// Code récupéré depuis la production (version 10, déployée hors dépôt) et
// versionné pour BAR-6. Seuls le contrôle d'accès et le CORS ont changé :
// - déployer avec verify_jwt = true ;
// - JWT de session + membre actif via _shared/auth.ts (au lieu de
//   /auth/v1/user + rpc is_active_user, qui dépendait de l'e-mail d'identité) ;
// - CORS limité aux origines autorisées ; threadId validé.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { corsHeadersFor, jsonResponse, requireMember } from '../_shared/auth.ts'
import { isSafeGmailId } from '../_shared/security.ts'

const GOOGLE_OAUTH_CLIENT_ID = (Deno.env.get('GOOGLE_OAUTH_CLIENT_ID') ?? '').trim()
const GOOGLE_OAUTH_CLIENT_SECRET = (Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET') ?? '').trim()
const GMAIL_REFRESH_TOKEN = (Deno.env.get('GMAIL_REFRESH_TOKEN') ?? '').trim()

type GmailHeader = { name?: string; value?: string }

type GmailPayload = {
  mimeType?: string
  headers?: GmailHeader[]
  body?: { data?: string }
  parts?: GmailPayload[]
}

type GmailMessageApi = {
  id: string
  internalDate?: string
  payload?: GmailPayload
}

type GmailThreadApi = {
  id: string
  messages?: GmailMessageApi[]
}

type GmailMessage = {
  id: string
  internalDate: string | null
  from: string | null
  to: string | null
  subject: string | null
  bodyText: string | null
}

const GOOGLE_REQUEST_TIMEOUT_MS = 15_000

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

function decodeBase64Url(data: string): string {
  const s = data.replace(/-/g, '+').replace(/_/g, '/')
  const padded = s + '='.repeat((4 - (s.length % 4)) % 4)
  try {
    return atob(padded)
  } catch {
    return ''
  }
}

function extractTextFromPayload(payload: GmailPayload | null | undefined): string | null {
  if (!payload) return null

  const mime = payload.mimeType
  const bodyData: string | undefined = payload.body?.data
  if (mime === 'text/plain' && bodyData) return decodeBase64Url(bodyData)

  const parts = payload.parts ?? []
  for (const part of parts) {
    const res = extractTextFromPayload(part)
    if (res) return res
  }

  if (mime === 'text/html' && bodyData) {
    const html = decodeBase64Url(bodyData)
    return html
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  return null
}

async function exchangeRefreshTokenForAccessToken(): Promise<string> {
  if (!GOOGLE_OAUTH_CLIENT_ID || !GOOGLE_OAUTH_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN) {
    throw new Error('Missing Gmail OAuth env (GOOGLE_OAUTH_CLIENT_ID/GOOGLE_OAUTH_CLIENT_SECRET/GMAIL_REFRESH_TOKEN)')
  }

  const body = new URLSearchParams({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    client_secret: GOOGLE_OAUTH_CLIENT_SECRET,
    refresh_token: GMAIL_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  })

  const res = await fetchWithTimeout(
    'https://oauth2.googleapis.com/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    },
    GOOGLE_REQUEST_TIMEOUT_MS
  )

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`OAuth token exchange failed (${res.status}): ${text || res.statusText}`)
  }

  const json = (await res.json()) as { access_token?: string }
  if (!json.access_token) throw new Error('OAuth token exchange returned no access_token')
  return json.access_token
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

  try {
    console.log(`[gmail-thread:${requestId}] start caller=${auth.caller.authUid}`)

    const { threadId } = (await req.json().catch(() => ({}))) as { threadId?: string }
    if (!isSafeGmailId(threadId)) {
      return jsonResponse(req, { error: 'Missing or invalid threadId', requestId }, 400)
    }

    const accessToken = await exchangeRefreshTokenForAccessToken()

    const threadUrl = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}`)
    threadUrl.searchParams.set('format', 'full')
    threadUrl.searchParams.set('fields', 'id,messages(id,internalDate,payload(headers,body,parts,mimeType))')

    const thread = await gmailFetchJson<GmailThreadApi>(threadUrl.toString(), accessToken)

    const messages: GmailMessage[] = (thread.messages ?? []).map((m) => {
      const headers = m.payload?.headers
      return {
        id: m.id,
        internalDate: asIsoFromMillis(m.internalDate),
        from: getHeader(headers, 'From'),
        to: getHeader(headers, 'To'),
        subject: getHeader(headers, 'Subject'),
        bodyText: extractTextFromPayload(m.payload),
      }
    })

    console.log(`[gmail-thread:${requestId}] done in ${Date.now() - start}ms`)

    return jsonResponse(req, { threadId: thread.id, messages })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.log(`[gmail-thread:${requestId}] error: ${msg}`)

    if (msg === 'FETCH_TIMEOUT') {
      return jsonResponse(req, { error: 'Google API timeout', requestId }, 504)
    }
    if (msg === 'GMAIL_AUTH') {
      return jsonResponse(req, { error: 'Gmail auth failed', requestId }, 401)
    }
    if (msg === 'GMAIL_RATE_LIMIT') {
      return jsonResponse(req, { error: 'Gmail rate limit', requestId }, 429)
    }
    return jsonResponse(req, { error: 'Internal error', requestId }, 500)
  }
})

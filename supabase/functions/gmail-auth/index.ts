// gmail-auth : connexion OAuth de la boîte Gmail du groupe et lecture des fils.
// Sécurité (BAR-6) :
// - déployer avec verify_jwt = true ;
// - chaque appel exige un JWT de session d'un membre actif ;
// - auth_url / exchange (remplacement du jeton Gmail) réservés aux admins ;
// - redirect_uri limité à <origine autorisée>/settings/gmail-callback ;
// - paramètre OAuth `state` signé et lié à l'admin appelant (BAR-19) : exchange
//   refuse un code sans state valide, expiré ou émis pour un autre utilisateur ;
// - CORS limité aux origines autorisées (ALLOWED_ORIGINS ou band-manager.org + localhost).
import { corsHeadersFor, jsonResponse, requireMember, allowedOrigins } from '../_shared/auth.ts'
import { isAllowedGmailRedirectUri, isSafeGmailId } from '../_shared/security.ts'
import { createOAuthState, verifyOAuthState } from '../_shared/oauthState.ts'
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.47.0'

const ADMIN_ACTIONS = new Set(['auth_url', 'exchange'])
const MEMBER_ACTIONS = new Set(['checkStatus', 'listThreads', 'getThread', 'getAttachment'])

class BadRequest extends Error {}

// Clé de signature du state : OAUTH_STATE_SECRET si défini, sinon le secret
// client Google (déjà présent côté serveur ; la signature est séparée par domaine).
function oauthStateSecret(): string {
  const secret = (Deno.env.get('OAUTH_STATE_SECRET') ?? '').trim() || (Deno.env.get('GMAIL_CLIENT_SECRET') ?? '').trim()
  if (!secret) throw new Error('Missing OAuth state secret')
  return secret
}

type Body = {
  action?: string
  code?: string
  state?: string
  redirect_uri?: string
  pageToken?: string
  q?: string
  threadId?: string
  messageId?: string
  attachmentId?: string
}

async function getAccessToken(admin: SupabaseClient): Promise<string> {
  const { data, error } = await admin.from('integration_tokens').select('*').eq('service', 'gmail').maybeSingle()
  if (error || !data) throw new Error('No Gmail integration found')

  if (data.expires_at > Date.now() + 60000) {
    return data.access_token
  }

  if (!data.refresh_token) throw new Error('No refresh token available')

  const clientId = Deno.env.get('GMAIL_CLIENT_ID')
  const clientSecret = Deno.env.get('GMAIL_CLIENT_SECRET')
  if (!clientId || !clientSecret) throw new Error('Missing OAuth secrets for refresh')

  const refreshResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: data.refresh_token,
      grant_type: 'refresh_token',
    }),
  })

  const newTokens = await refreshResponse.json()
  if (newTokens.error) {
    throw new Error('Failed to refresh token: ' + (newTokens.error_description || newTokens.error))
  }

  await admin
    .from('integration_tokens')
    .update({
      access_token: newTokens.access_token,
      expires_at: Date.now() + newTokens.expires_in * 1000,
      updated_at: new Date().toISOString(),
    })
    .eq('service', 'gmail')

  return newTokens.access_token
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeadersFor(req) })
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405)
  }

  let body: Body = {}
  try {
    const text = await req.text()
    if (text) body = JSON.parse(text)
  } catch {
    return jsonResponse(req, { error: 'Invalid JSON body' }, 400)
  }

  const action = body.action ?? ''
  if (!ADMIN_ACTIONS.has(action) && !MEMBER_ACTIONS.has(action)) {
    // Contrôle d'accès avant de répondre quoi que ce soit d'autre.
    const auth = await requireMember(req)
    if (!auth.ok) return auth.response
    return jsonResponse(req, { error: 'Unknown action' }, 400)
  }

  const auth = await requireMember(req, { requireAdmin: ADMIN_ACTIONS.has(action) })
  if (!auth.ok) return auth.response
  const { admin, caller } = auth

  console.log(`[gmail-auth] action=${action} caller=${caller.authUid}`)

  try {
    if (action === 'checkStatus') {
      const { data, error } = await admin
        .from('integration_tokens')
        .select('updated_at, service')
        .eq('service', 'gmail')
        .maybeSingle()
      if (error) throw error
      return jsonResponse(req, { connected: !!data, last_updated: data?.updated_at })
    }

    if (action === 'auth_url') {
      if (!isAllowedGmailRedirectUri(body.redirect_uri, allowedOrigins)) throw new BadRequest('Invalid redirect_uri')
      const clientId = Deno.env.get('GMAIL_CLIENT_ID')
      if (!clientId) throw new Error('Missing GMAIL_CLIENT_ID env var')

      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
      url.searchParams.set('client_id', clientId)
      url.searchParams.set('redirect_uri', body.redirect_uri)
      url.searchParams.set('response_type', 'code')
      url.searchParams.set(
        'scope',
        ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/userinfo.email'].join(' ')
      )
      url.searchParams.set('access_type', 'offline')
      url.searchParams.set('prompt', 'consent')
      const state = await createOAuthState(oauthStateSecret(), caller.authUid)
      url.searchParams.set('state', state)
      return jsonResponse(req, { url: url.toString(), state })
    }

    if (action === 'exchange') {
      if (!body.code || typeof body.code !== 'string') throw new BadRequest('Missing code')
      if (!isAllowedGmailRedirectUri(body.redirect_uri, allowedOrigins)) throw new BadRequest('Invalid redirect_uri')
      const stateCheck = await verifyOAuthState(oauthStateSecret(), body.state, caller.authUid)
      if (!stateCheck.ok) {
        console.warn(`[gmail-auth] exchange refusé (state ${stateCheck.reason}) caller=${caller.authUid}`)
        throw new BadRequest('Invalid OAuth state')
      }

      const clientId = Deno.env.get('GMAIL_CLIENT_ID')
      const clientSecret = Deno.env.get('GMAIL_CLIENT_SECRET')
      if (!clientId || !clientSecret) throw new Error('Missing OAuth secrets')

      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: body.code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: body.redirect_uri,
          grant_type: 'authorization_code',
        }),
      })

      const tokens = await tokenResponse.json()
      if (tokens.error) throw new BadRequest(`Google Error: ${tokens.error_description || tokens.error}`)

      const { error } = await admin.from('integration_tokens').upsert({
        service: 'gmail',
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at: Date.now() + tokens.expires_in * 1000,
        updated_at: new Date().toISOString(),
      })
      if (error) throw error

      console.log(`[gmail-auth] Gmail token replaced by ${caller.authUid}`)
      return jsonResponse(req, { success: true })
    }

    if (action === 'listThreads') {
      const params = new URLSearchParams({ maxResults: '20' })
      if (body.pageToken) {
        if (typeof body.pageToken !== 'string' || body.pageToken.length > 512) throw new BadRequest('Invalid pageToken')
        params.append('pageToken', body.pageToken)
      }
      if (body.q) {
        if (typeof body.q !== 'string' || body.q.length > 500) throw new BadRequest('Invalid q')
        params.append('q', body.q)
      }

      const token = await getAccessToken(admin)
      const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/threads?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await response.json()
      if (!response.ok) {
        console.error('Google API Error (listThreads):', data?.error?.message)
        throw new Error(`Gmail API Error: ${data.error?.message || response.status}`)
      }
      return jsonResponse(req, data)
    }

    if (action === 'getThread') {
      if (!isSafeGmailId(body.threadId)) throw new BadRequest('Invalid threadId')
      const token = await getAccessToken(admin)
      const response = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${body.threadId}?format=full`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      return jsonResponse(req, await response.json())
    }

    if (action === 'getAttachment') {
      if (!isSafeGmailId(body.messageId) || !isSafeGmailId(body.attachmentId)) {
        throw new BadRequest('Invalid messageId or attachmentId')
      }
      const token = await getAccessToken(admin)
      const response = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${body.messageId}/attachments/${body.attachmentId}`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      return jsonResponse(req, await response.json())
    }

    return jsonResponse(req, { error: 'Unknown action' }, 400)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[gmail-auth] error:', message)
    return jsonResponse(req, { error: message }, 400)
  }
})

// gmail-auth : connexion OAuth de la boîte Gmail du groupe et lecture des fils.
// Sécurité (BAR-6) :
// - déployer avec verify_jwt = true ;
// - chaque appel exige un JWT de session d'un membre actif ;
// - auth_url / exchange (remplacement du jeton Gmail) réservés aux admins ;
// - redirect_uri limité à <origine autorisée>/settings/gmail-callback ;
// - paramètre OAuth `state` signé et lié à l'admin appelant (BAR-19) : exchange
//   refuse un code sans state valide, expiré ou émis pour un autre utilisateur ;
// - CORS limité aux origines autorisées (ALLOWED_ORIGINS ou band-manager.org + localhost).
// BAR-21 : aucune erreur brute (Google, Postgres, interne) n'est renvoyée au client :
// message fixe + requestId, détail uniquement dans les journaux (_shared/errors.ts).
// BAR-22 : integration_tokens est la seule source du jeton Gmail, partagée
// avec gmail-sync et gmail-thread via _shared/gmailToken.ts.
// BAR-1172 (G14, G15) : un jeton par groupe. Le groupe est celui de la fiche de
// l'appelant (requireMember), jamais un paramètre : statut, lecture et
// remplacement du jeton ne visent que (groupe de l'appelant, 'gmail'). Le state
// OAuth porte aussi ce groupe, vérifié au retour : le jeton est rangé sous le
// groupe ACTUEL de l'admin, qui doit être celui qui a demandé l'URL.
import { corsHeadersFor, jsonResponse, requireMember, allowedOrigins } from '../_shared/auth.ts'
import { isAllowedGmailRedirectUri, isSafeGmailId } from '../_shared/security.ts'
import { createOAuthState, verifyOAuthState } from '../_shared/oauthState.ts'
import { PublicError, badRequest, createRequestId, gmailApiError, toClientError } from '../_shared/errors.ts'
import {
  TOKEN_ON_CONFLICT,
  getGmailAccessToken,
  gmailOAuthEnv,
  toGmailTokenPublicError,
  tokenRowFromExchange,
  type TokenStore,
} from '../_shared/gmailToken.ts'
import type { BandScopedClient } from '../_shared/bandScope.ts'

const ADMIN_ACTIONS = new Set(['auth_url', 'exchange'])
const MEMBER_ACTIONS = new Set(['checkStatus', 'listThreads', 'getThread', 'getAttachment'])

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

async function getAccessToken(db: BandScopedClient): Promise<string> {
  // BAR-22 : même source et même logique de rafraîchissement que gmail-sync / gmail-thread.
  // BAR-1172 : jeton du groupe de l'appelant seulement (client borné au groupe).
  // Les erreurs connues deviennent des PublicError (BAR-21) : 409 / 401 avec message fixe.
  try {
    return await getGmailAccessToken(db as unknown as TokenStore, gmailOAuthEnv((k) => Deno.env.get(k)))
  } catch (e) {
    throw toGmailTokenPublicError(e)
  }
}

// Lit la réponse Gmail ; en cas d'échec, l'erreur Google reste dans les journaux.
async function readGmailJson(response: Response, label: string): Promise<unknown> {
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw gmailApiError(response.status, `${label} (${response.status}): ${text || response.statusText}`)
  }
  return await response.json()
}

Deno.serve(async (req) => {
  const requestId = createRequestId()

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeadersFor(req) })
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed', requestId }, 405)
  }

  let body: Body = {}
  try {
    const text = await req.text()
    if (text) body = JSON.parse(text)
  } catch {
    return jsonResponse(req, { error: 'Invalid JSON body', requestId }, 400)
  }

  const action = body.action ?? ''
  if (!ADMIN_ACTIONS.has(action) && !MEMBER_ACTIONS.has(action)) {
    // Contrôle d'accès avant de répondre quoi que ce soit d'autre.
    const auth = await requireMember(req)
    if (!auth.ok) return auth.response
    return jsonResponse(req, { error: 'Unknown action', requestId }, 400)
  }

  const auth = await requireMember(req, { requireAdmin: ADMIN_ACTIONS.has(action) })
  if (!auth.ok) return auth.response
  const { db, caller } = auth

  console.log(`[gmail-auth:${requestId}] action=${action} caller=${caller.authUid}`)

  try {
    if (action === 'checkStatus') {
      const { data, error } = await db
        .from('integration_tokens')
        .select('updated_at, service')
        .eq('service', 'gmail')
        .maybeSingle()
      if (error) throw error
      return jsonResponse(req, { connected: !!data, last_updated: data?.updated_at })
    }

    if (action === 'auth_url') {
      if (!isAllowedGmailRedirectUri(body.redirect_uri, allowedOrigins)) throw badRequest('Invalid redirect_uri')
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
      const state = await createOAuthState(oauthStateSecret(), caller.authUid, caller.bandId)
      url.searchParams.set('state', state)
      return jsonResponse(req, { url: url.toString(), state })
    }

    if (action === 'exchange') {
      if (!body.code || typeof body.code !== 'string') throw badRequest('Missing code')
      if (!isAllowedGmailRedirectUri(body.redirect_uri, allowedOrigins)) throw badRequest('Invalid redirect_uri')
      const stateCheck = await verifyOAuthState(oauthStateSecret(), body.state, caller.authUid, caller.bandId)
      if (!stateCheck.ok) {
        console.warn(`[gmail-auth:${requestId}] exchange refusé (state ${stateCheck.reason}) caller=${caller.authUid}`)
        throw badRequest('Invalid OAuth state')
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
      if (tokens.error) throw new PublicError(400, 'Gmail authorization failed', `exchange: ${tokens.error_description || tokens.error}`)

      // Google ne renvoie pas toujours de refresh_token : on garde alors l'existant.
      // BAR-1172 : rangé sous le groupe de l'admin (band_id posé par le client borné).
      const { error } = await db
        .from('integration_tokens')
        .upsert(tokenRowFromExchange(tokens, Date.now()), { onConflict: TOKEN_ON_CONFLICT })
      if (error) throw error

      console.log(`[gmail-auth:${requestId}] Gmail token replaced by ${caller.authUid}`)
      return jsonResponse(req, { success: true })
    }

    if (action === 'listThreads') {
      const params = new URLSearchParams({ maxResults: '20' })
      if (body.pageToken) {
        if (typeof body.pageToken !== 'string' || body.pageToken.length > 512) throw badRequest('Invalid pageToken')
        params.append('pageToken', body.pageToken)
      }
      if (body.q) {
        if (typeof body.q !== 'string' || body.q.length > 500) throw badRequest('Invalid q')
        params.append('q', body.q)
      }

      const token = await getAccessToken(db)
      const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/threads?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      return jsonResponse(req, await readGmailJson(response, 'listThreads'))
    }

    if (action === 'getThread') {
      if (!isSafeGmailId(body.threadId)) throw badRequest('Invalid threadId')
      const token = await getAccessToken(db)
      const response = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${body.threadId}?format=full`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      return jsonResponse(req, await readGmailJson(response, 'getThread'))
    }

    if (action === 'getAttachment') {
      if (!isSafeGmailId(body.messageId) || !isSafeGmailId(body.attachmentId)) {
        throw badRequest('Invalid messageId or attachmentId')
      }
      const token = await getAccessToken(db)
      const response = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${body.messageId}/attachments/${body.attachmentId}`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      return jsonResponse(req, await readGmailJson(response, 'getAttachment'))
    }

    return jsonResponse(req, { error: 'Unknown action', requestId }, 400)
  } catch (error) {
    const { status, body: errorBody, logMessage } = toClientError(error, requestId)
    console.error(`[gmail-auth:${requestId}] action=${action} status=${status} error: ${logMessage}`)
    return jsonResponse(req, errorBody, status)
  }
})

// Source unique du jeton Gmail pour les fonctions edge (BAR-22).
//
// Le jeton de rafraîchissement vit uniquement dans public.integration_tokens
// (ligne service = 'gmail'), écrite par gmail-auth lors de la connexion depuis
// l'UI. gmail-auth, gmail-sync et gmail-thread le lisent tous ici, avec le
// client service-role obtenu APRÈS requireMember() : plus de variable
// GMAIL_REFRESH_TOKEN, donc une reconnexion depuis l'UI s'applique partout.
//
// BAR-1172 (G14) : un jeton par groupe, clé (band_id, service). `store` est le
// client borné au groupe de l'appelant (requireMember → db, bandScope.ts) : la
// lecture et le rafraîchissement ne visent que la ligne (groupe, 'gmail'), et
// tokenRowFromExchange ne porte pas de band_id (le client borné le pose).
//
// Le client OAuth est celui qui a émis le jeton (GMAIL_CLIENT_ID /
// GMAIL_CLIENT_SECRET, utilisés par gmail-auth) : un refresh token Google n'est
// valable qu'avec le client qui l'a délivré.
//
// Module sans dépendance Deno : testé par vitest (gmailToken.test.ts).

import { PublicError } from './errors.ts'

export const GMAIL_SERVICE = 'gmail'
export const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
/** Marge avant expiration en dessous de laquelle on rafraîchit (ms). */
export const REFRESH_MARGIN_MS = 60_000

/** Codes d'erreur stables, mappés en statut HTTP par les fonctions. */
export const GMAIL_NOT_CONNECTED = 'GMAIL_NOT_CONNECTED'
export const GMAIL_AUTH = 'GMAIL_AUTH'
export const GMAIL_OAUTH_CONFIG = 'GMAIL_OAUTH_CONFIG'

export type GmailTokenRow = {
  access_token: string | null
  refresh_token: string | null
  expires_at: number | string | null
}

type DbError = { message: string } | null

/**
 * Sous-ensemble du client borné au groupe (bandScope.ts) utilisé ici : chaque
 * requête y est déjà filtrée par band_id. Facilite les tests.
 */
export type TokenStore = {
  from(table: 'integration_tokens'): {
    select(columns: string): {
      eq(column: 'service', value: string): {
        maybeSingle(): PromiseLike<{ data: GmailTokenRow | null; error: DbError }>
      }
    }
    update(values: Record<string, unknown>): {
      eq(column: 'service', value: string): PromiseLike<{ error: DbError }>
    }
  }
}

export type GmailTokenDeps = {
  clientId: string
  clientSecret: string
  fetchFn?: typeof fetch
  now?: () => number
  /** Délai max de l'appel à Google (ms). */
  timeoutMs?: number
}

/** Le jeton d'accès stocké est-il encore utilisable (avec une marge) ? */
export function isAccessTokenFresh(row: GmailTokenRow, now: number): boolean {
  const expiresAt = row.expires_at == null ? NaN : Number(row.expires_at)
  return Boolean(row.access_token) && Number.isFinite(expiresAt) && expiresAt > now + REFRESH_MARGIN_MS
}

/** Cible de conflit de l'upsert du jeton (clé primaire (band_id, service), G6). */
export const TOKEN_ON_CONFLICT = 'band_id,service'

/**
 * Valeurs à enregistrer après l'échange d'un code OAuth. Google ne renvoie pas
 * toujours de refresh_token : on ne l'écrase alors pas (la colonne est omise).
 * Sans band_id : le client borné au groupe le pose (upsert sur TOKEN_ON_CONFLICT).
 */
export function tokenRowFromExchange(
  tokens: { access_token?: string; refresh_token?: string; expires_in?: number },
  now: number
): Record<string, unknown> {
  if (!tokens.access_token) throw new Error('OAuth exchange returned no access_token')
  const row: Record<string, unknown> = {
    service: GMAIL_SERVICE,
    access_token: tokens.access_token,
    expires_at: now + Number(tokens.expires_in ?? 0) * 1000,
    updated_at: new Date(now).toISOString(),
  }
  if (tokens.refresh_token) row.refresh_token = tokens.refresh_token
  return row
}

async function postWithTimeout(fetchFn: typeof fetch, body: URLSearchParams, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchFn(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
    })
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw new Error('FETCH_TIMEOUT')
    throw e
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * Renvoie un jeton d'accès Gmail valide, en le rafraîchissant si besoin à
 * partir du refresh token stocké dans integration_tokens. `store` doit être le
 * client borné au groupe de l'appelant (requireMember → db), obtenu après le
 * contrôle d'accès : jamais le jeton d'un autre groupe.
 *
 * Erreurs : GMAIL_NOT_CONNECTED (aucune ligne / pas de refresh token),
 * GMAIL_AUTH (jeton révoqué ou expiré côté Google), GMAIL_OAUTH_CONFIG
 * (secrets OAuth absents), FETCH_TIMEOUT, ou message générique.
 */
export async function getGmailAccessToken(store: TokenStore, deps: GmailTokenDeps): Promise<string> {
  const now = deps.now ?? Date.now
  const fetchFn = deps.fetchFn ?? fetch

  const { data, error } = await store
    .from('integration_tokens')
    .select('access_token, refresh_token, expires_at')
    .eq('service', GMAIL_SERVICE)
    .maybeSingle()
  if (error) throw new Error(`integration_tokens lookup failed: ${error.message}`)
  if (!data) throw new Error(GMAIL_NOT_CONNECTED)

  if (isAccessTokenFresh(data, now())) return data.access_token as string

  if (!data.refresh_token) throw new Error(GMAIL_NOT_CONNECTED)
  if (!deps.clientId || !deps.clientSecret) throw new Error(GMAIL_OAUTH_CONFIG)

  const res = await postWithTimeout(
    fetchFn,
    new URLSearchParams({
      client_id: deps.clientId,
      client_secret: deps.clientSecret,
      refresh_token: data.refresh_token,
      grant_type: 'refresh_token',
    }),
    deps.timeoutMs ?? 15_000
  )
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string
    expires_in?: number
    error?: string
  }

  // invalid_grant : jeton révoqué / expiré → un admin doit reconnecter Gmail.
  if (json.error === 'invalid_grant') throw new Error(GMAIL_AUTH)
  if (!res.ok || json.error || !json.access_token) {
    throw new Error(`OAuth refresh failed (${res.status}): ${json.error ?? 'no access_token'}`)
  }

  const refreshedAt = now()
  const { error: updateError } = await store
    .from('integration_tokens')
    .update({
      access_token: json.access_token,
      expires_at: refreshedAt + Number(json.expires_in ?? 0) * 1000,
      updated_at: new Date(refreshedAt).toISOString(),
    })
    .eq('service', GMAIL_SERVICE)
  // Le jeton obtenu reste valable même si la mise en cache échoue.
  if (updateError) console.error('[gmail-token] cache update failed', updateError.message)

  return json.access_token
}

/** Lit la configuration OAuth (mêmes variables que gmail-auth). */
export function gmailOAuthEnv(get: (name: string) => string | undefined): Pick<GmailTokenDeps, 'clientId' | 'clientSecret'> {
  return {
    clientId: (get('GMAIL_CLIENT_ID') ?? '').trim(),
    clientSecret: (get('GMAIL_CLIENT_SECRET') ?? '').trim(),
  }
}

/**
 * Convertit une erreur de getGmailAccessToken en PublicError (BAR-21) :
 * 409 « Gmail not connected », 401 « Gmail auth failed ». Les autres erreurs
 * sont renvoyées telles quelles (toClientError en fera un 500 générique).
 */
export function toGmailTokenPublicError(err: unknown): unknown {
  const detail = err instanceof Error ? err.message : String(err)
  if (detail === GMAIL_NOT_CONNECTED) return new PublicError(409, 'Gmail not connected', detail)
  if (detail === GMAIL_AUTH) return new PublicError(401, 'Gmail auth failed', detail)
  return err
}

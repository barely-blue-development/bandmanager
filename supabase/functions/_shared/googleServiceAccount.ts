// Jeton d'accès Google pour le compte de service Drive (BAR-211).
// Module pur (WebCrypto + fetch injecté, sans API Deno) : testé sous vitest.
//
// Règles de l'avis sécurité (BAR-212) :
// - B1 : scope drive.readonly SEUL, pas de délégation (`sub` jamais renseigné) ;
// - B7 : ni la clé, ni le jeton, ni le message d'erreur de JSON.parse (qui
//   contient un extrait de la clé) ne sont journalisés ni renvoyés ;
// - le jeton reste en mémoire de l'isolat, renouvelé 5 min avant expiration.
//   Rien n'est persisté.

export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly'
/** Toujours cet hôte : on ignore le `token_uri` du secret (pas d'assertion envoyée ailleurs). */
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'

const REFRESH_MARGIN_MS = 5 * 60 * 1000
const TOKEN_TIMEOUT_MS = 10_000

export type ServiceAccountKey = { clientEmail: string; privateKeyPem: string }

/**
 * Lit le JSON du compte de service. Renvoie null si le secret manque ou est
 * illisible, SANS exposer l'erreur de JSON.parse (elle cite l'entrée).
 */
export function parseServiceAccountKey(raw: string | null | undefined): ServiceAccountKey | null {
  if (!raw || !raw.trim()) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    // Volontairement silencieux : le message contient un extrait de la clé.
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>
  const clientEmail = obj.client_email
  const privateKey = obj.private_key
  if (typeof clientEmail !== 'string' || !/^[^@\s]+@[^@\s]+$/.test(clientEmail)) return null
  if (typeof privateKey !== 'string' || !privateKey.includes('-----BEGIN PRIVATE KEY-----')) return null
  return { clientEmail, privateKeyPem: privateKey }
}

function base64UrlFromBytes(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlFromString(s: string): string {
  return base64UrlFromBytes(new TextEncoder().encode(s))
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '')
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

/** JWT d'assertion signé RS256 (RFC 7523), scope drive.readonly uniquement. */
export async function signServiceAccountAssertion(key: ServiceAccountKey, nowMs: number): Promise<string> {
  const iat = Math.floor(nowMs / 1000)
  const header = { alg: 'RS256', typ: 'JWT' }
  const claims = {
    iss: key.clientEmail,
    scope: DRIVE_READONLY_SCOPE,
    aud: GOOGLE_TOKEN_URL,
    iat,
    exp: iat + 3600,
  }
  const signingInput = `${base64UrlFromString(JSON.stringify(header))}.${base64UrlFromString(JSON.stringify(claims))}`
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(key.privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, new TextEncoder().encode(signingInput))
  return `${signingInput}.${base64UrlFromBytes(new Uint8Array(sig))}`
}

/** Échec d'obtention du jeton : message fixe, aucun détail (ni réponse Google, ni clé). */
export class DriveTokenError extends Error {
  constructor() {
    super('Drive token unavailable')
    this.name = 'DriveTokenError'
  }
}

export type TokenProvider = {
  getToken(): Promise<string>
  /** À appeler si Google répond 401 avec le jeton en cache. */
  invalidate(): void
}

export function createServiceAccountTokenProvider(
  key: ServiceAccountKey,
  fetchImpl: typeof fetch,
  now: () => number = Date.now
): TokenProvider {
  let cached: { token: string; expiresAt: number } | null = null
  let pending: Promise<string> | null = null

  async function refresh(): Promise<string> {
    let assertion: string
    try {
      assertion = await signServiceAccountAssertion(key, now())
    } catch {
      // Clé PEM invalide : on ne relaie pas l'erreur WebCrypto.
      throw new DriveTokenError()
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS)
    let res: Response
    try {
      res = await fetchImpl(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }).toString(),
        redirect: 'manual',
        signal: controller.signal,
      })
    } catch {
      throw new DriveTokenError()
    } finally {
      clearTimeout(timer)
    }
    if (!res.ok) throw new DriveTokenError()
    let body: { access_token?: unknown; expires_in?: unknown }
    try {
      body = await res.json()
    } catch {
      throw new DriveTokenError()
    }
    if (typeof body.access_token !== 'string' || !body.access_token) throw new DriveTokenError()
    const ttlS = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 3600
    cached = { token: body.access_token, expiresAt: now() + ttlS * 1000 }
    return body.access_token
  }

  return {
    async getToken() {
      if (cached && now() < cached.expiresAt - REFRESH_MARGIN_MS) return cached.token
      // Une seule demande de jeton à la fois par isolat.
      pending ??= refresh().finally(() => {
        pending = null
      })
      return pending
    },
    invalidate() {
      cached = null
    },
  }
}

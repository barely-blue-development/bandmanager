// Paramètre `state` de l'OAuth Gmail (BAR-19), logique pure (WebCrypto) partagée
// entre la fonction edge gmail-auth (Deno) et les tests vitest (Node).
//
// Le state est un jeton signé HMAC-SHA256 : `<charge utile base64url>.<signature base64url>`.
// La charge utile lie le state à l'utilisateur Auth qui a demandé l'URL
// d'autorisation (`u`), contient un nonce aléatoire (`n`) et une expiration (`e`, ms).
// `exchange` refuse tout code présenté sans state valide, émis pour un autre
// utilisateur, ou expiré : un lien `/settings/gmail-callback?code=…` forgé par un
// tiers ne peut plus connecter sa propre boîte Gmail via la session d'un admin.
// BAR-1172 (G15) : la charge utile porte aussi le groupe de l'admin (`b`). Au
// retour, `b` doit être le groupe ACTUEL de l'appelant : un state émis dans un
// groupe ne range jamais un jeton dans un autre. Un state sans `b` (émis avant
// le multi-groupe) est refusé. Même secret (OAUTH_STATE_SECRET), nouveau domaine
// de signature : un ancien state ne se vérifie plus.
import { timingSafeEqual } from './security.ts'

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
const DOMAIN = 'bandmanager.gmail-oauth-state.v2'
const MAX_STATE_LENGTH = 1024

export type OAuthStateError = 'missing' | 'malformed' | 'bad_signature' | 'expired' | 'wrong_user' | 'wrong_band'
export type OAuthStateCheck = { ok: true } | { ok: false; reason: OAuthStateError }

function toBase64Url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null
  try {
    const bin = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4))
    return Uint8Array.from(bin, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

async function sign(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${DOMAIN}.${payload}`))
  return toBase64Url(new Uint8Array(sig))
}

function assertSecret(secret: string): void {
  if (!secret || secret.length < 16) throw new Error('OAuth state secret missing or too short')
}

/** Crée un state signé, lié à l'utilisateur Auth `authUid` et à son groupe `bandId`. */
export async function createOAuthState(
  secret: string,
  authUid: string,
  bandId: string,
  now: number = Date.now(),
  ttlMs: number = OAUTH_STATE_TTL_MS
): Promise<string> {
  assertSecret(secret)
  if (!authUid) throw new Error('authUid required')
  if (!bandId) throw new Error('bandId required')
  const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
  const payload = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ u: authUid, b: bandId, n: nonce, e: now + ttlMs }))
  )
  return `${payload}.${await sign(secret, payload)}`
}

/** Vérifie un state reçu au callback : signature, expiration, utilisateur et groupe. */
export async function verifyOAuthState(
  secret: string,
  state: unknown,
  authUid: string,
  bandId: string,
  now: number = Date.now()
): Promise<OAuthStateCheck> {
  assertSecret(secret)
  if (typeof state !== 'string' || state.length === 0) return { ok: false, reason: 'missing' }
  if (state.length > MAX_STATE_LENGTH) return { ok: false, reason: 'malformed' }
  const parts = state.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'malformed' }
  const [payload, signature] = parts

  if (!timingSafeEqual(signature, await sign(secret, payload))) return { ok: false, reason: 'bad_signature' }

  const raw = fromBase64Url(payload)
  if (!raw) return { ok: false, reason: 'malformed' }
  let data: { u?: unknown; b?: unknown; n?: unknown; e?: unknown }
  try {
    data = JSON.parse(new TextDecoder().decode(raw))
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (
    typeof data?.u !== 'string' ||
    typeof data.b !== 'string' ||
    typeof data.n !== 'string' ||
    typeof data.e !== 'number'
  ) {
    return { ok: false, reason: 'malformed' }
  }
  if (now > data.e) return { ok: false, reason: 'expired' }
  if (!authUid || !timingSafeEqual(data.u, authUid)) return { ok: false, reason: 'wrong_user' }
  if (!bandId || !timingSafeEqual(data.b, bandId)) return { ok: false, reason: 'wrong_band' }
  return { ok: true }
}

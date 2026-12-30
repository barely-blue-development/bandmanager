// Gardes d'entrée des fonctions edge appelables par un membre (BAR-858).
// Module pur (sans API Deno) : testé sous vitest (validation.test.ts).
//
// Après BAR-916, push-notifications est le seul chemin d'écriture dans
// push_subscriptions : la validation de l'abonnement ci-dessous est la seule
// barrière avant que concert-notifications et concert-preparation-reminders
// n'envoient des notifications (web-push) à l'endpoint enregistré.

/** Objet JSON (ni null, ni tableau, ni valeur scalaire). */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Identifiant au format UUID (colonnes `uuid` de Postgres). */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value)
}

// --- Abonnement Web Push -------------------------------------------------

/** Hôtes exacts des services push des navigateurs (Chrome/Edge Chromium, Firefox, Safari). */
const PUSH_HOSTS = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'])

/** Sous-domaines autorisés (`*.push.services.mozilla.com`, `*.notify.windows.com`). */
const PUSH_HOST_SUFFIXES = ['.push.services.mozilla.com', '.notify.windows.com']

/** Longueur maximale d'un endpoint (les vrais endpoints font quelques centaines de caractères). */
export const MAX_PUSH_ENDPOINT_LENGTH = 2048

/** Libellé DNS : lettres minuscules, chiffres et tiret (ni en tête ni en fin), 63 caractères au plus. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** Hôte d'un service push de navigateur (nom d'hôte déjà normalisé par `new URL`). */
export function isAllowedPushHost(hostname: string): boolean {
  // Hôte limité aux libellés DNS (lettres, chiffres, tiret) ; un libellé vide
  // (« .notify.windows.com », point final…) est refusé aussi.
  if (!hostname.split('.').every((label) => DNS_LABEL.test(label))) return false
  if (PUSH_HOSTS.has(hostname)) return true
  return PUSH_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
}

/**
 * Endpoint Web Push acceptable : URL valide en `https:`, hôte d'un service push
 * de navigateur, sans identifiants ni port explicite, sous sa forme canonique.
 *
 * Forme canonique (`new URL(value).href === value`) : une URL avec antislash,
 * tabulation, majuscules dans l'hôte ou port par défaut écrit est refusée plutôt
 * que réinterprétée. Les endpoints fournis par les navigateurs
 * (PushSubscription.endpoint) sont déjà sous cette forme.
 */
export function isValidPushEndpoint(value: string): boolean {
  if (value.length === 0 || value.length > MAX_PUSH_ENDPOINT_LENGTH) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.username !== '' || url.password !== '' || url.port !== '') return false
  if (!isAllowedPushHost(url.hostname)) return false
  return url.href === value
}

// Clés de chiffrement (RFC 8291), encodées en base64url par PushSubscription.toJSON() :
// p256dh = point P-256 non compressé, 65 octets → 87 caractères (88 avec « = ») ;
// auth = secret de 16 octets → 22 caractères (24 avec « == »).
// L'alphabet base64 standard (+ /) est toléré : seule la longueur compte ici.
const P256DH_PATTERN = /^[A-Za-z0-9_+/-]{87}=?$/
const AUTH_PATTERN = /^[A-Za-z0-9_+/-]{22}(==)?$/

export function isValidP256dh(value: string): boolean {
  return P256DH_PATTERN.test(value)
}

export function isValidAuthSecret(value: string): boolean {
  return AUTH_PATTERN.test(value)
}

/** Messages fixes renvoyés au client (BAR-21) : jamais l'endpoint ni une clé. */
export const PUSH_SUBSCRIPTION_ERRORS = {
  missing: 'Missing push subscription payload',
  invalid: 'Invalid push subscription',
  endpoint: 'Invalid push endpoint',
  keys: 'Invalid push subscription keys',
} as const

export type ValidPushSubscription = {
  endpoint: string
  p256dh: string
  auth: string
  /** Date ISO, ou null si le navigateur n'en donne pas. */
  expirationTime: string | null
}

export type PushSubscriptionCheck =
  | { ok: true; subscription: ValidPushSubscription }
  | { ok: false; error: (typeof PUSH_SUBSCRIPTION_ERRORS)[keyof typeof PUSH_SUBSCRIPTION_ERRORS] }

function isAbsent(value: unknown): value is null | undefined {
  return value === undefined || value === null
}

/** Valide le champ `subscription` de l'action `subscribe` de push-notifications. */
export function validatePushSubscription(raw: unknown): PushSubscriptionCheck {
  if (isAbsent(raw)) return { ok: false, error: PUSH_SUBSCRIPTION_ERRORS.missing }
  if (!isJsonObject(raw)) return { ok: false, error: PUSH_SUBSCRIPTION_ERRORS.invalid }

  const { endpoint, keys, expirationTime } = raw
  if (!isAbsent(keys) && !isJsonObject(keys)) return { ok: false, error: PUSH_SUBSCRIPTION_ERRORS.invalid }
  const p256dh = keys?.p256dh
  const auth = keys?.auth

  // Types d'abord : un champ présent qui n'est pas une chaîne est invalide, pas « manquant ».
  for (const field of [endpoint, p256dh, auth]) {
    if (!isAbsent(field) && typeof field !== 'string') return { ok: false, error: PUSH_SUBSCRIPTION_ERRORS.invalid }
  }

  const cleanEndpoint = (endpoint as string | null | undefined)?.trim()
  const cleanP256dh = (p256dh as string | null | undefined)?.trim()
  const cleanAuth = (auth as string | null | undefined)?.trim()
  if (!cleanEndpoint || !cleanP256dh || !cleanAuth) return { ok: false, error: PUSH_SUBSCRIPTION_ERRORS.missing }

  let expiration: string | null = null
  if (!isAbsent(expirationTime)) {
    // Un nombre hors plage (ex. 1e20) ferait lever toISOString() : 400 plutôt qu'un 500.
    if (typeof expirationTime !== 'number' || Number.isNaN(new Date(expirationTime).getTime())) {
      return { ok: false, error: PUSH_SUBSCRIPTION_ERRORS.invalid }
    }
    expiration = new Date(expirationTime).toISOString()
  }

  if (!isValidPushEndpoint(cleanEndpoint)) return { ok: false, error: PUSH_SUBSCRIPTION_ERRORS.endpoint }
  if (!isValidP256dh(cleanP256dh) || !isValidAuthSecret(cleanAuth)) {
    return { ok: false, error: PUSH_SUBSCRIPTION_ERRORS.keys }
  }

  return {
    ok: true,
    subscription: { endpoint: cleanEndpoint, p256dh: cleanP256dh, auth: cleanAuth, expirationTime: expiration },
  }
}

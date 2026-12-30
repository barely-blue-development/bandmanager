// Logique de sécurité pure (sans dépendance Deno) partagée par les fonctions
// edge, testée par vitest (supabase/functions/_shared/security.test.ts).

export const DEFAULT_ALLOWED_ORIGINS = [
  'https://band-manager.org',
  'https://www.band-manager.org',
  // Sous-domaine d'un groupe (multi-groupe, BAR-1167 §5) : <slug>.band-manager.org.
  'https://*.band-manager.org',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const

export const GMAIL_CALLBACK_PATH = '/settings/gmail-callback'

/** Liste d'origines autorisées : variable ALLOWED_ORIGINS (séparée par des virgules) ou valeurs par défaut. */
export function parseAllowedOrigins(raw: string | null | undefined): string[] {
  const list = (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean)
  return list.length > 0 ? list : [...DEFAULT_ALLOWED_ORIGINS]
}

/** Un seul niveau de sous-domaine, au format d'un slug de groupe ([a-z0-9-], 63 caractères au plus). */
const SUBDOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * Origine autorisée : égalité stricte avec une entrée de la liste, ou entrée
 * joker « https://*.domaine » qui couvre exactement UN sous-domaine de
 * « domaine » (même schéma, sans port). « https://*.band-manager.org »
 * accepte https://demo.band-manager.org, mais ni band-manager.org, ni
 * a.b.band-manager.org, ni band-manager.org.evil.example, ni http://.
 */
export function isAllowedOrigin(origin: string | null | undefined, allowedOrigins: readonly string[]): boolean {
  if (!origin || origin.includes('*')) return false
  if (allowedOrigins.includes(origin)) return true
  const m = /^(https?):\/\/([^/:@]+)$/.exec(origin)
  if (!m) return false
  const [, scheme, host] = m
  return allowedOrigins.some((entry) => {
    const w = /^(https?):\/\/\*\.([a-z0-9.-]+)$/.exec(entry)
    if (!w || w[1] !== scheme) return false
    const suffix = '.' + w[2]
    return host.endsWith(suffix) && SUBDOMAIN_LABEL.test(host.slice(0, -suffix.length))
  })
}

export function buildCorsHeaders(
  origin: string | null,
  allowedOrigins: readonly string[],
  methods = 'POST, OPTIONS'
): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': methods,
    Vary: 'Origin',
  }
  if (origin && isAllowedOrigin(origin, allowedOrigins)) {
    headers['Access-Control-Allow-Origin'] = origin
  }
  return headers
}

/**
 * Le redirect_uri OAuth doit pointer vers la page de callback de l'app, sur
 * une origine autorisée. Empêche un tiers de détourner le code d'autorisation
 * Google vers son propre domaine.
 */
export function isAllowedGmailRedirectUri(
  redirectUri: unknown,
  allowedOrigins: readonly string[]
): redirectUri is string {
  if (typeof redirectUri !== 'string' || redirectUri.length > 2048) return false
  let url: URL
  try {
    url = new URL(redirectUri)
  } catch {
    return false
  }
  return (
    isAllowedOrigin(url.origin, allowedOrigins) &&
    url.pathname === GMAIL_CALLBACK_PATH &&
    url.search === '' &&
    url.hash === '' &&
    url.username === '' &&
    url.password === ''
  )
}

/** Identifiants Gmail (thread, message, pièce jointe) : caractères sûrs uniquement. */
export function isSafeGmailId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(value)
}

/** Comparaison à temps constant (secret partagé des tâches planifiées). */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ab = enc.encode(a)
  const bb = enc.encode(b)
  let diff = ab.length ^ bb.length
  const len = Math.max(ab.length, bb.length)
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0)
  }
  return diff === 0
}

/**
 * Autorise un appel planifié si l'en-tête x-cron-secret correspond au secret
 * configuré, ou si le jeton Bearer est la clé service-role. Refuse tout si le
 * secret n'est pas configuré (échec fermé), sauf clé service-role.
 */
export function isAuthorizedSchedulerCall(params: {
  cronSecretHeader: string | null
  authorizationHeader: string | null
  expectedCronSecret: string
  serviceRoleKey: string
}): boolean {
  const { cronSecretHeader, authorizationHeader, expectedCronSecret, serviceRoleKey } = params
  if (expectedCronSecret && cronSecretHeader && timingSafeEqual(cronSecretHeader, expectedCronSecret)) {
    return true
  }
  const bearer = authorizationHeader?.startsWith('Bearer ') ? authorizationHeader.slice(7) : ''
  return Boolean(serviceRoleKey && bearer && timingSafeEqual(bearer, serviceRoleKey))
}

export type AppUserRecord = { role: string | null; is_active: boolean | null } | null

export type AccessDecision = { ok: true } | { ok: false; status: 401 | 403; error: string }

/**
 * Décision d'accès à partir de l'utilisateur Auth vérifié et de sa fiche app_users.
 * Un e-mail non confirmé ne donne aucun droit (même règle que le trigger
 * app_user_identities, BAR-6) : sinon, n'importe qui pourrait s'inscrire avec
 * l'adresse d'un membre et appeler les fonctions edge sous son identité.
 */
export function decideAccess(
  authUser: { email?: string | null; email_confirmed_at?: string | null } | null,
  appUser: AppUserRecord,
  requireAdmin: boolean
): AccessDecision {
  if (!authUser?.email) return { ok: false, status: 401, error: 'Unauthorized' }
  if (!authUser.email_confirmed_at) return { ok: false, status: 403, error: 'Email not confirmed' }
  if (!appUser || appUser.is_active !== true) return { ok: false, status: 403, error: 'Forbidden' }
  if (requireAdmin && appUser.role !== 'admin') return { ok: false, status: 403, error: 'Admin only' }
  return { ok: true }
}

/**
 * Identifiant de fichier Google Drive (BAR-211, avis sécurité B3) : liste
 * blanche stricte, vérifiée AVANT d'insérer l'id dans l'URL de l'API Drive.
 * Sans ce contrôle, un id comme `../files?q=…` ferait de drive-media un proxy
 * vers toute l'API Drive avec le jeton du compte de service.
 * Même expression côté client (src/lib/drive-media.ts) et en base (BAR-213).
 */
export const DRIVE_FILE_ID_PATTERN = /^[A-Za-z0-9_-]{10,128}$/

export function isSafeDriveFileId(value: unknown): value is string {
  return typeof value === 'string' && DRIVE_FILE_ID_PATTERN.test(value)
}

/** Tailles de miniature acceptées (liste fermée, jamais de valeur libre). */
export const DRIVE_THUMB_SIZES = ['s220', 's400', 's800', 's1600'] as const
export type DriveThumbSize = (typeof DRIVE_THUMB_SIZES)[number]
export const DEFAULT_DRIVE_THUMB_SIZE: DriveThumbSize = 's400'

/** Taille absente → défaut ; taille hors liste → null (requête refusée). */
export function parseDriveThumbSize(value: string | null | undefined): DriveThumbSize | null {
  if (value === null || value === undefined || value === '') return DEFAULT_DRIVE_THUMB_SIZE
  return (DRIVE_THUMB_SIZES as readonly string[]).includes(value) ? (value as DriveThumbSize) : null
}

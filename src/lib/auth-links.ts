/**
 * Liens des e-mails d'authentification : adresses de retour et lecture de l'URL (BAR-1182).
 *
 * Supabase Auth n'accepte une adresse de retour (`redirectTo`, `emailRedirectTo`) que si elle
 * figure dans ses « URL de redirection autorisées » ; sinon il renvoie vers la Site URL, sans
 * erreur. Les deux routes ci-dessous y sont donc déclarées pour chaque domaine servi (BAR-1181) :
 * le domaine principal, `www` et le sous-domaine du groupe (BAR-1171).
 *
 * Module sans dépendance à `supabase.ts` : celui-ci l'importe pour lire le lien d'e-mail ouvert
 * (« mot de passe oublié », confirmation d'inscription) avant que le client ne lise l'URL.
 */

/** Page d'arrivée dans l'appli : après la connexion, et à la racine du site. */
export const APP_HOME_PATH = '/concerts'

/** Écran du nouveau mot de passe, où revient le lien de l'e-mail « mot de passe oublié ». */
export const RESET_PASSWORD_PATH = '/reset-password'

/**
 * Où revient le lien de confirmation d'inscription. La page de connexion dit alors que l'adresse
 * est confirmée (voir `markEmailConfirmed`), ou que le lien a été refusé.
 */
export const EMAIL_CONFIRMATION_PATH = '/login'

/** Adresse de retour absolue, sur le domaine qui sert l'appli (domaine principal, `www`, sous-domaine). */
export function authRedirectUrl(path: string): string {
  return `${window.location.origin}${path}`
}

function urlParams(raw: string): URLSearchParams {
  return new URLSearchParams(raw.replace(/^[#?]/, ''))
}

/** Lien d'e-mail accepté par Supabase : la session qu'il ouvre, et son type (`recovery`, `signup`…). */
export interface EmailLinkSession {
  type: string
  accessToken: string
}

/**
 * Lien d'e-mail accepté par Supabase : jeton d'accès et `type` dans le fragment (flux implicite
 * du client, `detectSessionInUrl`). Lu au démarrage, avant le client. Un retour de connexion
 * Google n'a pas de `type`.
 */
export function readEmailLinkSession(href: string): EmailLinkSession | null {
  const index = href.indexOf('#')
  if (index === -1) return null
  const params = urlParams(href.slice(index))
  const accessToken = params.get('access_token')
  const type = params.get('type')
  return accessToken && type ? { type, accessToken } : null
}

/** Lien « mot de passe oublié » accepté par Supabase (`type=recovery`). */
export function isRecoveryLink(href: string): boolean {
  return readEmailLinkSession(href)?.type === 'recovery'
}

function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='))
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
}

/** Ce que l'aiguillage lit dans le jeton d'accès. */
export interface AccessTokenClaims {
  /** Méthodes de connexion de la session (claim `amr`) ; `null` si le claim manque. */
  amr: string[] | null
  email: string | null
}

/**
 * Lecture locale du jeton d'accès, sans vérifier sa signature : elle ne sert qu'à l'aiguillage
 * des écrans. Le serveur reste le contrôle. `null` : jeton absent ou illisible.
 */
export function readAccessTokenClaims(accessToken: string | null | undefined): AccessTokenClaims | null {
  const payload = accessToken?.split('.')[1]
  if (!payload) return null
  try {
    const claims: unknown = JSON.parse(decodeBase64Url(payload))
    if (!claims || typeof claims !== 'object') return null
    const { amr, email } = claims as { amr?: unknown; email?: unknown }
    // Supabase Auth écrit `[{ method, timestamp }]` ; la norme (RFC 8176) admet aussi des chaînes.
    const methods = Array.isArray(amr)
      ? amr
          .map((entry: unknown) => (typeof entry === 'string' ? entry : (entry as { method?: unknown } | null)?.method))
          .filter((method): method is string => typeof method === 'string')
      : null
    return { amr: methods, email: typeof email === 'string' && email ? email : null }
  } catch {
    return null
  }
}

/** Méthodes des sessions ouvertes par un lien d'e-mail : celles de `Session.IsRecovery()` dans Supabase Auth. */
const EMAIL_LINK_METHODS: ReadonlySet<string> = new Set(['otp', 'magiclink', 'recovery'])

/**
 * Session ouverte par un lien d'e-mail (« mot de passe oublié » et tout autre lien : en flux
 * implicite, Supabase Auth leur donne la méthode `otp`). Une telle session ne sert qu'à choisir un
 * nouveau mot de passe, dans tous les onglets, puis elle est fermée. `null` : jeton absent ou
 * illisible (harnais E2E) ; on s'en tient alors à l'indicateur de l'onglet.
 */
export function isEmailLinkSession(accessToken: string | null | undefined): boolean | null {
  const methods = readAccessTokenClaims(accessToken)?.amr
  return methods ? methods.some((method) => EMAIL_LINK_METHODS.has(method)) : null
}

/**
 * Lien refusé par Supabase (déjà utilisé, expiré, mal copié) : il revient avec `error`,
 * `error_code` et `error_description`, dans le fragment (flux implicite) ou dans la requête.
 * Mêmes critères que le client Supabase, qui laisse alors ces paramètres dans l'URL.
 */
export function hasAuthLinkError(location: { hash: string; search: string }): boolean {
  return [location.hash, location.search].some((raw) => {
    const params = urlParams(raw)
    return params.has('error') || params.has('error_code') || params.has('error_description')
  })
}

/**
 * Parcours « mot de passe oublié » en cours dans cet onglet : posé à l'ouverture du lien, retiré
 * quand la session se ferme. En `sessionStorage` pour tenir après un rechargement (onglet
 * rechargé par le téléphone au retour d'une autre appli). Une fois la session lisible, c'est elle
 * qui décide (`isEmailLinkSession`) ; l'indicateur sert quand le jeton ne se lit pas (harnais E2E).
 */
export const PASSWORD_RECOVERY_KEY = 'bm:password-recovery'

export function markPasswordRecovery(): void {
  try {
    window.sessionStorage.setItem(PASSWORD_RECOVERY_KEY, '1')
  } catch {
    // Stockage indisponible (navigation privée stricte) : l'état en mémoire suffit.
  }
}

export function clearPasswordRecovery(): void {
  try {
    window.sessionStorage.removeItem(PASSWORD_RECOVERY_KEY)
  } catch {
    // Rien à retirer.
  }
}

export function hasPendingPasswordRecovery(): boolean {
  try {
    return window.sessionStorage.getItem(PASSWORD_RECOVERY_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Lien de confirmation d'inscription ouvert dans cet onglet : l'adresse est confirmée dès
 * l'ouverture du lien, et la session qu'il ouvre n'est pas gardée (voir `supabase.ts`). La page de
 * connexion le dit, avec l'adresse remplie, puis retire la note.
 */
export const EMAIL_CONFIRMED_KEY = 'bm:email-confirmed'

export function markEmailConfirmed(email: string | null): void {
  try {
    window.sessionStorage.setItem(EMAIL_CONFIRMED_KEY, email ?? '')
  } catch {
    // Stockage indisponible : la page de connexion s'affiche sans le message.
  }
}

/** Adresse confirmée par le lien (`''` si le jeton ne la donne pas), ou `null` sans lien. */
export function readEmailConfirmed(): string | null {
  try {
    return window.sessionStorage.getItem(EMAIL_CONFIRMED_KEY)
  } catch {
    return null
  }
}

export function clearEmailConfirmed(): void {
  try {
    window.sessionStorage.removeItem(EMAIL_CONFIRMED_KEY)
  } catch {
    // Rien à retirer.
  }
}

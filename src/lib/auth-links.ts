/**
 * Liens des e-mails d'authentification : adresses de retour et lecture de l'URL (BAR-1182).
 *
 * Supabase Auth n'accepte une adresse de retour (`redirectTo`, `emailRedirectTo`) que si elle
 * figure dans ses « URL de redirection autorisées » ; sinon il renvoie vers la Site URL, sans
 * erreur. Les deux routes ci-dessous y sont donc déclarées pour chaque domaine servi (BAR-1181) :
 * le domaine principal, `www` et le sous-domaine du groupe (BAR-1171).
 *
 * Module sans dépendance à `supabase.ts` : celui-ci l'importe pour noter un lien « mot de passe
 * oublié » avant que le client ne retire les jetons de l'URL.
 */

/** Écran du nouveau mot de passe, où revient le lien de l'e-mail « mot de passe oublié ». */
export const RESET_PASSWORD_PATH = '/reset-password'

/**
 * Où revient le lien de confirmation d'inscription. La page de connexion mène ensuite à
 * l'appli (ou à « Accès refusé ») une fois la session ouverte, et dit si le lien a été refusé.
 */
export const EMAIL_CONFIRMATION_PATH = '/login'

/** Adresse de retour absolue, sur le domaine qui sert l'appli (domaine principal, `www`, sous-domaine). */
export function authRedirectUrl(path: string): string {
  return `${window.location.origin}${path}`
}

function urlParams(raw: string): URLSearchParams {
  return new URLSearchParams(raw.replace(/^[#?]/, ''))
}

/**
 * Lien « mot de passe oublié » accepté par Supabase : jeton d'accès et `type=recovery` dans le
 * fragment (flux implicite du client, `detectSessionInUrl`). Lu au démarrage, avant le client.
 */
export function isRecoveryLink(href: string): boolean {
  const index = href.indexOf('#')
  if (index === -1) return false
  const params = urlParams(href.slice(index))
  return params.get('type') === 'recovery' && params.has('access_token')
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
 * quand le nouveau mot de passe est enregistré ou que la session se ferme. En `sessionStorage`
 * pour tenir après un rechargement (onglet rechargé par le téléphone au retour d'une autre appli).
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

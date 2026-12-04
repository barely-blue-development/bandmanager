// Paramètre OAuth `state` côté navigateur (BAR-19).
// Le state est émis et signé par la fonction edge gmail-auth (action auth_url),
// conservé dans le sessionStorage de l'onglet qui lance la connexion, puis
// comparé à celui renvoyé par Google sur /settings/gmail-callback avant tout
// appel à `exchange`. Un lien de callback forgé par un tiers (code de sa propre
// boîte Gmail) est donc rejeté avant même d'atteindre le serveur.

export const GMAIL_OAUTH_STATE_KEY = 'bandmanager.gmail_oauth_state'

export function saveExpectedGmailOAuthState(state: string, storage: Storage = window.sessionStorage): void {
  storage.setItem(GMAIL_OAUTH_STATE_KEY, state)
}

/**
 * Lit et supprime (usage unique) le state attendu, puis le compare à celui reçu.
 * Retourne false si l'un des deux est absent ou s'ils diffèrent.
 */
export function consumeExpectedGmailOAuthState(
  received: string | null,
  storage: Storage = window.sessionStorage
): boolean {
  const expected = storage.getItem(GMAIL_OAUTH_STATE_KEY)
  storage.removeItem(GMAIL_OAUTH_STATE_KEY)
  return Boolean(expected && received && expected === received)
}

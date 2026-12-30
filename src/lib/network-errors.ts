/**
 * Hors ligne avéré, ou autre échec ? (BAR-843, règle de Zoé sur BAR-948.)
 *
 * « Pas de connexion » n'est affiché que si la requête n'a pas pu partir : le navigateur se
 * dit hors ligne, ou `fetch` a été rejeté. supabase-js ne relaie pas ce rejet tel quel :
 * postgrest-js le recopie dans `error.message` (« TypeError: Failed to fetch »), auth-js le
 * range dans une `AuthRetryableFetchError` de statut 0. Le texte varie selon le navigateur
 * (« Failed to fetch », « NetworkError… », « Load failed »…).
 *
 * Un `fetch` rejeté lève une `TypeError`, mais une `TypeError` n'est pas toujours un `fetch`
 * rejeté : « Cannot read properties of undefined… » est un bogue. Seul son message dit
 * laquelle des deux on tient (Victor, BAR-979).
 *
 * Tout le reste (5xx, délai dépassé, cas inconnu) n'est pas « hors ligne » : en cas de doute,
 * l'écran dit que l'opération n'a pas abouti, ce qui n'est jamais faux, plutôt que d'envoyer
 * vérifier un réseau qui marche.
 */
import { isAuthRetryableFetchError } from '@supabase/supabase-js'

// `^TypeError: ` ne sert pas à la branche `TypeError` (un `error.message` ne commence pas par le nom
// de la classe), mais aux erreurs de postgrest-js, qui recopie le rejet sous la forme « TypeError:
// <texte du navigateur> », quel que soit ce texte. À garder (Victor, BAR-989).
const FETCH_REJECTED =
  /^TypeError: |failed to fetch|networkerror|network request failed|load failed|network connection was lost|internet connection appears to be offline/i

export function isOfflineError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (error instanceof TypeError) return FETCH_REJECTED.test(error.message)
  // Statut 0 : la requête n'a pas reçu de réponse (502, 503 et 504 ont leur statut).
  if (isAuthRetryableFetchError(error)) return error.status === 0
  const message = typeof error === 'object' && error !== null ? (error as { message?: unknown }).message : undefined
  return typeof message === 'string' && FETCH_REJECTED.test(message)
}

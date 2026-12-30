// BAR-843 : « Pas de connexion » seulement hors ligne avéré ; sinon « n'a pas abouti » (Zoé, BAR-948).
// BAR-979 : une `TypeError` n'est « hors ligne » que si son message est celui d'un `fetch` rejeté.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { isOfflineError } from '@/lib/network-errors'

// Forme d'une erreur de postgrest-js quand `fetch` est rejeté : le rejet est recopié dans le message.
const postgrestFetchError = (message: string) => ({ message, details: '', hint: '', code: '' })

afterEach(() => vi.restoreAllMocks())

describe('isOfflineError', () => {
  it.each([
    ['fetch rejeté, Chrome (TypeError)', new TypeError('Failed to fetch')],
    ['fetch rejeté, Firefox (TypeError)', new TypeError('NetworkError when attempting to fetch resource.')],
    ['fetch rejeté, Safari (TypeError)', new TypeError('Load failed')],
    ['postgrest-js, Chrome', postgrestFetchError('TypeError: Failed to fetch')],
    ['postgrest-js, Firefox', postgrestFetchError('TypeError: NetworkError when attempting to fetch resource.')],
    ['postgrest-js, Safari', postgrestFetchError('TypeError: Load failed')],
    // Seul `^TypeError: ` reconnaît ce texte (WebKit, échec DNS) : à garder (Victor, BAR-989).
    ['postgrest-js, autre texte du navigateur', postgrestFetchError('TypeError: A server with the specified hostname could not be found.')],
    ['auth-js, sans réponse (statut 0)', new AuthRetryableFetchError('Failed to fetch', 0)],
    ['Safari, connexion perdue', new Error('The network connection was lost.')],
  ])('hors ligne avéré : %s', (_label, error) => {
    // Navigateur en ligne : c'est l'erreur seule qui dit « hors ligne ».
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    expect(isOfflineError(error)).toBe(true)
  })

  it.each([
    ['auth-js, passerelle indisponible (503)', new AuthRetryableFetchError('Service Unavailable', 503)],
    ['auth-js, erreur serveur (500)', new AuthApiError('Internal error', 500, 'unexpected_failure')],
    ['postgrest-js, délai dépassé', postgrestFetchError('AbortError: signal is aborted without reason')],
    ['PostgREST, réponse 5xx', { message: 'Internal Server Error', details: null, hint: null, code: '500' }],
    ['PostgREST, session expirée', { message: 'JWT expired', code: 'PGRST301' }],
    ['erreur inconnue', new Error('boom')],
    // Un bogue levé dans un `try` (useProfileSave…) n'est pas une coupure (Victor, BAR-979).
    ['bogue (TypeError), propriété lue sur undefined', new TypeError("Cannot read properties of undefined (reading 'name')")],
    ['bogue (TypeError), appel d’une non-fonction', new TypeError('save is not a function')],
    ['sans erreur', null],
  ])('pas « hors ligne » : %s', (_label, error) => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    expect(isOfflineError(error)).toBe(false)
  })

  it('le navigateur se dit hors ligne : hors ligne, quelle que soit l’erreur', () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    expect(isOfflineError(new AuthApiError('Internal error', 500, 'unexpected_failure'))).toBe(true)
    expect(isOfflineError(null)).toBe(true)
  })
})

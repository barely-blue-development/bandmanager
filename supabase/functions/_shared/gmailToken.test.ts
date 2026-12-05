import { describe, expect, it, vi } from 'vitest'
import {
  GMAIL_AUTH,
  GMAIL_NOT_CONNECTED,
  GMAIL_OAUTH_CONFIG,
  REFRESH_MARGIN_MS,
  TOKEN_ENDPOINT,
  getGmailAccessToken,
  gmailOAuthEnv,
  isAccessTokenFresh,
  toGmailTokenPublicError,
  tokenRowFromExchange,
  type GmailTokenRow,
  type TokenStore,
} from './gmailToken'
import { PublicError, toClientError } from './errors'

const NOW = 1_800_000_000_000

/** Faux client service-role : une table integration_tokens en mémoire. */
function fakeStore(row: GmailTokenRow | null, opts: { selectError?: string; updateError?: string } = {}) {
  const state = { row: row ? { ...row } : null, updates: [] as Record<string, unknown>[], filters: [] as string[] }
  const store: TokenStore = {
    from: (table) => {
      expect(table).toBe('integration_tokens')
      return {
        select: () => ({
          eq: (_col, value) => {
            state.filters.push(value)
            return {
              maybeSingle: async () =>
                opts.selectError
                  ? { data: null, error: { message: opts.selectError } }
                  : { data: state.row ? { ...state.row } : null, error: null },
            }
          },
        }),
        update: (values) => ({
          eq: async (_col, value) => {
            state.filters.push(value)
            if (opts.updateError) return { error: { message: opts.updateError } }
            state.updates.push(values)
            if (state.row) Object.assign(state.row, values)
            return { error: null }
          },
        }),
      }
    },
  }
  return { store, state }
}

function googleResponse(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }))
}

const deps = { clientId: 'client-id', clientSecret: 'client-secret', now: () => NOW }

describe('isAccessTokenFresh', () => {
  it('accepte un jeton qui expire après la marge', () => {
    expect(isAccessTokenFresh({ access_token: 'a', refresh_token: 'r', expires_at: NOW + REFRESH_MARGIN_MS + 1 }, NOW)).toBe(true)
  })
  it('refuse un jeton proche de l’expiration, absent ou sans date', () => {
    expect(isAccessTokenFresh({ access_token: 'a', refresh_token: 'r', expires_at: NOW + REFRESH_MARGIN_MS }, NOW)).toBe(false)
    expect(isAccessTokenFresh({ access_token: null, refresh_token: 'r', expires_at: NOW * 2 }, NOW)).toBe(false)
    expect(isAccessTokenFresh({ access_token: 'a', refresh_token: 'r', expires_at: null }, NOW)).toBe(false)
  })
  it('accepte expires_at renvoyé en chaîne (bigint PostgREST)', () => {
    expect(isAccessTokenFresh({ access_token: 'a', refresh_token: 'r', expires_at: String(NOW + 3_600_000) }, NOW)).toBe(true)
  })
})

describe('getGmailAccessToken', () => {
  it('lit la ligne gmail et réutilise le jeton encore valide sans appeler Google', async () => {
    const { store, state } = fakeStore({ access_token: 'cached', refresh_token: 'r', expires_at: NOW + 3_600_000 })
    const fetchFn = googleResponse({})
    await expect(getGmailAccessToken(store, { ...deps, fetchFn })).resolves.toBe('cached')
    expect(fetchFn).not.toHaveBeenCalled()
    expect(state.filters).toEqual(['gmail'])
  })

  it('rafraîchit avec le refresh token stocké (pas une variable d’environnement) et met le cache à jour', async () => {
    const { store, state } = fakeStore({ access_token: 'old', refresh_token: 'stored-refresh', expires_at: NOW - 1 })
    const fetchFn = googleResponse({ access_token: 'fresh', expires_in: 3600 })
    await expect(getGmailAccessToken(store, { ...deps, fetchFn })).resolves.toBe('fresh')

    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(TOKEN_ENDPOINT)
    const sent = new URLSearchParams(String(init.body))
    expect(sent.get('refresh_token')).toBe('stored-refresh')
    expect(sent.get('client_id')).toBe('client-id')
    expect(sent.get('grant_type')).toBe('refresh_token')

    expect(state.updates).toEqual([
      { access_token: 'fresh', expires_at: NOW + 3_600_000, updated_at: new Date(NOW).toISOString() },
    ])
    // Le refresh token n'est jamais écrasé lors d'un simple rafraîchissement.
    expect(state.row?.refresh_token).toBe('stored-refresh')
  })

  it('une reconnexion (nouvelle ligne) est prise en compte au prochain appel', async () => {
    const { store, state } = fakeStore({ access_token: 'old', refresh_token: 'old-refresh', expires_at: NOW - 1 })
    state.row = { access_token: 'x', refresh_token: 'new-refresh', expires_at: NOW - 1 }
    const fetchFn = googleResponse({ access_token: 'fresh', expires_in: 3600 })
    await getGmailAccessToken(store, { ...deps, fetchFn })
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(new URLSearchParams(String(init.body)).get('refresh_token')).toBe('new-refresh')
  })

  it('GMAIL_NOT_CONNECTED si aucune ligne ou pas de refresh token', async () => {
    await expect(getGmailAccessToken(fakeStore(null).store, deps)).rejects.toThrow(GMAIL_NOT_CONNECTED)
    await expect(
      getGmailAccessToken(fakeStore({ access_token: 'a', refresh_token: null, expires_at: NOW - 1 }).store, deps)
    ).rejects.toThrow(GMAIL_NOT_CONNECTED)
  })

  it('GMAIL_AUTH si Google répond invalid_grant (jeton révoqué)', async () => {
    const { store, state } = fakeStore({ access_token: 'a', refresh_token: 'revoked', expires_at: NOW - 1 })
    const fetchFn = googleResponse({ error: 'invalid_grant' }, 400)
    await expect(getGmailAccessToken(store, { ...deps, fetchFn })).rejects.toThrow(GMAIL_AUTH)
    expect(state.updates).toEqual([])
  })

  it('GMAIL_OAUTH_CONFIG si les secrets OAuth manquent, sans appeler Google', async () => {
    const fetchFn = googleResponse({})
    const { store } = fakeStore({ access_token: 'a', refresh_token: 'r', expires_at: NOW - 1 })
    await expect(getGmailAccessToken(store, { ...deps, clientSecret: '', fetchFn })).rejects.toThrow(GMAIL_OAUTH_CONFIG)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('erreur générique (sans fuite du jeton) si Google répond sans access_token', async () => {
    const { store } = fakeStore({ access_token: 'a', refresh_token: 'secret-refresh', expires_at: NOW - 1 })
    const err = await getGmailAccessToken(store, { ...deps, fetchFn: googleResponse({ error: 'server_error' }, 500) }).catch(
      (e: Error) => e
    )
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/OAuth refresh failed \(500\)/)
    expect((err as Error).message).not.toContain('secret-refresh')
  })

  it('propage une erreur de lecture de la table', async () => {
    await expect(getGmailAccessToken(fakeStore(null, { selectError: 'boom' }).store, deps)).rejects.toThrow(
      /integration_tokens lookup failed/
    )
  })

  it('renvoie le jeton même si la mise en cache échoue', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { store } = fakeStore({ access_token: 'a', refresh_token: 'r', expires_at: NOW - 1 }, { updateError: 'ro' })
    await expect(
      getGmailAccessToken(store, { ...deps, fetchFn: googleResponse({ access_token: 'fresh', expires_in: 60 }) })
    ).resolves.toBe('fresh')
    spy.mockRestore()
  })
})

describe('tokenRowFromExchange', () => {
  it('enregistre le refresh token renvoyé par Google', () => {
    expect(tokenRowFromExchange({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }, NOW)).toEqual({
      service: 'gmail',
      access_token: 'a',
      refresh_token: 'r',
      expires_at: NOW + 3_600_000,
      updated_at: new Date(NOW).toISOString(),
    })
  })
  it('n’écrase pas le refresh token existant quand Google n’en renvoie pas', () => {
    expect(tokenRowFromExchange({ access_token: 'a', expires_in: 3600 }, NOW)).not.toHaveProperty('refresh_token')
  })
  it('refuse une réponse sans access_token', () => {
    expect(() => tokenRowFromExchange({ refresh_token: 'r' }, NOW)).toThrow()
  })
})

describe('gmailOAuthEnv', () => {
  it('utilise le même client OAuth que gmail-auth (GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET)', () => {
    const env: Record<string, string> = { GMAIL_CLIENT_ID: ' id ', GMAIL_CLIENT_SECRET: 'secret', GOOGLE_OAUTH_CLIENT_ID: 'other' }
    expect(gmailOAuthEnv((k) => env[k])).toEqual({ clientId: 'id', clientSecret: 'secret' })
  })
})

describe('toGmailTokenPublicError (gmail-auth, BAR-21 + BAR-22)', () => {
  it('jeton absent → 409 Gmail not connected, message fixe', () => {
    const e = toGmailTokenPublicError(new Error(GMAIL_NOT_CONNECTED))
    expect(e).toBeInstanceOf(PublicError)
    const res = toClientError(e, 'req-1')
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'Gmail not connected', requestId: 'req-1' })
  })

  it('invalid_grant → 401 Gmail auth failed', () => {
    const res = toClientError(toGmailTokenPublicError(new Error(GMAIL_AUTH)), 'req-2')
    expect(res.status).toBe(401)
    expect(res.body.error).toBe('Gmail auth failed')
  })

  it('erreur de base : 500 générique, détail Postgres jamais exposé', () => {
    const raw = new Error('integration_tokens lookup failed: relation secrète')
    const e = toGmailTokenPublicError(raw)
    expect(e).toBe(raw)
    const res = toClientError(e, 'req-3')
    expect(res.status).toBe(500)
    expect(JSON.stringify(res.body)).not.toContain('integration_tokens')
  })
})

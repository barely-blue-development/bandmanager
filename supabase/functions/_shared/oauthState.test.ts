import { describe, expect, it } from 'vitest'
import { OAUTH_STATE_TTL_MS, createOAuthState, verifyOAuthState } from './oauthState'

const SECRET = 'un-secret-de-test-suffisamment-long'
const ADMIN = '11111111-1111-1111-1111-111111111111'
const OTHER = '22222222-2222-2222-2222-222222222222'
const NOW = 1_800_000_000_000

describe('state OAuth Gmail (BAR-19)', () => {
  it('accepte un state valide pour le même utilisateur', async () => {
    const state = await createOAuthState(SECRET, ADMIN, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, NOW + 1000)).toEqual({ ok: true })
  })

  it('génère un state différent à chaque appel (nonce aléatoire)', async () => {
    const a = await createOAuthState(SECRET, ADMIN, NOW)
    const b = await createOAuthState(SECRET, ADMIN, NOW)
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  })

  it('refuse un state émis pour un autre utilisateur', async () => {
    const state = await createOAuthState(SECRET, OTHER, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, NOW)).toEqual({ ok: false, reason: 'wrong_user' })
  })

  it('refuse un state expiré', async () => {
    const state = await createOAuthState(SECRET, ADMIN, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, NOW + OAUTH_STATE_TTL_MS + 1)).toEqual({
      ok: false,
      reason: 'expired',
    })
  })

  it('refuse un state signé avec un autre secret', async () => {
    const state = await createOAuthState('un-autre-secret-tout-aussi-long', ADMIN, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, NOW)).toEqual({ ok: false, reason: 'bad_signature' })
  })

  it('refuse une charge utile modifiée (changement d’utilisateur ou d’expiration)', async () => {
    const state = await createOAuthState(SECRET, OTHER, NOW)
    const [, sig] = state.split('.')
    const forged = Buffer.from(JSON.stringify({ u: ADMIN, n: 'x', e: NOW + 1e12 })).toString('base64url')
    expect(await verifyOAuthState(SECRET, `${forged}.${sig}`, ADMIN, NOW)).toEqual({
      ok: false,
      reason: 'bad_signature',
    })
  })

  it('refuse un state absent ou mal formé', async () => {
    for (const bad of [undefined, null, '', 42, {}]) {
      expect(await verifyOAuthState(SECRET, bad, ADMIN, NOW)).toEqual({ ok: false, reason: 'missing' })
    }
    for (const bad of ['abc', 'a.b.c', '.sig', 'payload.', 'x'.repeat(2000)]) {
      const res = await verifyOAuthState(SECRET, bad, ADMIN, NOW)
      expect(res.ok).toBe(false)
    }
  })

  it('échoue fermé si le secret est absent ou trop court', async () => {
    await expect(createOAuthState('', ADMIN, NOW)).rejects.toThrow()
    await expect(verifyOAuthState('court', 'a.b', ADMIN, NOW)).rejects.toThrow()
  })
})

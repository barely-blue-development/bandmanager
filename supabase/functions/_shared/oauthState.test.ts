import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { OAUTH_STATE_TTL_MS, createOAuthState, verifyOAuthState } from './oauthState'

const SECRET = 'un-secret-de-test-suffisamment-long'
const ADMIN = '11111111-1111-1111-1111-111111111111'
const OTHER = '22222222-2222-2222-2222-222222222222'
// BAR-1172 (G15) : groupes A et B.
const BAND_A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const BAND_B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const NOW = 1_800_000_000_000

/** Signe une charge utile arbitraire avec le vrai secret (même schéma que oauthState.ts). */
function signRaw(payload: object, secret = SECRET, domain = 'bandmanager.gmail-oauth-state.v2'): string {
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = createHmac('sha256', secret).update(`${domain}.${p}`).digest('base64url')
  return `${p}.${sig}`
}

describe('state OAuth Gmail (BAR-19)', () => {
  it('accepte un state valide pour le même utilisateur et le même groupe', async () => {
    const state = await createOAuthState(SECRET, ADMIN, BAND_A, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, BAND_A, NOW + 1000)).toEqual({ ok: true })
  })

  it('génère un state différent à chaque appel (nonce aléatoire)', async () => {
    const a = await createOAuthState(SECRET, ADMIN, BAND_A, NOW)
    const b = await createOAuthState(SECRET, ADMIN, BAND_A, NOW)
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  })

  it('refuse un state émis pour un autre utilisateur', async () => {
    const state = await createOAuthState(SECRET, OTHER, BAND_A, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, BAND_A, NOW)).toEqual({ ok: false, reason: 'wrong_user' })
  })

  it('refuse un state expiré', async () => {
    const state = await createOAuthState(SECRET, ADMIN, BAND_A, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, BAND_A, NOW + OAUTH_STATE_TTL_MS + 1)).toEqual({
      ok: false,
      reason: 'expired',
    })
  })

  it('refuse un state signé avec un autre secret', async () => {
    const state = await createOAuthState('un-autre-secret-tout-aussi-long', ADMIN, BAND_A, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, BAND_A, NOW)).toEqual({ ok: false, reason: 'bad_signature' })
  })

  it('refuse une charge utile modifiée (changement d’utilisateur, de groupe ou d’expiration)', async () => {
    const state = await createOAuthState(SECRET, OTHER, BAND_B, NOW)
    const [, sig] = state.split('.')
    for (const payload of [
      { u: ADMIN, b: BAND_B, n: 'x', e: NOW + 1e12 },
      { u: OTHER, b: BAND_A, n: 'x', e: NOW + 1e12 },
    ]) {
      const forged = Buffer.from(JSON.stringify(payload)).toString('base64url')
      expect(await verifyOAuthState(SECRET, `${forged}.${sig}`, payload.u, payload.b, NOW)).toEqual({
        ok: false,
        reason: 'bad_signature',
      })
    }
  })

  it('refuse un state absent ou mal formé', async () => {
    for (const bad of [undefined, null, '', 42, {}]) {
      expect(await verifyOAuthState(SECRET, bad, ADMIN, BAND_A, NOW)).toEqual({ ok: false, reason: 'missing' })
    }
    for (const bad of ['abc', 'a.b.c', '.sig', 'payload.', 'x'.repeat(2000)]) {
      const res = await verifyOAuthState(SECRET, bad, ADMIN, BAND_A, NOW)
      expect(res.ok).toBe(false)
    }
  })

  it('échoue fermé si le secret est absent ou trop court, ou sans groupe', async () => {
    await expect(createOAuthState('', ADMIN, BAND_A, NOW)).rejects.toThrow()
    await expect(createOAuthState(SECRET, ADMIN, '', NOW)).rejects.toThrow()
    await expect(verifyOAuthState('court', 'a.b', ADMIN, BAND_A, NOW)).rejects.toThrow()
    const state = await createOAuthState(SECRET, ADMIN, BAND_A, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, '', NOW)).toEqual({ ok: false, reason: 'wrong_band' })
  })
})

describe('state OAuth lié au groupe (BAR-1172, G15)', () => {
  it('un state émis dans le groupe A puis présenté pour B est refusé', async () => {
    const state = await createOAuthState(SECRET, ADMIN, BAND_A, NOW)
    expect(await verifyOAuthState(SECRET, state, ADMIN, BAND_B, NOW)).toEqual({ ok: false, reason: 'wrong_band' })
  })

  it('un state émis par un admin de B est refusé pour un admin de A (utilisateur et groupe différents)', async () => {
    const state = await createOAuthState(SECRET, OTHER, BAND_B, NOW)
    const res = await verifyOAuthState(SECRET, state, ADMIN, BAND_A, NOW)
    expect(res.ok).toBe(false)
  })

  it('la charge utile porte le groupe (b) en plus de l’utilisateur (u)', async () => {
    const state = await createOAuthState(SECRET, ADMIN, BAND_A, NOW)
    const payload = JSON.parse(Buffer.from(state.split('.')[0], 'base64url').toString())
    expect(payload).toMatchObject({ u: ADMIN, b: BAND_A, e: NOW + OAUTH_STATE_TTL_MS })
  })

  it('un state correctement signé mais sans b est refusé (mal formé)', async () => {
    const sansGroupe = signRaw({ u: ADMIN, n: 'nonce', e: NOW + 1000 })
    expect(await verifyOAuthState(SECRET, sansGroupe, ADMIN, BAND_A, NOW)).toEqual({ ok: false, reason: 'malformed' })
    const groupeNonTexte = signRaw({ u: ADMIN, b: 42, n: 'nonce', e: NOW + 1000 })
    expect(await verifyOAuthState(SECRET, groupeNonTexte, ADMIN, BAND_A, NOW)).toEqual({ ok: false, reason: 'malformed' })
  })

  it('un state d’avant le multi-groupe (domaine v1, sans b) ne se vérifie plus', async () => {
    const ancien = signRaw({ u: ADMIN, n: 'nonce', e: NOW + 1000 }, SECRET, 'bandmanager.gmail-oauth-state.v1')
    expect(await verifyOAuthState(SECRET, ancien, ADMIN, BAND_A, NOW)).toEqual({ ok: false, reason: 'bad_signature' })
  })

  it('le témoin signRaw reproduit bien la signature réelle (sinon les deux tests ci-dessus ne prouvent rien)', async () => {
    const valide = signRaw({ u: ADMIN, b: BAND_A, n: 'nonce', e: NOW + 1000 })
    expect(await verifyOAuthState(SECRET, valide, ADMIN, BAND_A, NOW)).toEqual({ ok: true })
  })
})

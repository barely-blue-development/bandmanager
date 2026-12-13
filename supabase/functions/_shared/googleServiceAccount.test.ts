// @vitest-environment node
// BAR-211 : jeton du compte de service Drive. Clé RSA générée pour le test,
// jamais de vraie clé dans le dépôt.
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  DRIVE_READONLY_SCOPE,
  DriveTokenError,
  GOOGLE_TOKEN_URL,
  createServiceAccountTokenProvider,
  parseServiceAccountKey,
  type ServiceAccountKey,
} from './googleServiceAccount'

let key: ServiceAccountKey
let publicKey: CryptoKey

function toPem(der: ArrayBuffer): string {
  const b64 = Buffer.from(der).toString('base64')
  return `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`
}

function b64urlDecode(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'))
}

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  )
  publicKey = pair.publicKey
  const pem = toPem(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  key = parseServiceAccountKey(
    JSON.stringify({ type: 'service_account', client_email: 'drive-media@projet-test.iam.gserviceaccount.com', private_key: pem })
  )!
})

describe('parseServiceAccountKey', () => {
  it.each([undefined, null, '', '   ', '{', 'null', '[]', '{"client_email":"x@y"}', '{"private_key":"-----BEGIN PRIVATE KEY-----"}'])(
    'secret absent ou incomplet (%s) → null',
    (raw) => {
      expect(parseServiceAccountKey(raw)).toBeNull()
    }
  )

  it('JSON illisible : null, sans lever d’exception portant un extrait de la clé', () => {
    const raw = '{"private_key": "-----BEGIN PRIVATE KEY-----\nMIIEvQ-FRAGMENT-SECRET'
    expect(() => parseServiceAccountKey(raw)).not.toThrow()
    expect(parseServiceAccountKey(raw)).toBeNull()
  })

  it('clé valide', () => {
    expect(key.clientEmail).toBe('drive-media@projet-test.iam.gserviceaccount.com')
  })
})

describe('createServiceAccountTokenProvider', () => {
  function tokenFetch(body: unknown = { access_token: 'at-1', expires_in: 3600 }, status = 200) {
    return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status }))
  }

  it('assertion RS256 valide, scope drive.readonly seul, sans délégation', async () => {
    const f = tokenFetch()
    const provider = createServiceAccountTokenProvider(key, f as unknown as typeof fetch, () => 1_800_000_000_000)
    expect(await provider.getToken()).toBe('at-1')

    const [url, init] = f.mock.calls[0]
    expect(String(url)).toBe(GOOGLE_TOKEN_URL)
    expect(init?.redirect).toBe('manual')
    const params = new URLSearchParams(String(init?.body))
    expect(params.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [h, p, sig] = params.get('assertion')!.split('.')
    const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(p)))
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(h)))).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(claims).toEqual({
      iss: key.clientEmail,
      scope: DRIVE_READONLY_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    })
    expect(claims).not.toHaveProperty('sub')
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      publicKey,
      b64urlDecode(sig),
      new TextEncoder().encode(`${h}.${p}`)
    )
    expect(valid).toBe(true)
  })

  it('jeton en mémoire, renouvelé 5 min avant expiration, une seule demande à la fois', async () => {
    let t = 0
    const f = tokenFetch()
    const provider = createServiceAccountTokenProvider(key, f as unknown as typeof fetch, () => t)
    await Promise.all([provider.getToken(), provider.getToken(), provider.getToken()])
    expect(f).toHaveBeenCalledTimes(1)
    t = 54 * 60 * 1000
    await provider.getToken()
    expect(f).toHaveBeenCalledTimes(1)
    t = 56 * 60 * 1000
    await provider.getToken()
    expect(f).toHaveBeenCalledTimes(2)
    provider.invalidate()
    await provider.getToken()
    expect(f).toHaveBeenCalledTimes(3)
  })

  it('refus Google : erreur au message fixe, sans le corps de la réponse', async () => {
    const f = tokenFetch({ error: 'invalid_grant', error_description: 'détail-google' }, 400)
    const provider = createServiceAccountTokenProvider(key, f as unknown as typeof fetch)
    const err = await provider.getToken().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DriveTokenError)
    expect((err as Error).message).toBe('Drive token unavailable')
  })

  it('clé PEM corrompue : DriveTokenError, aucun appel réseau', async () => {
    const f = tokenFetch()
    const broken = { clientEmail: key.clientEmail, privateKeyPem: '-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----' }
    const provider = createServiceAccountTokenProvider(broken, f as unknown as typeof fetch)
    await expect(provider.getToken()).rejects.toBeInstanceOf(DriveTokenError)
    expect(f).not.toHaveBeenCalled()
  })
})

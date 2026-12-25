// @vitest-environment node
// BAR-858 : gardes d'entrée des fonctions edge appelables par un membre.
// Demande de Charles (revue sécurité de BAR-916) : n'accepter comme endpoint
// Web Push qu'une URL https d'un service push de navigateur, et contrôler la
// longueur des clés p256dh et auth.
import { parse as parseUrl } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  isAllowedPushHost,
  isJsonObject,
  isUuid,
  isValidAuthSecret,
  isValidP256dh,
  isValidPushEndpoint,
  MAX_PUSH_ENDPOINT_LENGTH,
  PUSH_SUBSCRIPTION_ERRORS,
  validatePushSubscription,
} from './validation'

// Clés de la bonne longueur (65 et 16 octets en base64url, sans « = »).
const P256DH = `B${'Pq3_-x'.repeat(14)}Ab`
const AUTH = 'kL9_-mN2pQ4rS6tU8vW0xY'
const FCM = 'https://fcm.googleapis.com/fcm/send/dXyZ123:APA91bH-abc_DEF'

/** Endpoints réels (forme fournie par les navigateurs) : tous acceptés. */
const BROWSER_ENDPOINTS: [string, string][] = [
  ['Chrome / Edge Chromium (FCM)', FCM],
  ['Firefox', 'https://updates.push.services.mozilla.com/wpush/v2/gAAAAABnAbC-dEf_123'],
  ['Firefox (sous-domaine)', 'https://autopush.prod.push.services.mozilla.com/wpush/v1/gAAAAAB'],
  ['Edge historique (WNS)', 'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAD%2bAbC%2fdE%3d'],
  ['Safari', 'https://web.push.apple.com/QGuAbCdEf-123_xyz'],
]

/** Domaines des sous-domaines autorisés (jokers). */
const WILDCARD_DOMAINS = ['notify.windows.com', 'push.services.mozilla.com']

/** Caractères acceptés par `new URL` dans un nom d'hôte, hors libellés DNS. */
const NON_DNS_HOST_CHARS = [...'!$&\'()*+,;=~"{}`_']

describe('isValidPushEndpoint : endpoint d’un service push de navigateur', () => {
  it.each(BROWSER_ENDPOINTS)('URL acceptée : %s', (_label, url) => {
    expect(isValidPushEndpoint(url)).toBe(true)
  })

  it.each([
    ['http:', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['wss:', 'wss://fcm.googleapis.com/fcm/send/abc'],
    ['ftp:', 'ftp://fcm.googleapis.com/fcm/send/abc'],
  ])('schéma autre que https refusé (%s)', (_label, url) => {
    expect(isValidPushEndpoint(url)).toBe(false)
  })

  it.each([
    ['hôte quelconque', 'https://evil.example/collect'],
    ['ancien test (push.test)', 'https://push.test/alice'],
    ['adresse IP', 'https://169.254.169.254/latest/meta-data'],
    ['IPv6', 'https://[::1]/push'],
    ['localhost', 'https://localhost/push'],
    ['domaine du projet Supabase', 'https://vxjavwfqbtmaqayukaan.supabase.co/functions/v1/x'],
    ['suffixe collé (fcm.googleapis.com.evil)', 'https://fcm.googleapis.com.evil.example/x'],
    ['préfixe collé (evilfcm.googleapis.com)', 'https://evilfcm.googleapis.com/x'],
    ['sous-domaine de FCM (hôte exact attendu)', 'https://x.fcm.googleapis.com/x'],
    ['sous-domaine d’Apple (hôte exact attendu)', 'https://x.web.push.apple.com/x'],
    ['suffixe Mozilla sans point', 'https://evilpush.services.mozilla.com/x'],
    ['notify.windows.com sans sous-domaine', 'https://notify.windows.com/w/?token=x'],
    ['suffixe Windows sans point', 'https://evilnotify.windows.com/w/?token=x'],
    ['libellé vide', 'https://.notify.windows.com/w/?token=x'],
    ['point final', 'https://fcm.googleapis.com./fcm/send/abc'],
    ['homoglyphe (punycode)', 'https://fcm.google\u0430pis.com/fcm/send/abc'],
  ])('hôte inconnu refusé : %s', (_label, url) => {
    expect(isValidPushEndpoint(url)).toBe(false)
  })

  it.each([
    ['texte', 'pas une url'],
    ['chemin relatif', '/fcm/send/abc'],
    ['sans schéma', 'fcm.googleapis.com/fcm/send/abc'],
    ['schéma seul', 'https://'],
    ['vide', ''],
    ['port invalide', 'https://fcm.googleapis.com:99999/x'],
  ])('URL invalide refusée : %s', (_label, url) => {
    expect(isValidPushEndpoint(url)).toBe(false)
  })

  it.each([
    ['identifiants', 'https://user:pass@fcm.googleapis.com/fcm/send/abc'],
    ['identifiant seul', 'https://evil.example@fcm.googleapis.com/fcm/send/abc'],
    ['port explicite', 'https://fcm.googleapis.com:8443/fcm/send/abc'],
    ['port par défaut écrit', 'https://fcm.googleapis.com:443/fcm/send/abc'],
    ['antislash', 'https://fcm.googleapis.com\\@evil.example/'],
    ['tabulation', 'https://fcm.googleapis.com/fcm/send/a\tb'],
    ['hôte en majuscules', 'https://FCM.googleapis.com/fcm/send/abc'],
    ['espace dans le chemin', 'https://fcm.googleapis.com/fcm/send/a b'],
    ['sans chemin', 'https://fcm.googleapis.com'],
  ])('URL non canonique ou ambiguë refusée : %s', (_label, url) => {
    expect(isValidPushEndpoint(url)).toBe(false)
  })

  it.each(
    WILDCARD_DOMAINS.flatMap((domain) =>
      NON_DNS_HOST_CHARS.flatMap((c) => [`https://a${c}.${domain}/w`, `https://a${c}b.${domain}/w`])
    )
  )('hôte hors libellés DNS refusé : %s', (url) => {
    expect(isValidPushEndpoint(url)).toBe(false)
  })

  it(`longueur maximale : ${MAX_PUSH_ENDPOINT_LENGTH} caractères`, () => {
    const base = 'https://fcm.googleapis.com/fcm/send/'
    expect(isValidPushEndpoint(base + 'a'.repeat(MAX_PUSH_ENDPOINT_LENGTH - base.length))).toBe(true)
    expect(isValidPushEndpoint(base + 'a'.repeat(MAX_PUSH_ENDPOINT_LENGTH - base.length + 1))).toBe(false)
  })
})

describe('isAllowedPushHost', () => {
  it('hôtes exacts et sous-domaines autorisés', () => {
    expect(isAllowedPushHost('fcm.googleapis.com')).toBe(true)
    expect(isAllowedPushHost('updates.push.services.mozilla.com')).toBe(true)
    expect(isAllowedPushHost('web.push.apple.com')).toBe(true)
    expect(isAllowedPushHost('a.push.services.mozilla.com')).toBe(true)
    expect(isAllowedPushHost('wns2-par02p.notify.windows.com')).toBe(true)
  })

  it('refuse les hôtes voisins', () => {
    for (const host of [
      'googleapis.com',
      'push.services.mozilla.com',
      'notify.windows.com',
      'apple.com',
      'a..notify.windows.com',
      'fcm.googleapis.com.',
      '',
    ]) {
      expect(isAllowedPushHost(host), host).toBe(false)
    }
  })

  it('hôte limité aux libellés DNS (lettres, chiffres, tiret)', () => {
    expect(isAllowedPushHost(`${'a'.repeat(63)}.notify.windows.com`)).toBe(true)
    expect(isAllowedPushHost('a-1.b2.push.services.mozilla.com')).toBe(true)
    for (const host of [
      `${'a'.repeat(64)}.notify.windows.com`,
      '-a.notify.windows.com',
      'a-.notify.windows.com',
      'A.notify.windows.com',
      '\u00e9.notify.windows.com',
      ...WILDCARD_DOMAINS.flatMap((domain) => NON_DNS_HOST_CHARS.map((c) => `a${c}b.${domain}`)),
    ]) {
      expect(isAllowedPushHost(host), host).toBe(false)
    }
  })
})

/**
 * Variantes d'hôte des endpoints des navigateurs : chaque caractère ASCII imprimable
 * (et quelques caractères non ASCII) inséré en tête, dans un sous-domaine ajouté,
 * dans le premier libellé et en fin d'hôte.
 */
function hostVariants(): string[] {
  const chars = [
    ...Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)),
    '\u00e9',
    '\u0430',
    '\u3002',
    '\uff0e',
  ]
  const variants: string[] = []
  for (const [, endpoint] of BROWSER_ENDPOINTS) {
    const { hostname } = new URL(endpoint)
    const path = endpoint.slice(`https://${hostname}`.length)
    const [first, ...rest] = hostname.split('.')
    const domain = rest.join('.')
    for (const c of chars) {
      for (const host of [
        `${c}${hostname}`,
        `a${c}.${hostname}`,
        `a${c}b.${hostname}`,
        `${first}${c}.${domain}`,
        `a${c}.${domain}`,
        `a${c}b.${domain}`,
        `${hostname}${c}`,
      ]) {
        variants.push(`https://${host}${path}`)
      }
    }
  }
  return variants
}

describe('endpoint accepté : hôte cohérent', () => {
  const corpus = [...BROWSER_ENDPOINTS.map(([, endpoint]) => endpoint), ...hostVariants()]
  const accepted = corpus.filter((endpoint) => isValidPushEndpoint(endpoint))

  it('les endpoints des navigateurs sont acceptés, les variantes hors libellés DNS non', () => {
    for (const [, endpoint] of BROWSER_ENDPOINTS) expect(accepted).toContain(endpoint)
    expect(accepted.length).toBeLessThan(corpus.length)
  })

  it('hôte en libellés DNS, identique pour new URL et node:url (parse)', () => {
    const mismatches = accepted.filter((endpoint) => {
      const host = new URL(endpoint).hostname
      return !/^[a-z0-9.-]+$/.test(host) || parseUrl(endpoint).hostname !== host
    })
    expect(mismatches).toEqual([])
  })
})

describe('clés p256dh et auth : longueur', () => {
  it('longueurs attendues (sans et avec « = »)', () => {
    expect(P256DH).toHaveLength(87)
    expect(AUTH).toHaveLength(22)
    expect(isValidP256dh(P256DH)).toBe(true)
    expect(isValidP256dh(`${P256DH}=`)).toBe(true)
    expect(isValidAuthSecret(AUTH)).toBe(true)
    expect(isValidAuthSecret(`${AUTH}==`)).toBe(true)
  })

  it('trop courtes, trop longues ou caractères hors base64 → refusées', () => {
    expect(isValidP256dh(P256DH.slice(1))).toBe(false)
    expect(isValidP256dh(`${P256DH}A`)).toBe(false)
    expect(isValidP256dh('x')).toBe(false)
    expect(isValidP256dh(`${P256DH.slice(1)}!`)).toBe(false)
    expect(isValidAuthSecret(AUTH.slice(1))).toBe(false)
    expect(isValidAuthSecret(`${AUTH}A`)).toBe(false)
    expect(isValidAuthSecret(`${AUTH}=`)).toBe(false)
    expect(isValidAuthSecret('a'.repeat(10_000))).toBe(false)
    expect(isValidAuthSecret(`${AUTH.slice(1)} `)).toBe(false)
  })
})

describe('validatePushSubscription', () => {
  const valid = { endpoint: FCM, expirationTime: null, keys: { p256dh: P256DH, auth: AUTH } }

  it('abonnement valide → valeurs nettoyées', () => {
    expect(validatePushSubscription({ ...valid, endpoint: `  ${FCM}\n` })).toEqual({
      ok: true,
      subscription: { endpoint: FCM, p256dh: P256DH, auth: AUTH, expirationTime: null },
    })
    const withExpiration = validatePushSubscription({ ...valid, expirationTime: Date.UTC(2027, 0, 1) })
    expect(withExpiration).toMatchObject({ ok: true, subscription: { expirationTime: '2027-01-01T00:00:00.000Z' } })
  })

  it.each([
    ['absent', undefined],
    ['null', null],
    ['endpoint manquant', { keys: valid.keys }],
    ['endpoint vide', { ...valid, endpoint: '   ' }],
    ['clés absentes', { endpoint: FCM }],
    ['clé p256dh vide', { endpoint: FCM, keys: { p256dh: '', auth: AUTH } }],
  ])('manquant (%s) → message fixe « manquant »', (_label, raw) => {
    expect(validatePushSubscription(raw)).toEqual({ ok: false, error: PUSH_SUBSCRIPTION_ERRORS.missing })
  })

  it.each([
    ['nombre', 42],
    ['chaîne', FCM],
    ['tableau', [FCM]],
    ['endpoint nombre', { ...valid, endpoint: 42 }],
    ['endpoint objet', { ...valid, endpoint: { href: FCM } }],
    ['endpoint tableau', { ...valid, endpoint: [FCM] }],
    ['keys chaîne', { ...valid, keys: 'k' }],
    ['keys tableau', { ...valid, keys: [P256DH, AUTH] }],
    ['p256dh nombre', { ...valid, keys: { p256dh: 1, auth: AUTH } }],
    ['auth booléen', { ...valid, keys: { p256dh: P256DH, auth: true } }],
    ['expirationTime chaîne', { ...valid, expirationTime: '2027-01-01' }],
    ['expirationTime hors plage', { ...valid, expirationTime: 1e20 }],
  ])('type invalide (%s) → message fixe « invalide »', (_label, raw) => {
    expect(validatePushSubscription(raw)).toEqual({ ok: false, error: PUSH_SUBSCRIPTION_ERRORS.invalid })
  })

  it.each([
    ['http:', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['hôte inconnu', 'https://evil.example/collect'],
    ['URL invalide', 'pas une url'],
  ])('endpoint refusé (%s) → message fixe, sans l’endpoint', (_label, endpoint) => {
    const res = validatePushSubscription({ ...valid, endpoint })
    expect(res).toEqual({ ok: false, error: PUSH_SUBSCRIPTION_ERRORS.endpoint })
    expect(JSON.stringify(res)).not.toContain(endpoint)
  })

  it('clés de mauvaise longueur → message fixe « clés »', () => {
    expect(validatePushSubscription({ ...valid, keys: { p256dh: 'p', auth: AUTH } })).toEqual({
      ok: false,
      error: PUSH_SUBSCRIPTION_ERRORS.keys,
    })
    expect(validatePushSubscription({ ...valid, keys: { p256dh: P256DH, auth: 'a' } })).toEqual({
      ok: false,
      error: PUSH_SUBSCRIPTION_ERRORS.keys,
    })
  })
})

describe('isJsonObject et isUuid', () => {
  it('objet JSON : ni null, ni tableau, ni scalaire', () => {
    expect(isJsonObject({})).toBe(true)
    expect(isJsonObject({ action: 'status' })).toBe(true)
    for (const v of [null, undefined, 0, 42, 'x', true, [], [{}]]) expect(isJsonObject(v)).toBe(false)
  })

  it('UUID au format 8-4-4-4-12', () => {
    expect(isUuid('3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b')).toBe(true)
    expect(isUuid('3F2B8C1E-9A4D-4E5F-8B6A-1C2D3E4F5A6B')).toBe(true)
    expect(isUuid('00000000-0000-0000-0000-000000000001')).toBe(true)
    for (const v of ['concert-1', '', '3f2b8c1e9a4d4e5f8b6a1c2d3e4f5a6b', "3f2b8c1e-9a4d-4e5f-8b6a-1c2d3e4f5a6b'--"]) {
      expect(isUuid(v), v).toBe(false)
    }
  })
})

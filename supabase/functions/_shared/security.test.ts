import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ALLOWED_ORIGINS,
  buildCorsHeaders,
  decideAccess,
  isAllowedGmailRedirectUri,
  isAllowedOrigin,
  isAuthorizedSchedulerCall,
  isSafeGmailId,
  parseAllowedOrigins,
  timingSafeEqual,
} from './security'

const origins = [...DEFAULT_ALLOWED_ORIGINS]

describe('CORS', () => {
  it('renvoie l’origine uniquement si elle est autorisée', () => {
    expect(buildCorsHeaders('https://band-manager.org', origins)['Access-Control-Allow-Origin']).toBe(
      'https://band-manager.org'
    )
    expect(buildCorsHeaders('https://evil.example', origins)['Access-Control-Allow-Origin']).toBeUndefined()
    expect(buildCorsHeaders(null, origins)['Access-Control-Allow-Origin']).toBeUndefined()
  })

  it('ne renvoie jamais *', () => {
    expect(Object.values(buildCorsHeaders('https://band-manager.org', origins))).not.toContain('*')
  })

  it('lit ALLOWED_ORIGINS ou retombe sur les valeurs par défaut', () => {
    expect(parseAllowedOrigins(' https://a.test/ , https://b.test ')).toEqual(['https://a.test', 'https://b.test'])
    expect(parseAllowedOrigins('')).toEqual(origins)
    expect(parseAllowedOrigins(undefined)).toEqual(origins)
  })
})

describe('sous-domaine d’un groupe (BAR-1171)', () => {
  it.each(['https://demo.band-manager.org', 'https://barely-blue.band-manager.org', 'https://a1.band-manager.org'])(
    'accepte %s',
    (origin) => {
      expect(isAllowedOrigin(origin, origins)).toBe(true)
      expect(buildCorsHeaders(origin, origins)['Access-Control-Allow-Origin']).toBe(origin)
    }
  )

  it.each([
    'https://a.b.band-manager.org',
    'https://band-manager.org.evil.example',
    'https://evilband-manager.org',
    'https://-demo.band-manager.org',
    'https://demo-.band-manager.org',
    'https://DEMO.band-manager.org',
    'https://demo.band-manager.org:8443',
    'http://demo.band-manager.org',
    'https://demo.band-manager.org/',
    'https://user@demo.band-manager.org',
    'https://.band-manager.org',
    'https://*.band-manager.org',
    'null',
  ])('refuse %s', (origin) => {
    expect(isAllowedOrigin(origin, origins)).toBe(false)
    expect(buildCorsHeaders(origin, origins)['Access-Control-Allow-Origin']).toBeUndefined()
  })

  it('sans joker dans la liste, un sous-domaine reste refusé', () => {
    expect(isAllowedOrigin('https://demo.band-manager.org', ['https://band-manager.org'])).toBe(false)
  })

  it('callback Gmail sur le sous-domaine du groupe', () => {
    expect(isAllowedGmailRedirectUri('https://demo.band-manager.org/settings/gmail-callback', origins)).toBe(true)
    expect(isAllowedGmailRedirectUri('https://a.b.band-manager.org/settings/gmail-callback', origins)).toBe(false)
  })
})

describe('redirect_uri Gmail', () => {
  it('accepte le callback de l’app', () => {
    expect(isAllowedGmailRedirectUri('https://band-manager.org/settings/gmail-callback', origins)).toBe(true)
    expect(isAllowedGmailRedirectUri('http://localhost:5173/settings/gmail-callback', origins)).toBe(true)
  })

  it.each([
    'https://evil.example/settings/gmail-callback',
    'https://band-manager.org.evil.example/settings/gmail-callback',
    'https://band-manager.org/autre-page',
    'https://band-manager.org/settings/gmail-callback?next=https://evil.example',
    'https://user:pass@band-manager.org/settings/gmail-callback',
    'javascript:alert(1)',
    '',
    42,
    null,
  ])('refuse %s', (uri) => {
    expect(isAllowedGmailRedirectUri(uri, origins)).toBe(false)
  })
})

describe('identifiants Gmail', () => {
  it('accepte les identifiants simples et refuse les chemins', () => {
    expect(isSafeGmailId('18c2f0a1b2c3d4e5')).toBe(true)
    expect(isSafeGmailId('ANGjdJ_abc-123')).toBe(true)
    expect(isSafeGmailId('../../profile')).toBe(false)
    expect(isSafeGmailId('abc?format=raw')).toBe(false)
    expect(isSafeGmailId('')).toBe(false)
    expect(isSafeGmailId(undefined)).toBe(false)
  })
})

describe('secret de la tâche planifiée', () => {
  const base = { expectedCronSecret: 'secret-cron', serviceRoleKey: 'cle-service-role' }

  it('accepte le bon secret ou la clé service-role', () => {
    expect(isAuthorizedSchedulerCall({ ...base, cronSecretHeader: 'secret-cron', authorizationHeader: null })).toBe(true)
    expect(
      isAuthorizedSchedulerCall({ ...base, cronSecretHeader: null, authorizationHeader: 'Bearer cle-service-role' })
    ).toBe(true)
  })

  it('refuse la clé anon, un mauvais secret ou rien', () => {
    expect(isAuthorizedSchedulerCall({ ...base, cronSecretHeader: null, authorizationHeader: 'Bearer cle-anon' })).toBe(
      false
    )
    expect(isAuthorizedSchedulerCall({ ...base, cronSecretHeader: 'secret-cro', authorizationHeader: null })).toBe(false)
    expect(isAuthorizedSchedulerCall({ ...base, cronSecretHeader: null, authorizationHeader: null })).toBe(false)
  })

  it('échoue fermé si le secret n’est pas configuré', () => {
    expect(
      isAuthorizedSchedulerCall({
        expectedCronSecret: '',
        serviceRoleKey: 'cle-service-role',
        cronSecretHeader: '',
        authorizationHeader: 'Bearer cle-anon',
      })
    ).toBe(false)
  })

  it('timingSafeEqual compare correctement', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true)
    expect(timingSafeEqual('abc', 'abd')).toBe(false)
    expect(timingSafeEqual('abc', 'abcd')).toBe(false)
    expect(timingSafeEqual('', '')).toBe(true)
  })
})

describe('décision d’accès (plusieurs utilisateurs)', () => {
  const admin = { role: 'admin', is_active: true }
  const membre = { role: 'member', is_active: true }
  const inactif = { role: 'admin', is_active: false }
  const confirme = '2026-12-01T10:00:00Z'

  it('anonyme → 401', () => {
    expect(decideAccess(null, null, false)).toEqual({ ok: false, status: 401, error: 'Unauthorized' })
  })

  it('e-mail non confirmé → 403, même si l’adresse est celle d’un admin actif', () => {
    for (const confirmation of [undefined, null, '']) {
      const usurpateur = { email: 'a@x.test', email_confirmed_at: confirmation }
      expect(decideAccess(usurpateur, admin, false)).toEqual({ ok: false, status: 403, error: 'Email not confirmed' })
      expect(decideAccess(usurpateur, admin, true)).toEqual({ ok: false, status: 403, error: 'Email not confirmed' })
    }
  })

  it('compte Auth sans fiche app_users → 403', () => {
    expect(decideAccess({ email: 'inconnu@x.test', email_confirmed_at: confirme }, null, false)).toMatchObject({
      ok: false,
      status: 403,
    })
  })

  it('membre inactif (même admin) → 403', () => {
    expect(decideAccess({ email: 'i@x.test', email_confirmed_at: confirme }, inactif, false)).toMatchObject({
      ok: false,
      status: 403,
    })
  })

  it('membre actif : lecture OK, action admin refusée', () => {
    const m = { email: 'm@x.test', email_confirmed_at: confirme }
    expect(decideAccess(m, membre, false)).toEqual({ ok: true })
    expect(decideAccess(m, membre, true)).toMatchObject({ ok: false, status: 403 })
  })

  it('admin actif : tout est autorisé', () => {
    expect(decideAccess({ email: 'a@x.test', email_confirmed_at: confirme }, admin, true)).toEqual({ ok: true })
  })
})

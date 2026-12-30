import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ALLOWED_ORIGINS,
  buildCorsHeaders,
  decideAccess,
  isAllowedGmailRedirectUri,
  isAuthorizedSchedulerCall,
  isSafeGmailId,
  isTestProjectUrl,
  isVercelPreviewOrigin,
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

describe('CORS : préversions Vercel sur la base de test uniquement (BAR-1176)', () => {
  const testBase = { allowVercelPreviews: true }
  const prod = { allowVercelPreviews: false }
  const allowed = (origin: string | null, opts: { allowVercelPreviews?: boolean }) =>
    buildCorsHeaders(origin, origins, undefined, opts)['Access-Control-Allow-Origin']

  const previews = [
    'https://bandmanager-i700enxlb-mathieusabs-projects.vercel.app',
    'https://bandmanager-git-dev-mathieusabs-projects.vercel.app',
    'https://bandmanager-git-jerome-bar-1176-cors-mathieusabs-projects.vercel.app',
  ]

  it.each(previews)('base de test : accepte %s', (origin) => {
    expect(isVercelPreviewOrigin(origin)).toBe(true)
    expect(allowed(origin, testBase)).toBe(origin)
  })

  it.each(previews)('prod (option absente ou false) : refuse %s', (origin) => {
    expect(allowed(origin, prod)).toBeUndefined()
    expect(allowed(origin, {})).toBeUndefined()
    expect(buildCorsHeaders(origin, origins)['Access-Control-Allow-Origin']).toBeUndefined()
  })

  it.each([
    'http://bandmanager-i700enxlb-mathieusabs-projects.vercel.app',
    'https://bandmanager-i700enxlb-mathieusabs-projects.vercel.app.evil.com',
    'https://bandmanager-i700enxlb-mathieusabs-projects.vercel.app/',
    'https://bandmanager-i700enxlb-mathieusabs-projects.vercel.app:8443',
    'https://bandmanager-x-autre-projects.vercel.app',
    'https://autre-x-mathieusabs-projects.vercel.app',
    'https://evil.bandmanager-x-mathieusabs-projects.vercel.app',
    'https://xbandmanager-x-mathieusabs-projects.vercel.app',
    'https://bandmanager-mathieusabs-projects.vercel.app',
    'https://bandmanager--x-mathieusabs-projects.vercel.app',
    'https://bandmanager-X-mathieusabs-projects.vercel.app',
    'https://user@bandmanager-x-mathieusabs-projects.vercel.app',
    'null',
    '',
  ])('refuse %s dans tous les cas', (origin) => {
    expect(isVercelPreviewOrigin(origin)).toBe(false)
    expect(allowed(origin, testBase)).toBeUndefined()
    expect(allowed(origin, prod)).toBeUndefined()
  })

  it('refuse une origine absente', () => {
    expect(isVercelPreviewOrigin(null)).toBe(false)
    expect(allowed(null, testBase)).toBeUndefined()
  })

  it('l’égalité stricte avec la liste ne change pas, option activée ou non', () => {
    for (const opts of [testBase, prod, {}]) {
      expect(allowed('https://band-manager.org', opts)).toBe('https://band-manager.org')
      expect(allowed('http://localhost:5173', opts)).toBe('http://localhost:5173')
      expect(allowed('https://evil.example', opts)).toBeUndefined()
    }
  })

  it('ne renvoie jamais * pour une préversion', () => {
    expect(Object.values(buildCorsHeaders(previews[0], origins, undefined, testBase))).not.toContain('*')
  })

  it('les préversions restent refusées pour le redirect_uri Gmail', () => {
    expect(isAllowedGmailRedirectUri(`${previews[0]}/settings/gmail-callback`, origins)).toBe(false)
  })

  it('détecte la base de test à partir de SUPABASE_URL', () => {
    expect(isTestProjectUrl('https://fjicharmrcxzngaacgke.supabase.co')).toBe(true)
    expect(isTestProjectUrl('https://fjicharmrcxzngaacgke.supabase.co/')).toBe(true)
    expect(isTestProjectUrl('https://vxjavwfqbtmaqayukaan.supabase.co')).toBe(false)
    expect(isTestProjectUrl('http://fjicharmrcxzngaacgke.supabase.co')).toBe(false)
    expect(isTestProjectUrl('https://fjicharmrcxzngaacgke.supabase.co.evil.com')).toBe(false)
    expect(isTestProjectUrl('https://xfjicharmrcxzngaacgke.supabase.co')).toBe(false)
    expect(isTestProjectUrl('https://fjicharmrcxzngaacgke.supabase.co:8443')).toBe(false)
    expect(isTestProjectUrl('http://kong:8000')).toBe(false)
    expect(isTestProjectUrl('pas une url')).toBe(false)
    expect(isTestProjectUrl('')).toBe(false)
    expect(isTestProjectUrl(undefined)).toBe(false)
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
  // BAR-1172 (G12) : la fiche porte son groupe.
  const BAND = 'b1ae0b1e-0000-4000-8000-000000000001'
  const admin = { role: 'admin', is_active: true, band_id: BAND }
  const membre = { role: 'member', is_active: true, band_id: BAND }
  const inactif = { role: 'admin', is_active: false, band_id: BAND }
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

  it('BAR-1172 (G12) : fiche active sans groupe lisible → 403 (échec fermé), même admin', () => {
    const a = { email: 'a@x.test', email_confirmed_at: confirme }
    for (const band_id of [undefined, null, '', 'barely-blue', 'pas-un-uuid', 42]) {
      const fiche = { role: 'admin', is_active: true, band_id } as unknown as Parameters<typeof decideAccess>[1]
      expect(decideAccess(a, fiche, false)).toEqual({ ok: false, status: 403, error: 'Forbidden' })
      expect(decideAccess(a, fiche, true)).toEqual({ ok: false, status: 403, error: 'Forbidden' })
    }
  })
})

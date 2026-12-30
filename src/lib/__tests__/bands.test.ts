// BAR-1173 : multi-groupe côté front. Groupe de l'adresse (sous-domaine, préversion, local),
// redirection vers l'adresse du groupe du compte, nom public du groupe sur la page de connexion.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }))

import {
  BAND_REDIRECT_MARKER,
  DEV_BAND_STORAGE_KEY,
  ROOT_BAND_SLUG,
  bandOrigin,
  bandRedirectUrl,
  currentHostBand,
  fetchPublicBandName,
  hasBandRedirectMarker,
  hostBandSlugToGreet,
  isValidBandSlug,
  rememberDevBandChoice,
  resetCurrentHostBandForTests,
  resolveHostBand,
  toBand,
  type HostBand,
} from '../bands'

describe('isValidBandSlug', () => {
  it.each(['demo', 'barely-blue', 'a', 'a1', 'les-4-saisons', 'x'.repeat(63)])('« %s » : slug valide', (slug) => {
    expect(isValidBandSlug(slug)).toBe(true)
  })

  it.each(['', '-demo', 'demo-', 'Demo', 'de_mo', 'de.mo', 'dé', ' demo', 'x'.repeat(64)])(
    '« %s » : refusé (ce ne serait pas un sous-domaine)',
    (slug) => {
      expect(isValidBandSlug(slug)).toBe(false)
    }
  )

  it('refuse ce qui n’est pas une chaîne', () => {
    expect(isValidBandSlug(null)).toBe(false)
    expect(isValidBandSlug(undefined)).toBe(false)
    expect(isValidBandSlug(42)).toBe(false)
  })
})

describe('toBand', () => {
  it('garde id, slug et nom (nom sans espaces superflus)', () => {
    expect(toBand({ id: 'b1', slug: 'demo', name: '  Démo ', created_at: 'x' })).toEqual({
      id: 'b1',
      slug: 'demo',
      name: 'Démo',
    })
  })

  it.each([
    ['null', null],
    ['tableau', [{ id: 'b1', slug: 'demo', name: 'Démo' }]],
    ['sans id', { slug: 'demo', name: 'Démo' }],
    ['slug invalide', { id: 'b1', slug: 'Démo', name: 'Démo' }],
    ['nom vide', { id: 'b1', slug: 'demo', name: '   ' }],
  ])('%s : aucun groupe', (_label, value) => {
    expect(toBand(value)).toBeNull()
  })
})

describe('resolveHostBand — production', () => {
  it.each(['band-manager.org', 'www.band-manager.org', 'BAND-MANAGER.ORG', 'band-manager.org.'])(
    '%s : Barely Blue, sans rien changer à l’écran',
    (hostname) => {
      expect(resolveHostBand({ hostname })).toEqual({ kind: 'root', slug: ROOT_BAND_SLUG })
    }
  )

  it('<slug>.band-manager.org : le groupe du sous-domaine', () => {
    expect(resolveHostBand({ hostname: 'demo.band-manager.org' })).toEqual({ kind: 'subdomain', slug: 'demo' })
    expect(resolveHostBand({ hostname: 'barely-blue.band-manager.org' })).toEqual({
      kind: 'subdomain',
      slug: 'barely-blue',
    })
  })

  it.each(['a.b.band-manager.org', '-x.band-manager.org', 'x_y.band-manager.org'])(
    '%s : sous-domaine qui n’est pas un groupe',
    (hostname) => {
      expect(resolveHostBand({ hostname })).toEqual({ kind: 'unknown' })
    }
  )

  it('le paramètre, l’appareil et la variable sont ignorés sur band-manager.org et ses sous-domaines', () => {
    const choice = { search: '?groupe=autre', storedSlug: 'autre', envSlug: 'autre' }
    expect(resolveHostBand({ hostname: 'band-manager.org', ...choice })).toEqual({ kind: 'root', slug: ROOT_BAND_SLUG })
    expect(resolveHostBand({ hostname: 'demo.band-manager.org', ...choice })).toEqual({
      kind: 'subdomain',
      slug: 'demo',
    })
  })

  it('un hôte qui ressemble au domaine sans en être n’est pas traité comme la production', () => {
    expect(resolveHostBand({ hostname: 'evilband-manager.org', search: '?groupe=demo' })).toEqual({
      kind: 'dev',
      slug: 'demo',
      chosen: true,
    })
    expect(resolveHostBand({ hostname: 'band-manager.org.example.com' }).kind).toBe('dev')
  })
})

describe('resolveHostBand — préversions et local', () => {
  it('sans choix : Barely Blue, comme band-manager.org', () => {
    expect(resolveHostBand({ hostname: 'localhost' })).toEqual({ kind: 'dev', slug: ROOT_BAND_SLUG, chosen: false })
  })

  it('?groupe=<slug> choisit le groupe (casse et espaces tolérés)', () => {
    expect(resolveHostBand({ hostname: 'localhost', search: '?groupe=Demo' })).toEqual({
      kind: 'dev',
      slug: 'demo',
      chosen: true,
    })
  })

  it('ordre : paramètre, puis choix retenu sur l’appareil, puis VITE_BAND_SLUG', () => {
    const preview = 'bandmanager-git-ines-barely-blue.vercel.app'
    expect(resolveHostBand({ hostname: preview, search: '?groupe=a', storedSlug: 'b', envSlug: 'c' })).toMatchObject({
      slug: 'a',
    })
    expect(resolveHostBand({ hostname: preview, storedSlug: 'b', envSlug: 'c' })).toMatchObject({ slug: 'b' })
    expect(resolveHostBand({ hostname: preview, envSlug: 'c' })).toEqual({ kind: 'dev', slug: 'c', chosen: true })
  })

  it('une valeur invalide est ignorée, la suivante s’applique', () => {
    expect(resolveHostBand({ hostname: 'localhost', search: '?groupe=pas_un_slug', storedSlug: 'demo' })).toEqual({
      kind: 'dev',
      slug: 'demo',
      chosen: true,
    })
    expect(resolveHostBand({ hostname: 'localhost', envSlug: '' })).toEqual({
      kind: 'dev',
      slug: ROOT_BAND_SLUG,
      chosen: false,
    })
  })
})

describe('hostBandSlugToGreet : nom affiché sur la page de connexion', () => {
  it.each<[string, HostBand, string | null]>([
    ['band-manager.org : rien ne change', { kind: 'root', slug: ROOT_BAND_SLUG }, null],
    ['sous-domaine', { kind: 'subdomain', slug: 'demo' }, 'demo'],
    ['sous-domaine invalide', { kind: 'unknown' }, null],
    ['préversion, groupe choisi', { kind: 'dev', slug: 'demo', chosen: true }, 'demo'],
    ['préversion sans choix', { kind: 'dev', slug: ROOT_BAND_SLUG, chosen: false }, null],
  ])('%s', (_label, hostBand, expected) => {
    expect(hostBandSlugToGreet(hostBand)).toBe(expected)
  })
})

describe('bandOrigin', () => {
  it('Barely Blue reste sur band-manager.org pendant la bêta', () => {
    expect(bandOrigin(ROOT_BAND_SLUG)).toBe('https://band-manager.org')
  })

  it('un autre groupe : son sous-domaine', () => {
    expect(bandOrigin('demo')).toBe('https://demo.band-manager.org')
  })

  it('www (adresse de Barely Blue) ou slug invalide : aucune adresse, pour ne jamais boucler', () => {
    expect(bandOrigin('www')).toBeNull()
    expect(bandOrigin('Demo')).toBeNull()
    expect(bandOrigin('')).toBeNull()
  })
})

describe('bandRedirectUrl — production', () => {
  const root: HostBand = { kind: 'root', slug: ROOT_BAND_SLUG }
  const demo: HostBand = { kind: 'subdomain', slug: 'demo' }

  it('compte Barely Blue sur band-manager.org : aucune redirection (rien ne change)', () => {
    expect(
      bandRedirectUrl({ hostBand: root, accountBand: { slug: ROOT_BAND_SLUG }, origin: 'https://band-manager.org', pathname: '/concerts' })
    ).toBeNull()
  })

  it('compte Démo sur band-manager.org : vers demo.band-manager.org, même chemin, marqueur', () => {
    expect(
      bandRedirectUrl({ hostBand: root, accountBand: { slug: 'demo' }, origin: 'https://band-manager.org', pathname: '/concerts/42' })
    ).toBe(`https://demo.band-manager.org/concerts/42?${BAND_REDIRECT_MARKER}=1`)
  })

  it('compte Démo sur www : vers demo.band-manager.org', () => {
    expect(
      bandRedirectUrl({ hostBand: root, accountBand: { slug: 'demo' }, origin: 'https://www.band-manager.org', pathname: '/decisions' })
    ).toBe(`https://demo.band-manager.org/decisions?${BAND_REDIRECT_MARKER}=1`)
  })

  it('compte Barely Blue sur demo.band-manager.org : vers band-manager.org', () => {
    expect(
      bandRedirectUrl({ hostBand: demo, accountBand: { slug: ROOT_BAND_SLUG }, origin: 'https://demo.band-manager.org', pathname: '/finances' })
    ).toBe(`https://band-manager.org/finances?${BAND_REDIRECT_MARKER}=1`)
  })

  it('compte sur l’adresse de son groupe : aucune redirection', () => {
    expect(
      bandRedirectUrl({ hostBand: demo, accountBand: { slug: 'demo' }, origin: 'https://demo.band-manager.org', pathname: '/concerts' })
    ).toBeNull()
    expect(
      bandRedirectUrl({
        hostBand: { kind: 'subdomain', slug: ROOT_BAND_SLUG },
        accountBand: { slug: ROOT_BAND_SLUG },
        origin: 'https://barely-blue.band-manager.org',
        pathname: '/concerts',
      })
    ).toBeNull()
  })

  it('sous-domaine qui n’est pas un groupe : vers l’adresse du groupe du compte', () => {
    expect(
      bandRedirectUrl({ hostBand: { kind: 'unknown' }, accountBand: { slug: 'demo' }, origin: 'https://a.b.band-manager.org', pathname: '/' })
    ).toBe(`https://demo.band-manager.org/?${BAND_REDIRECT_MARKER}=1`)
  })

  it('groupe du compte inconnu (illisible, absent) : aucune redirection, la RLS protège les données', () => {
    for (const accountBand of [null, undefined, { slug: '' }, { slug: 'Pas Un Slug' }]) {
      expect(bandRedirectUrl({ hostBand: demo, accountBand, origin: 'https://demo.band-manager.org', pathname: '/' })).toBeNull()
    }
  })

  it('groupe « www » : jamais de redirection (www est l’adresse de Barely Blue, ça bouclerait)', () => {
    expect(
      bandRedirectUrl({ hostBand: root, accountBand: { slug: 'www' }, origin: 'https://band-manager.org', pathname: '/' })
    ).toBeNull()
  })

  it('ne transporte ni requête ni fragment vers l’autre adresse (pas de code ou jeton OAuth)', () => {
    const url = new URL(
      bandRedirectUrl({ hostBand: root, accountBand: { slug: 'demo' }, origin: 'https://band-manager.org', pathname: '/concerts' })!
    )
    expect([...url.searchParams.keys()]).toEqual([BAND_REDIRECT_MARKER])
    expect(url.hash).toBe('')
  })

  // G19 (Charles, BAR-1170) : pas de redirection ouverte. L'origine d'arrivée ne vient que du
  // slug du compte et du suffixe fixe ; ni le chemin ni la requête de la page ne la choisissent.
  it('G19 — un chemin piégé (//hôte, /\\hôte, encodé) reste un chemin sur l’adresse du groupe', () => {
    for (const pathname of ['//evil.com', '//evil.com/x', '/\\evil.com', '\\\\evil.com', '///evil.com', '/%2F%2Fevil.com']) {
      for (const [hostBand, origin] of [
        [root, 'https://band-manager.org'],
        [demo, 'https://demo.band-manager.org'],
      ] as const) {
        const accountSlug = hostBand.kind === 'root' ? 'demo' : ROOT_BAND_SLUG
        const href = bandRedirectUrl({ hostBand, accountBand: { slug: accountSlug }, origin, pathname })
        const expectedOrigin = accountSlug === 'demo' ? 'https://demo.band-manager.org' : 'https://band-manager.org'
        expect(href, pathname).not.toBeNull()
        expect(new URL(href!).origin, pathname).toBe(expectedOrigin)
        expect(new URL(href!).hostname, pathname).not.toContain('evil')
      }
    }
  })

  it('G19 — `?` et `#` glissés dans le chemin restent encodés : ni requête ni fragment ajoutés', () => {
    const url = new URL(
      bandRedirectUrl({ hostBand: root, accountBand: { slug: 'demo' }, origin: 'https://band-manager.org', pathname: '/a?next=https://evil.com#x' })!
    )
    expect(url.origin).toBe('https://demo.band-manager.org')
    expect([...url.searchParams.keys()]).toEqual([BAND_REDIRECT_MARKER])
    expect(url.hash).toBe('')
  })

  it('G19 — un slug de compte piégé ne donne jamais d’adresse', () => {
    for (const slug of ['evil.com', 'demo.evil.com', 'demo/', 'demo@evil.com', 'demo:443', 'DEMO', '-demo', 'demo-', 'a'.repeat(64), ' demo']) {
      expect(
        bandRedirectUrl({ hostBand: root, accountBand: { slug }, origin: 'https://band-manager.org', pathname: '/concerts' }),
        slug
      ).toBeNull()
    }
  })

  it('G19 — `?next=` d’une adresse externe dans la page n’a aucun effet sur la cible', () => {
    const href = bandRedirectUrl({
      hostBand: resolveHostBand({ hostname: 'band-manager.org', search: '?next=https://evil.com&groupe=evil' }),
      accountBand: { slug: 'demo' },
      origin: 'https://band-manager.org',
      pathname: '/concerts',
    })
    expect(href).toBe(`https://demo.band-manager.org/concerts?${BAND_REDIRECT_MARKER}=1`)
  })

  it('après la redirection, l’adresse d’arrivée ne redirige plus (pas de boucle)', () => {
    for (const slug of [ROOT_BAND_SLUG, 'demo', 'les-4-saisons', 'a']) {
      for (const hostname of ['band-manager.org', 'www.band-manager.org', 'autre.band-manager.org', 'a.b.band-manager.org']) {
        const origin = `https://${hostname}`
        const first = bandRedirectUrl({ hostBand: resolveHostBand({ hostname }), accountBand: { slug }, origin, pathname: '/x' })
        if (!first) continue
        const landing = new URL(first)
        expect(
          bandRedirectUrl({
            hostBand: resolveHostBand({ hostname: landing.hostname, search: landing.search }),
            accountBand: { slug },
            origin: landing.origin,
            pathname: landing.pathname,
          })
        ).toBeNull()
      }
    }
  })
})

describe('bandRedirectUrl — préversions et local', () => {
  it('compte Démo sans groupe choisi : même origine, ?groupe=demo (la session reste)', () => {
    expect(
      bandRedirectUrl({
        hostBand: { kind: 'dev', slug: ROOT_BAND_SLUG, chosen: false },
        accountBand: { slug: 'demo' },
        origin: 'http://localhost:5173',
        pathname: '/concerts',
      })
    ).toBe('http://localhost:5173/concerts?groupe=demo')
  })

  it('compte Barely Blue sur une préversion réglée sur Démo : ?groupe=barely-blue', () => {
    expect(
      bandRedirectUrl({
        hostBand: { kind: 'dev', slug: 'demo', chosen: true },
        accountBand: { slug: ROOT_BAND_SLUG },
        origin: 'https://bandmanager-git-x.vercel.app',
        pathname: '/finances',
      })
    ).toBe('https://bandmanager-git-x.vercel.app/finances?groupe=barely-blue')
  })

  it('groupe choisi = groupe du compte : aucune redirection', () => {
    expect(
      bandRedirectUrl({
        hostBand: { kind: 'dev', slug: 'demo', chosen: true },
        accountBand: { slug: 'demo' },
        origin: 'http://localhost:5173',
        pathname: '/concerts',
      })
    ).toBeNull()
  })

  it('G19 — un chemin piégé (//hôte) reste sur la même origine', () => {
    for (const pathname of ['//evil.com', '/\\evil.com', '//evil.com/concerts']) {
      const href = bandRedirectUrl({
        hostBand: { kind: 'dev', slug: ROOT_BAND_SLUG, chosen: false },
        accountBand: { slug: 'demo' },
        origin: 'https://bandmanager-git-x.vercel.app',
        pathname,
      })
      expect(new URL(href!).origin, pathname).toBe('https://bandmanager-git-x.vercel.app')
      expect(new URL(href!).searchParams.get('groupe'), pathname).toBe('demo')
    }
  })
})

describe('hasBandRedirectMarker', () => {
  it('repère le marqueur, et lui seul', () => {
    expect(hasBandRedirectMarker(`?${BAND_REDIRECT_MARKER}=1`)).toBe(true)
    expect(hasBandRedirectMarker(`?a=b&${BAND_REDIRECT_MARKER}=1`)).toBe(true)
    expect(hasBandRedirectMarker('?groupe=demo')).toBe(false)
    expect(hasBandRedirectMarker('')).toBe(false)
    expect(hasBandRedirectMarker(undefined)).toBe(false)
  })
})

describe('rememberDevBandChoice', () => {
  function memoryStorage(initial: Record<string, string> = {}) {
    const values = new Map(Object.entries(initial))
    return {
      values,
      setItem: vi.fn((key: string, value: string) => void values.set(key, value)),
      removeItem: vi.fn((key: string) => void values.delete(key)),
    }
  }

  it('retient ?groupe=<slug> sur l’appareil, en minuscules', () => {
    const storage = memoryStorage()
    rememberDevBandChoice({ hostname: 'localhost', search: '?groupe=Demo' }, storage)
    expect(storage.values.get(DEV_BAND_STORAGE_KEY)).toBe('demo')
  })

  it('?groupe= vide oublie le choix', () => {
    const storage = memoryStorage({ [DEV_BAND_STORAGE_KEY]: 'demo' })
    rememberDevBandChoice({ hostname: 'localhost', search: '?groupe=' }, storage)
    expect(storage.values.has(DEV_BAND_STORAGE_KEY)).toBe(false)
  })

  it('valeur invalide ou absence de paramètre : rien ne change', () => {
    const storage = memoryStorage({ [DEV_BAND_STORAGE_KEY]: 'demo' })
    rememberDevBandChoice({ hostname: 'localhost', search: '?groupe=pas_un_slug' }, storage)
    rememberDevBandChoice({ hostname: 'localhost', search: '' }, storage)
    expect(storage.values.get(DEV_BAND_STORAGE_KEY)).toBe('demo')
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()
  })

  it('jamais sur band-manager.org ni ses sous-domaines', () => {
    const storage = memoryStorage()
    rememberDevBandChoice({ hostname: 'band-manager.org', search: '?groupe=demo' }, storage)
    rememberDevBandChoice({ hostname: 'demo.band-manager.org', search: '?groupe=autre' }, storage)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('stockage indisponible (navigation privée) : aucune erreur', () => {
    const storage = {
      setItem: vi.fn(() => {
        throw new Error('QuotaExceededError')
      }),
      removeItem: vi.fn(),
    }
    expect(() => rememberDevBandChoice({ hostname: 'localhost', search: '?groupe=demo' }, storage)).not.toThrow()
  })
})

describe('currentHostBand (jsdom : localhost)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetCurrentHostBandForTests()
  })
  afterEach(() => {
    window.history.pushState({}, '', '/')
    window.localStorage.clear()
    resetCurrentHostBandForTests()
  })

  it('lit le paramètre de la page, puis garde la même valeur jusqu’au rechargement', () => {
    window.history.pushState({}, '', '/login?groupe=demo')
    expect(currentHostBand()).toEqual({ kind: 'dev', slug: 'demo', chosen: true })
    window.history.pushState({}, '', '/concerts')
    expect(currentHostBand()).toEqual({ kind: 'dev', slug: 'demo', chosen: true })
  })

  it('reprend le choix retenu sur l’appareil', () => {
    window.localStorage.setItem(DEV_BAND_STORAGE_KEY, 'demo')
    expect(currentHostBand()).toEqual({ kind: 'dev', slug: 'demo', chosen: true })
  })

  it('sans choix : Barely Blue', () => {
    expect(currentHostBand()).toEqual({ kind: 'dev', slug: ROOT_BAND_SLUG, chosen: false })
  })
})

describe('fetchPublicBandName', () => {
  beforeEach(() => {
    rpc.mockReset()
    window.sessionStorage.clear()
  })

  it('demande le nom d’un slug exact à band_public_name', async () => {
    rpc.mockResolvedValue({ data: '  Démo ', error: null })
    await expect(fetchPublicBandName('demo')).resolves.toBe('Démo')
    expect(rpc).toHaveBeenCalledWith('band_public_name', { p_slug: 'demo' })
  })

  it('slug inconnu, fonction absente ou réseau en panne : null, la page reste celle de band-manager.org', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null })
    await expect(fetchPublicBandName('inconnu')).resolves.toBeNull()
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
    await expect(fetchPublicBandName('demo')).resolves.toBeNull()
    rpc.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(fetchPublicBandName('demo')).resolves.toBeNull()
  })

  it('slug invalide : aucune requête', async () => {
    await expect(fetchPublicBandName('Pas un slug')).resolves.toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('harnais E2E : le groupe du compte du harnais, sans réseau', async () => {
    window.history.pushState({}, '', '/login?__e2e')
    try {
      await expect(fetchPublicBandName(ROOT_BAND_SLUG)).resolves.toBe('Barely Blue')
      await expect(fetchPublicBandName('demo')).resolves.toBeNull()
      expect(rpc).not.toHaveBeenCalled()
    } finally {
      window.sessionStorage.clear()
      window.history.pushState({}, '', '/')
    }
  })
})

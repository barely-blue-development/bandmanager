import { describe, expect, it } from 'vitest'
import { getOfflineStatus } from '../offline-status'

type Reg = { active?: object | null } | undefined

function fakeNavigator(opts: { registration?: Reg; controller?: object | null; supported?: boolean }): Navigator {
  if (opts.supported === false) return {} as Navigator
  return {
    serviceWorker: {
      getRegistration: async () => opts.registration,
      controller: opts.controller ?? null,
    },
  } as unknown as Navigator
}

function fakeCaches(entries: Record<string, number>): CacheStorage {
  return {
    keys: async () => Object.keys(entries),
    open: async (name: string) => ({ keys: async () => new Array(entries[name]).fill({}) }),
  } as unknown as CacheStorage
}

describe('getOfflineStatus', () => {
  it('signale un navigateur sans service worker', async () => {
    expect(await getOfflineStatus(fakeNavigator({ supported: false }), undefined)).toEqual({
      state: 'unsupported',
      precachedCount: 0,
    })
  })

  it("signale l'absence d'enregistrement (ex. sw.js bloqué)", async () => {
    const status = await getOfflineStatus(fakeNavigator({ registration: undefined }), fakeCaches({}))
    expect(status.state).toBe('not-registered')
  })

  it('signale une installation en cours tant que le SW n’est pas actif', async () => {
    const status = await getOfflineStatus(fakeNavigator({ registration: { active: null } }), fakeCaches({}))
    expect(status.state).toBe('installing')
  })

  it('demande un rechargement si le SW actif ne contrôle pas la page', async () => {
    const status = await getOfflineStatus(
      fakeNavigator({ registration: { active: {} }, controller: null }),
      fakeCaches({ 'workbox-precache-v2-https://x/': 87 })
    )
    expect(status.state).toBe('needs-reload')
  })

  it('est prêt quand le SW contrôle la page et que le précache est rempli', async () => {
    const status = await getOfflineStatus(
      fakeNavigator({ registration: { active: {} }, controller: {} }),
      fakeCaches({ 'workbox-precache-v2-https://x/': 87, 'google-fonts-cache': 3 })
    )
    expect(status).toEqual({ state: 'ready', precachedCount: 87 })
  })

  it('ne se déclare pas prêt avec un précache vide', async () => {
    const status = await getOfflineStatus(
      fakeNavigator({ registration: { active: {} }, controller: {} }),
      fakeCaches({})
    )
    expect(status.state).toBe('installing')
  })
})

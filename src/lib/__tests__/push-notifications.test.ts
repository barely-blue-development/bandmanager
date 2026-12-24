// BAR-849 : l'état « abonné » reflète la ligne de CET appareil (son endpoint), pas celle du membre.
// Scénario de référence (suite BAR-847) : un membre a un téléphone et un ordinateur. Désactivé puis
// réactivé, il perd toutes ses lignes `push_subscriptions` ; il se réabonne sur le téléphone, et
// l'ordinateur, qui a gardé son abonnement navigateur, n'a plus de ligne en base.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { installFakeWebPush, makeServiceWorkerSilent, uninstallFakeWebPush } from '@/test/fake-web-push'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke: mocks.invoke } } }))

import {
  disablePushNotifications,
  enablePushNotifications,
  getPushNotificationStatus,
} from '../push-notifications'

const TELEPHONE = 'https://push.test/telephone'
const ORDINATEUR = 'https://push.test/ordinateur'

function setup(options: Parameters<typeof installFakeWebPush>[0]) {
  const push = installFakeWebPush(options)
  mocks.invoke.mockImplementation(push.invoke)
  return push
}

beforeEach(() => {
  mocks.invoke.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  uninstallFakeWebPush()
})

describe('getPushNotificationStatus : état de cet appareil', () => {
  it("envoie l'endpoint de ce navigateur à l'action status", async () => {
    setup({ localEndpoint: ORDINATEUR, rows: [ORDINATEUR] })

    await expect(getPushNotificationStatus()).resolves.toEqual({
      supported: true,
      subscribed: true,
      permission: 'granted',
    })
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke).toHaveBeenCalledWith('push-notifications', {
      body: { action: 'status', endpoint: ORDINATEUR },
    })
  })

  it("plusieurs appareils : la ligne de l'ordinateur a été purgée → « désactivées », même si le téléphone a la sienne", async () => {
    setup({ localEndpoint: ORDINATEUR, rows: [TELEPHONE] })

    const status = await getPushNotificationStatus()

    expect(status.subscribed).toBe(false)
  })

  it('sans abonnement dans ce navigateur → « désactivées », sans appeler la fonction', async () => {
    setup({ localEndpoint: null, rows: [TELEPHONE] })

    await expect(getPushNotificationStatus()).resolves.toEqual({
      supported: true,
      subscribed: false,
      permission: 'granted',
    })
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('service worker muet (10 s) → « désactivées », sans appeler la fonction', async () => {
    vi.useFakeTimers()
    setup({ localEndpoint: ORDINATEUR, rows: [ORDINATEUR] })
    makeServiceWorkerSilent()

    const pending = getPushNotificationStatus()
    await vi.advanceTimersByTimeAsync(10_000)

    await expect(pending).resolves.toEqual({ supported: true, subscribed: false, permission: 'granted' })
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('erreur de la fonction : elle remonte, comme avant', async () => {
    setup({ localEndpoint: ORDINATEUR, rows: [ORDINATEUR] })
    mocks.invoke.mockResolvedValueOnce({
      data: null,
      error: new Error('Edge Function returned a non-2xx status code'),
    })
    await expect(getPushNotificationStatus()).rejects.toThrow('Edge Function returned a non-2xx status code')

    mocks.invoke.mockResolvedValueOnce({ data: { error: 'Forbidden' }, error: null })
    await expect(getPushNotificationStatus()).rejects.toThrow('Forbidden')
  })
})

describe('enablePushNotifications', () => {
  it("ordinateur dont la ligne a été purgée : « Activer » réutilise l'abonnement du navigateur et recrée sa ligne", async () => {
    const push = setup({ localEndpoint: ORDINATEUR, rows: [TELEPHONE] })

    const status = await enablePushNotifications()

    expect(push.pushManager.subscribe).not.toHaveBeenCalled()
    expect(mocks.invoke).toHaveBeenCalledWith('push-notifications', {
      body: {
        action: 'subscribe',
        subscription: {
          endpoint: ORDINATEUR,
          expirationTime: null,
          keys: { p256dh: 'p256dh-test', auth: 'auth-test' },
        },
      },
    })
    expect([...push.state.rows].sort()).toEqual([ORDINATEUR, TELEPHONE])
    expect(status.subscribed).toBe(true)
  })

  it("premier abonnement de l'appareil : crée l'abonnement navigateur, puis l'état porte sur son endpoint", async () => {
    const push = setup({ localEndpoint: null, rows: [], newEndpoint: ORDINATEUR })

    const status = await enablePushNotifications()

    expect(push.pushManager.subscribe).toHaveBeenCalledTimes(1)
    expect(mocks.invoke).toHaveBeenLastCalledWith('push-notifications', {
      body: { action: 'status', endpoint: ORDINATEUR },
    })
    expect(status.subscribed).toBe(true)
  })
})

describe('disablePushNotifications : cet appareil seulement', () => {
  it('désabonne ce navigateur et supprime la ligne de son endpoint, pas celle du téléphone', async () => {
    const push = setup({ localEndpoint: ORDINATEUR, rows: [ORDINATEUR, TELEPHONE] })
    const local = push.state.local

    const status = await disablePushNotifications()

    expect(local?.unsubscribe).toHaveBeenCalledTimes(1)
    expect(mocks.invoke).toHaveBeenCalledWith('push-notifications', {
      body: { action: 'unsubscribe', endpoint: ORDINATEUR },
    })
    expect([...push.state.rows]).toEqual([TELEPHONE])
    expect(status.subscribed).toBe(false)
  })

  it("sans abonnement local : n'envoie aucun désabonnement sans endpoint (il supprimerait les lignes de tous les appareils)", async () => {
    const push = setup({ localEndpoint: null, rows: [TELEPHONE] })

    const status = await disablePushNotifications()

    expect(mocks.invoke).not.toHaveBeenCalled()
    expect([...push.state.rows]).toEqual([TELEPHONE])
    expect(status.subscribed).toBe(false)
  })
})

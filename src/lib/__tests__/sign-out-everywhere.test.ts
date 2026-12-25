// BAR-843, A4 : « Se déconnecter de tous les appareils », dans l'ordre de Charles (BAR-844).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { installFakeWebPush, uninstallFakeWebPush } from '@/test/fake-web-push'

const mocks = vi.hoisted(() => ({ signOut: vi.fn(), rpc: vi.fn(), invoke: vi.fn() }))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { signOut: mocks.signOut },
    rpc: mocks.rpc,
    functions: { invoke: mocks.invoke },
  },
}))

import { SignOutEverywhereError, signOutEverywhere } from '../sign-out-everywhere'

const CET_APPAREIL = 'https://push.test/telephone'
const AUTRE_APPAREIL = 'https://push.test/ordinateur'

let push: ReturnType<typeof installFakeWebPush>

/** Appels dans l'ordre, tous mocks confondus. */
function callOrder() {
  const calls: Array<[number, string]> = []
  mocks.rpc.mock.calls.forEach((args, i) => calls.push([mocks.rpc.mock.invocationCallOrder[i], `rpc:${args[0]}`]))
  mocks.signOut.mock.calls.forEach((args, i) =>
    calls.push([mocks.signOut.mock.invocationCallOrder[i], `signOut:${args[0]?.scope}`])
  )
  mocks.invoke.mock.calls.forEach((args, i) =>
    calls.push([mocks.invoke.mock.invocationCallOrder[i], `invoke:${args[1].body.action}:${args[1].body.endpoint ?? '-'}`])
  )
  const unsubscribe = localUnsubscribe
  if (unsubscribe) {
    unsubscribe.mock.calls.forEach((_args, i) => calls.push([unsubscribe.mock.invocationCallOrder[i], 'local:unsubscribe']))
  }
  return calls.sort((a, b) => a[0] - b[0]).map(([, name]) => name)
}

type FakeUnsubscribe = NonNullable<ReturnType<typeof installFakeWebPush>['state']['local']>['unsubscribe']
/** `unsubscribe` de l'abonnement de cet appareil (le faux navigateur l'oublie une fois appelé). */
let localUnsubscribe: FakeUnsubscribe | undefined

beforeEach(() => {
  vi.clearAllMocks()
  push = installFakeWebPush({ localEndpoint: CET_APPAREIL, rows: [CET_APPAREIL, AUTRE_APPAREIL] })
  localUnsubscribe = push.state.local?.unsubscribe
  mocks.invoke.mockImplementation(push.invoke)
  mocks.signOut.mockResolvedValue({ error: null })
  mocks.rpc.mockResolvedValue({ data: null, error: null })
})

afterEach(() => {
  uninstallFakeWebPush()
})

describe('signOutEverywhere', () => {
  it('journal, autres sessions, purge de tous les abonnements, cet appareil, puis session locale', async () => {
    await signOutEverywhere()

    expect(callOrder()).toEqual([
      'rpc:log_sign_out',
      'signOut:others',
      'invoke:unsubscribe:-',
      'local:unsubscribe',
      'signOut:local',
    ])
    // `unsubscribe` sans endpoint : toutes les lignes du membre, tous appareils confondus.
    expect(mocks.invoke).toHaveBeenCalledWith('push-notifications', { body: { action: 'unsubscribe' } })
    expect(push.state.rows.size).toBe(0)
  })

  it('jamais de delete direct sur push_subscriptions (la RLS laisse un admin purger tout le groupe)', async () => {
    await signOutEverywhere()
    // Le client mocké n'expose pas `from` : un appel direct ferait échouer le test.
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })

  it('autres sessions non fermées (hors connexion) : rien d’autre n’est tenté', async () => {
    mocks.signOut.mockResolvedValueOnce({ error: new Error('Failed to fetch') })

    const error = await signOutEverywhere().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(SignOutEverywhereError)
    expect((error as SignOutEverywhereError).step).toBe('others')
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.signOut).toHaveBeenCalledTimes(1)
  })

  it('purge en échec : on reste connecté sur cet appareil (pas de signOut local)', async () => {
    mocks.invoke.mockResolvedValueOnce({ data: null, error: new Error('500') })

    const error = await signOutEverywhere().catch((e: unknown) => e)

    expect((error as SignOutEverywhereError).step).toBe('push')
    expect(mocks.signOut).toHaveBeenCalledTimes(1)
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'others' })
    expect(localUnsubscribe).not.toHaveBeenCalled()
    expect(push.state.rows.size).toBe(2)
  })

  it('réponse d’erreur de la fonction : traitée comme un échec de la purge', async () => {
    mocks.invoke.mockResolvedValueOnce({ data: { error: 'Push unavailable' }, error: null })

    await expect(signOutEverywhere()).rejects.toMatchObject({ step: 'push' })
    expect(mocks.signOut).not.toHaveBeenCalledWith({ scope: 'local' })
  })

  it('session locale non fermée : étape signalée, purge déjà faite', async () => {
    mocks.signOut.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: new Error('Failed to fetch') })

    await expect(signOutEverywhere()).rejects.toMatchObject({ step: 'local' })
    expect(push.state.rows.size).toBe(0)
  })

  it('« Réessayer » reprend à l’étape 2, sans journaliser une seconde fois', async () => {
    await signOutEverywhere({ skipLog: true })

    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(callOrder()[0]).toBe('signOut:others')
  })

  it('le désabonnement local ne bloque jamais la déconnexion', async () => {
    localUnsubscribe?.mockRejectedValueOnce(new Error('navigateur'))

    await signOutEverywhere()

    expect(mocks.signOut).toHaveBeenLastCalledWith({ scope: 'local' })
  })
})

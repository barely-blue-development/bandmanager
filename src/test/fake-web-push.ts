// BAR-849 : faux navigateur Web Push (Notification, PushManager, service worker) et fausse
// fonction edge `push-notifications` pour les tests du front.
//
// La fausse fonction suit le contrat de l'action `status` avec `endpoint` optionnel :
// - avec `endpoint`, `subscribed` dit si la base a une ligne pour CET appareil ;
// - sans `endpoint`, `subscribed` dit si le membre a au moins une ligne (comportement d'avant).
// `rows` contient les endpoints du membre appelant présents en base (`push_subscriptions`).
import { vi } from 'vitest'

type InvokeBody =
  | { action: 'status'; endpoint?: string | null }
  | { action: 'subscribe'; subscription: { endpoint: string; keys?: { p256dh?: string; auth?: string } } }
  | { action: 'unsubscribe'; endpoint?: string | null }

export interface FakeWebPushOptions {
  /** Endpoint de l'abonnement que ce navigateur a gardé, ou null s'il n'en a pas. */
  localEndpoint: string | null
  /** Endpoints du membre présents en base. */
  rows: string[]
  /** Endpoint attribué par le navigateur à un nouvel abonnement. */
  newEndpoint?: string
}

function fakeSubscription(endpoint: string, onUnsubscribe: () => void) {
  return {
    endpoint,
    expirationTime: null,
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'p256dh-test', auth: 'auth-test' } }),
    unsubscribe: vi.fn(async () => {
      onUnsubscribe()
      return true
    }),
  }
}

export function installFakeWebPush({
  localEndpoint,
  rows,
  newEndpoint = 'https://push.test/nouvel-abonnement',
}: FakeWebPushOptions) {
  const state = {
    rows: new Set(rows),
    local: null as ReturnType<typeof fakeSubscription> | null,
  }
  const clearLocal = () => {
    state.local = null
  }
  state.local = localEndpoint ? fakeSubscription(localEndpoint, clearLocal) : null

  const pushManager = {
    getSubscription: vi.fn(async () => state.local),
    subscribe: vi.fn(async () => {
      state.local = fakeSubscription(newEndpoint, clearLocal)
      return state.local
    }),
  }

  vi.stubEnv('VITE_WEB_PUSH_PUBLIC_KEY', 'dGVzdA')
  vi.stubGlobal('PushManager', function PushManager() {})
  vi.stubGlobal('Notification', { permission: 'granted', requestPermission: vi.fn(async () => 'granted') })
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    // `getRegistration` : désabonnement local de « tous les appareils » (BAR-843).
    value: { ready: Promise.resolve({ pushManager }), getRegistration: vi.fn(async () => ({ pushManager })) },
  })

  const invoke = vi.fn(async (name: string, { body }: { body: InvokeBody }) => {
    if (name !== 'push-notifications') throw new Error(`fonction inattendue : ${name}`)

    if (body.action === 'status') {
      const subscribed = body.endpoint ? state.rows.has(body.endpoint) : state.rows.size > 0
      return { data: { subscribed, subscriptionCount: state.rows.size }, error: null }
    }
    if (body.action === 'subscribe') {
      state.rows.add(body.subscription.endpoint)
      return { data: { subscribed: true }, error: null }
    }
    if (body.endpoint) state.rows.delete(body.endpoint)
    else state.rows.clear()
    return { data: { subscribed: false }, error: null }
  })

  return { state, pushManager, invoke }
}

/** Service worker qui ne devient jamais prêt (le front abandonne au bout de 10 s). */
export function makeServiceWorkerSilent() {
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: new Promise(() => {}), getRegistration: vi.fn(async () => undefined) },
  })
}

export function uninstallFakeWebPush() {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
}

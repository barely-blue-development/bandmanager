/// <reference lib="WebWorker" />

import { clientsClaim } from 'workbox-core'
import { ExpirationPlugin } from 'workbox-expiration'
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'
import { NAVIGATION_DENYLIST } from './lib/sw-navigation'
import { resolveNotificationTargetUrl } from './lib/sw-notification-url'

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<unknown>
}

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)
self.skipWaiting()
clientsClaim()

// Navigation hors ligne (BAR-9) : toutes les routes de l'app (/concerts, /concerts/:id…)
// sont des routes React. Sans cette route, recharger une page autre que `/` en mode
// avion partait sur le réseau et le navigateur affichait sa page « pas de connexion ».
// On sert donc l'`index.html` précaché pour toute navigation, comme le fait la
// réécriture de vercel.json côté serveur.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    denylist: NAVIGATION_DENYLIST,
  })
)

registerRoute(
  /^https:\/\/fonts\.googleapis\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 10,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  })
)

self.addEventListener('push', (event) => {
  if (!event.data) return

  let payload: {
    title?: string
    body?: string
    tag?: string
    data?: { url?: string }
  } = {}

  try {
    payload = event.data.json()
  } catch {
    payload = { body: event.data.text() }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title ?? 'Band Manager', {
      body: payload.body ?? '',
      tag: payload.tag,
      data: payload.data,
      icon: '/icons/icon-192x192.png',
      badge: '/icons/icon-192x192.png',
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // BAR-335 : uniquement une URL de la même origine que l'app (comparaison d'origine,
  // pas de simple `startsWith('/')` qui laisserait passer `//evil.example`).
  const targetUrl = resolveNotificationTargetUrl(event.notification.data?.url, self.location.origin)

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const existingClient = clients.find((client) => 'focus' in client) as WindowClient | undefined
      if (existingClient) {
        // L'app est déjà ouverte : on la ramène au premier plan PUIS on l'envoie sur la fiche.
        const focused = await existingClient.focus()
        try {
          const navigated = await focused.navigate(targetUrl)
          if (navigated) return navigated
        } catch {
          // Client non contrôlé par ce service worker : on ouvre une nouvelle fenêtre.
        }
        return self.clients.openWindow(targetUrl)
      }

      return self.clients.openWindow(targetUrl)
    })
  )
})

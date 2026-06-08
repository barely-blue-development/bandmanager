/// <reference lib="WebWorker" />

import { clientsClaim } from 'workbox-core'
import { ExpirationPlugin } from 'workbox-expiration'
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<unknown>
}

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)
self.skipWaiting()
clientsClaim()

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
  const targetUrl = event.notification.data?.url ?? '/'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existingClient = clients.find((client) => 'focus' in client)
      if (existingClient) {
        existingClient.postMessage({ type: 'notification-click', url: targetUrl })
        return existingClient.focus()
      }

      return self.clients.openWindow(targetUrl)
    })
  )
})

export {}
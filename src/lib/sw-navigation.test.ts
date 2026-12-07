import { describe, expect, it } from 'vitest'
import { isAppNavigation } from './sw-navigation'

describe('isAppNavigation (navigation hors ligne du service worker)', () => {
  it.each(['/', '/concerts', '/concerts/3f2a-uuid', '/stats', '/settings/gmail-callback'])(
    'sert l’app précachée pour la route %s',
    (path) => {
      expect(isAppNavigation(path)).toBe(true)
    }
  )

  it.each(['/api/push', '/manifest.webmanifest', '/sw.js', '/icons/icon-192x192.png'])(
    'laisse passer au réseau %s',
    (path) => {
      expect(isAppNavigation(path)).toBe(false)
    }
  )
})

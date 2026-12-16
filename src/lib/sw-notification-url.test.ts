import { describe, expect, it } from 'vitest'
import { resolveNotificationTargetUrl } from './sw-notification-url'

const ORIGIN = 'https://band-manager.org'

describe('resolveNotificationTargetUrl (BAR-335)', () => {
  it('accepte un chemin interne', () => {
    expect(resolveNotificationTargetUrl('/concerts/abc/preparation', ORIGIN)).toBe(
      'https://band-manager.org/concerts/abc/preparation'
    )
  })

  it('conserve la requête et le fragment d’un chemin interne', () => {
    expect(resolveNotificationTargetUrl('/concerts?x=1#a', ORIGIN)).toBe('https://band-manager.org/concerts?x=1#a')
  })

  it('accepte une URL absolue de la même origine', () => {
    expect(resolveNotificationTargetUrl('https://band-manager.org/concerts', ORIGIN)).toBe(
      'https://band-manager.org/concerts'
    )
  })

  it.each([
    '//evil.example/x',
    '/\\evil.example',
    '\\\\evil.example',
    'https://evil.example/concerts',
    'http://band-manager.org/concerts',
    'https://band-manager.org.evil.example/',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
  ])('refuse une URL externe ou dangereuse : %s', (raw) => {
    expect(resolveNotificationTargetUrl(raw, ORIGIN)).toBe('https://band-manager.org/')
  })

  it.each([undefined, null, 42, {}, '', '   '])('renvoie la racine pour une valeur absente ou invalide : %s', (raw) => {
    expect(resolveNotificationTargetUrl(raw, ORIGIN)).toBe('https://band-manager.org/')
  })
})

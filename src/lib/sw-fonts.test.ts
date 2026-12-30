import { describe, expect, it } from 'vitest'
import { APP_FONTS_CACHE, OBSOLETE_FONT_CACHES, isAppFontRequest } from './sw-fonts'

const APP = 'https://band-manager.org'

describe('isAppFontRequest (polices gardées hors ligne par le service worker, BAR-1192)', () => {
  it.each([
    '/assets/inter-latin-ext-opsz-normal-Bx3f9a1c.woff2',
    '/assets/outfit-latin-ext-wght-normal-91ab2cde.woff2',
  ])('garde en cache la police de l’app %s', (path) => {
    expect(isAppFontRequest(new URL(path, APP), 'font', APP)).toBe(true)
  })

  it.each([
    ['Google Fonts (fichier)', 'https://fonts.gstatic.com/s/inter/v21/UcCo3FwrK3iLTcviYwY.woff2'],
    ['un autre domaine', 'https://cdn.example.com/inter.woff2'],
    ['un sous-domaine', 'https://cdn.band-manager.org/assets/inter.woff2'],
  ])('ignore une police servie par %s', (_label, url) => {
    expect(isAppFontRequest(new URL(url), 'font', APP)).toBe(false)
  })

  it.each(['style', 'script', 'image', ''])('ignore une requête « %s » de l’app', (destination) => {
    expect(isAppFontRequest(new URL('/assets/index-3f2a.css', APP), destination, APP)).toBe(false)
  })

  it('supprime l’ancien cache Google Fonts, sans toucher au nouveau', () => {
    expect(OBSOLETE_FONT_CACHES).toContain('google-fonts-cache')
    expect(OBSOLETE_FONT_CACHES).not.toContain(APP_FONTS_CACHE)
  })
})

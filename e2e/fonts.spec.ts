import { test, expect, type Page } from '@playwright/test'

// BAR-1192 : Inter et Outfit sont servies par l'app (src/fonts.css). Avant, chaque ouverture de
// l'app chargeait Google Fonts et envoyait ainsi l'adresse IP du membre à Google.
const GOOGLE_FONTS_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com'])

// Les trois styles de l'app : texte, texte en italique, titres. On les charge tous, même ceux
// que la page n'affiche pas (la page de connexion n'a pas d'italique, par exemple).
const STYLES = ['400 16px Inter', 'italic 400 16px Inter', '600 24px Outfit']

function recordRequests(page: Page) {
  const googleFonts: string[] = []
  const fontFiles: { url: string; status: number }[] = []
  page.on('request', (request) => {
    if (GOOGLE_FONTS_HOSTS.has(new URL(request.url()).hostname)) googleFonts.push(request.url())
  })
  page.on('response', (response) => {
    if (response.request().resourceType() === 'font') {
      fontFiles.push({ url: response.url(), status: response.status() })
    }
  })
  return { googleFonts, fontFiles }
}

test.describe('Polices servies par l’app (BAR-1192)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  for (const path of ['/login', '/concerts?__e2e']) {
    test(`${path} : Inter et Outfit viennent de l’app, aucune requête vers Google Fonts`, async ({
      page,
      baseURL,
    }) => {
      const requests = recordRequests(page)
      await page.goto(path)
      await expect(page.locator('#root')).not.toBeEmpty()

      const loaded = await page.evaluate(async (styles) => {
        const faces = await Promise.all(styles.map((style) => document.fonts.load(style, 'Band Manager')))
        await document.fonts.ready
        return faces.map((list) =>
          list.map((face) => `${face.family.replace(/["']/g, '')} ${face.style} ${face.status}`)
        )
      }, STYLES)
      expect(loaded).toEqual([['Inter normal loaded'], ['Inter italic loaded'], ['Outfit normal loaded']])

      expect(requests.googleFonts).toEqual([])
      const appOrigin = new URL(baseURL!).origin
      expect(requests.fontFiles.length).toBeGreaterThanOrEqual(STYLES.length)
      for (const file of requests.fontFiles) {
        expect(new URL(file.url).origin, file.url).toBe(appOrigin)
        expect(file.status, file.url).toBeLessThan(400)
      }
    })
  }
})

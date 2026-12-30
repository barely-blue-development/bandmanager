// Capture pleine page sans barre fixe au milieu (BAR-979). Sert à scripts/capture-375.mjs ;
// un script de capture temporaire (avec des interactions) l'importe aussi :
//   import { screenshotFullPage } from '<dépôt>/scripts/capture-full-page.mjs'
//   await screenshotFullPage(page, { path: '/tmp/captures/01-profil-375-light.png' })
//
// En `fullPage`, Chromium dessine les éléments `position: fixed` (barre de navigation, barres
// d'action, notifications) là où ils sont dans la fenêtre, soit vers 812 px : au milieu d'une
// page plus haute, par-dessus le contenu. On agrandit donc la fenêtre à la hauteur de la page
// le temps de la capture : ces éléments retrouvent leur place, en bas de la page, comme après
// un défilement jusqu'en bas.
// Les masquer les retirerait de la capture. Les passer en `absolute` ne change rien : ils
// restent à 812 px du haut, la hauteur du bloc conteneur initial (même image, à l'octet près).

/** Hauteur du document, comme la mesure Playwright pour `fullPage`. */
const documentHeight = () =>
  Math.max(
    document.documentElement.scrollHeight,
    document.documentElement.offsetHeight,
    document.body?.scrollHeight ?? 0,
    document.body?.offsetHeight ?? 0
  )

/**
 * `page.screenshot({ fullPage: true, ...options })`, fenêtre agrandie à la hauteur de la page,
 * puis remise à sa taille. Une page qui grandit encore avec la fenêtre (contenu en `vh` sous un
 * bloc `min-h-screen`) reste capturée en entier, grâce à `fullPage`.
 */
export async function screenshotFullPage(page, options = {}) {
  const viewport = page.viewportSize()
  if (!viewport) return page.screenshot({ ...options, fullPage: true })
  const height = await page.evaluate(documentHeight)
  if (height <= viewport.height) return page.screenshot({ ...options, fullPage: true })
  try {
    await page.setViewportSize({ width: viewport.width, height })
    // Deux images : la mise en page et le rendu suivent le changement de taille.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    return await page.screenshot({ ...options, fullPage: true })
  } finally {
    await page.setViewportSize(viewport)
  }
}

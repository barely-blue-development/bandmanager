#!/usr/bin/env node
// Captures mobile 375 px, thème clair ET sombre, pour les PR d'écran (BAR-273).
// Usage : node scripts/capture-375.mjs <url> [dossier=captures] [storageState.json]
//   ex. : node scripts/capture-375.mjs http://localhost:5173/decisions /tmp/captures
// Le thème est forcé via la clé localStorage `theme` (src/lib/theme.ts).
// Pour une page connectée, passer un storageState Playwright (session de la base de TEST).
// Ne pas commiter les captures : les joindre à la PR.
// Lancer Vite via scripts/with-vite.sh (arrêt garanti, BAR-978), pas avec `npx vite &` + `kill $!`.
// Pleine page : la barre de navigation et les autres éléments fixes restent en bas (BAR-979).
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { screenshotFullPage } from './capture-full-page.mjs'

const [url, outDir = 'captures', storageState] = process.argv.slice(2)
if (!url) {
  console.error('Usage : node scripts/capture-375.mjs <url> [dossier] [storageState.json]')
  process.exit(1)
}
mkdirSync(outDir, { recursive: true })
const slug = new URL(url).pathname.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'accueil'

const browser = await chromium.launch()
try {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      colorScheme: theme,
      locale: 'fr-FR',
      timezoneId: 'Europe/Paris',
      ...(storageState ? { storageState } : {}),
    })
    await context.addInitScript((t) => localStorage.setItem('theme', t), theme)
    const page = await context.newPage()
    page.on('pageerror', (e) => console.error(`[${theme}] erreur page : ${e.message}`))
    await page.goto(url, { waitUntil: 'networkidle' })
    const path = `${outDir}/${slug}-375-${theme}.png`
    await screenshotFullPage(page, { path })
    console.log(path)
    await context.close()
  }
} finally {
  await browser.close()
}

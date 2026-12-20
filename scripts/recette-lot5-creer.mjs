#!/usr/bin/env node
// Recette BAR-412 : crée À L'ÉCRAN, en admin, les décisions anonymes de recette sur la base de TEST.
// Usage : node scripts/recette-lot5-creer.mjs <baseUrl> <outDir>
// Comptes lus dans BANDMANAGER_TEST_RECETTE_COMPTES (jamais affichés).
import { chromium } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'

const [baseUrl = 'http://localhost:5199', outDir = '/tmp/bar412-captures'] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
const comptes = JSON.parse(process.env.BANDMANAGER_TEST_RECETTE_COMPTES)
if (comptes.project_ref !== 'fjicharmrcxzngaacgke') throw new Error('Base de test attendue')

const STAMP = '20/12'
const DECISIONS = [
  { key: 'pour-contre', template: 'binary', system: 'approve_reject', title: `[Recette BAR-412] Pour / Contre anonyme (${STAMP})` },
  { key: 'dispos', template: 'date', system: 'availability', title: `[Recette BAR-412] Disponibilités anonyme (${STAMP})`, dates: ['2027-02-06', '2027-02-13', '2027-02-20'] },
  { key: 'choix', template: 'binary', system: 'choice', title: `[Recette BAR-412] Choisir une option anonyme (${STAMP})`, options: ['Option A', 'Option B', 'Option C'] },
  { key: 'notes', template: 'binary', system: 'rating', title: `[Recette BAR-412] Noter anonyme (${STAMP})`, options: ['Titre 1', 'Titre 2', 'Titre 3'] },
  { key: 'tous-votent', template: 'binary', system: 'approve_reject', title: `[Recette BAR-412] Tout le monde a voté (${STAMP})` },
]

const browser = await chromium.launch()
const context = await browser.newContext({
  viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  colorScheme: 'light', locale: 'fr-FR', timezoneId: 'Europe/Paris',
})
await context.addInitScript(() => localStorage.setItem('theme', 'light'))
const page = await context.newPage()
const erreurs = []
page.on('pageerror', (e) => erreurs.push(e.message))
const result = {}
try {
  await page.goto(`${baseUrl}/login`)
  await page.locator('#email').fill(comptes.admin.email)
  await page.locator('#password').fill(comptes.admin.password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 })
  await page.context().storageState({ path: `${outDir}/admin.storage.json` })

  for (const d of DECISIONS) {
    await page.goto(`${baseUrl}/decisions/new`)
    const reset = page.getByTestId('decision-draft-reset')
    if (await reset.isVisible().catch(() => false)) {
      await reset.click()
      await page.getByRole('button', { name: /Effacer|Recommencer|Oui/ }).first().click().catch(() => {})
    }
    await page.getByTestId('decision-new-title').fill(d.title)
    await page.getByTestId(`decision-template-${d.template}`).click()
    await page.getByTestId(`decision-system-${d.system}`).click()
    if (d.dates) {
      for (let i = 0; i < d.dates.length; i++) {
        if (!(await page.getByTestId(`decision-date-${i}`).count())) await page.getByTestId('decision-add-date').click()
        await page.getByTestId(`decision-date-${i}`).fill(d.dates[i])
      }
    }
    if (d.options) {
      for (let i = 0; i < d.options.length; i++) {
        if (!(await page.getByTestId(`decision-option-${i}`).count())) await page.getByTestId('decision-add-option').click()
        await page.getByTestId(`decision-option-${i}`).fill(d.options[i])
      }
    }
    await page.getByTestId('decision-privacy-anonymous').click()
    await page.screenshot({ path: `${outDir}/creation-${d.key}-375-light.png`, fullPage: true })
    await page.getByTestId('decision-publish').click()
    await page.waitForURL(/\/decisions\/[0-9a-f-]{36}/, { timeout: 30000 })
    const id = page.url().match(/decisions\/([0-9a-f-]{36})/)[1]
    result[d.key] = { id, title: d.title, system: d.system }
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: `${outDir}/fiche-${d.key}-admin-avant-vote-375-light.png`, fullPage: true })
    console.log(d.key, id)
  }
} catch (e) {
  await page.screenshot({ path: `${outDir}/echec-creation.png`, fullPage: true })
  console.error('ÉCHEC', e.message)
  process.exitCode = 1
} finally {
  writeFileSync(`${outDir}/decisions.json`, JSON.stringify(result, null, 2))
  if (erreurs.length) console.error('Erreurs page :', erreurs)
  await browser.close()
}

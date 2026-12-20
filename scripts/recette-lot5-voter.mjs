#!/usr/bin/env node
// Recette BAR-412 : vote À L'ÉCRAN (375 px) avec un compte du secret, sur les décisions créées.
// Usage : node scripts/recette-lot5-voter.mjs <baseUrl> <outDir> <admin|membre>
import { chromium } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

const [baseUrl, outDir, who] = process.argv.slice(2)
const comptes = JSON.parse(process.env.BANDMANAGER_TEST_RECETTE_COMPTES)
if (comptes.project_ref !== 'fjicharmrcxzngaacgke') throw new Error('Base de test attendue')
const decisions = JSON.parse(readFileSync(`${outDir}/decisions.json`, 'utf8'))

const BULLETINS = {
  admin: {
    'pour-contre': { vote: 'Approuver' }, 'tous-votent': { vote: 'Approuver' },
    dispos: { dispo: ['yes', 'yes', 'no'] }, choix: { choix: 0 }, notes: { notes: [5, 3, 1] },
  },
  membre: {
    'pour-contre': { vote: 'Approuver' }, 'tous-votent': { vote: 'Approuver' },
    dispos: { dispo: ['yes', 'maybe', 'no'] }, choix: { choix: 0 }, notes: { notes: [4, 4, 2] },
  },
}[who]

const browser = await chromium.launch()
const context = await browser.newContext({
  viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  colorScheme: 'light', locale: 'fr-FR', timezoneId: 'Europe/Paris',
})
await context.addInitScript(() => localStorage.setItem('theme', 'light'))
const page = await context.newPage()
const log = []
const rpc = []
page.on('pageerror', (e) => log.push(`pageerror ${e.message}`))
page.on('response', async (r) => {
  if (r.url().includes('/rest/v1/rpc/')) rpc.push(`${r.request().method()} ${new URL(r.url()).pathname} → ${r.status()}`)
})
try {
  await page.goto(`${baseUrl}/login`)
  await page.locator('#email').fill(comptes[who].email)
  await page.locator('#password').fill(comptes[who].password)
  await page.getByRole('button', { name: 'Se connecter' }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 })
  await context.storageState({ path: `${outDir}/${who}.storage.json` })

  for (const [key, d] of Object.entries(decisions)) {
    const b = BULLETINS[key]
    await page.goto(`${baseUrl}/decisions/${d.id}`)
    await page.getByTestId('anonymous-ballot').waitFor({ timeout: 30000 })
    await page.screenshot({ path: `${outDir}/vote-${key}-${who}-avant-375-light.png`, fullPage: true })
    const card = page.getByTestId('anonymous-ballot')
    if (b.vote) await card.getByRole('button', { name: b.vote }).click()
    if (b.dispo) for (let i = 0; i < b.dispo.length; i++) await page.getByTestId(`ballot-date-${i}-${b.dispo[i]}`).click()
    if (b.choix !== undefined) await page.getByTestId(`ballot-option-${b.choix}`).click()
    if (b.notes) {
      const groups = card.getByRole('radiogroup')
      for (let i = 0; i < b.notes.length; i++) {
        const n = b.notes[i]
        await groups.nth(i).getByRole('radio', { name: `${n} étoile${n > 1 ? 's' : ''} sur 5` }).click()
      }
    }
    await page.getByTestId('ballot-submit').click()
    await page.getByTestId('ballot-confirm-send').waitFor()
    await page.screenshot({ path: `${outDir}/vote-${key}-${who}-recap-375-light.png` })
    await page.getByTestId('ballot-confirm-send').click()
    await page.getByText('Tu as voté.').first().waitFor({ timeout: 30000 })
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: `${outDir}/vote-${key}-${who}-apres-375-light.png`, fullPage: true })
    log.push(`${key} ${d.id} : « Tu as voté. » affiché`)
    console.log(key, 'OK')
  }
} catch (e) {
  await page.screenshot({ path: `${outDir}/echec-vote-${who}.png`, fullPage: true })
  console.error('ÉCHEC', e.message.split('\n').slice(0, 4).join(' | '))
  process.exitCode = 1
} finally {
  writeFileSync(`${outDir}/vote-${who}.log`, [...log, '--- RPC', ...rpc].join('\n'))
  await browser.close()
}

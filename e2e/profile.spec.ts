import { test, expect, type Page } from '@playwright/test'

// Paramètres > Profil (BAR-843, maquette BAR-838) dans le harnais E2E (?__e2e) : le profil
// modifié est gardé dans le localStorage du navigateur de test.
const PROFILE_URL = /\/settings\/profile(\?|$)/

async function resetHarness(page: Page) {
  await page.goto('/?__e2e')
  await page.evaluate(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })
}

test.describe('Profil — téléphone (375 px)', () => {
  test.use({ viewport: { width: 375, height: 812 } })
  test.beforeEach(async ({ page }) => resetHarness(page))

  test('modifier son nom : écran dédié, retour au profil et notification « Enregistré »', async ({ page }) => {
    await page.goto('/settings/profile?__e2e')
    const row = page.getByTestId('profile-row-name')
    await expect(row).toContainText('E2E User')

    await row.click()
    await expect(page).toHaveURL(/\/settings\/profile\/name/)
    const input = page.getByTestId('profile-name-input')
    const save = page.getByTestId('profile-name-save')
    await expect(input).toHaveValue('E2E User')
    // Valeur inchangée : seul cas où « Enregistrer » est désactivé.
    await expect(save).toBeDisabled()

    await input.fill('Max')
    await save.click()

    await expect(page).toHaveURL(PROFILE_URL)
    await expect(page.getByTestId('toast')).toContainText('Enregistré')
    await expect(page.getByTestId('profile-row-name')).toContainText('Max')
    // Le focus revient sur la ligne modifiée (A7).
    await expect(page.getByTestId('profile-row-name')).toBeFocused()

    // Gardé au rechargement.
    await page.reload()
    await expect(page.getByTestId('profile-row-name')).toContainText('Max')
  })

  test('nom vidé : message à l’envoi, focus dans le champ, rien n’est enregistré', async ({ page }) => {
    await page.goto('/settings/profile/name?__e2e')
    const input = page.getByTestId('profile-name-input')
    await input.fill('')
    await page.getByTestId('profile-name-save').click()

    await expect(page.getByText('Le nom ne peut pas être vide.')).toBeVisible()
    await expect(input).toBeFocused()
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await expect(page).toHaveURL(/\/settings\/profile\/name/)
  })

  test('bouton retour de 44 px, vers la page Profil', async ({ page }) => {
    await page.goto('/settings/profile/name?__e2e')
    const back = page.getByRole('link', { name: 'Retour au profil' })
    const box = await back.boundingBox()
    expect(box?.width).toBeGreaterThanOrEqual(44)
    expect(box?.height).toBeGreaterThanOrEqual(44)

    await back.click()
    await expect(page).toHaveURL(PROFILE_URL)
    await expect(page.getByTestId('profile-page')).toBeVisible()
  })
})

test.describe('Profil — bureau', () => {
  test.use({ viewport: { width: 1280, height: 900 } })
  test.skip(({ isMobile }) => isMobile, 'Vue bureau : projet Desktop Chrome seulement')
  test.beforeEach(async ({ page }) => resetHarness(page))

  test('modifier son nom sur place (écran 19)', async ({ page }) => {
    await page.goto('/settings/profile?__e2e')
    await page.getByTestId('profile-row-name').click()

    // Pas de changement de route : la ligne s'ouvre dans la page.
    await expect(page).toHaveURL(PROFILE_URL)
    const input = page.getByTestId('profile-name-input')
    await expect(input).toBeFocused()
    await input.fill('Max')
    await page.getByTestId('profile-name-save').click()

    await expect(page.getByTestId('toast')).toContainText('Enregistré')
    await expect(page.getByTestId('profile-name-form')).toHaveCount(0)
    await expect(page.getByTestId('profile-row-name')).toContainText('Max')
  })
})

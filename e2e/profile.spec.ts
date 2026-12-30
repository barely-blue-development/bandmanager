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

  // BAR-997 : sans toucher la ligne (lien direct) ou après un rechargement de l'écran, rien ne
  // disait à la page quelle ligne avait été modifiée ; le focus restait sur la page.
  test('lien direct ou écran rechargé : après l’enregistrement, le focus revient sur la ligne modifiée (A7)', async ({ page }) => {
    await page.goto('/settings/profile/name?__e2e')
    await page.getByTestId('profile-name-input').fill('Max')
    await page.getByTestId('profile-name-save').click()
    await expect(page).toHaveURL(PROFILE_URL)
    await expect(page.getByTestId('profile-row-name')).toContainText('Max')
    await expect(page.getByTestId('profile-row-name')).toBeFocused()

    // Ouvert depuis sa ligne, puis rechargé : la mémoire de la page est perdue, pas l'historique.
    await page.getByTestId('profile-row-phone').click()
    await expect(page).toHaveURL(/\/settings\/profile\/phone/)
    await page.reload()
    await page.getByTestId('profile-phone-input').fill('06 12 34 56 78')
    await page.getByTestId('profile-phone-save').click()
    await expect(page).toHaveURL(PROFILE_URL)
    await expect(page.getByTestId('profile-row-phone')).toContainText('06 12 34 56 78')
    await expect(page.getByTestId('profile-row-phone')).toBeFocused()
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

  // KO de la recette (BAR-905) : une lecture du profil en échec renvoyait vers « Accès refusé ».
  test('profil illisible : écran 05 sur place, puis la page après « Réessayer »', async ({ page }) => {
    // Clé du harnais E2E_PROFILE_LOAD_ERROR_KEY (src/lib/e2e.ts) : lecture du profil en échec.
    await page.evaluate(() => window.localStorage.setItem('bm_e2e_profile_load_error', 'true'))
    await page.goto('/settings/profile?__e2e')

    const error = page.getByTestId('profile-load-error')
    await expect(error).toBeVisible()
    await expect(error.getByRole('alert')).toContainText('Impossible de charger votre profil')
    // L'échec du harnais n'est pas un fetch rejeté : texte serveur, sans « Vérifiez votre
    // connexion » (Zoé, BAR-999).
    await expect(error.getByRole('alert')).toContainText('Le service ne répond pas pour l’instant.')
    await expect(page).toHaveURL(PROFILE_URL)
    await expect(page.getByRole('heading', { name: 'Accès refusé' })).toHaveCount(0)
    await expect(page.getByTestId('profile-page')).toHaveCount(0)
    for (const testId of ['profile-load-retry', 'profile-load-sign-out']) {
      const box = await page.getByTestId(testId).boundingBox()
      expect(box?.height, testId).toBeGreaterThanOrEqual(44)
    }

    // Toujours en échec : l'écran reste, et dit que l'essai a eu lieu (Zoé, BAR-948).
    await expect(page.getByTestId('profile-load-retry-status')).toBeEmpty()
    await page.getByTestId('profile-load-retry').click()
    await expect(page.getByTestId('profile-load-retry')).toBeEnabled()
    await expect(error).toBeVisible()
    await expect(page.getByTestId('profile-load-retry-status')).toHaveText('Toujours impossible. Réessayez dans un instant.')

    // Le réseau revient : « Réessayer » affiche la page demandée.
    await page.evaluate(() => window.localStorage.removeItem('bm_e2e_profile_load_error'))
    await page.getByTestId('profile-load-retry').click()
    await expect(page.getByTestId('profile-page')).toBeVisible()
    await expect(error).toHaveCount(0)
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

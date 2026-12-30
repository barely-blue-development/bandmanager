import { test, expect, type Locator, type Page } from '@playwright/test'

// BAR-1191 : un admin ajoute lui-même les membres de son groupe (Paramètres › Utilisateurs), et
// un membre ajouté après sa première connexion entre par « Réessayer » sur « Accès refusé ».
// Harnais E2E (?__e2e) : les fiches ajoutées sont gardées dans le localStorage du navigateur de
// test (`bm_e2e_members`) ; `bm_e2e_profile` à `{ "is_active": false }` simule un compte refusé.

async function resetHarness(page: Page) {
  await page.goto('/?__e2e')
  await page.evaluate(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })
}

// Hauteur de mise en page : `boundingBox()` mesure aussi le zoom de l'animation d'ouverture
// (95 %) de la boîte de dialogue et de la liste du rôle.
const layoutHeight = (locator: Locator) => locator.evaluate((el) => (el as HTMLElement).offsetHeight)
const minHeight = (page: Page, testId: string) => layoutHeight(page.getByTestId(testId))

test.describe('Utilisateurs — « Ajouter un membre » (375 px)', () => {
  test.use({ viewport: { width: 375, height: 812 } })
  test.beforeEach(async ({ page }) => resetHarness(page))

  test('l’admin ajoute un membre : adresse sans espaces et en minuscules, la fiche rejoint la liste', async ({ page }) => {
    await page.goto('/settings/users?__e2e')
    await expect(page.getByTestId('user-card-e2e@example.com')).toBeVisible()
    expect(await minHeight(page, 'users-add-member')).toBeGreaterThanOrEqual(44)

    await page.getByTestId('users-add-member').click()
    const dialog = page.getByRole('dialog', { name: 'Ajouter un membre' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('Nom')).toBeFocused()
    await expect(dialog.getByRole('combobox', { name: 'Rôle' })).toContainText('Membre')
    for (const testId of ['add-member-name', 'add-member-email', 'add-member-role', 'add-member-submit', 'add-member-close']) {
      expect(await minHeight(page, testId), testId).toBeGreaterThanOrEqual(44)
    }

    await dialog.getByLabel('Nom').fill('Max')
    await dialog.getByLabel('Adresse e-mail').fill('  Max@Exemple.FR ')
    await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click()

    await expect(dialog).toHaveCount(0)
    const card = page.getByTestId('user-card-max@exemple.fr')
    await expect(card).toContainText('Max')
    await expect(card).toContainText('max@exemple.fr')

    // La fiche est gardée : elle est encore là après un rechargement.
    await page.reload()
    await expect(page.getByTestId('user-card-max@exemple.fr')).toBeVisible()
  })

  test('adresse déjà inscrite, ici ou dans un autre groupe : le même message neutre', async ({ page }) => {
    await page.goto('/settings/users?__e2e')
    await page.getByTestId('users-add-member').click()
    const dialog = page.getByRole('dialog', { name: 'Ajouter un membre' })
    const neutral = 'Cette adresse ne peut pas être ajoutée. Vérifiez-la ou utilisez-en une autre.'

    // Adresse du harnais qui a une fiche dans un autre groupe (E2E_OTHER_BAND_EMAIL).
    await dialog.getByLabel('Nom').fill('Ailleurs')
    await dialog.getByLabel('Adresse e-mail').fill('ailleurs@example.com')
    await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click()
    await expect(dialog).toContainText(neutral)
    await expect(dialog.getByLabel('Adresse e-mail')).toBeFocused()

    // Adresse du compte connecté, dans ce groupe : même texte.
    await dialog.getByLabel('Adresse e-mail').fill('E2E@example.com')
    await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click()
    await expect(dialog).toContainText(neutral)
    await expect(dialog.getByLabel('Adresse e-mail')).toHaveValue('e2e@example.com')
  })

  test('rôle « Administrateur »', async ({ page }) => {
    await page.goto('/settings/users?__e2e')
    await page.getByTestId('users-add-member').click()
    const dialog = page.getByRole('dialog', { name: 'Ajouter un membre' })

    await dialog.getByLabel('Nom').fill('Nina')
    await dialog.getByLabel('Adresse e-mail').fill('nina@exemple.fr')
    await dialog.getByRole('combobox', { name: 'Rôle' }).click()
    const option = page.getByRole('option', { name: 'Administrateur' })
    expect(await layoutHeight(option)).toBeGreaterThanOrEqual(44)
    await option.click()
    await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click()

    await expect(dialog).toHaveCount(0)
    const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem('bm_e2e_members') ?? '[]'))
    expect(stored).toEqual([expect.objectContaining({ email: 'nina@exemple.fr', role: 'admin', is_active: true })])
  })
})

test.describe('Accès refusé — « Réessayer » (375 px)', () => {
  test.use({ viewport: { width: 375, height: 812 } })
  test.beforeEach(async ({ page }) => resetHarness(page))

  test('membre ajouté après sa connexion : « Réessayer » relit la fiche et ouvre l’app', async ({ page }) => {
    await page.evaluate(() => window.localStorage.setItem('bm_e2e_profile', JSON.stringify({ is_active: false })))
    await page.goto('/concerts?__e2e')
    await expect(page).toHaveURL(/\/access-denied$/)
    await expect(page.getByRole('heading', { name: 'Accès refusé' })).toBeVisible()
    await expect(page.getByTestId('access-denied-email')).toHaveText('e2e@example.com')
    for (const testId of ['access-denied-retry', 'signout-button']) {
      expect(await minHeight(page, testId), testId).toBeGreaterThanOrEqual(44)
    }

    // Pas encore ajouté : la page reste, et dit que l'essai a eu lieu.
    await expect(page.getByTestId('access-denied-retry-status')).toBeEmpty()
    await page.getByTestId('access-denied-retry').click()
    await expect(page.getByTestId('access-denied-retry-status')).toHaveText('Toujours pas d’accès avec cette adresse.')

    // L'admin l'ajoute (ou le réactive) : « Réessayer » suffit, sans se déconnecter.
    await page.evaluate(() => window.localStorage.setItem('bm_e2e_profile', JSON.stringify({ is_active: true })))
    await page.getByTestId('access-denied-retry').click()
    await expect(page.getByRole('heading', { name: 'Accès refusé' })).toHaveCount(0)
    await expect(page).not.toHaveURL(/access-denied/)
    await expect(page.getByRole('navigation', { name: 'Navigation mobile' })).toBeVisible()
  })
})

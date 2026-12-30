import { test, expect } from '@playwright/test'

test.describe('Carte (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('display markers and apply filters', async ({ page }) => {
    await page.goto('/venues?__e2e')
    await page.getByTestId('venue-add').click()
    await page.getByTestId('venue-name').fill('La Flèche')
    await page.getByTestId('venue-type').click()
    await page.getByRole('option', { name: 'Salle' }).click()
    // Le champ Adresse a été retiré du formulaire (9591900) : l'adresse vient de l'autocomplétion
    // Google Places. La ville suffit à géocoder le lieu (coordonnées factices en mode E2E).
    await page.getByTestId('venue-city').fill('Paris')
    await page.getByTestId('venue-submit').click()
    await expect(page.getByText('Lieu créé', { exact: true })).toBeVisible()

    await page.goto('/concerts?__e2e')
    await page.getByTestId('concert-add').click()
    await page.getByTestId('concert-date-start-trigger').click()
    await page.getByRole('button', { name: '15' }).first().click()
    await page.keyboard.press('Escape')
    await page.getByTestId('concert-venue').click()
    await page.getByRole('option', { name: 'La Flèche' }).click()
    await page.getByTestId('concert-submit').click()
    await expect(page.getByText('Concert créé', { exact: true })).toBeVisible()

    await page.goto('/map?__e2e')
    await expect(page.getByRole('heading', { name: 'Carte', exact: true })).toBeVisible()

    // BAR-1247 : la carte (Google) attend le geste du membre ; les filtres restent utilisables avant.
    await expect(page.getByTestId('map-consent')).toBeVisible()
    await expect(page.getByTestId('map-placeholder')).toHaveCount(0)
    await page.getByTestId('map-show').click()

    await expect(page.getByTestId('map-placeholder')).toBeVisible()
    // Le concert est créé le « 15 » du mois courant : selon le jour d'exécution, il est passé ou à venir.
    // La période par défaut (« Prochains 3 mois ») l'écarterait dès le 15 ; on affiche donc toute la période.
    await page.getByTestId('map-filter-period').click()
    await page.getByRole('option', { name: 'Tout' }).click()
    await expect(page.getByTestId('map-marker')).toHaveCount(1)

    await page.getByTestId('map-marker').first().click()
    await expect(page.getByTestId('map-info')).toBeVisible()

    await page.getByTestId('map-filter-status').click()
    await page.getByRole('option', { name: 'Accepté' }).click()
    await expect(page.getByTestId('map-marker')).toHaveCount(0)
  })

  test('« Toujours afficher la carte sur cet appareil » puis « Ne plus charger la carte automatiquement » (BAR-1247)', async ({
    page,
  }) => {
    await page.goto('/map?__e2e')
    await expect(page.getByTestId('map-consent')).toBeVisible()
    await expect(page.getByTestId('map-autoload-stop')).toHaveCount(0)

    await page.getByTestId('map-autoload-option').check()
    await page.getByTestId('map-show').click()
    await expect(page.getByTestId('map-placeholder')).toBeVisible()

    // Choix mémorisé sur l'appareil : la carte s'affiche dès l'ouverture suivante.
    await page.reload()
    await expect(page.getByTestId('map-placeholder')).toBeVisible()
    await expect(page.getByTestId('map-consent')).toHaveCount(0)

    await page.getByTestId('map-autoload-stop').click()
    await expect(page.getByTestId('map-autoload-stop')).toHaveCount(0)
    // La carte affichée reste ; l'ouverture suivante attend de nouveau le geste.
    await expect(page.getByTestId('map-placeholder')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('map-consent')).toBeVisible()
    await expect(page.getByTestId('map-placeholder')).toHaveCount(0)
  })
})

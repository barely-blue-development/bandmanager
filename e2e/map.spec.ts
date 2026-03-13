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
    await page.getByTestId('venue-address').fill('10 rue de la Paix')
    await page.getByTestId('venue-city').fill('Paris')
    await page.getByTestId('venue-submit').click()
    await expect(page.getByText('Lieu créé', { exact: true })).toBeVisible()

    const date = new Date()
    date.setDate(date.getDate() + 10)
    const yyyy = date.getFullYear()
    const mm = String(date.getMonth() + 1).padStart(2, '0')
    const dd = String(date.getDate()).padStart(2, '0')
    const dateStart = `${yyyy}-${mm}-${dd}T20:00`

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

    await expect(page.getByTestId('map-placeholder')).toBeVisible()
    await expect(page.getByTestId('map-marker')).toHaveCount(1)

    await page.getByTestId('map-marker').first().click()
    await expect(page.getByTestId('map-info')).toBeVisible()

    await page.getByTestId('map-filter-status').click()
    await page.getByRole('option', { name: 'Accepté' }).click()
    await expect(page.getByTestId('map-marker')).toHaveCount(0)
  })
})

import { test, expect } from '@playwright/test'

test.describe('Calendrier (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('navigate calendar and open concert details', async ({ page }) => {
    const date = new Date()
    date.setDate(15)
    const yyyy = date.getFullYear()
    const mm = String(date.getMonth() + 1).padStart(2, '0')
    const dd = '15'
    const dateStart = `${yyyy}-${mm}-${dd}T20:00`

    await page.goto('/venues?__e2e')
    await page.getByTestId('venue-add').click()
    await page.getByTestId('venue-name').fill('Le Rex')
    await page.getByTestId('venue-type').click()
    await page.getByRole('option', { name: 'Salle' }).click()
    await page.getByTestId('venue-city').fill('Paris')
    await page.getByTestId('venue-submit').click()
    await expect(page.getByText('Lieu créé', { exact: true })).toBeVisible()

    await page.goto('/concerts?__e2e')
    await page.getByTestId('concert-add').click()
    await page.getByTestId('concert-date-start-trigger').click()
    await page.getByRole('button', { name: '15' }).first().click()
    await page.keyboard.press('Escape')
    await page.getByTestId('concert-venue').click()
    await page.getByRole('option', { name: 'Le Rex' }).click()
    await page.getByTestId('concert-submit').click()
    await expect(page.getByText('Concert créé', { exact: true })).toBeVisible()

    await page.goto('/calendar?__e2e')
    await expect(page.getByRole('heading', { name: 'Calendrier', exact: true })).toBeVisible()

    const eventButton = page.getByTestId('calendar-event').first()
    await expect(eventButton).toBeVisible()
    await eventButton.click()

    await expect(page.getByTestId('calendar-event-link')).toBeVisible()
  })
})

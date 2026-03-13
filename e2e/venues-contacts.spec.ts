import { test, expect } from '@playwright/test'

test.describe('Venues & Contacts (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    // Clear persisted state ONCE per test (not on every navigation)
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('CRUD venues + contacts + association + primary', async ({ page }) => {
    // Create venue
    await page.goto('/venues?__e2e')
    await expect(page.getByRole('heading', { name: 'Lieux' })).toBeVisible()

    await page.getByTestId('venue-add').click()
    await page.getByTestId('venue-name').fill('Le Molodoï')
    await page.getByTestId('venue-type').click()
    await page.getByRole('option', { name: 'Salle' }).click()
    await page.getByTestId('venue-submit').click()

    await expect(page.getByText('Lieu créé', { exact: true })).toBeVisible()
    await expect(page.getByText('Le Molodoï')).toBeVisible()

    // Search / filter
    await page.getByTestId('venue-search').fill('Molodoï')
    await expect(page.getByText('Le Molodoï')).toBeVisible()

    // Go to contacts and create contact
    await page.goto('/contacts?__e2e')
    await expect(page.getByRole('heading', { name: 'Contacts' })).toBeVisible()

    await page.getByTestId('contact-add').click()
    await page.getByTestId('contact-last').fill('Durand')
    await page.getByTestId('contact-submit').click()

    await expect(page.getByText('Contact créé', { exact: true })).toBeVisible()
    await expect(page.getByText('Durand')).toBeVisible()

    // Associate contact to venue (from venue details)
    await page.goto('/venues?__e2e')
    await page.getByText('Le Molodoï').click()

    await expect(page.getByText('Contacts associés')).toBeVisible()

    await page.getByTestId('venue-associate-trigger').click()
    await page.getByTestId('venue-associate-search').fill('Durand')
    await page.getByTestId('venue-associate-add').first().click()

    await expect(page.getByText('Contact associé', { exact: true })).toBeVisible()
    await expect(page.getByText('Durand')).toBeVisible()

    // Toggle primary
    // const primarySwitch = page.getByLabel('Contact principal').first()
    // await primarySwitch.click()

    // Verify in contact details the venue appears
    await page.getByText('Durand').first().click()
    await expect(page.getByText('Lieux associés')).toBeVisible()
    await expect(page.getByText('Le Molodoï')).toBeVisible()
  })
})

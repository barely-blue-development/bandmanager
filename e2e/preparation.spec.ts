import { test, expect } from '@playwright/test'

test.describe('Concert preparation (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('associate equipment and validate checklist', async ({ page }) => {
    // Create venue
    await page.goto('/venues?__e2e')
    await page.getByTestId('venue-add').click()
    await page.getByTestId('venue-name').fill('Le Préparatoire')
    await page.getByTestId('venue-type').click()
    await page.getByRole('option', { name: 'Salle' }).click()
    await page.getByTestId('venue-submit').click()
    await expect(page.getByText('Lieu créé', { exact: true })).toBeVisible()

    // Create equipment
    await page.goto('/equipment?__e2e')
    await page.getByTestId('equipment-add').click()
    await page.getByTestId('equipment-name').fill('Pedalboard')
    await page.getByTestId('equipment-category').click()
    await page.getByRole('option', { name: 'Accessoire' }).click()
    await page.getByTestId('equipment-submit').click()
    await expect(page.getByText('Matériel ajouté', { exact: true })).toBeVisible()

    // Create concert
    await page.goto('/concerts?__e2e')
    await page.getByTestId('concert-add').click()
    await page.getByTestId('concert-date-start-trigger').click()
    await page.getByRole('button', { name: '15' }).first().click()
    await page.keyboard.press('Escape')
    await page.getByTestId('concert-venue').click()
    await page.getByRole('option', { name: 'Le Préparatoire' }).click()
    await page.getByTestId('concert-submit').click()
    await expect(page.getByText('Concert créé', { exact: true })).toBeVisible()

    // Open preparation checklist
    await page.getByRole('link', { name: 'Le Préparatoire' }).click()
    await page.getByTestId('concert-preparation-link').click()
    await expect(page.getByTestId('concert-preparation')).toBeVisible()

    // Associate equipment
    await page.getByTestId('preparation-equipment-select').click()
    await page.getByRole('option', { name: 'Pedalboard' }).click()
    await page.getByTestId('preparation-add').click()
    await expect(page.getByText('Matériel ajouté au concert', { exact: true })).toBeVisible()

    // Validate equipment as ready
    await page.getByTestId('preparation-status-ready').click()
    await expect(page.getByTestId('preparation-status-badge')).toContainText('Préparation complète')
  })
})

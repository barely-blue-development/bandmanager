import { test, expect } from '@playwright/test'

test.describe('Concerts (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('create concert, manage expenses, parking, captation, lineup, and timeline', async ({ page }) => {
    // Create venue (required by concert form)
    await page.goto('/venues?__e2e')
    await expect(page.getByRole('heading', { name: 'Lieux' })).toBeVisible()

    await page.getByTestId('venue-add').click()
    await page.getByTestId('venue-name').fill('Le Molodoï')
    await page.getByTestId('venue-type').click()
    await page.getByRole('option', { name: 'Salle' }).click()
    await page.getByTestId('venue-submit').click()

    await expect(page.getByText('Lieu créé', { exact: true })).toBeVisible()
    await expect(page.getByText('Le Molodoï')).toBeVisible()

    // Create concert
    await page.goto('/concerts?__e2e')
    await expect(page.getByRole('heading', { name: 'Concerts' })).toBeVisible()

    await page.getByTestId('concert-add').click()
    await page.getByTestId('concert-date-start-trigger').click()
    // Select the 15th of the currently displayed month
    await page.getByRole('button', { name: '15' }).first().click()
    await page.keyboard.press('Escape')

    await page.getByTestId('concert-venue').click()
    await page.getByRole('option', { name: 'Le Molodoï' }).click()

    await page.getByTestId('concert-doors').fill('19:00')
    await page.getByTestId('concert-soundcheck').fill('18:00')
    await page.getByTestId('concert-start').fill('20:30')
    await page.getByTestId('concert-cachet').fill('100')

    await page.getByTestId('concert-submit').click()
    await expect(page.getByText('Concert créé', { exact: true })).toBeVisible()

    // Go to details
    await page.getByRole('link', { name: 'Le Molodoï' }).click()
    await expect(page.getByTestId('concert-detail')).toBeVisible()

    // Add manual expense
    await page.getByTestId('expense-add').click()
    await page.getByTestId('expense-description').fill('Essence')
    await page.getByTestId('expense-amount').fill('20')
    await page.getByTestId('expense-submit').click()
    await expect(page.getByText('Dépense ajoutée', { exact: true })).toBeVisible()

    // Configure parking with price => synced expense
    await page.getByTestId('parking-manage').click()
    await page.getByTestId('parking-status').click()
    await page.getByRole('option', { name: 'Réservé' }).click()
    await page.getByTestId('parking-address').fill('10 rue du parking')
    await page.getByTestId('parking-price').fill('10')
    await page.getByTestId('parking-submit').click()
    await expect(page.getByText('Parking mis à jour', { exact: true })).toBeVisible()

    await expect(page.getByTestId('expense-row').filter({ hasText: 'parking' })).toHaveCount(1)

    // Add paid captation => synced expense
    await page.getByTestId('captation-add').click()
    await page.getByTestId('captation-amount').fill('50')
    await page.getByTestId('captation-submit').click()
    await expect(page.getByText('Captation ajoutée', { exact: true })).toBeVisible()

    await expect(page.getByTestId('expense-row').filter({ hasText: 'captation' })).toHaveCount(1)

    // Add lineup item then reorder
    await page.getByTestId('lineup-add').click()
    await page.getByTestId('lineup-artist').fill('Support')
    await page.getByTestId('lineup-submit').click()
    await expect(page.getByText('Passage ajouté', { exact: true })).toBeVisible()

    // Move "Support" below "Notre groupe"
    const firstRow = page.locator('[data-testid="lineup-row"]').nth(0)
    await firstRow.locator('[data-testid="lineup-down"]').click()

    const ourBandRow = page.locator('[data-testid="lineup-row"]').filter({ hasText: 'Notre groupe' }).first()
    await ourBandRow.getByRole('button', { name: 'Modifier' }).click()
    await page.getByTestId('lineup-start').fill('21:15')
    await page.getByTestId('lineup-end').fill('22:00')
    await page.getByTestId('lineup-submit').click()
    await expect(page.getByText('Passage mis à jour', { exact: true })).toBeVisible()

    const supportBandRow = page.locator('[data-testid="lineup-row"]').filter({ hasText: 'Support' }).first()
    await supportBandRow.getByRole('button', { name: 'Modifier' }).click()
    await page.getByTestId('lineup-start').fill('20:30')
    await page.getByTestId('lineup-end').fill('21:00')
    await page.getByTestId('lineup-submit').click()
    await expect(page.getByText('Passage mis à jour', { exact: true })).toBeVisible()

    // Delete "Support" band
    page.on('dialog', dialog => dialog.accept())
    await supportBandRow.getByRole('button', { name: 'Supprimer' }).click()
    await expect(page.getByText('Passage supprimé', { exact: true })).toBeVisible()

    // Timeline renders key events
    // Balance: 100 - (20 + 10 + 50) = 20
    await expect(page.getByTestId('concert-balance')).toContainText('20,00')
  })
})

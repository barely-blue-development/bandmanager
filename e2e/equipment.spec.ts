import { test, expect } from '@playwright/test'

test.describe('Equipment (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('create personal/shared equipment, edit, delete, and view distribution', async ({ page }) => {
    await page.goto('/equipment?__e2e')
    await expect(page.getByRole('heading', { name: 'Matériel', exact: true })).toBeVisible()

    // Create personal equipment
    await page.getByTestId('equipment-add').click()
    await page.getByTestId('equipment-name').fill('Guitare')
    await page.getByTestId('equipment-category').click()
    await page.getByRole('option', { name: 'Instrument' }).click()
    await page.getByTestId('equipment-submit').click()

    await expect(page.getByText('Matériel ajouté', { exact: true })).toBeVisible()
    await expect(page.getByText('Guitare', { exact: true })).toBeVisible()

    // Group view should not show personal item
    await page.getByTestId('equipment-view-group').click()
    await expect(page.getByText('Guitare', { exact: true })).toHaveCount(0)

    // Create shared equipment (E2E user is admin)
    await page.getByTestId('equipment-add').click()
    await page.getByTestId('equipment-name').fill('DI Radial')
    await page.getByTestId('equipment-category').click()
    await page.getByRole('option', { name: 'Technique' }).click()
    await page.getByTestId('equipment-owner-type').click()
    await page.getByRole('option', { name: 'Partagé (groupe)' }).click()
    await page.getByTestId('equipment-submit').click()

    await expect(page.getByText('Matériel ajouté', { exact: true })).toBeVisible()

    // Group view shows shared item
    await expect(page.getByText('DI Radial', { exact: true })).toBeVisible()

    // Mine view shows personal item only
    await page.getByTestId('equipment-view-mine').click()
    await expect(page.getByText('Guitare', { exact: true })).toBeVisible()
    await expect(page.getByText('DI Radial', { exact: true })).toHaveCount(0)

    // Home view shows both (stored at current user)
    await page.getByTestId('equipment-view-home').click()
    await expect(page.getByText('Guitare', { exact: true })).toBeVisible()
    await expect(page.getByText('DI Radial', { exact: true })).toBeVisible()

    // Edit shared item
    await page.getByTestId('equipment-view-group').click()
    await page.getByRole('link', { name: 'DI Radial', exact: true }).click()
    await expect(page).toHaveURL(/\/equipment\/[a-zA-Z0-9-]+/)
    await expect(page.getByRole('heading', { name: 'DI Radial', exact: true })).toBeVisible()
    await page.getByTestId('equipment-detail-edit').click()
    await page.getByTestId('equipment-name').fill('DI Radial JDI')
    await page.getByTestId('equipment-submit').click()

    await expect(page.getByText('Matériel mis à jour', { exact: true })).toBeVisible()
    await expect(page.getByText('DI Radial JDI', { exact: true })).toBeVisible()

    // Delete personal item
    // Après modification, l'app reste sur la fiche (plus de retour automatique à la liste) :
    // on revient à l'inventaire par le bouton « Retour » avant de changer de vue.
    await page.getByTestId('equipment-detail-back').click()
    await page.getByTestId('equipment-view-mine').click()
    await page.getByRole('link', { name: 'Guitare', exact: true }).click()
    await expect(page).toHaveURL(/\/equipment\/[a-zA-Z0-9-]+/)
    await expect(page.getByRole('heading', { name: 'Guitare', exact: true })).toBeVisible()

    page.once('dialog', (dialog) => dialog.accept())
    await page.getByTestId('equipment-detail-delete').click()

    await expect(page.getByText('Matériel supprimé', { exact: true })).toBeVisible()
    await expect(page.getByText('Guitare', { exact: true })).toHaveCount(0)

    // Distribution view groups by "stocké chez"
    await page.getByTestId('equipment-distribution-link').click()
    await expect(page.getByRole('heading', { name: 'Qui a quoi chez soi' })).toBeVisible()

    const groups = page.getByTestId('equipment-distribution-group')
    await expect(groups).toHaveCount(1)
    await expect(groups.first()).toContainText('E2E User')
    await expect(groups.first()).toContainText('DI Radial JDI')
  })
})

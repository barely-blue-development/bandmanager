import { test, expect } from '@playwright/test'

// BAR-141 : création d'une décision en plein écran, brouillon gardé sur le téléphone.
test.describe('Décisions — création avec brouillon (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
    })
  })

  test('le brouillon survit au rechargement et à la fermeture, puis se supprime', async ({ page }) => {
    await page.goto('/decisions?__e2e')
    await expect(page.getByRole('heading', { name: 'Décisions', exact: true })).toBeVisible()
    await page.getByTestId('decision-new').click()

    await expect(page).toHaveURL(/\/decisions\/new$/)
    await expect(page.getByRole('heading', { name: 'Nouvelle décision', level: 1 })).toBeVisible()
    await expect(page.getByTestId('decision-publish')).toBeDisabled()
    await expect(page.getByTestId('decision-publish-help')).toHaveText('Choisis un sujet pour publier')

    await page.getByTestId('decision-template-binary').click()
    await page.getByTestId('decision-new-title').fill('Affiche de la tournée')
    await expect(page.getByTestId('decision-publish')).toBeEnabled()
    await expect(page.getByTestId('decision-draft-status')).toContainText('Brouillon')

    // Rechargement : tout est là.
    await page.reload()
    await expect(page.getByTestId('decision-draft-resumed')).toBeVisible()
    await expect(page.getByTestId('decision-new-title')).toHaveValue('Affiche de la tournée')
    await expect(page.getByTestId('decision-template-binary')).toHaveAttribute('aria-pressed', 'true')

    // Fermeture sans confirmation : la liste propose de reprendre le brouillon.
    await page.getByTestId('decision-new-close').click()
    await expect(page).toHaveURL(/\/decisions$/)
    await expect(page.getByTestId('decision-new')).toHaveText('Reprendre le brouillon')
    const card = page.getByTestId('decision-draft-card')
    await expect(card).toContainText('Affiche de la tournée')

    // Suppression du brouillon.
    await page.getByTestId('decision-draft-delete').click()
    await page.getByRole('button', { name: 'Supprimer', exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect(page.getByTestId('decision-new')).toHaveText('Nouvelle décision')
  })
})

import { test, expect } from '@playwright/test'

// BAR-53 — Journal d'activité (page admin). En mode E2E, l'utilisateur est admin
// et le journal est vide (pas d'appel Supabase) : on couvre l'accès, l'état vide,
// les filtres et le rendu mobile. Les droits RLS multi-profils se vérifient sur la
// base de recette (voir le rapport BAR-53), pas ici.
test.describe("Journal d'activité (E2E mode)", () => {
  test('la page admin est accessible depuis les paramètres', async ({ page }) => {
    await page.goto('/settings?__e2e')
    await page.getByRole('link', { name: 'Journal d’activité' }).click()
    await expect(page).toHaveURL(/\/settings\/activity/)
    await expect(page.getByRole('heading', { name: 'Journal d’activité' })).toBeVisible()
  })

  test('état vide, période par défaut et filtres', async ({ page }) => {
    await page.goto('/settings/activity?__e2e')
    await expect(page.getByText('Connexions et modifications des membres, heure de Paris.')).toBeVisible()
    await expect(page.getByText(/Aucune activité enregistrée|Aucun événement ne correspond/)).toBeVisible()

    const periods = page.getByRole('group', { name: 'Période' })
    await periods.getByRole('button', { name: 'Personnalisée' }).click()
    await expect(page.getByLabel('Du')).toBeVisible()
    await expect(page.getByLabel('Au (inclus)')).toBeVisible()

    await page.getByRole('button', { name: /^Filtres/ }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Type d’événement')).toBeVisible()
    await dialog.getByText('Suppression', { exact: true }).click()
    await dialog.getByRole('button', { name: /Afficher/ }).click()
    await expect(page.getByRole('list', { name: 'Filtres actifs' })).toContainText('Suppression')
    await expect(page.getByText('Aucun événement ne correspond à ces filtres.')).toBeVisible()
    await page.getByRole('button', { name: 'Réinitialiser les filtres' }).click()
    await expect(page.getByRole('list', { name: 'Filtres actifs' })).toHaveCount(0)
  })

  test('pas de défilement horizontal à 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto('/settings/activity?__e2e')
    await expect(page.getByRole('heading', { name: 'Journal d’activité' })).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
  })
})

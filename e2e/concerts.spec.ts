import { test, expect, type Page } from '@playwright/test'

// BAR-455 : sur mobile (375 px), le toast est fixé juste au-dessus de la barre du bas et
// recouvre les derniers boutons de la fiche (ex. « Supprimer » de la dernière ligne du
// plateau). Pour cliquer, Playwright survole la cible, donc le toast : Radix met alors en
// pause son minuteur de fermeture, le toast ne disparaît jamais et le clic échoue en délai
// dépassé (« … intercepts pointer events »). On ferme donc chaque toast, comme le ferait un
// utilisateur, avant l'action suivante.
async function expectToastAndClose(page: Page, message: string) {
  const toast = page.getByTestId('toast').filter({ hasText: message })
  await expect(toast.getByText(message, { exact: true })).toBeVisible()
  await toast.locator('[toast-close]').click()
  await expect(toast).toBeHidden()
}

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

    await expectToastAndClose(page, 'Lieu créé')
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

    await page.getByTestId('concert-submit').click()
    await expectToastAndClose(page, 'Concert créé')

    // Go to details
    await page.getByRole('link', { name: 'Le Molodoï' }).click()
    await expect(page.getByTestId('concert-detail')).toBeVisible()

    // La fiche concert est désormais organisée en sections repliées par défaut
    // (Informations : parking/captation ; Finances : transactions/balance ; Horaires : passages).
    await page.getByTestId('concert-section-info').click()
    await page.getByTestId('concert-section-finances').click()
    await page.getByTestId('concert-section-horaires').click()

    // Le champ « Cachet » a disparu du formulaire de concert (9591900) : les recettes sont
    // désormais des transactions dont le groupe est bénéficiaire, saisies depuis la fiche.
    await page.getByTestId('income-add').click()
    await page.getByTestId('income-description').fill('Cachet')
    await page.getByTestId('income-amount').fill('100')
    // Chaque transaction a un payeur et un bénéficiaire : la salle paie le cachet au groupe.
    await page.getByTestId('transaction-payer-toggle').click()
    await page.getByTestId('transaction-payer-option').filter({ hasText: 'Le Molodoï' }).click()
    await page.getByTestId('income-submit').click()
    await expectToastAndClose(page, 'Transaction ajoutée')

    // Add manual expense
    await page.getByTestId('expense-add').click()
    await page.getByTestId('expense-description').fill('Essence')
    await page.getByTestId('expense-amount').fill('20')
    // Le groupe paie (par défaut) ; le bénéficiaire est un tiers saisi via « Autre ».
    await page.getByTestId('transaction-beneficiary-toggle').click()
    await page.getByTestId('transaction-beneficiary-name').fill('Station-service')
    await page.getByTestId('expense-submit').click()
    // Dépenses et recettes partagent désormais le même toast « Transaction ajoutée ».
    await expectToastAndClose(page, 'Transaction ajoutée')

    // Configure parking with price => synced expense
    await page.getByTestId('parking-manage').click()
    await page.getByTestId('parking-status').click()
    await page.getByRole('option', { name: 'Réservé' }).click()
    await page.getByTestId('parking-address').fill('10 rue du parking')
    await page.getByTestId('parking-price').fill('10')
    await page.getByTestId('parking-submit').click()
    await expectToastAndClose(page, 'Parking mis à jour')

    await expect(page.getByTestId('expense-row').filter({ hasText: 'parking' })).toHaveCount(1)

    // Add paid captation => synced expense
    await page.getByTestId('captation-add').click()
    await page.getByTestId('captation-amount').fill('50')
    await page.getByTestId('captation-submit').click()
    await expectToastAndClose(page, 'Captation ajoutée')

    await expect(page.getByTestId('expense-row').filter({ hasText: 'captation' })).toHaveCount(1)

    // Add lineup item then reorder
    await page.getByTestId('lineup-add').click()
    await page.getByTestId('lineup-artist').fill('Support')
    await page.getByTestId('lineup-submit').click()
    await expectToastAndClose(page, 'Passage ajouté')

    // Move "Support" below our band: "Barely Blue", the band of the harness account (BAR-1173)
    const firstRow = page.locator('[data-testid="lineup-row"]').nth(0)
    await firstRow.locator('[data-testid="lineup-down"]').click()

    const ourBandRow = page.locator('[data-testid="lineup-row"]').filter({ hasText: 'Barely Blue' }).first()
    await ourBandRow.getByRole('button', { name: 'Modifier' }).click()
    await page.getByTestId('lineup-start').fill('21:15')
    await page.getByTestId('lineup-end').fill('22:00')
    await page.getByTestId('lineup-submit').click()
    await expectToastAndClose(page, 'Passage mis à jour')

    const supportBandRow = page.locator('[data-testid="lineup-row"]').filter({ hasText: 'Support' }).first()
    await supportBandRow.getByRole('button', { name: 'Modifier' }).click()
    await page.getByTestId('lineup-start').fill('20:30')
    await page.getByTestId('lineup-end').fill('21:00')
    await page.getByTestId('lineup-submit').click()
    await expectToastAndClose(page, 'Passage mis à jour')

    // Delete "Support" band
    page.on('dialog', dialog => dialog.accept())
    await supportBandRow.getByRole('button', { name: 'Supprimer' }).click()
    await expectToastAndClose(page, 'Passage supprimé')

    // Timeline renders key events
    // Balance: 100 - (20 + 10 + 50) = 20
    await expect(page.getByTestId('concert-balance')).toContainText('20,00')
  })
})

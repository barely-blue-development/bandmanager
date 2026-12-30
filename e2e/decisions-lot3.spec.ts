import { test, expect, type Page } from '@playwright/test'

// BAR-200 : décisions lot 3 — Disponibilités, Choisir une option, Noter.
// Données : harnais `?__e2e` (src/lib/e2e-decisions.ts), sans Supabase.
// Les verdicts des décisions closes sont figés dans l'amorce (jamais recalculés à l'écran).

async function reset(page: Page) {
  await page.goto('/?__e2e')
  await page.evaluate(() => window.localStorage.clear())
}

async function openDecision(page: Page, id: string, title: string) {
  await page.goto(`/decisions/${id}?__e2e`)
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

/** Cible tactile d'au moins 44 px (mobile-first). */
async function expectTouchTarget(page: Page, testId: string) {
  const box = await page.getByTestId(testId).boundingBox()
  expect(box, testId).not.toBeNull()
  expect(box!.height).toBeGreaterThanOrEqual(44)
}

test.describe('Décisions lot 3 (E2E mode)', () => {
  // Téléphone hors de France : l'écran doit quand même afficher les dates à l'heure de Paris (BAR-35).
  test.use({ timezoneId: 'America/Los_Angeles' })

  test.beforeEach(async ({ page }) => {
    await reset(page)
  })

  test('Disponibilités : dates à l’heure de Paris, chaque tap enregistré, bulletin partiel accepté', async ({ page }) => {
    await openDecision(page, 'e2e-dispo', 'Date de la répétition générale')
    const ballot = page.getByTestId('ballot-availability')
    await expect(ballot).toBeVisible()

    // Date sans heure (00:00 Paris = 23:00 UTC la veille) et 00:30 la nuit du passage à l'heure d'été.
    await expect(ballot).toContainText('ven. 15 janv.')
    await expect(ballot).not.toContainText('jeu. 14 janv.')
    await expect(ballot).toContainText('dim. 28 mars · 00:30')
    await expect(ballot).toContainText('ven. 2 avr. · 20:30')

    // Pas de bouton Valider (BAR-203) : chaque réponse part aussitôt.
    await expect(page.getByTestId('ballot-submit')).toHaveCount(0)
    await expectTouchTarget(page, 'ballot-date-0-yes')
    await page.getByTestId('ballot-date-0-yes').click()
    await expect(page.getByTestId('ballot-date-0-yes')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote : 1 Oui')
    await page.getByTestId('ballot-date-1-maybe').click()
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote : 1 Oui, 1 Si besoin')
    await expect(page.getByTestId('ballot-progress')).toBeVisible()

    // Le bulletin partiel est conservé au rechargement ; la date sans réponse reste vide.
    await page.reload()
    await expect(page.getByTestId('ballot-date-0-yes')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('ballot-date-1-maybe')).toHaveAttribute('aria-checked', 'true')
    for (const value of ['yes', 'maybe', 'no']) {
      await expect(page.getByTestId(`ballot-date-2-${value}`)).toHaveAttribute('aria-checked', 'false')
    }
  })

  test('Choisir une option (choix unique) : une seule option cochée à la fois', async ({ page }) => {
    await openDecision(page, 'e2e-choix', 'Morceau d’ouverture')
    await expect(page.getByTestId('ballot-choice')).toHaveAttribute('role', 'radiogroup')
    await expectTouchTarget(page, 'ballot-option-0')

    await page.getByTestId('ballot-option-0').click()
    await page.getByTestId('ballot-option-2').click()
    await expect(page.getByTestId('ballot-option-0')).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByTestId('ballot-option-2')).toHaveAttribute('aria-checked', 'true')

    await page.getByTestId('ballot-submit').click()
    await expect(page.getByTestId('my-vote-status')).toContainText('Néons')
  })

  test('Choisir une option : après « Retirer mon vote », la notification ne masque pas « Valider mon vote » (BAR-406)', async ({ page }) => {
    // Téléphone : la barre « Valider mon vote » et les notifications sont toutes deux en bas.
    await page.setViewportSize({ width: 375, height: 812 })
    await openDecision(page, 'e2e-choix', 'Morceau d’ouverture')
    await page.getByTestId('ballot-option-0').click()
    await page.getByTestId('ballot-submit').click()
    await expect(page.getByTestId('ballot-edit')).toBeVisible()

    // Le retrait rouvre la saisie : la barre revient en même temps que la notification.
    await page.getByRole('button', { name: 'Retirer mon vote' }).click()
    const toast = page.getByTestId('toast').filter({ hasText: 'Vote retiré' })
    await expect(toast).toBeVisible()
    const bar = (await page.getByTestId('ballot-action-bar').boundingBox())!
    // La notification arrive en glissant depuis le bas : on attend sa position finale.
    await expect
      .poll(async () => {
        const box = (await toast.boundingBox())!
        return box.y + box.height
      }, { message: 'bas de la notification (px) / haut de la barre « Valider mon vote »' })
      .toBeLessThanOrEqual(bar.y)
  })

  test('Choisir une option (plusieurs réponses) : cases à cocher', async ({ page }) => {
    await openDecision(page, 'e2e-choix-multi', 'Merch à commander')
    await expect(page.getByTestId('ballot-choice')).toHaveAttribute('role', 'group')
    await page.getByTestId('ballot-option-0').click()
    await page.getByTestId('ballot-option-2').click()
    await expect(page.getByTestId('ballot-option-0')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('ballot-option-2')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('ballot-submit').click()
    await expect(page.getByTestId('ballot-edit')).toBeVisible()
  })

  test('Noter : une note suffit, effacer la dernière retire le vote', async ({ page }) => {
    await openDecision(page, 'e2e-note', 'Visuels de l’affiche')
    await expect(page.getByTestId('ballot-rating')).toBeVisible()
    await expect(page.getByTestId('ballot-submit')).toHaveCount(0)
    await expectTouchTarget(page, 'ballot-star-0-4')

    await page.getByTestId('ballot-star-0-4').click()
    await expect(page.getByTestId('ballot-star-0-4')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('ballot-rating-label-0')).toContainText('4')
    await expect(page.getByTestId('ballot-rating-label-1')).toContainText('Pas noté')
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote : 1 note donnée')

    await page.reload()
    await expect(page.getByTestId('ballot-star-0-4')).toHaveAttribute('aria-checked', 'true')

    await page.getByRole('button', { name: 'Effacer la note de Visuel A' }).click()
    await expect(page.getByTestId('ballot-star-0-4')).toHaveAttribute('aria-checked', 'false')
    await expect(page.getByTestId('my-vote-status')).toContainText("Tu n'as pas encore voté.")
  })

  test('Liste : après mon bulletin, « Tu as voté » dans « En cours », jamais « À revoter » (BAR-954)', async ({ page }) => {
    // Un bulletin n'a pas de valeur Pour / Contre (`vote` nul) : la liste doit quand même le voir.
    await openDecision(page, 'e2e-choix', 'Morceau d’ouverture')
    await page.getByTestId('ballot-option-1').click()
    await page.getByTestId('ballot-submit').click()
    await expect(page.getByTestId('my-vote-status')).toContainText('Rivière')
    await openDecision(page, 'e2e-dispo', 'Date de la répétition générale')
    await page.getByTestId('ballot-date-0-yes').click()
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote : 1 Oui')

    await page.goto('/decisions?__e2e')
    const inProgress = page.getByRole('region', { name: /En cours/ })
    for (const title of [/Morceau d’ouverture/, /Date de la répétition générale/]) {
      const card = inProgress.getByRole('link', { name: title })
      await expect(card).toContainText('Tu as voté')
      await expect(card.getByTestId('decision-card-revote')).toHaveCount(0)
      await expect(card).not.toContainText('À voter')
    }
    // Sans bulletin, la décision reste à voter.
    await expect(page.getByRole('region', { name: /À toi de voter/ }).getByRole('link', { name: /Visuels de l’affiche/ })).toContainText(
      'À voter'
    )
  })

  test('Verdicts figés : date retenue, égalité, option retenue', async ({ page }) => {
    await openDecision(page, 'e2e-dispo-close', 'Date du concert de Noël')
    await expect(page.getByTestId('option-ballot')).toHaveCount(0)
    await expect(page.getByTestId('verdict-headline')).toContainText('ven. 18 déc.')

    await openDecision(page, 'e2e-choix-close', 'Couleur du logo')
    await expect(page.getByTestId('verdict-headline')).toContainText('Égalité')
    await expect(page.getByTestId('verdict-headline')).toContainText('Rouge')
    await expect(page.getByTestId('verdict-headline')).toContainText('Bleu')

    await openDecision(page, 'e2e-note-close', 'Pochette du single')
    await expect(page.getByTestId('verdict-headline')).toContainText('Pochette 1')
    await expect(page.getByTestId('decision-verdict')).toBeVisible()
  })

  test('Création : système Choisir avec options, puis vote sur la fiche', async ({ page }) => {
    await page.goto('/decisions/new?__e2e')
    await page.getByTestId('decision-new-title').fill('Bar après le concert')
    // Le sujet reste obligatoire ; le système de vote se choisit ensuite.
    await page.getByTestId('decision-template-binary').click()
    await page.getByTestId('decision-system-choice').click()
    await page.getByTestId('decision-option-0').fill('Le Zinc')
    await page.getByTestId('decision-option-1').fill('Chez Paulette')
    await expect(page.getByTestId('decision-publish')).toBeEnabled()
    await page.getByTestId('decision-publish').click()

    await expect(page).toHaveURL(/\/decisions\/(?!new)[^/]+$/)
    await expect(page.getByRole('heading', { name: 'Bar après le concert' })).toBeVisible()
    await expect(page.getByTestId('ballot-option-1')).toContainText('Chez Paulette')
    await page.getByTestId('ballot-option-1').click()
    await page.getByTestId('ballot-submit').click()
    await expect(page.getByTestId('my-vote-status')).toContainText('Chez Paulette')
  })
})

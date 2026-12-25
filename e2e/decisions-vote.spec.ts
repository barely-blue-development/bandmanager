import { test, expect, type Page } from '@playwright/test'

// BAR-1003 : vote Pour / Contre nominatif, « Retirer mon vote » → « Annuler » → « Vote rétabli ».
// BAR-1014 : « Annuler » ne vaut que sur la fiche, la notification se ferme quand on la quitte.
// Données : harnais `?__e2e` (src/lib/e2e-decisions.ts), décision `e2e-pour`, sans échéance.
// Le test Vitest de toast.test.tsx (BAR-975) couvre le même correctif sans navigateur. Ici, le
// focus rendu par Radix et les minuteurs des notifications tournent dans Chromium.

const DECISION = { id: 'e2e-pour', title: 'On achète un nouvel ampli ?' } as const
const HARNESS_KEY = 'bm_e2e_decisions'
/** Heure de départ de la page (horloge Playwright) : rien ne dépend du jour où la spec tourne. */
const START = new Date('2027-01-15T19:30:00+01:00')

/** Votes enregistrés sur la décision, lus dans le harnais (le « serveur » en E2E). */
async function harnessVotes(page: Page): Promise<string[]> {
  return page.evaluate(
    ([key, id]) => {
      const db = JSON.parse(window.localStorage.getItem(key) ?? '{}') as {
        votes?: Array<{ decision_id: string; voter_email: string | null; vote: string | null }>
      }
      return (db.votes ?? []).filter((v) => v.decision_id === id).map((v) => `${v.voter_email} : ${v.vote}`)
    },
    [HARNESS_KEY, DECISION.id] as const
  )
}

/**
 * Fige l'horloge de la page : aucun minuteur ne part plus tant que la spec ne fait pas avancer
 * le temps (`clock.runFor`). Le délai d'annulation ne peut donc pas expirer pendant un run lent
 * de la CI, et la fermeture de la notification se mesure sans attente réelle.
 */
async function freezeClock(page: Page) {
  // `pauseAt` attend une heure à venir : une seconde après l'heure actuelle de la page.
  const now = await page.evaluate(() => Date.now())
  await page.clock.pauseAt(now + 1_000)
}

test.describe('Décisions — vote Pour / Contre nominatif (E2E mode)', () => {
  // Téléphone de référence, au toucher (`tap`) : le geste du téléphone, qui place aussi le focus
  // sur le bouton touché. Sans le correctif de toast.tsx, la spec échoue sur le focus et sur la
  // fermeture (vérifié le 25/12, BAR-1003).
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: START })
    await page.goto('/?__e2e')
    await page.evaluate(() => window.localStorage.clear())
  })

  test('« Retirer mon vote » puis « Annuler » : « Vote rétabli », focus rendu à la page, fermeture seule après 5 s (BAR-975)', async ({
    page,
  }) => {
    await page.goto(`/decisions/${DECISION.id}?__e2e`)
    await expect(page.getByRole('heading', { name: DECISION.title })).toBeVisible()
    const status = page.getByTestId('my-vote-status')
    await expect(status).toHaveText("Tu n'as pas encore voté.")

    await page.getByRole('group', { name: 'Ton vote' }).getByRole('button', { name: 'Approuver' }).tap()
    await expect(status).toHaveText('Ton vote : Approuver')
    expect(await harnessVotes(page)).toEqual(['e2e@example.com : approve'])

    await freezeClock(page)
    await page.getByRole('button', { name: 'Retirer mon vote' }).tap()
    const removed = page.getByTestId('toast').filter({ hasText: 'Vote retiré' })
    await expect(removed).toBeVisible()
    await expect(status).toHaveText("Tu n'as pas encore voté.")
    expect(await harnessVotes(page)).toEqual([])

    const undo = removed.getByRole('button', { name: 'Annuler' })
    expect((await undo.boundingBox())?.height ?? 0, 'cible tactile de « Annuler » (px)').toBeGreaterThanOrEqual(44)
    await undo.tap()

    const restored = page.getByTestId('toast').filter({ hasText: 'Vote rétabli : Approuver' })
    await expect(restored).toBeVisible()
    await expect(removed).toHaveCount(0)
    await expect(status).toHaveText('Ton vote : Approuver')
    expect(await harnessVotes(page)).toEqual(['e2e@example.com : approve'])

    // La notification touchée se ferme : Radix place le focus sur la liste des notifications, et
    // tant qu'il y reste, les minuteurs sont en pause. La liste le rend à la page (toast.tsx).
    const notifications = page.getByRole('region', { name: /^Notifications/ })
    await expect
      .poll(() => notifications.evaluate((region) => region.contains(document.activeElement)), {
        message: 'focus dans la liste des notifications',
      })
      .toBe(false)

    // Durée par défaut d'une notification : 5 s, sur l'horloge figée de la page.
    await page.clock.runFor(4_900)
    await expect(restored).toBeVisible()
    await page.clock.runFor(100)
    await expect(restored).toBeHidden()
  })

  test('« Retirer mon vote » puis « Retour aux décisions » : la notification se ferme avec la fiche, le vote reste retiré (BAR-1014)', async ({
    page,
  }) => {
    await page.goto(`/decisions/${DECISION.id}?__e2e`)
    const heading = page.getByRole('heading', { name: DECISION.title })
    await expect(heading).toBeVisible()
    const status = page.getByTestId('my-vote-status')
    await page.getByRole('group', { name: 'Ton vote' }).getByRole('button', { name: 'Approuver' }).tap()
    await expect(status).toHaveText('Ton vote : Approuver')

    // Horloge figée : sans le correctif, rien ne fermerait la notification pendant tout le parcours
    // (sur dev, « Annuler » était encore proposé sur la fiche rouverte, vérifié le 25/12).
    await freezeClock(page)
    await page.getByRole('button', { name: 'Retirer mon vote' }).tap()
    const removed = page.getByTestId('toast').filter({ hasText: 'Vote retiré' })
    await expect(removed).toBeVisible()
    expect(await harnessVotes(page)).toEqual([])

    await page.getByRole('button', { name: 'Retour aux décisions' }).tap()
    const card = page.getByRole('link', { name: DECISION.title })
    await expect(card).toBeVisible()
    await expect(removed).toHaveCount(0)

    await card.tap()
    await expect(heading).toBeVisible()
    await expect(status).toHaveText("Tu n'as pas encore voté.")
    await expect(removed).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Annuler' })).toHaveCount(0)
    expect(await harnessVotes(page)).toEqual([])
  })
})

import { test, expect, type Page } from '@playwright/test'

// BAR-216 : décisions lot 4 — validation d'une publication réseaux sociaux.
// Contrat des sélecteurs : document `data-testid` de BAR-214 (figé, règle BAR-87 / BAR-91).
// Plan de test : document `plan-de-test` de BAR-216 (identifiants des cas entre crochets).
//
// Amorce attendue dans le harnais `?__e2e` (src/lib/e2e-decisions.ts), à ajouter par la PR d'écran :
//   e2e-pub-vote     en cours, auteur = autre membre ; 3 médias, caption, tags, music, publication_date ;
//                    aucun vote de l'utilisateur E2E.
//   e2e-pub-own      en cours, auteur = utilisateur E2E (R1 : il ne vote pas).
//   e2e-pub-veto     en cours, veto (avec commentaire) sur `caption`.
//   e2e-pub-ready    verdict figé `ready`, auteur = utilisateur E2E.
//   e2e-pub-blocked  verdict figé `blocked` (veto sur `music`).
//   e2e-pub-v2       version 2 : caption modifiée (votes remis à zéro), le reste inchangé.
//   e2e-pub-expired  échéance dépassée, auteur = utilisateur E2E.
//   e2e-pub-modifie       BAR-465 : fichier Drive de `media-2` modifié depuis l'envoi, le reste validé ;
//                         auteur = utilisateur E2E.
//   e2e-pub-modifie-vote  BAR-465 : fichier Drive de `media-1` modifié, auteur = autre membre.
// Le sélecteur Drive est remplacé dans ce mode par un faux sélecteur renvoyant 3 fichiers,
// dont le 3e n'est pas partagé avec le groupe.
//
// À RETIRER : `describe.fixme` ci-dessous, dans la PR d'écran d'Inès (BAR-214), une fois l'amorce en place.

const MEDIA = ['media-1', 'media-2', 'media-3']
const ELEMENTS = [...MEDIA, 'caption', 'tags', 'music', 'publication_date']

async function reset(page: Page) {
  await page.goto('/?__e2e')
  await page.evaluate(() => window.localStorage.clear())
}

async function openDecision(page: Page, id: string) {
  await page.goto(`/decisions/${id}?__e2e`)
  await expect(page.getByTestId('element-ballot').or(page.getByTestId('decision-verdict')).first()).toBeVisible()
}

/** Cible tactile d'au moins 44 × 44 px (mobile-first). */
async function expectTouchTarget(page: Page, testId: string) {
  const box = await page.getByTestId(testId).boundingBox()
  expect(box, testId).not.toBeNull()
  expect(box!.height, testId).toBeGreaterThanOrEqual(44)
  expect(box!.width, testId).toBeGreaterThanOrEqual(44)
}

async function startPublicationWizard(page: Page, title: string) {
  await page.goto('/decisions/new?__e2e')
  await page.getByTestId('decision-new-title').fill(title)
  await page.getByTestId('decision-template-publication').click()
  await expect(page.getByTestId('publication-wizard')).toHaveAttribute('data-step', '1')
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`Décisions lot 4 — publication (E2E, ${colorScheme})`, () => {
    // 375 px, et téléphone hors de France : les dates restent à l'heure de Paris (BAR-35).
    test.use({ viewport: { width: 375, height: 812 }, colorScheme, timezoneId: 'America/Los_Angeles' })

    test.beforeEach(async ({ page }) => {
      await reset(page)
    })

    test('[A1][A4] assistant : 3 étapes, ordre et format conservés au rechargement', async ({ page }) => {
      await startPublicationWizard(page, 'Story concert du 20')
      const wizard = page.getByTestId('publication-wizard')
      await expect(page.getByTestId('publication-wizard-next')).toBeDisabled()

      await page.getByTestId('publication-media-add').click()
      await expect(page.getByTestId('publication-media-list').getByTestId(/^publication-media-\d+$/)).toHaveCount(3)
      await expectTouchTarget(page, 'publication-media-2-up')
      await page.getByTestId('publication-media-2-up').click()
      await page.getByTestId('publication-media-3-remove').click()
      await page.getByTestId('publication-format-story').click()
      await expect(page.getByTestId('publication-format-story')).toHaveAttribute('aria-checked', 'true')
      const firstName = (await page.getByTestId('publication-media-1').textContent()) ?? ''

      await page.reload()
      await expect(page.getByTestId('decision-draft-resumed')).toBeVisible()
      await expect(page.getByTestId('publication-format-story')).toHaveAttribute('aria-checked', 'true')
      await expect(page.getByTestId('publication-media-1')).toHaveText(firstName)

      await page.getByTestId('publication-wizard-next').click()
      await expect(wizard).toHaveAttribute('data-step', '2')
      await expect(page.getByTestId('publication-wizard-step-1')).toHaveCount(0)
      await page.getByTestId('publication-caption').fill('On remet ça samedi 🎸\nPlaces au bar.')
      await expect(page.getByTestId('publication-caption-count')).toHaveAttribute('data-over', 'false')
      await page.getByTestId('publication-tags-input').fill('live,')
      await page.getByTestId('publication-tags-input').fill('live,')
      await expect(page.getByTestId(/^publication-tag-\d+$/)).toHaveCount(1) // doublon refusé

      await page.getByTestId('publication-wizard-back').click()
      await expect(wizard).toHaveAttribute('data-step', '1')
    })

    test('[A3] échéance proposée = veille, y compris la nuit du passage à l’heure d’hiver', async ({ page }) => {
      await startPublicationWizard(page, 'Post Halloween')
      await page.getByTestId('publication-media-add').click()
      await page.getByTestId('publication-media-3-remove').click()
      await page.getByTestId('publication-wizard-next').click()
      await page.getByTestId('publication-wizard-next').click()
      await expect(page.getByTestId('publication-wizard')).toHaveAttribute('data-step', '3')
      await page.getByTestId('publication-date').fill('2027-10-31')
      await page.getByTestId('publication-time').fill('00:30')
      await expect(page.getByTestId('publication-deadline-suggestion')).toContainText('30 oct.')
    })

    test('[P1] média non partagé : alerte et passage à l’étape suivante bloqué', async ({ page }) => {
      await startPublicationWizard(page, 'Partage')
      await page.getByTestId('publication-media-add').click()
      await expect(page.getByTestId('publication-media-3')).toHaveAttribute('data-shared', 'false')
      await expect(page.getByTestId('publication-media-3').getByTestId('publication-media-not-shared')).toBeVisible()
      await expect(page.getByTestId('publication-media-1').getByTestId('publication-media-not-shared')).toHaveCount(0)
      await expect(page.getByTestId('publication-wizard-next')).toBeDisabled()
    })

    test('[A5] Reel + 2 médias : règle signalée à l’étape 1, « Suivant » inactif (BAR-276)', async ({ page }) => {
      await startPublicationWizard(page, 'Reel du concert')
      await page.getByTestId('publication-media-add').click()
      await page.getByTestId('publication-media-3-remove').click()
      await expect(page.getByTestId('publication-wizard-next')).toBeEnabled()
      await page.getByTestId('publication-format-reel').click()
      await expect(page.getByTestId('publication-format-error')).toBeVisible()
      await expect(page.getByTestId('publication-format-error')).toContainText('Un Reel contient une seule vidéo')
      await expect(page.getByTestId('publication-wizard-next')).toBeDisabled()
      await page.getByTestId('publication-format-post').click()
      await expect(page.getByTestId('publication-format-error')).toHaveCount(0)
      await expect(page.getByTestId('publication-wizard-next')).toBeEnabled()
    })

    test('[V1][V2] bulletin par élément : commentaire obligatoire, un seul vote par élément', async ({ page }) => {
      await openDecision(page, 'e2e-pub-vote')
      for (const key of ELEMENTS) await expect(page.getByTestId(`element-${key}`)).toHaveAttribute('data-state', 'to_vote')
      await expectTouchTarget(page, 'element-caption-choice-ok')

      await page.getByTestId('element-caption-choice-change').click()
      await expect(page.getByTestId('element-caption-comment-save')).toBeDisabled()
      await page.getByTestId('element-caption-comment').fill('Ajouter l’heure des portes')
      await page.getByTestId('element-caption-comment-save').click()
      await expect(page.getByTestId('element-caption-comments')).toContainText('Ajouter l’heure des portes')

      // Changer d'avis remplace le vote, sans en ajouter un second (régression BAR-181).
      await page.getByTestId('element-caption-choice-ok').click()
      await expect(page.getByTestId('element-caption-choice-ok')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('element-caption-choice-change')).toHaveAttribute('aria-pressed', 'false')
      await expect(page.getByTestId('element-caption-tally')).toContainText('1 OK · 0 à modifier')

      await page.reload()
      await expect(page.getByTestId('element-caption-choice-ok')).toHaveAttribute('aria-pressed', 'true')
    })

    test('[V3] « Tout est OK » ne touche que les éléments non votés, annulable', async ({ page }) => {
      await openDecision(page, 'e2e-pub-vote')
      await page.getByTestId('element-tags-choice-veto').click()
      await page.getByTestId('element-tags-comment').fill('Pas ce hashtag')
      await page.getByTestId('element-tags-comment-save').click()

      const allOk = page.getByTestId('all-ok')
      await expect(allOk).toHaveAttribute('data-remaining', String(ELEMENTS.length - 1))
      await expectTouchTarget(page, 'all-ok')
      await allOk.click()
      await expect(page.getByTestId('element-tags-choice-veto')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('element-caption-choice-ok')).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByTestId('all-ok-bar')).toHaveCount(0)

      await page.getByTestId('all-ok-undo').click()
      await expect(page.getByTestId('element-caption-choice-ok')).toHaveAttribute('aria-pressed', 'false')
      await expect(page.getByTestId('element-tags-choice-veto')).toHaveAttribute('aria-pressed', 'true')
    })

    test('[R-b] veto bloquant : bandeau et lien vers l’élément', async ({ page }) => {
      await openDecision(page, 'e2e-pub-veto')
      await expect(page.getByTestId('element-caption')).toHaveAttribute('data-state', 'blocked')
      await expect(page.getByTestId('element-status-banner')).toHaveAttribute('data-blocked', '1')
      await expect(page.getByTestId('element-blocking')).toBeVisible()
      await page.getByTestId('element-blocking-link-caption').click()
      await expect(page.getByTestId('element-caption')).toBeInViewport()
    })

    test('[R-c] verdict « Bloquée » figé, pas de « Publié »', async ({ page }) => {
      await openDecision(page, 'e2e-pub-blocked')
      await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'blocked')
      await expect(page.getByTestId('verdict-blocked-music')).toBeVisible()
      await expect(page.getByTestId('mark-published')).toHaveCount(0)
    })

    test('[R-d] R4 : « Marquer comme publié » par l’auteur en Prête à publier, avec confirmation', async ({ page }) => {
      await openDecision(page, 'e2e-pub-ready')
      await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'ready')
      await expectTouchTarget(page, 'mark-published')
      await page.getByTestId('mark-published').click()
      await page.getByTestId('mark-published-cancel').click()
      await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'ready')
      await page.getByTestId('mark-published').click()
      await page.getByTestId('mark-published-confirm').click()
      await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'published')
      await expect(page.getByTestId('mark-published')).toHaveCount(0)
      await expect(page.getByTestId('mark-published-error')).toHaveCount(0)

      // BAR-406 : la notification s'affiche au-dessus de la barre du bas, sans masquer l'en-tête.
      const notice = page.getByTestId('toast').filter({ hasText: 'Marquée comme publiée' })
      await expect(notice).toBeVisible()
      await expect(async () => {
        const box = (await notice.boundingBox())!
        const back = (await page.getByRole('button', { name: 'Retour aux décisions' }).boundingBox())!
        const nav = (await page.getByRole('navigation', { name: 'Navigation mobile' }).boundingBox())!
        expect(box.y).toBeGreaterThanOrEqual(back.y + back.height)
        expect(box.y + box.height).toBeLessThanOrEqual(nav.y + 1)
      }).toPass()
    })

    test('[C1] BAR-465 : fichier Drive modifié — libellé, verdict, pas de « Publié » ; la v2 lève l’alerte', async ({
      page,
    }) => {
      await openDecision(page, 'e2e-pub-modifie')
      await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'content_changed')
      await expect(page.getByTestId('verdict-summary')).toHaveText(
        'Le fichier Drive a changé depuis la validation : renvoie une nouvelle version au vote.'
      )
      await expect(page.getByTestId('element-media-2')).toHaveAttribute('data-state', 'content_changed')
      await expect(page.getByTestId('element-media-2-badge')).toHaveText('Fichier modifié')
      await expect(page.getByTestId('element-status-banner')).toHaveAttribute('data-content-changed', '1')
      await expect(page.getByTestId('mark-published')).toHaveCount(0)
      await expectTouchTarget(page, 'verdict-content-changed-media-2')
      await expectTouchTarget(page, 'publication-new-version')

      // Nouvelle version : le fichier repart avec sa révision courante, ses votes à zéro.
      await page.getByTestId('publication-new-version').click()
      await expect(page.getByTestId('publication-wizard')).toHaveAttribute('data-mode', 'revision')
      await page.getByTestId('publication-wizard-next').click()
      await page.getByTestId('publication-wizard-next').click()
      await page.getByTestId('decision-publish').click()
      await expect(page.getByTestId('version-banner')).toHaveAttribute('data-reset-count', '1')
      await expect(page.getByTestId('element-media-2')).toHaveAttribute('data-version-status', 'changed')
      await expect(page.getByTestId('element-media-2')).not.toHaveAttribute('data-state', 'content_changed')
      await expect(page.getByTestId('decision-verdict')).toHaveCount(0)
    })

    test('[C2] BAR-465 : votant — l’auteur doit renvoyer une nouvelle version', async ({ page }) => {
      await openDecision(page, 'e2e-pub-modifie-vote')
      await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'content_changed')
      await expect(page.getByTestId('verdict-summary')).toContainText(
        'l’auteur doit renvoyer une nouvelle version'
      )
      await expect(page.getByTestId('element-media-1')).toHaveAttribute('data-state', 'content_changed')
      await expect(page.getByTestId('publication-new-version')).toHaveCount(0)
      await expect(page.getByTestId('mark-published')).toHaveCount(0)
    })

    test('[N2] version 2 : seuls les éléments modifiés repartent à zéro', async ({ page }) => {
      await openDecision(page, 'e2e-pub-v2')
      const banner = page.getByTestId('version-banner')
      await expect(banner).toHaveAttribute('data-version', '2')
      await expect(banner).toHaveAttribute('data-reset-count', '1')
      await expect(banner).toHaveAttribute('data-kept-count', String(ELEMENTS.length - 1))
      await expect(page.getByTestId('element-caption')).toHaveAttribute('data-version-status', 'changed')
      await expect(page.getByTestId('element-caption-reset')).toBeVisible()
      await expect(page.getByTestId('element-caption')).toHaveAttribute('data-state', 'to_vote')
      await expect(page.getByTestId('caption-diff').getByTestId('diff-added')).not.toHaveCount(0)
      for (const key of ELEMENTS.filter((k) => k !== 'caption')) {
        await expect(page.getByTestId(`element-${key}`)).toHaveAttribute('data-version-status', 'unchanged')
        await expect(page.getByTestId(`element-${key}-unchanged`)).toBeVisible()
      }
    })

    test('[N3] R3 : l’ordre ne remet rien à zéro ; le format remet les médias seulement', async ({ page }) => {
      await openDecision(page, 'e2e-pub-own')
      await page.getByTestId('publication-new-version').click()
      await expect(page.getByTestId('publication-wizard')).toHaveAttribute('data-mode', 'revision')
      await page.getByTestId('publication-media-2-up').click()
      await page.getByTestId('publication-wizard-next').click()
      await page.getByTestId('publication-wizard-next').click()
      await page.getByTestId('decision-publish').click()
      await expect(page.getByTestId('version-banner')).toHaveAttribute('data-reset-count', '0')

      await page.getByTestId('publication-new-version').click()
      await page.getByTestId('publication-format-story').click()
      await page.getByTestId('publication-wizard-next').click()
      await page.getByTestId('publication-wizard-next').click()
      await page.getByTestId('decision-publish').click()
      await expect(page.getByTestId('version-banner')).toHaveAttribute('data-reset-count', String(MEDIA.length))
      for (const key of MEDIA) await expect(page.getByTestId(`element-${key}`)).toHaveAttribute('data-version-status', 'changed')
      for (const key of ['caption', 'tags', 'music', 'publication_date'])
        await expect(page.getByTestId(`element-${key}`)).toHaveAttribute('data-version-status', 'unchanged')
    })

    test('[D1] R1 : l’auteur ne vote pas sur sa propre publication', async ({ page }) => {
      await openDecision(page, 'e2e-pub-own')
      for (const key of ELEMENTS) await expect(page.getByTestId(`element-${key}-choice-ok`)).toHaveCount(0)
      await expect(page.getByTestId('all-ok-bar')).toHaveCount(0)
    })

    test('[D2] non-auteur : ni nouvelle version ni « Publié »', async ({ page }) => {
      await openDecision(page, 'e2e-pub-vote')
      await expect(page.getByTestId('publication-new-version')).toHaveCount(0)
      await expect(page.getByTestId('mark-published')).toHaveCount(0)
    })

    test('[E1][E1b] R2 : échéance dépassée, votes fermés ; décaler garde les votes', async ({ page }) => {
      await openDecision(page, 'e2e-pub-expired')
      await expect(page.getByTestId('element-caption-choice-ok')).toHaveCount(0)
      await expect(page.getByTestId('all-ok-bar')).toHaveCount(0)
      const keptTally = await page.getByTestId('element-caption-tally').innerText()
      await page.getByTestId('decision-new-deadline').fill('2099-01-01T18:00')
      await expect(page.getByTestId('element-caption-tally')).toHaveText(keptTally)
    })

    test('[E2] échéance dépassée : « Décaler » et « Retirer la publication » entiers, retrait confirmé (BAR-406)', async ({ page }) => {
      await openDecision(page, 'e2e-pub-expired')
      const card = (await page.getByTestId('publication-deadline-passed').boundingBox())!
      for (const id of ['decision-new-deadline', 'decision-postpone-submit', 'publication-withdraw']) {
        const box = (await page.getByTestId(id).boundingBox())!
        expect(box.x + box.width, id).toBeLessThanOrEqual(card.x + card.width)
      }
      await expectTouchTarget(page, 'decision-postpone-submit')
      await expectTouchTarget(page, 'publication-withdraw')

      await page.getByTestId('publication-withdraw').click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Retirer', exact: true }).click()
      await expect(page.getByTestId('publication-deadline-passed')).toHaveCount(0)
      await expect(page.getByTestId('decision-new-deadline')).toHaveCount(0)
    })
  })
}

// BAR-1029 : « Tout est OK » attend 6 s avant d'envoyer les votes (« Annuler »), mais les envoie
// aussitôt si l'on quitte la fiche, si l'appli passe en arrière-plan ou si la page se ferme. La
// notification « N éléments mis en OK » est globale : elle se ferme à l'envoi, sinon son
// « Annuler » restait proposé sans plus rien pouvoir annuler (vérifié sur dev le 25/12).
test.describe('Décisions lot 4 — « Tout est OK » : la notification se ferme à l’envoi (E2E, BAR-1029)', () => {
  // Téléphone de référence, au toucher (`tap`).
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

  const PUB = { id: 'e2e-pub-vote', title: 'Post du concert au Rex' } as const
  /** Heure de départ de la page (horloge Playwright) : rien ne dépend du jour où la spec tourne. */
  const START = new Date('2027-01-15T19:30:00+01:00')

  /** Votes « OK » de l'utilisateur E2E sur la publication, lus dans le harnais (le « serveur »). */
  async function myOkVotes(page: Page): Promise<number> {
    return page.evaluate(
      ([key, id]) => {
        const db = JSON.parse(window.localStorage.getItem(key) ?? '{}') as {
          elementVotes?: Array<{ decision_id: string; voter_email: string | null; value: string }>
        }
        return (db.elementVotes ?? []).filter(
          (v) => v.decision_id === id && v.voter_email === 'e2e@example.com' && v.value === 'ok'
        ).length
      },
      ['bm_e2e_decisions', PUB.id] as const
    )
  }

  /**
   * Fige l'horloge de la page : aucun minuteur ne part plus tant que la spec ne fait pas avancer
   * le temps (`clock.runFor`). Le délai de 6 s ne peut donc pas expirer pendant un run lent de la
   * CI : si la notification se ferme, c'est à l'envoi des votes.
   */
  async function freezeClock(page: Page) {
    // `pauseAt` attend une heure à venir : une seconde après l'heure actuelle de la page.
    const now = await page.evaluate(() => Date.now())
    await page.clock.pauseAt(now + 1_000)
  }

  /**
   * Appli passée en arrière-plan puis revenue, simulé : la fenêtre perd le focus (Radix met alors
   * en pause le minuteur des notifications) et la page est masquée (`visibilitychange`).
   */
  async function setBackground(page: Page, background: boolean) {
    await page.evaluate((hidden) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (hidden ? 'hidden' : 'visible'),
      })
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
      if (hidden) window.dispatchEvent(new Event('blur'))
      document.dispatchEvent(new Event('visibilitychange'))
      if (!hidden) window.dispatchEvent(new Event('focus'))
    }, background)
  }

  async function expectAllOk(page: Page) {
    for (const key of ELEMENTS)
      await expect(page.getByTestId(`element-${key}-choice-ok`)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('all-ok-bar')).toHaveCount(0)
  }

  test.beforeEach(async ({ page }) => {
    await page.clock.install({ time: START })
    await reset(page)
  })

  test('« Tout est OK » puis « Retour aux décisions » : votes envoyés, la notification se ferme avec la fiche', async ({
    page,
  }) => {
    await openDecision(page, PUB.id)
    await freezeClock(page)
    await page.getByTestId('all-ok').tap()
    const notice = page.getByTestId('toast').filter({ hasText: `${ELEMENTS.length} éléments mis en OK` })
    await expect(notice).toBeVisible()
    await expect(notice.getByTestId('all-ok-undo')).toBeVisible()
    expect(await myOkVotes(page)).toBe(0)

    await page.getByRole('button', { name: 'Retour aux décisions' }).tap()
    const card = page.getByRole('link', { name: PUB.title })
    await expect(card).toBeVisible()
    await expect(notice).toHaveCount(0)
    await expect(page.getByTestId('all-ok-undo')).toHaveCount(0)
    expect(await myOkVotes(page)).toBe(ELEMENTS.length)

    // Rouverte, la fiche montre les éléments « OK », sans rien à annuler.
    await card.tap()
    await expectAllOk(page)
    await expect(page.getByTestId('all-ok-undo')).toHaveCount(0)
  })

  test('« Tout est OK » puis appli en arrière-plan : votes envoyés, la notification se ferme ; au retour, rien à annuler', async ({
    page,
  }) => {
    await openDecision(page, PUB.id)
    await freezeClock(page)
    await page.getByTestId('all-ok').tap()
    const notice = page.getByTestId('toast').filter({ hasText: `${ELEMENTS.length} éléments mis en OK` })
    await expect(notice).toBeVisible()
    expect(await myOkVotes(page)).toBe(0)

    await setBackground(page, true)
    expect(await myOkVotes(page)).toBe(ELEMENTS.length)
    // 15 s en arrière-plan, bien après la fin du délai de 6 s, puis retour.
    await page.clock.runFor(15_000)
    await setBackground(page, false)
    await expect(notice).toHaveCount(0)
    await expect(page.getByTestId('all-ok-undo')).toHaveCount(0)
    await expectAllOk(page)
    expect(await myOkVotes(page)).toBe(ELEMENTS.length)
  })
})

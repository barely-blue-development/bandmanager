import { test, expect, type Page } from '@playwright/test'

// BAR-880 §6 : décisions lot 6 — Mentions, Classer, Élimination (écran BAR-879).
// Données : harnais `?__e2e` (src/lib/e2e-decisions.ts, E2E_LOT6_IDS), sans Supabase.
// Les verdicts des décisions closes viennent de `vecteurs.json` rejoués par les vraies RPC :
// l'écran affiche ce que la base renvoie, il ne recalcule rien.
// Aucune date du jour (BAR-215) : les décisions amorcées n'ont pas d'échéance.

const IDS = {
  mentionsOpen: 'e2e-l6-mentions',
  mentionsVoted: 'e2e-l6-mentions-vote',
  rankingOpen: 'e2e-l6-classer',
  rankingVoted: 'e2e-l6-classer-vote',
  eliminationOpen: 'e2e-l6-elimination',
  anonMentionsOpen: 'e2e-l6-anon-mentions',
  anonRankingOpen: 'e2e-l6-anon-classer',
  m1: 'e2e-l6-m1',
  m3: 'e2e-l6-m3',
  m4: 'e2e-l6-m4',
  m8: 'e2e-l6-m8',
  m9: 'e2e-l6-m9',
  c1: 'e2e-l6-c1',
  c3: 'e2e-l6-c3',
  c5: 'e2e-l6-c5',
  e1: 'e2e-l6-e1',
  e8: 'e2e-l6-e8',
  anonC1: 'e2e-l6-anon-c1',
  anonWithheld: 'e2e-l6-anon-withheld',
} as const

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
  expect(box!.height, testId).toBeGreaterThanOrEqual(44)
  expect(box!.width, testId).toBeGreaterThanOrEqual(44)
}

/** Aucun débordement horizontal à 375 px. */
async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(0)
}

const submit = (page: Page) => page.getByTestId('ballot-submit')

test.describe('Décisions lot 6 — Mentions, Classer, Élimination (E2E mode, 375 px)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test.beforeEach(async ({ page }) => {
    await reset(page)
  })

  test('§6.1 Sélecteur : « Plus de systèmes » déplie les 3 cartes ; 3 à 10 options pour Classer', async ({
    page,
  }) => {
    await page.goto('/decisions/new?__e2e')
    // Titre neutre : un titre comme « Ordre de la setlist » ferait proposer Classer et ouvrirait le volet d'office.
    await page.getByTestId('decision-new-title').fill('Vote QA lot 6')
    await page.getByTestId('decision-template-binary').click()

    await expect(page.getByTestId('decision-system-ranking')).toBeHidden()
    await page.getByTestId('decision-systems-more').click()
    for (const system of ['majority_judgment', 'ranking', 'elimination']) {
      await expect(page.getByTestId(`decision-system-${system}`)).toBeVisible()
    }
    await page.getByTestId('decision-system-ranking').click()

    // B4 : 3 champs d'emblée, 2 options remplies ne suffisent pas.
    await expect(page.getByTestId('decision-option-2')).toBeVisible()
    await expect(page.getByTestId('decision-new-options')).toContainText('Au moins 3 options.')
    await page.getByTestId('decision-option-0').fill('Minuit Pile')
    await page.getByTestId('decision-option-1').fill('Néon Bleu')
    await page.getByTestId('decision-publish').click({ force: true })
    await expect(page).toHaveURL(/\/decisions\/new/)

    // Borne haute : 10 options, puis « Ajouter une option » désactivé (11 refusées).
    for (let i = 3; i < 10; i++) await page.getByTestId('decision-add-option').click()
    await expect(page.getByTestId('decision-option-9')).toBeVisible()
    await expect(page.getByTestId('decision-add-option')).toBeDisabled()
    await expect(page.getByTestId('decision-new-options')).toContainText(
      '10 options au plus pour ce système.'
    )
    await expect(page.getByTestId('decision-option-10')).toHaveCount(0)
    await expectNoHorizontalScroll(page)

    // Retour à 3 options remplies : publication, puis bulletin Classer sur la fiche.
    for (let i = 9; i >= 3; i--)
      await page.getByRole('button', { name: `Supprimer l'option ${i + 1}` }).click()
    await page.getByTestId('decision-option-2').fill('Marée Basse')
    await page.getByTestId('decision-publish').click()
    await expect(page).toHaveURL(/\/decisions\/(?!new)[^/]+$/)
    await expect(page.getByRole('heading', { name: 'Vote QA lot 6' })).toBeVisible()
    await expect(page.getByTestId('ballot-ranking')).toBeVisible()
  })

  test('§6.2 Mentions : « Valider mon vote » inactif tant qu’une option n’a pas de mention, puis vote complet', async ({
    page,
  }) => {
    await openDecision(page, IDS.mentionsOpen, 'Salle de la release')
    await expect(page.getByTestId('ballot-mentions')).toBeVisible()
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
    await expectTouchTarget(page, 'ballot-mention-0-excellent')
    await expectTouchTarget(page, 'ballot-submit')

    // Tap sur le bouton inactif : rien n'est envoyé.
    await page.getByTestId('ballot-mention-0-excellent').click()
    await page.getByTestId('ballot-mention-1-good').click()
    await page.getByTestId('ballot-mention-2-passable').click()
    await expect(page.getByTestId('ballot-progress')).toContainText('3 options sur 4')
    await submit(page).click({ force: true })
    await expect(page.getByTestId('my-vote-status')).toContainText("Tu n'as pas encore voté.")

    await page.getByTestId('ballot-mention-3-reject').click()
    await expect(submit(page)).not.toHaveAttribute('aria-disabled', 'true')
    await submit(page).click()
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote est enregistré')
    await expect(page.getByTestId('participation-count')).toContainText('3/5')

    // B7 : aucun résultat avant la clôture ; les bulletins de Léo et Max ne sont jamais affichés.
    await expect(page.getByTestId('result-pending')).toHaveText('Résultat affiché après la clôture.')
    await expect(page.getByTestId('decision-verdict')).toHaveCount(0)
    await expect(page.getByTestId('each-vote-toggle')).toHaveCount(0)
    await expect(page.getByTestId('mention-results')).toHaveCount(0)
    await expectNoHorizontalScroll(page)

    // Conservé au rechargement.
    await page.reload()
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote est enregistré')
  })

  test('§6.5 Mentions nominatif : modification puis retrait du vote', async ({ page }) => {
    await openDecision(page, IDS.mentionsVoted, 'Salle de la soirée de lancement')
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote est enregistré')
    await expectTouchTarget(page, 'ballot-edit')
    await page.getByTestId('ballot-edit').click()
    // Bulletin complet : chaque ligne est repliée sur sa mention, un tap la rouvre.
    await page.getByTestId('ballot-mention-row-0').locator('button[aria-expanded="false"]').click()
    await page.getByTestId('ballot-mention-0-reject').click()
    await submit(page).click()
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote est enregistré')
    await expect(page.getByTestId('participation-count')).toContainText('2/5')

    await page.getByRole('button', { name: 'Retirer mon vote' }).click()
    await expect(page.getByTestId('my-vote-status')).toContainText("Tu n'as pas encore voté.")
    await expect(page.getByTestId('participation-count')).toContainText('1/5')
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
  })

  test('§6.5 Classer nominatif : une nouvelle version remet les bulletins à zéro (bulletin vide)', async ({
    page,
  }) => {
    await openDecision(page, IDS.rankingVoted, 'Ordre de la setlist acoustique')
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote est enregistré')
    await expect(page.getByTestId('participation-count')).toContainText('2/5')

    await page.getByTestId('add-version').click()
    await expect(page.getByTestId('version-votes-reset-warning')).toBeVisible()
    await page.getByRole('button', { name: 'Publier la version 2' }).click()
    await page.getByRole('button', { name: 'Publier et remettre à zéro' }).click()

    await expect(page.getByTestId('my-vote-status')).toContainText("Tu n'as pas encore voté.")
    await expect(page.getByTestId('participation-count')).toContainText('0/5')
    await expect(page.getByTestId('ballot-ranking')).toContainText('Touche ta préférée pour commencer.')
    await expect(page.getByTestId('ballot-ranked-0')).toHaveCount(0)
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
  })

  test('§6.2 Verdicts Mentions : M1 mot pour mot, seuil « Passable » (M3, M8, M9), égalité M4', async ({
    page,
  }) => {
    await openDecision(page, IDS.m1, 'Salle du concert de rentrée')
    await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'selected')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Retenu : La Cave à Musique')
    await expect(page.getByTestId('verdict-summary')).toHaveText(
      'Mention majoritaire : Bien. 3 votants sur 5 la jugent Bien ou mieux. À égalité avec Le Ferrailleur sur « Bien », départagé en retirant une mention « Bien » à chacune.'
    )
    await expect(page.getByTestId('mention-results')).toContainText(
      'Très bien 2 · Bien 1 · Assez bien 1 · Insuffisant 1'
    )
    await expectNoHorizontalScroll(page)

    // M3 (B5) : meilleure mention « Insuffisant » ; aucune option nommée dans le verdict.
    await openDecision(page, IDS.m3, 'Bar pour l’after')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Aucune option retenue')
    await expect(page.getByTestId('verdict-summary')).toContainText('meilleure mention : « Insuffisant »')
    for (const id of ['verdict-headline', 'verdict-summary'])
      await expect(page.getByTestId(id)).not.toContainText('Le Comptoir')

    // M8 : « Passable » pile, retenue.
    await openDecision(page, IDS.m8, 'Traiteur du concert')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Retenu : La Cantine')
    await expect(page.getByTestId('verdict-summary')).toContainText(
      'Mention majoritaire : Passable. 2 votants sur 3'
    )

    // M9 : ex æquo sous le seuil — aucune option retenue, jamais « Égalité ».
    await openDecision(page, IDS.m9, 'Première partie de juin')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Aucune option retenue')
    await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'rejected')
    for (const id of ['verdict-headline', 'verdict-summary']) {
      await expect(page.getByTestId(id)).not.toContainText('Égalité')
      await expect(page.getByTestId(id)).not.toContainText('Les Ombres')
    }

    // M4 : égalité au seuil.
    await openDecision(page, IDS.m4, 'Photographe de la tournée')
    await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'tie')
    await expect(page.getByTestId('verdict-headline')).toHaveText(
      'Égalité entre Studio Lumen et Atelier Argentique (mention « Passable ») — à départager'
    )
    await expect(page.getByTestId('verdict-summary')).toHaveText(
      'Aucune option retenue. À départager par une nouvelle version.'
    )
  })

  test('§6.3 Classer : ordre par taps puis ajustement ↑ ↓ (cibles ≥ 44 px), sans glisser-déposer', async ({
    page,
  }) => {
    await openDecision(page, IDS.rankingOpen, 'Ordre du rappel')
    await expect(page.getByTestId('ballot-ranking')).toBeVisible()
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
    await expect(page.locator('[data-testid="ballot-ranking"] [draggable="true"]')).toHaveCount(0)

    // Taps : Néon Bleu, Minuit Pile, Marée Basse ; Rivière Sauvage, dernière restante, se place seule (B2).
    for (const i of [2, 0]) {
      await expectTouchTarget(page, `ballot-unranked-${i}`)
      await page.getByTestId(`ballot-unranked-${i}`).click()
    }
    await expect(page.getByTestId('ballot-progress')).toContainText('2 options sur 4')
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
    await page.getByTestId('ballot-unranked-3').click()
    await expect(page.getByTestId('ballot-unranked-1')).toHaveCount(0)
    await expect(page.getByTestId('ballot-progress')).toContainText('4 options sur 4')

    // ↑ sur Minuit Pile (2e) : il passe 1er.
    await expectTouchTarget(page, 'ballot-rank-up-0')
    await expectTouchTarget(page, 'ballot-rank-down-0')
    await page.getByTestId('ballot-rank-up-0').click()
    // ↓ sur Marée Basse (3e) : elle passe 4e.
    await page.getByTestId('ballot-rank-down-3').click()
    await expectNoHorizontalScroll(page)

    await submit(page).click()
    await expect(page.getByTestId('my-vote-status')).toContainText('Ton vote est enregistré')
    // Résumé replié après 3 options (« + 1 autre »), dépliable.
    await expect(page.getByTestId('my-ranking')).toContainText(
      '1. Minuit Pile · 2. Néon Bleu · 3. Rivière Sauvage'
    )
    await page.getByTestId('my-ranking').getByRole('button', { name: '+ 1 autre' }).click()
    await expect(page.getByTestId('my-ranking')).toContainText(
      '1. Minuit Pile · 2. Néon Bleu · 3. Rivière Sauvage · 4. Marée Basse'
    )
    await expect(page.getByTestId('result-pending')).toHaveText('Résultat affiché après la clôture.')
  })

  test('§6.3 Verdicts Classer : C1, égalité C3, ex æquo sous la 1re place C5 ; « Voir le vote de chacun »', async ({
    page,
  }) => {
    await openDecision(page, IDS.c1, 'Setlist de la release')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Retenu : Minuit Pile')
    await expect(page.getByTestId('verdict-summary')).toHaveText(
      '11 points sur 15 possibles · 1re place pour 2 votants sur 5.'
    )
    const rows = page.getByTestId('ranking-results').getByTestId('option-result-row')
    await expect(rows).toHaveCount(4)
    await expect(rows.nth(0)).toContainText('Minuit Pile')
    await expect(rows.nth(0)).toContainText('11 pts')
    await expect(rows.nth(3)).toContainText('Marée Basse')
    await expect(rows.nth(3)).toContainText('1 pt')

    // Après la clôture, en nominatif : le vote de chacun.
    await expectTouchTarget(page, 'each-vote-toggle')
    await page.getByTestId('each-vote-toggle').click()
    await expect(page.getByTestId('each-vote')).toBeVisible()
    await expect(page.getByTestId('each-vote')).toContainText('Léo')

    await openDecision(page, IDS.c3, 'Couleur du merch')
    await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'tie')
    await expect(page.getByTestId('verdict-headline')).toHaveText(
      'Égalité entre Noir, Bordeaux et Vert sapin (3 points) — à départager'
    )

    await openDecision(page, IDS.c5, 'Ordre des balances')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Retenu : Batterie')
    await expect(page.getByTestId('ranking-results')).toContainText('2e ex æquo, Basse, 3 points')
    await expect(page.getByTestId('ranking-results')).toContainText('2e ex æquo, Guitares, 3 points')
    await expect(page.getByTestId('ranking-results')).toContainText('4e, Chant, 0 point')
  })

  test('§6.4 Élimination : vote impossible tant que tout n’est pas classé', async ({ page }) => {
    await openDecision(page, IDS.eliminationOpen, 'Nom de l’album')
    await expect(page.getByTestId('option-ballot')).toContainText('Classe-les toutes')
    for (const i of [1, 0]) await page.getByTestId(`ballot-unranked-${i}`).click()
    await expect(submit(page)).toHaveAttribute('aria-disabled', 'true')
    await submit(page).click({ force: true })
    await expect(page.getByTestId('my-vote-status')).toContainText("Tu n'as pas encore voté.")

    await page.getByTestId('ballot-unranked-2').click()
    await submit(page).click()
    await page.getByTestId('my-ranking').getByRole('button', { name: '+ 1 autre' }).click()
    await expect(page.getByTestId('my-ranking')).toContainText(
      '1. Contre-jour · 2. Lignes de fuite · 3. Après la pluie · 4. Nuits blanches'
    )
    await expect(page.getByTestId('participation-count')).toContainText('2/5')
    await expect(page.getByTestId('elimination-rounds')).toHaveCount(0)
  })

  test('§6.4 Verdicts Élimination : E1 avec ses 3 tours, duel final nul E8', async ({ page }) => {
    await openDecision(page, IDS.e1, 'Titre du premier album')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Retenu : Lignes de fuite au 3e tour')
    await expect(page.getByTestId('verdict-summary')).toHaveText(
      '3 votants sur 5 la préfèrent à Contre-jour.'
    )
    await expect(page.getByTestId('elimination-round-1')).toContainText(
      'Tour 1 · Nuits blanches est éliminée'
    )
    await expect(page.getByTestId('elimination-round-1')).toContainText(
      'Lignes de fuite 11 · Contre-jour 10 · Après la pluie 8 · Nuits blanches 1 pt'
    )
    await expect(page.getByTestId('elimination-round-2')).toContainText(
      'Tour 2 · Après la pluie est éliminée'
    )
    await expect(page.getByTestId('elimination-round-2')).toContainText(
      'Lignes de fuite 6 · Contre-jour 5 · Après la pluie 4 pts'
    )
    await expect(page.getByTestId('elimination-round-3')).toContainText('Tour 3 · Lignes de fuite l')
    await expect(page.getByTestId('elimination-round-3')).toContainText(
      '3 votants sur 5 la préfèrent à Contre-jour'
    )
    await expectNoHorizontalScroll(page)

    await openDecision(page, IDS.e8, 'Ville de la résidence')
    await expect(page.getByTestId('decision-verdict')).toHaveAttribute('data-outcome', 'tie')
    await expect(page.getByTestId('verdict-headline')).toHaveText(
      'Égalité entre Rennes et Lyon au dernier tour — à départager'
    )
    await expect(page.getByTestId('elimination-round-2')).toContainText('Tour 2 · égalité')
    await expect(page.getByTestId('elimination-round-1')).toContainText('Tour 1 · Lille est éliminée')
  })

  test('§6.6 Anonyme : avertissement, « Tu as voté. », aucun résultat avant la clôture', async ({ page }) => {
    await openDecision(page, IDS.anonMentionsOpen, 'Studio pour l’EP')
    await expect(page.getByTestId('anonymous-notice')).toBeVisible()
    await expect(page.getByTestId('anonymous-final-hint')).toHaveText(
      'Une fois envoyé, ton vote ne pourra plus être modifié.'
    )
    for (let i = 0; i < 4; i++) await page.getByTestId(`ballot-mention-${i}-good`).click()
    await submit(page).click()
    await expect(page.getByTestId('anonymous-confirm-sheet')).toBeVisible()
    await page.getByTestId('ballot-confirm-send').click()
    await expect(page.getByTestId('anonymous-vote-sent')).toContainText('Tu as voté.')
    await expect(page.getByTestId('ballot-edit')).toHaveCount(0)
    await expect(page.getByTestId('mention-results')).toHaveCount(0)
    await expect(page.getByTestId('each-vote-toggle')).toHaveCount(0)
    await expect(page.getByTestId('anonymous-result-pending')).toBeVisible()
    await expect(page.getByTestId('participation-count')).toContainText('2/5')

    await openDecision(page, IDS.anonRankingOpen, 'Ordre de passage au tremplin')
    await expect(page.getByTestId('anonymous-notice')).toBeVisible()
    await expect(page.getByTestId('ballot-ranking')).toBeVisible()
    await expect(page.getByTestId('ranking-results')).toHaveCount(0)
  })

  test('§6.6 Anonyme clos : participants seuls sous le seuil ; jamais « Voir le vote de chacun » ni 1res places', async ({
    page,
  }) => {
    await openDecision(page, IDS.anonWithheld, 'Ordre de passage des groupes')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Pas de résultat publié')
    await expect(page.getByTestId('verdict-summary')).toContainText('(2 sur 5)')
    await expect(page.getByTestId('ranking-results')).toHaveCount(0)
    await expect(page.getByTestId('each-vote-toggle')).toHaveCount(0)
    for (const label of ['Nous', 'Les Voisins', 'Le Duo', 'Le Collectif']) {
      await expect(page.getByTestId('decision-verdict')).not.toContainText(label)
      await expect(page.getByTestId('anonymous-vote-closed')).not.toContainText(label)
    }

    await openDecision(page, IDS.anonC1, 'Ordre des morceaux du live')
    await expect(page.getByTestId('verdict-headline')).toHaveText('Retenu : Minuit Pile')
    await expect(page.getByTestId('verdict-summary')).toHaveText('11 points sur 15 possibles.')
    await expect(page.getByTestId('ranking-results')).not.toContainText('1re place pour')
    await expect(page.getByTestId('each-vote-toggle')).toHaveCount(0)
    await expect(page.getByTestId('anonymous-vote-closed')).toContainText('tu as voté')
  })

  test('§6.7 « Comment le résultat est calculé ? » s’ouvre sur chaque verdict', async ({ page }) => {
    for (const [id, title] of [
      [IDS.m1, 'Salle du concert de rentrée'],
      [IDS.c1, 'Setlist de la release'],
      [IDS.e1, 'Titre du premier album'],
    ] as const) {
      await openDecision(page, id, title)
      const how = page.getByTestId('decision-how-computed')
      await expect(how).toBeVisible()
      await how.getByText('Comment le résultat est calculé ?').click()
      await expect(how).toContainText(/mention|point|tour/i)
    }
  })

  // BAR-940 / BAR-956 : liste des votants (decision_voters) illisible. La panne est posée avant
  // le chargement (`addInitScript`) et levée par `evaluate`, sans recharger la page.
  // Textes de la revue de Zoé (BAR-941) : « Participation indisponible pour l'instant. » et
  // « Des votes ont peut-être déjà été enregistrés », sans chiffre.
  test.describe('Participation inconnue si decision_voters échoue (BAR-940)', () => {
    const setVotersFault = (on: boolean) => {
      ;(window as unknown as { __e2eVotersFault?: boolean }).__e2eVotersFault = on || undefined
    }

    test('Fiche : erreur et « Réessayer » sans compteur, puis la vraie participation revient', async ({ page }) => {
      await openDecision(page, IDS.rankingVoted, 'Ordre de la setlist acoustique')
      await expect(page.getByTestId('participation-count')).toContainText('2/5')

      await page.addInitScript(setVotersFault, true)
      await page.reload()
      const error = page.getByTestId('decision-participation-error')
      await expect(error).toContainText("Participation indisponible pour l'instant.")
      await expect(page.getByTestId('participation-count')).toHaveCount(0)
      await expect(page.locator('main')).not.toContainText(/\d+\/\d+ ont voté/)
      await expect(page.locator('main')).not.toContainText('En attente')
      const retry = error.getByRole('button', { name: 'Réessayer' })
      const box = await retry.boundingBox()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      await expectNoHorizontalScroll(page)

      // Panne toujours active : l'erreur reste, aucun chiffre inventé.
      await retry.click()
      await expect(error).toContainText("Participation indisponible pour l'instant.")
      await expect(page.getByTestId('participation-count')).toHaveCount(0)

      await page.evaluate(setVotersFault, false)
      await retry.click()
      await expect(page.getByTestId('participation-count')).toContainText('2/5')
      await expect(error).toHaveCount(0)
      await expect(page.locator('main')).toContainText('En attente')
    })

    test('Nouvelle version et clôture : avertissements sans chiffre', async ({ page }) => {
      await page.addInitScript(setVotersFault, true)
      await openDecision(page, IDS.rankingVoted, 'Ordre de la setlist acoustique')
      await expect(page.getByTestId('decision-participation-error')).toBeVisible()

      await page.getByTestId('add-version').click()
      const warning = page.getByTestId('version-votes-reset-warning')
      await expect(warning).toContainText(
        'Des votes ont peut-être déjà été enregistrés : ceux qui ont voté devront revoter.'
      )
      await expect(warning).not.toContainText(/\d/)
      await page.getByRole('button', { name: 'Publier la version 2' }).click()
      const confirm = page.getByRole('alertdialog')
      await expect(confirm).toContainText('Remettre les votes à zéro ?')
      await expect(confirm).toContainText('Des votes ont peut-être déjà été enregistrés : ils seront effacés.')
      await confirm.getByRole('button', { name: 'Annuler' }).click()

      await page.goto(`/decisions/${IDS.rankingVoted}?__e2e`)
      await page.getByRole('button', { name: "Plus d'actions" }).click()
      await page.getByRole('menuitem', { name: 'Clôturer' }).click()
      await expect(page.getByRole('alertdialog')).toContainText(
        "Impossible de vérifier qui n'a pas encore voté. Clôturer quand même ?"
      )
    })

    test('Liste : pas de compteur sur les cartes lot 6 nominatives ouvertes, les autres le gardent', async ({
      page,
    }) => {
      await page.addInitScript(setVotersFault, true)
      await page.goto('/decisions?__e2e')
      const card = (title: string) => page.locator('a').filter({ hasText: title })
      await expect(card('Ordre de la setlist acoustique')).toBeVisible()
      await expect(card('Ordre de la setlist acoustique')).not.toContainText('ont voté')
      await expect(card('Salle de la soirée de lancement')).not.toContainText('ont voté')
      await expect(page.locator('main a').filter({ hasText: 'ont voté' }).first()).toBeVisible()
    })
  })
})

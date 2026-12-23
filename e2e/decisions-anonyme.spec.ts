import { test, expect, type ConsoleMessage, type Page } from '@playwright/test'

// BAR-412 : vote anonyme du lot 5 — specs E2E du plan de test (§2, scénarios 1 à 11).
// Données : harnais `?__e2e` (src/lib/e2e-decisions.ts), sans Supabase, dates figées dans
// l'amorce (BAR-215). États : S1 ouverte avant vote, S2 ouverte après vote, S3 close ≥ 3
// votants, S4 close < 3 votants (BAR-413).
// Le harnais ne calcule aucun verdict : celui à 3 votants ou plus est couvert par les tests
// SQL (C6, C7), les attaques A16 et A18 et la recette sur la base de test.

const IDS = {
  openChoice: 'e2e-anon-choix', // S1, Choisir une option, aucune participation
  voted: 'e2e-anon-vote', // S2
  closed: 'e2e-anon-close', // S3
  withheld: 'e2e-anon-close-2', // S4
  twoVotes: 'e2e-anon-2votes', // ouverte, 2 participations sans le membre connecté
} as const

const HARNESS_KEY = 'bm_e2e_decisions'
const NOTICE =
  "Vote anonyme : personne ne voit votre choix dans l'application, administrateurs compris. Seuls la participation et le résultat final sont affichés, après la clôture. Les commentaires restent signés."

async function reset(page: Page) {
  await page.goto('/?__e2e')
  await page.evaluate(() => window.localStorage.clear())
}

async function openDecision(page: Page, id: string) {
  await page.goto(`/decisions/${id}?__e2e`)
  await expect(page.getByTestId('anonymous-notice')).toBeVisible()
}

/** Participations du harnais (le « serveur » en E2E) pour une décision. */
async function participations(page: Page, decisionId: string): Promise<string[]> {
  return page.evaluate(
    ([key, id]) => {
      const db = JSON.parse(window.localStorage.getItem(key) ?? '{}') as {
        participations?: Array<{ decision_id: string; voter_email: string }>
      }
      return (db.participations ?? []).filter((p) => p.decision_id === id).map((p) => p.voter_email)
    },
    [HARNESS_KEY, decisionId] as const
  )
}

/** Identifiant de l'option n° `index` d'une décision, dans l'ordre d'affichage. */
async function optionId(page: Page, decisionId: string, index: number): Promise<string> {
  return page.evaluate(
    ([key, id, i]) => {
      const db = JSON.parse(window.localStorage.getItem(key) ?? '{}') as {
        options: Array<{ id: string; decision_id: string; position: number }>
      }
      return db.options.filter((o) => o.decision_id === id).sort((a, b) => a.position - b.position)[i as number].id
    },
    [HARNESS_KEY, decisionId, index] as const
  )
}

/** Cible tactile d'au moins 44 px (mobile-first). */
async function expectTouchTarget(page: Page, testId: string) {
  const box = await page.getByTestId(testId).first().boundingBox()
  expect(box, testId).not.toBeNull()
  expect(box!.height, testId).toBeGreaterThanOrEqual(44)
}

/** Compose puis envoie un bulletin « Choisir une option » (index de l'option). */
async function voteChoice(page: Page, index: number) {
  await page.getByTestId(`ballot-option-${index}`).click()
  await page.getByTestId('ballot-submit').click()
  await expect(page.getByTestId('anonymous-confirm-sheet')).toBeVisible()
  await page.getByTestId('ballot-confirm-send').click()
}

/**
 * Tout ce que l'écran laisse côté navigateur, hors serveur simulé : DOM (attributs compris),
 * URL, état d'historique, stockages, IndexedDB, Cache Storage. Sert à E2E 7 et 10.
 */
async function clientTraces(page: Page): Promise<string> {
  return `${await page.content()}\n${await storageTraces(page)}`
}

/** URL, historique, stockages, IndexedDB et Cache Storage (sans le DOM). */
async function storageTraces(page: Page): Promise<string> {
  return page.evaluate(async (harnessKey) => {
    const dump = (s: Storage) =>
      Object.keys(s)
        .filter((k) => k !== harnessKey)
        .map((k) => `${k}=${s.getItem(k)}`)
        .join('\n')
    const idb: string[] = []
    for (const info of (await indexedDB.databases?.()) ?? []) {
      if (!info.name) continue
      idb.push(`idb:${info.name}`)
      const db = await new Promise<IDBDatabase>((ok, ko) => {
        const r = indexedDB.open(info.name!)
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
      for (const store of Array.from(db.objectStoreNames)) {
        const all = await new Promise<unknown[]>((ok) => {
          const r = db.transaction(store, 'readonly').objectStore(store).getAll()
          r.onsuccess = () => ok(r.result)
          r.onerror = () => ok([])
        })
        idb.push(`${store}:${JSON.stringify(all)}`)
      }
      db.close()
    }
    const caches_: string[] = []
    if ('caches' in window) {
      for (const name of await caches.keys()) {
        const c = await caches.open(name)
        for (const req of await c.keys()) {
          const res = await c.match(req)
          caches_.push(`${name}:${req.url}:${res ? await res.clone().text() : ''}`)
        }
      }
    }
    return [
      `url=${location.href}`,
      `history=${JSON.stringify(history.state)}`,
      dump(localStorage),
      dump(sessionStorage),
      ...idb,
      ...caches_,
    ].join('\n')
  }, HARNESS_KEY)
}

test.describe('Décisions — vote anonyme (lot 5, E2E mode)', () => {
  // Téléphone de référence, hors de France : les dates restent à l'heure de Paris (BAR-35).
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, timezoneId: 'America/Los_Angeles' })

  test.beforeEach(async ({ page }) => {
    await reset(page)
  })

  test('E2E 1 — création anonyme : bandeau mot pour mot, 🔒 dans la fiche et la liste', async ({ page }) => {
    await page.goto('/decisions/new?__e2e')
    await page.getByTestId('decision-new-title').fill('On prend un ingé son ?')
    await page.getByTestId('decision-template-binary').click()
    await page.getByTestId('decision-system-approve_reject').click()
    await expect(page.getByTestId('decision-privacy-nominative')).toHaveAttribute('aria-checked', 'true')
    await expectTouchTarget(page, 'decision-privacy-anonymous')
    await page.getByTestId('decision-privacy-anonymous').click()
    await expect(page.getByTestId('decision-privacy-anonymous')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('decision-new-privacy')).toContainText('Ce choix est verrouillé dès le premier vote.')
    await page.getByTestId('decision-publish').click()

    await expect(page).toHaveURL(/\/decisions\/(?!new)[^/]+$/)
    await expect(page.getByTestId('anonymous-notice')).toHaveText(NOTICE)
    await expect(page.locator('main h1')).toHaveText('On prend un ingé son ?')
    await expect(page.getByTestId('decision-privacy').first()).toContainText('Anonyme')
    await expect(page.getByTestId('anonymous-ballot')).toBeVisible()

    await page.goto('/decisions?__e2e')
    const card = page.locator('a, [role="link"], article').filter({ hasText: 'On prend un ingé son ?' }).first()
    await expect(card).toContainText('Anonyme')
  })

  test('E2E 2 — vote : avertissement avant l’envoi, « Tu as voté. », rien à modifier, même après rechargement', async ({
    page,
  }) => {
    await openDecision(page, IDS.openChoice)
    await expect(page.getByTestId('anonymous-final-hint')).toHaveText('Une fois envoyé, ton vote ne pourra plus être modifié.')
    await page.getByTestId('ballot-option-1').click()
    await page.getByTestId('ballot-submit').click()
    const sheet = page.getByTestId('anonymous-confirm-sheet')
    await expect(sheet).toContainText('Envoyer ton vote ?')
    await expect(sheet).toContainText('Ton vote est définitif')
    await page.getByTestId('ballot-confirm-send').click()

    const sent = page.getByTestId('anonymous-vote-sent')
    await expect(sent).toContainText('Tu as voté.')
    await expect(sent).toContainText('Il ne peut plus être modifié.')
    await expect(sent).not.toContainText('Hors Saison')
    await expect(page.getByTestId('ballot-submit')).toHaveCount(0)
    await expect(page.getByTestId('ballot-choice')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Modifier|Retirer/ })).toHaveCount(0)
    expect(await participations(page, IDS.openChoice)).toHaveLength(1)

    await page.reload()
    await expect(page.getByTestId('anonymous-vote-sent')).toContainText('Tu as voté.')
    await expect(page.getByTestId('ballot-choice')).toHaveCount(0)
    await expect(page.locator('[aria-checked="true"]')).toHaveCount(0)
  })

  test('E2E 2 bis — S2 : déjà voté, le bulletin ne revient pas', async ({ page }) => {
    await openDecision(page, IDS.voted)
    await expect(page.getByTestId('anonymous-vote-sent')).toContainText('Tu as voté.')
    await expect(page.getByTestId('ballot-submit')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Approuver|Refuser|S'abstenir/ })).toHaveCount(0)
  })

  test('E2E 3 — résultat caché avant la clôture : participation seule, aucun compteur', async ({ page }) => {
    await openDecision(page, IDS.voted)
    await expect(page.getByTestId('participation-count')).toContainText('2/5 ont voté')
    await expect(page.getByTestId('anonymous-result-pending')).toContainText('Résultat affiché après la clôture.')
    await expect(page.getByTestId('anonymous-result-pending')).toContainText('Il faut au moins 3 votants')
    for (const id of ['vote-results', 'option-results', 'option-result-row', 'decision-verdict', 'verdict-headline']) {
      await expect(page.getByTestId(id)).toHaveCount(0)
    }
    await expect(page.locator('main')).not.toContainText(/Approuvé|Rejeté|\d+ Pour|\d+ Contre|\d+ voix/)
  })

  test('E2E 4 — S3, close à 3 votants : verdict et détail par option publiés', async ({ page }) => {
    await openDecision(page, IDS.closed)
    await expect(page.getByTestId('verdict-headline')).toContainText('Retenu : sam. 17 avr.')
    await expect(page.getByTestId('option-result-row')).toHaveCount(2)
    await expect(page.getByTestId('option-results')).toContainText('3 votants sur 5 membres')
    await expect(page.getByTestId('anonymous-vote-closed')).toContainText('Vote clos — tu as voté.')
    await expect(page.getByTestId('anonymous-ballot')).toHaveCount(0)
  })

  test('E2E 5 — S4, close sous le seuil : « Pas de résultat publié », badge « Sans résultat », jamais « Rejeté »', async ({
    page,
  }) => {
    await openDecision(page, IDS.withheld)
    await expect(page.getByTestId('verdict-headline')).toHaveText('Pas de résultat publié')
    await expect(page.getByTestId('verdict-summary')).toContainText('(2 sur 5)')
    await expect(page.getByTestId('option-results')).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText(/Rejeté|Approuvé/)

    await page.goto('/decisions?__e2e')
    await page.getByRole('button', { name: /Clôturées/ }).click()
    const card = page.locator('#decisions-closed-list > *').filter({ hasText: 'On joue au festival de juin ?' })
    await expect(card.getByTestId('decision-card-verdict')).toHaveText('Sans résultat')
    await expect(card).not.toContainText('Rejeté')
  })

  test('E2E 6 — mobile : cibles ≥ 44 px, thème sombre, double tap sur « Envoyer » = un seul vote', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.evaluate(() => window.localStorage.setItem('theme', 'dark'))
    await openDecision(page, IDS.openChoice)
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    for (const id of ['ballot-option-0', 'ballot-option-1', 'ballot-option-2', 'ballot-submit']) await expectTouchTarget(page, id)
    await page.getByTestId('ballot-option-0').click()
    await page.getByTestId('ballot-submit').click()
    await expectTouchTarget(page, 'ballot-confirm-send')
    await page.getByTestId('ballot-confirm-send').dblclick()
    await expect(page.getByTestId('anonymous-vote-sent')).toContainText('Tu as voté.')
    await expect(page.getByTestId('anonymous-send-error')).toHaveCount(0)
    expect(await participations(page, IDS.openChoice)).toHaveLength(1)
  })

  test('E2E 7 — aucune valeur après l’envoi : DOM, URL, historique, toasts, stockages, console', async ({ page }) => {
    const consoleLines: string[] = []
    page.on('console', (m: ConsoleMessage) => consoleLines.push(m.text()))
    page.on('pageerror', (e) => consoleLines.push(String(e)))
    const toasts: string[] = []

    await openDecision(page, IDS.openChoice)
    const marker = await optionId(page, IDS.openChoice, 2) // « Les Grandes Marées »
    await voteChoice(page, 2)
    await expect(page.getByTestId('anonymous-vote-sent')).toBeVisible()
    toasts.push(...(await page.locator('[role="status"], [data-sonner-toast], li[role="status"]').allInnerTexts()))

    const check = async (where: string) => {
      const traces = await clientTraces(page)
      expect(traces, `${where} : id de l'option choisie`).not.toContain(marker)
      expect(traces, `${where} : libellé de l'option choisie`).not.toContain('Grandes Marées')
      expect(await page.locator('[aria-checked="true"], [aria-pressed="true"], [aria-selected="true"]').count(), where).toBe(0)
    }
    await check('fiche')
    await page.reload()
    await expect(page.getByTestId('anonymous-vote-sent')).toBeVisible()
    await check('fiche rechargée')

    await page.goto('/decisions?__e2e')
    await expect(page.getByText('Nom de la tournée')).toBeVisible()
    await check('liste')

    for (const t of toasts) expect(t).not.toContain('Grandes Marées')
    for (const line of consoleLines) {
      expect(line).not.toContain(marker)
      expect(line).not.toContain('Grandes Marées')
    }
  })

  test('E2E 8 — réponse perdue, vote enregistré : « Tu as voté. » sans erreur', async ({ page }) => {
    await openDecision(page, IDS.openChoice)
    await page.evaluate(() => {
      window.__e2eAnonymousFault = 'lost_response'
    })
    await voteChoice(page, 0)
    await expect(page.getByTestId('anonymous-vote-sent')).toContainText('Tu as voté.')
    await expect(page.getByTestId('anonymous-send-error')).toHaveCount(0)
    expect(await participations(page, IDS.openChoice)).toHaveLength(1)
  })

  test('E2E 8 bis — réponse perdue et relecture impossible : « Réessayer » mène à « Tu as voté. »', async ({ page }) => {
    await openDecision(page, IDS.openChoice)
    await page.evaluate(() => {
      window.__e2eAnonymousFault = 'lost_response_offline'
    })
    await voteChoice(page, 0)
    await expect(page.getByTestId('anonymous-send-error')).toContainText('Pas de connexion')
    await expectTouchTarget(page, 'vote-retry')
    expect(await participations(page, IDS.openChoice)).toHaveLength(1)

    await page.getByTestId('vote-retry').click()
    await page.getByTestId('ballot-confirm-send').click()
    await expect(page.getByTestId('anonymous-vote-sent')).toContainText('Tu as voté.')
    await expect(page.getByTestId('anonymous-send-error')).toHaveCount(0)
    expect(await participations(page, IDS.openChoice)).toHaveLength(1)
  })

  test('E2E 8 ter — la base répond « déjà voté » : « Tu as voté. », pas une erreur', async ({ page }) => {
    await openDecision(page, IDS.openChoice)
    await page.evaluate(() => {
      window.__e2eAnonymousFault = 'already_voted'
    })
    await voteChoice(page, 1)
    await expect(page.getByTestId('anonymous-vote-sent')).toContainText('Tu as voté.')
    await expect(page.getByTestId('anonymous-send-error')).toHaveCount(0)
  })

  test('E2E 9 — version : possible avant le 1er vote, verrouillée dès le 1er vote', async ({ page }) => {
    await openDecision(page, IDS.openChoice)
    await expect(page.getByTestId('add-version')).toBeVisible()
    await expect(page.getByTestId('version-locked-anonymous')).toHaveCount(0)

    await voteChoice(page, 0)
    await expect(page.getByTestId('anonymous-vote-sent')).toBeVisible()
    await page.reload()
    await expect(page.getByTestId('add-version')).toHaveCount(0)
    await expect(page.getByTestId('version-locked-anonymous')).toHaveText(
      'Vote anonyme en cours : pour changer le contenu, clôture cette décision et crée-en une nouvelle.'
    )
  })

  test('E2E 10 — C9 : hors ligne, envoi refusé et rien mis en file ; aucune copie locale', async ({ page, context }) => {
    await openDecision(page, IDS.openChoice)
    const marker = await optionId(page, IDS.openChoice, 2)
    await page.getByTestId('ballot-option-2').click()
    await page.getByTestId('ballot-submit').click()

    await context.setOffline(true)
    await page.getByTestId('ballot-confirm-send').click()
    const error = page.getByTestId('anonymous-send-error')
    await expect(error).toContainText('Pas de connexion')
    await expect(error).not.toContainText(/enregistré|plus tard/)
    await expect(page.getByTestId('anonymous-vote-sent')).toHaveCount(0)
    expect(await participations(page, IDS.openChoice)).toHaveLength(0)
    // Le bulletin est encore affiché (libellés visibles) : seuls les stockages sont fouillés ici.
    const offlineTraces = await storageTraces(page)
    expect(offlineTraces).not.toContain(marker)
    expect(offlineTraces).not.toContain('Grandes Marées')

    // Retour du réseau : rien ne part tout seul (aucune file), le bulletin attend « Réessayer ».
    await context.setOffline(false)
    // Attente fixe voulue (plan de test §2, E2E 10 : « retour du réseau + 5 s ») : on prouve
    // qu'AUCUNE requête ne part seule. Une attente conditionnelle viderait le test de son sens.
    await page.waitForTimeout(5000)
    expect(await participations(page, IDS.openChoice)).toHaveLength(0)
    await expect(page.getByTestId('anonymous-vote-sent')).toHaveCount(0)

    await page.getByTestId('vote-retry').click()
    await page.getByTestId('ballot-confirm-send').click()
    await expect(page.getByTestId('anonymous-vote-sent')).toContainText('Tu as voté.')
    expect(await participations(page, IDS.openChoice)).toHaveLength(1)
    const traces = await clientTraces(page)
    expect(traces).not.toContain(marker)
    expect(traces).not.toContain('Grandes Marées')
  })

  test('E2E 11 — clôture à la main sous le seuil : sans résultat, jamais « Rejeté »', async ({ page }) => {
    await openDecision(page, IDS.twoVotes)
    await page.getByRole('button', { name: "Plus d'actions" }).click()
    await page.getByRole('menuitem', { name: 'Clôturer' }).click()
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await expect(dialog).toContainText('Clôturer sans résultat ?')
    await dialog.getByRole('button', { name: 'Clôturer sans résultat' }).click()

    await expect(page.getByTestId('verdict-headline')).toHaveText('Pas de résultat publié')
    await expect(page.getByTestId('anonymous-ballot')).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText(/Rejeté|Approuvé|Retenu/)

    await page.goto('/decisions?__e2e')
    await page.getByRole('button', { name: /Clôturées/ }).click()
    const card = page.locator('#decisions-closed-list > *').filter({ hasText: 'Tenue de scène' })
    await expect(card.getByTestId('decision-card-verdict')).toHaveText('Sans résultat')
    await expect(card).not.toContainText('Rejeté')
  })
})

import { test, expect } from '@playwright/test'

test.describe('Authentication (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('login redirects to concerts in E2E mode', async ({ page }) => {
    await page.goto('/login?__e2e')
    await expect(page).toHaveURL(/\/concerts\??/) 
    await expect(page.getByRole('heading', { name: 'Concerts' })).toBeVisible()
  })

  test('protected routes are accessible in E2E mode', async ({ page }) => {
    const routes = ['/concerts', '/equipment', '/calendar', '/map', '/contacts', '/venues', '/settings']
    for (const route of routes) {
      await page.goto(`${route}?__e2e`)
      await expect(page).not.toHaveURL(/\/login$/)
    }
  })

  // BAR-1182 : session ouverte par un lien « mot de passe oublié ». Dans le harnais, le lien est
  // simulé par la clé que pose l'appli à son ouverture (src/lib/auth-links.ts).
  test('password recovery: new-password screen first, then the app (BAR-1182)', async ({ page }) => {
    await page.evaluate(() => window.sessionStorage.setItem('bm:password-recovery', '1'))
    // Lien renvoyé vers une page de l'appli (adresse de retour non autorisée) : écran du nouveau mot de passe.
    await page.goto('/concerts?__e2e')
    await expect(page).toHaveURL(/\/reset-password$/)
    await expect(page.getByRole('heading', { name: 'Nouveau mot de passe' })).toBeVisible()

    // Règles du profil : refus local avant tout envoi.
    await page.getByTestId('reset-password-next').fill('court')
    await page.getByTestId('reset-password-confirm').fill('court')
    await page.getByTestId('reset-password-save').click()
    await expect(page.getByText('Au moins 8 caractères.', { exact: true })).toBeVisible()
    await expect(page).toHaveURL(/\/reset-password$/)

    await page.getByTestId('reset-password-next').fill('Scene-2027!')
    await page.getByTestId('reset-password-confirm').fill('Scene-2027!')
    await page.getByTestId('reset-password-save').click()
    await expect(page).toHaveURL(/\/concerts$/)
    await expect(page.getByRole('heading', { name: 'Concerts' })).toBeVisible()
    await expect(page.getByTestId('toast').getByText('Mot de passe changé. Vos autres appareils sont déconnectés.')).toBeVisible()

    // Parcours terminé : l'appli ne ramène plus à l'écran.
    await page.goto('/equipment?__e2e')
    await expect(page).toHaveURL(/\/equipment/)
  })

  test('reset-password without a recovery link: no form, continue to the app (BAR-1182)', async ({ page }) => {
    await page.goto('/reset-password?__e2e')
    await expect(page.getByRole('heading', { name: 'Ce lien n’est plus valide' })).toBeVisible()
    await expect(page.getByTestId('reset-password-form')).toHaveCount(0)
    await page.getByTestId('reset-password-continue').click()
    await expect(page).toHaveURL(/\/concerts$/)
  })

  test('access denied page renders', async ({ page }) => {
    await page.goto('/access-denied?__e2e')
    await expect(page.getByRole('heading', { name: 'Accès refusé' })).toBeVisible()
  })

  test('bottom navigation is visible on mobile app pages', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('/concerts?__e2e')
    // Deux <nav> existent (DesktopNav masquée sous md, MobileNav) : on cible la barre du bas.
    const mobileNav = page.getByRole('navigation', { name: 'Navigation mobile' })
    await expect(mobileNav).toBeVisible()
    await expect(mobileNav.getByRole('link', { name: 'Concerts' })).toBeVisible()
  })

  test('bottom navigation: no tab is cut at 360 and 390 px (BAR-406)', async ({ page }) => {
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/concerts?__e2e')
      const mobileNav = page.getByRole('navigation', { name: 'Navigation mobile' })
      await expect(mobileNav).toBeVisible()
      // Zone visible des onglets : le conteneur défilant, entre les deux flèches.
      const area = (await page.getByTestId('mobile-nav-scroller').boundingBox())!
      const links = mobileNav.getByRole('link')
      const count = await links.count()
      let whole = 0
      for (let i = 0; i < count; i++) {
        const box = (await links.nth(i).boundingBox())!
        const shown = Math.max(0, Math.min(box.x + box.width, area.x + area.width) - Math.max(box.x, area.x))
        // Chaque onglet est soit entier, soit entièrement masqué : jamais coupé.
        // Tolérance de 1 px : largeurs fractionnaires (20 % de 328 px = 65,6 px à 360 px).
        const hidden = shown < 1
        expect(hidden || Math.abs(shown - box.width) < 1, `onglet ${i + 1} à ${width} px (${shown.toFixed(2)} px visibles)`).toBe(true)
        if (!hidden) whole++
      }
      expect(whole, `onglets visibles à ${width} px`).toBe(5)
      await expect(page.getByTestId('mobile-nav-more-after')).toHaveAttribute('data-visible', 'true')
    }
  })

  test('bottom navigation: active tab is scrolled into view on direct open (BAR-432)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    for (const [route, label] of [['/map', 'Carte'], ['/settings', 'Paramètres']] as const) {
      await page.goto(`${route}?__e2e`)
      const mobileNav = page.getByRole('navigation', { name: 'Navigation mobile' })
      const active = mobileNav.getByRole('link', { name: label })
      await expect(active).toHaveAttribute('aria-current', 'page')
      // Onglet actif entièrement dans la zone visible (1 px de tolérance, largeurs fractionnaires).
      await expect
        .poll(async () => {
          const area = (await page.getByTestId('mobile-nav-scroller').boundingBox())!
          const box = (await active.boundingBox())!
          return box.x >= area.x - 1 && box.x + box.width <= area.x + area.width + 1
        }, { message: `onglet « ${label} » visible sur ${route}` })
        .toBe(true)
      // Deuxième écran : des onglets sont masqués à gauche, aucun à droite.
      await expect(page.getByTestId('mobile-nav-more-before')).toHaveAttribute('data-visible', 'true')
      await expect(page.getByTestId('mobile-nav-more-after')).toHaveAttribute('data-visible', 'false')
    }
  })
})

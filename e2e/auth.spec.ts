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
})

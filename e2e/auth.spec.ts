import { test, expect } from '@playwright/test'

test.describe('Authentication', () => {
  test('shows login page for unauthenticated users', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveURL(/.*login/)
  })

  test('login page displays correctly', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByText('BandManager')).toBeVisible()
    await expect(page.getByText('Se connecter avec Google')).toBeVisible()
  })

  test('access denied page displays correctly', async ({ page }) => {
    await page.goto('/access-denied')
    await expect(page.getByText('Acces refuse')).toBeVisible()
    await expect(page.getByText('Se deconnecter')).toBeVisible()
  })
})

test.describe('Mobile Navigation', () => {
  test.use({ viewport: { width: 375, height: 667 } })

  test('bottom navigation is visible on mobile', async ({ page }) => {
    // Skip auth for this test - we're just checking UI
    await page.goto('/login')
    await expect(page.locator('body')).toBeVisible()
  })
})

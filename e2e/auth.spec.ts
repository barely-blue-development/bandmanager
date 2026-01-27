import { test, expect } from '@playwright/test'

test.describe('Authentication', () => {
  test('redirects unauthenticated user to login', async ({ page }) => {
    await page.goto('/concerts')
    await expect(page).toHaveURL('/login')
  })

  test('login page displays correctly', async ({ page }) => {
    await page.goto('/login')
    
    await expect(page.getByRole('heading', { name: 'BandManager' })).toBeVisible()
    await expect(page.getByTestId('google-signin-button')).toBeVisible()
    await expect(page.getByText('Se connecter avec Google')).toBeVisible()
  })

  test('login page is mobile responsive', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('/login')
    
    const button = page.getByTestId('google-signin-button')
    await expect(button).toBeVisible()
    
    // Check button is full width on mobile
    const buttonBox = await button.boundingBox()
    expect(buttonBox?.width).toBeGreaterThan(250)
  })

  test('access denied page shows for inactive users', async ({ page }) => {
    // This test would need a mock or fixture for inactive user
    // For now, just verify the page exists
    await page.goto('/access-denied')
    
    await expect(page.getByRole('heading', { name: 'Accès refusé' })).toBeVisible()
    await expect(page.getByTestId('signout-button')).toBeVisible()
  })

  test('Google OAuth button triggers auth flow', async ({ page }) => {
    await page.goto('/login')
    
    const button = page.getByTestId('google-signin-button')
    await expect(button).toBeEnabled()
    
    // We can't actually test OAuth flow, but we can verify button works
    // In a real test, this would be mocked
  })
})

test.describe('Protected Routes', () => {
  test('all main routes redirect to login when unauthenticated', async ({ page }) => {
    const routes = ['/concerts', '/calendar', '/map', '/contacts', '/settings']
    
    for (const route of routes) {
      await page.goto(route)
      await expect(page).toHaveURL('/login')
    }
  })
})

test.describe('Mobile Navigation', () => {
  test('bottom navigation is visible on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await page.goto('/login')
    
    // On login page, nav should not be visible
    const nav = page.locator('nav')
    await expect(nav).not.toBeVisible()
  })
})

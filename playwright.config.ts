import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'Mobile Chrome',
      use: { ...devices['Pixel 5'] },
    },
  ],
  webServer: {
    command: 'npm run dev',
    // BAR-74 : les runs d'agent exportent NODE_ENV=production, ce qui met
    // import.meta.env.DEV à false et désactive le harnais e2e (src/lib/e2e.ts).
    // On force le mode développement pour le seul serveur de test.
    env: { NODE_ENV: 'development' },
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
  },
})

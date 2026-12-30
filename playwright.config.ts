import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  // BAR-1019 : sans police locale, Chromium ignore la saisie ; on s'arrête avant les tests.
  globalSetup: './e2e/global-setup.ts',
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
    // BAR-93 : sans .env (runs d'agent, CI), src/lib/supabase.ts plante au
    // chargement. Valeurs factices NON secrètes par défaut (URL locale de
    // `supabase start`) ; une vraie valeur dans l'environnement reste prioritaire.
    env: {
      NODE_ENV: 'development',
      VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY ?? 'e2e-placeholder-anon-key',
    },
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env.CI,
  },
})

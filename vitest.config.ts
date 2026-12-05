import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'
import type { Plugin } from 'vite'

// Les fonctions edge (Deno) importent des spécificateurs jsr:, npm: et
// https://esm.sh/ que Vite ne sait pas résoudre. On les remplace par des modules
// virtuels vides ; les tests qui chargent une fonction edge les mockent (vi.mock).
const DENO_SPECIFIER = /^(jsr:|npm:|https:\/\/esm\.sh\/)/
const denoSpecifiers: Plugin = {
  name: 'deno-specifiers',
  enforce: 'pre',
  resolveId(id) {
    return DENO_SPECIFIER.test(id) ? `\0deno:${id}` : null
  },
  load(id) {
    return id.startsWith('\0deno:') ? 'export {}' : null
  },
}

export default defineConfig({
  plugins: [react(), denoSpecifiers],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'supabase/functions/_shared/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/test/**', 'src/**/*.d.ts', 'src/main.tsx'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})

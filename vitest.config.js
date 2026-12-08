import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
// Les fonctions edge (Deno) importent des spécificateurs jsr:, npm: et
// https://esm.sh/ que Vite ne sait pas résoudre. On les remplace par des modules
// virtuels vides ; les tests qui chargent une fonction edge les mockent (vi.mock).
var DENO_SPECIFIER = /^(jsr:|npm:|https:\/\/esm\.sh\/)/;
var denoSpecifiers = {
    name: 'deno-specifiers',
    enforce: 'pre',
    resolveId: function (id) {
        return DENO_SPECIFIER.test(id) ? "\0deno:".concat(id) : null;
    },
    load: function (id) {
        return id.startsWith('\0deno:') ? 'export {}' : null;
    },
};
// Les tests doivent toujours tourner en mode "test", même si NODE_ENV=production
// est défini dans l'environnement (CI, shell, agent). Sinon React charge son build
// de production (pas de `act`) et Vite fixe import.meta.env.DEV=false, ce qui
// désactive le mode E2E mocké (src/lib/e2e.ts) et provoque de vrais appels réseau
// (erreur « Expected signal to be an instance of AbortSignal »).
process.env.NODE_ENV = 'test';
export default defineConfig({
    plugins: [react(), denoSpecifiers],
    // Constantes de build (voir vite.config.ts).
    define: {
        __BUILD_ID__: JSON.stringify('test'),
        __APP_BUILD_INFO__: JSON.stringify({
            version: '0.0.0+test',
            semver: '0.0.0',
            commit: 'test',
            branch: 'test',
            environment: 'test',
            builtAt: '2026-01-01T12:00:00.000Z',
            commitUrl: null,
        }),
    },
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
});

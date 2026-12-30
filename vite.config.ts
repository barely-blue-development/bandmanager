import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import { execSync } from 'child_process'
import { readFileSync } from 'fs'
import { computeBuildInfo } from './src/lib/build-info'

// Version affichée dans Paramètres › À propos (BAR-37) : `<package.json>+<commit>`.
// Chaque commit déployé change automatiquement ce numéro, ce qui permet de
// vérifier sur un téléphone quelle version de l'app tourne réellement (et pas
// une ancienne version servie par le cache du service worker, BAR-33).
// Le SHA du commit est public (il figure dans l'URL de la preview), ce n'est pas un secret.
function git(cmd: string): string | null {
  try {
    return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || null
  } catch {
    return null
  }
}

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as { version: string }
const BUILD_INFO = computeBuildInfo(
  pkg.version,
  process.env,
  // Hors Vercel seulement : sur Vercel les variables VERCEL_GIT_* font foi.
  process.env.VERCEL_GIT_COMMIT_SHA
    ? {}
    : { sha: git('rev-parse HEAD'), branch: git('rev-parse --abbrev-ref HEAD') },
)

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_INFO.commit),
    __APP_BUILD_INFO__: JSON.stringify(BUILD_INFO),
  },
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      includeAssets: ['vite.svg', 'icons/*.png'],
      manifest: {
        name: 'Band Manager',
        short_name: 'Band Manager',
        description: 'Gestion de groupes musicaux',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {
            src: '/icons/icon-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/icons/icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        // Polices latin-ext (BAR-1192, src/fonts.css) : téléchargées seulement si une page affiche
        // un de leurs caractères, puis gardées hors ligne par src/sw.ts. Les précacher ferait
        // télécharger environ 290 Ko à chaque téléphone pour des caractères rares.
        // `**/node_modules/**/*` : valeur par défaut de Workbox, remplacée par cette option.
        globIgnores: ['**/node_modules/**/*', '**/*-latin-ext-*.woff2'],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    target: 'esnext',
    minify: 'esbuild',
    rollupOptions: {
      output: {
        // Dépendances lourdes, stables et nécessaires dès l'accueil isolées dans leurs propres chunks :
        // elles restent en cache entre deux déploiements du code applicatif (BAR-9).
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom|@remix-run)[\\/]/.test(id)) {
            return 'vendor-react'
          }
          if (id.includes('@supabase')) return 'vendor-supabase'
          if (id.includes('@radix-ui') || id.includes('@floating-ui')) return 'vendor-radix'
          // recharts, date-fns, @dnd-kit… ne sont PAS forcés dans un chunk manuel :
          // Rollup y attirerait des petites dépendances partagées (clsx…) et les
          // ferait précharger dès l'accueil. Ils suivent les pages qui les importent.
          return undefined
        },
      },
    },
  },
})

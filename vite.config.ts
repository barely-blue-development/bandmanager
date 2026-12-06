import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

// Identifiant du build affiché dans Paramètres › À propos (BAR-33) : permet de
// vérifier sur un téléphone quelle version de l'app tourne réellement (et pas
// une ancienne version servie par le cache du service worker). Le SHA du commit
// est public (il figure dans l'URL de la preview), ce n'est pas un secret.
const BUILD_ID = (process.env.VERCEL_GIT_COMMIT_SHA ?? 'local').slice(0, 7)

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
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

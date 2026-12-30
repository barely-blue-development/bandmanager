/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_ANON_KEY: string
  readonly VITE_SUPABASE_PUBLISHABLE_API_KEY?: string
  readonly VITE_GOOGLE_CLIENT_ID: string
  readonly VITE_GOOGLE_MAPS_API_KEY?: string
  readonly VITE_APP_NAME?: string
  readonly VITE_APP_URL?: string
  /**
   * Bêta fermée (BAR-1186), non secrètes : adresses du formulaire « Un problème, une idée ? » et
   * de la mention « Conditions de la bêta », dans le menu « Bêta » de l'en-tête. `https://`
   * uniquement ; vide, absente ou autre valeur : pas de lien. Voir src/lib/beta-links.ts.
   */
  readonly VITE_BETA_FEEDBACK_URL?: string
  readonly VITE_BETA_TERMS_URL?: string
  readonly VITE_WEB_PUSH_PUBLIC_KEY?: string
  /**
   * Groupe de l'adresse en préversion et en local (slug, ex. `demo`), BAR-1173. Non secrète.
   * Ignorée sur `band-manager.org` et ses sous-domaines ; `?groupe=<slug>` l'emporte.
   */
  readonly VITE_BAND_SLUG?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** Commit du build (7 caractères) ou `local` hors Vercel. Défini dans vite.config.ts. */
declare const __BUILD_ID__: string

/** Version de l'app calculée au build (BAR-37). Voir src/lib/build-info.ts. */
declare const __APP_BUILD_INFO__: import('./lib/build-info').BuildInfo

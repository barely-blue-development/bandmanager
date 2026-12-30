/**
 * Polices servies par l'app (BAR-1192, déclarées dans src/fonts.css).
 *
 * Les fichiers latin sont précachés avec le reste de l'app. Les fichiers latin-ext ne le sont pas
 * (vite.config.ts) : le navigateur ne les demande que si une page affiche un de leurs caractères.
 * Le service worker les garde alors dans ce cache, pour qu'ils restent disponibles hors ligne.
 */
export const APP_FONTS_CACHE = 'app-fonts'

/**
 * Caches de polices qui ne servent plus : `google-fonts-cache` gardait les feuilles de style de
 * Google Fonts avant BAR-1192. Le service worker les supprime à son activation.
 */
export const OBSOLETE_FONT_CACHES: readonly string[] = ['google-fonts-cache']

/**
 * `true` pour un fichier de police servi par l'app elle-même (même origine).
 * Une police d'un autre domaine n'est jamais mise en cache par le service worker.
 */
export function isAppFontRequest(url: URL, destination: string, appOrigin: string): boolean {
  return destination === 'font' && url.origin === appOrigin
}

/**
 * Navigations que le service worker ne doit PAS servir avec l'`index.html`
 * précaché (BAR-9) : tout le reste est une route React de la SPA.
 */
export const NAVIGATION_DENYLIST: RegExp[] = [
  // Fonctions serveur éventuelles
  /^\/api\//,
  // Fichiers statiques (manifest, sw.js, icônes…) ouverts directement
  /\/[^/?]+\.[^/?]+$/,
]

/** `true` si une navigation vers `pathname` doit afficher l'app depuis le précache. */
export function isAppNavigation(pathname: string): boolean {
  return !NAVIGATION_DENYLIST.some((pattern) => pattern.test(pathname))
}

/**
 * BAR-335 : URL ouverte au clic sur une notification push.
 *
 * Seules les URL de la même origine que l'app sont acceptées. On résout la
 * valeur reçue dans le payload par rapport à l'origine de l'app, puis on compare
 * les origines : un simple `startsWith('/')` laisserait passer `//evil.example`
 * ou `/\evil.example`, que le navigateur interprète comme des URL externes.
 * Toute valeur invalide ou externe renvoie la racine de l'app.
 */
export function resolveNotificationTargetUrl(rawUrl: unknown, appOrigin: string): string {
  const fallback = new URL('/', appOrigin).href
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') return fallback

  let resolved: URL
  try {
    resolved = new URL(rawUrl, appOrigin)
  } catch {
    return fallback
  }

  if (resolved.origin !== new URL(appOrigin).origin) return fallback
  return resolved.href
}

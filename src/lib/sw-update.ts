/**
 * Recherche des mises à jour du service worker (BAR-33).
 *
 * Le navigateur ne vérifie `sw.js` qu'au chargement d'une page. Une PWA laissée
 * ouverte (ou relancée depuis l'écran d'accueil, servie par le cache) peut donc
 * rester sur une ancienne version pendant longtemps : c'est ce qui a faussé le
 * test mobile de BAR-33 (l'indicateur « Hors ligne » n'apparaissait pas).
 * On relance la vérification au retour sur l'app et toutes les heures.
 */

const UPDATE_INTERVAL_MS = 60 * 60 * 1000

export function watchServiceWorkerUpdates(
  registration: ServiceWorkerRegistration | undefined,
  win: Window = window,
  doc: Document = document
): () => void {
  if (!registration) return () => {}

  const check = () => {
    if (!win.navigator.onLine) return
    registration.update().catch(() => {
      // Hors ligne ou script inaccessible : on réessaiera à la prochaine occasion.
    })
  }
  const onVisible = () => {
    if (doc.visibilityState === 'visible') check()
  }

  doc.addEventListener('visibilitychange', onVisible)
  const timer = win.setInterval(check, UPDATE_INTERVAL_MS)

  return () => {
    doc.removeEventListener('visibilitychange', onVisible)
    win.clearInterval(timer)
  }
}

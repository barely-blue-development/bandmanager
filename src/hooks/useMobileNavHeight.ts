import { useCallback, useSyncExternalStore } from 'react'

/**
 * Hauteur de la barre de navigation du bas (MobileNav), bordure et zone de sécurité comprises,
 * en px. La barre la mesure et la publie. Les listes déroulantes (components/ui/select.tsx) la
 * réservent en bas de l'écran pour ne pas s'ouvrir sous la barre ni la recouvrir (BAR-1044).
 * Vaut 0 quand la barre n'est pas affichée : à partir de md (`md:hidden`) ou hors du Layout.
 */
let height = 0
const listeners = new Set<() => void>()

function publish(next: number) {
  if (next === height) return
  height = next
  listeners.forEach((listener) => listener())
}

function track(nav: HTMLElement): () => void {
  // Masquée (display: none), la barre mesure 0.
  const measure = () => publish(Math.ceil(nav.getBoundingClientRect().height))
  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(nav)
  // Passage du palier md : la barre disparaît ou revient quand la fenêtre change de taille.
  window.addEventListener('resize', measure)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', measure)
    publish(0)
  }
}

/** Ref à poser sur la barre du bas : sa hauteur est suivie tant qu'elle est affichée. */
export function useMobileNavRef() {
  return useCallback((nav: HTMLElement | null) => (nav ? track(nav) : undefined), [])
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const getHeight = () => height
const getServerHeight = () => 0

/** Hauteur actuelle de la barre du bas, en px, ou 0 quand elle n'est pas affichée. */
export function useMobileNavHeight(): number {
  return useSyncExternalStore(subscribe, getHeight, getServerHeight)
}

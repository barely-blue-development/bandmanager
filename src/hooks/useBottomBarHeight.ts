import { useCallback } from 'react'

/**
 * Hauteur de la barre d'action fixée en bas de l'écran (« Valider mon vote », « Tout est OK »),
 * posée sur <html>. Le conteneur des notifications (components/ui/toast.tsx) l'ajoute à sa
 * position basse : la notification s'affiche au-dessus de la barre au lieu de masquer son
 * bouton (BAR-406). Absente quand aucune barre fixe n'est affichée.
 */
export const BOTTOM_BAR_HEIGHT_VAR = '--bottom-bar-h'

// Une entrée par barre affichée ; s'il y en a plusieurs, la plus haute l'emporte.
const heights = new Map<HTMLElement, number>()

function publish() {
  const tallest = Math.max(0, ...heights.values())
  const style = document.documentElement.style
  if (tallest > 0) style.setProperty(BOTTOM_BAR_HEIGHT_VAR, `${Math.ceil(tallest)}px`)
  else style.removeProperty(BOTTOM_BAR_HEIGHT_VAR)
}

function track(bar: HTMLElement): () => void {
  // Seule une barre réellement fixe compte : la barre de vote reprend sa place dans la page
  // à partir de md, celle de « Tout est OK » à partir de lg.
  const measure = () => {
    heights.set(bar, getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().height : 0)
    publish()
  }
  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(bar)
  // Passage d'un palier (md, lg) : la barre change de position, pas forcément de taille.
  window.addEventListener('resize', measure)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', measure)
    heights.delete(bar)
    publish()
  }
}

/**
 * Ref à poser sur une barre d'action fixée en bas de l'écran : tant qu'elle est affichée, sa
 * hauteur est publiée dans `--bottom-bar-h` et suivie (ResizeObserver).
 */
export function useBottomBarHeight() {
  return useCallback((bar: HTMLElement | null) => (bar ? track(bar) : undefined), [])
}

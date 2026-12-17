import { useEffect, type ReactNode } from 'react'

import { useBottomBarHeight } from '@/hooks/useBottomBarHeight'

/**
 * Barre « Valider mon vote » (maquettes BAR-167 §3) : fixée en bas, au-dessus de la
 * navigation mobile ; reprend sa place sous le bulletin à partir de `md`. Partagée par
 * « Choisir une option » et le vote anonyme (spec Susan BAR-409 §4.2).
 */
export function BallotActionBar({ children }: { children: ReactNode }) {
  // Les notifications s'affichent au-dessus de la barre fixe, pas sur « Valider mon vote » (BAR-406).
  const actionBarRef = useBottomBarHeight()

  // La barre fixe ne doit pas masquer le champ focalisé (WCAG 2.4.11).
  useEffect(() => {
    const root = document.documentElement
    const previous = root.style.scrollPaddingBottom
    const previousPadding = document.body.style.paddingBottom
    root.style.scrollPaddingBottom = '12rem'
    // Réserve la hauteur de la barre fixe en bas de page (rien de masqué sous elle).
    document.body.style.paddingBottom = '8rem'
    return () => {
      root.style.scrollPaddingBottom = previous
      document.body.style.paddingBottom = previousPadding
    }
  }, [])

  return (
    <div
      ref={actionBarRef}
      className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 border-t border-border bg-background/95 px-4 pb-3 pt-3 backdrop-blur md:static md:z-auto md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none"
      data-testid="ballot-action-bar"
    >
      <div className="mx-auto max-w-2xl space-y-2 md:flex md:flex-col md:items-end">{children}</div>
    </div>
  )
}

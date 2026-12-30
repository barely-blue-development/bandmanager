import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useMobileNavRef } from '../../hooks/useMobileNavHeight'
import { cn } from '../../lib/utils'
import { navItems } from './nav-items'

/** Flèche décorative dans la marge : des onglets sont masqués de ce côté. */
function ScrollCue({ side, visible }: { side: 'before' | 'after'; visible: boolean }) {
  const Icon = side === 'before' ? ChevronLeft : ChevronRight
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none flex w-4 shrink-0 items-center justify-center text-muted-foreground transition-opacity',
        visible ? 'opacity-100' : 'opacity-0'
      )}
      data-testid={`mobile-nav-more-${side}`}
      data-visible={visible}
    >
      <Icon className="h-4 w-4" />
    </span>
  )
}

/** Mouvement réduit demandé dans les réglages du téléphone : pas de défilement animé. */
function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Barre du bas (téléphone, sous md). Les 10 onglets défilent par écrans entiers : 5 onglets
 * visibles (8 à partir de sm), largeur calculée sur celle de l'écran et défilement magnétique.
 * Aucun onglet n'est donc coupé au repos, quelle que soit la largeur (« Carte » l'était à
 * moitié à 390 px, BAR-406). Une flèche dans la marge signale les onglets masqués.
 * L'onglet actif reste visible : à l'ouverture d'une page, la barre défile jusqu'à lui (BAR-432).
 */
export function MobileNav() {
  const scroller = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ before: false, after: false })
  const { pathname } = useLocation()
  // Premier passage : ouverture de l'appli, d'un lien ou rechargement de la page.
  const opening = useRef(true)
  // Hauteur publiée pour les listes déroulantes, qui s'ouvrent au-dessus de la barre (BAR-1044).
  const navRef = useMobileNavRef()

  const update = useCallback(() => {
    const el = scroller.current
    if (!el) return
    // 1 px de tolérance : largeurs fractionnaires (20 % d'une largeur impaire).
    const before = el.scrollLeft > 1
    const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setMore((m) => (m.before === before && m.after === after ? m : { before, after }))
  }, [])

  useEffect(() => {
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [update])

  // Ouvert directement sur Carte, Finances, Contacts, Lieux ou Paramètres, l'onglet actif était
  // masqué : la barre ne disait plus où l'on est (R1 de Rached, BAR-429). Règles de Susan
  // (BAR-431) : à l'ouverture et à chaque changement de page, seulement si l'onglet actif n'est
  // pas entièrement visible ; il s'aligne à gauche (arrêt magnétique), sans dépasser la fin.
  // Effet de mise en page : le défilement a lieu avant l'affichage, sans écran intermédiaire.
  useLayoutEffect(() => {
    const el = scroller.current
    const animate = !opening.current && !prefersReducedMotion()
    opening.current = false
    const tab = el?.querySelector<HTMLElement>('a[aria-current="page"]')
    if (!el || !tab) return
    // Le conteneur est `relative` : offsetLeft est la position de l'onglet dans toute la barre.
    const start = tab.offsetLeft
    const end = start + tab.offsetWidth
    // Onglet entièrement visible (1 px de tolérance, comme `update`) : rien ne bouge.
    if (start >= el.scrollLeft - 1 && end <= el.scrollLeft + el.clientWidth + 1) return
    // Pas de scrollIntoView : sur iOS, il peut aussi faire défiler la page à la verticale.
    el.scrollTo({
      left: Math.min(start, el.scrollWidth - el.clientWidth),
      // À l'ouverture, `instant` : sinon la classe `scroll-smooth` anime le chargement.
      behavior: animate ? 'smooth' : 'instant',
    })
  }, [pathname])

  return (
    <nav ref={navRef} aria-label="Navigation mobile" className="fixed bottom-0 left-0 right-0 z-50 border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 safe-bottom md:hidden shadow-[0_-1px_10px_rgba(0,0,0,0.2)]">
      <div className="flex h-16 items-stretch">
        <ScrollCue side="before" visible={more.before} />
        <div
          ref={scroller}
          onScroll={update}
          className="relative grid min-w-0 flex-1 snap-x snap-mandatory auto-cols-[20%] grid-flow-col items-stretch overflow-x-auto scroll-smooth scrollbar-none sm:auto-cols-[12.5%]"
          data-testid="mobile-nav-scroller"
        >
          {navItems.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'relative flex snap-start flex-col items-center justify-center gap-1 py-1 text-[10px] transition-colors',
                  isActive
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )
              }
            >
              {({ isActive }) => (
                <>
                  <div className={cn(
                    "flex items-center justify-center rounded-full w-10 h-7 transition-all duration-300",
                    isActive ? "bg-primary/10" : ""
                  )}>
                    <Icon className={cn("h-5 w-5", isActive ? "scale-110" : "")} />
                  </div>
                  <span className="whitespace-nowrap font-medium">{label}</span>
                  {isActive && (
                    <span className="absolute top-0 left-1/2 h-[2px] w-8 -translate-x-1/2 bg-primary rounded-full transition-all" />
                  )}
                </>
              )}
            </NavLink>
          ))}
        </div>
        <ScrollCue side="after" visible={more.after} />
      </div>
    </nav>
  )
}

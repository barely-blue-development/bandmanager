// BAR-406 : à 390 px, l'onglet « Carte » était coupé à moitié dans la barre du bas.
// BAR-432 : ouverte directement sur un onglet masqué, la barre défile jusqu'à lui.
// BAR-1044 : la barre publie sa hauteur, que les listes déroulantes réservent en bas de l'écran.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMobileNavHeight } from '../../../hooks/useMobileNavHeight'
import { MobileNav } from '../MobileNav'
import { navItems } from '../nav-items'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MobileNav />
    </MemoryRouter>
  )
}

/** Barre ouverte sur `path`, puis changement de page programmé (lien interne, bouton retour). */
function renderWithNavigation(path: string) {
  let navigate: NavigateFunction = () => {}
  function Navigation() {
    navigate = useNavigate()
    return null
  }
  renderWithRouter(path, <Navigation />)
  return (to: string) => act(() => void navigate(to))
}

function renderWithRouter(path: string, extra: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {extra}
      <MobileNav />
    </MemoryRouter>
  )
}

const isScroller = (el: Element | null) => el?.getAttribute('data-testid') === 'mobile-nav-scroller'

/**
 * jsdom ne calcule pas la mise en page : onglets de `tab` px côte à côte dans une zone visible de
 * `view` px, en valeurs entières comme dans le navigateur. Renvoie le faux `scrollTo` (absent de
 * jsdom), qui défile immédiatement.
 */
const layoutSpies: { mockRestore: () => void }[] = []

function mockLayout({ tab, view }: { tab: number; view: number }) {
  const index = (el: HTMLElement) =>
    isScroller(el.parentElement) ? Array.from(el.parentElement!.children).indexOf(el) : -1
  layoutSpies.push(
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      const i = index(this)
      return i < 0 ? 0 : Math.round(i * tab)
    }),
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const i = index(this)
      return i < 0 ? 0 : Math.round((i + 1) * tab) - Math.round(i * tab)
    }),
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return isScroller(this) ? view : 0
    }),
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
      return isScroller(this) ? Math.round(navItems.length * tab) : 0
    })
  )
  const scrollTo = vi.fn(function (this: HTMLElement, options: ScrollToOptions) {
    this.scrollLeft = options.left ?? 0
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: scrollTo })
  return scrollTo
}

// 375 px : 343 px entre les deux flèches, onglets de 68,6 px (5 par écran).
const PHONE = { tab: 68.6, view: 343 }
// 700 px (sm) : 668 px entre les deux flèches, onglets de 83,5 px (8 par écran).
const SMALL_TABLET = { tab: 83.5, view: 668 }

// Pas de vi.restoreAllMocks() : il viderait aussi le faux matchMedia de src/test/setup.ts.
afterEach(() => {
  layoutSpies.splice(0).forEach((spy) => spy.mockRestore())
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
})

/** jsdom ne calcule pas la mise en page : on fixe les dimensions du conteneur défilant. */
function setScroll(el: HTMLElement, { left, client, width }: { left: number; client: number; width: number }) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: client })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: width })
  el.scrollLeft = left
}

describe('MobileNav', () => {
  it('expose les 10 onglets dans l’ordre, onglet actif marqué', () => {
    renderAt('/decisions/abc')
    const nav = screen.getByRole('navigation', { name: 'Navigation mobile' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((l) => l.getAttribute('href'))).toEqual(navItems.map((i) => i.to))
    expect(links.map((l) => l.textContent)).toEqual(navItems.map((i) => i.label))
    expect(within(nav).getByRole('link', { name: 'Décisions' })).toHaveAttribute('aria-current', 'page')
  })

  it('onglets alignés sur la largeur de l’écran : 5 par écran (8 dès sm), défilement magnétique', () => {
    renderAt('/concerts')
    const scroller = screen.getByTestId('mobile-nav-scroller')
    // Largeur d'un onglet = fraction exacte de la barre, arrêt du défilement au début d'un onglet :
    // aucun onglet n'est coupé au repos, quelle que soit la largeur d'écran.
    expect(scroller).toHaveClass('snap-x', 'snap-mandatory', 'grid-flow-col', 'auto-cols-[20%]', 'sm:auto-cols-[12.5%]')
    for (const link of within(scroller).getAllByRole('link')) {
      expect(link).toHaveClass('snap-start')
      expect(link).not.toHaveClass('w-16')
    }
  })

  it('onglets sur toute la hauteur de la barre, trait de l’onglet actif posé sur la bordure', () => {
    renderAt('/concerts')
    const scroller = screen.getByTestId('mobile-nav-scroller')
    // Centrés (55 px dans 64 px), les onglets laissaient environ 4 px non cliquables au-dessus
    // et en dessous, et le trait flottait sous la bordure (Susan, BAR-431).
    expect(scroller).toHaveClass('items-stretch')
    expect(scroller).not.toHaveClass('items-center')
    const active = within(scroller).getByRole('link', { name: 'Concerts' })
    // `top-0` et non `-top-[1px]` : le défilement horizontal rogne aussi à la verticale.
    expect(active.querySelector('.bg-primary.rounded-full')).toHaveClass('top-0')
  })

  it('flèches : signalent les onglets masqués de chaque côté', () => {
    renderAt('/concerts')
    const scroller = screen.getByTestId('mobile-nav-scroller')
    const before = screen.getByTestId('mobile-nav-more-before')
    const after = screen.getByTestId('mobile-nav-more-after')
    expect(before).toHaveAttribute('aria-hidden', 'true')

    act(() => {
      setScroll(scroller, { left: 0, client: 358, width: 716 })
      fireEvent.scroll(scroller)
    })
    expect(before).toHaveAttribute('data-visible', 'false')
    expect(after).toHaveAttribute('data-visible', 'true')

    act(() => {
      setScroll(scroller, { left: 358, client: 358, width: 716 })
      fireEvent.scroll(scroller)
    })
    expect(before).toHaveAttribute('data-visible', 'true')
    expect(after).toHaveAttribute('data-visible', 'false')
  })

  it('recalcule les flèches quand la fenêtre change de taille (rotation)', () => {
    renderAt('/concerts')
    const scroller = screen.getByTestId('mobile-nav-scroller')
    const after = screen.getByTestId('mobile-nav-more-after')
    act(() => {
      setScroll(scroller, { left: 0, client: 700, width: 700 })
      window.dispatchEvent(new Event('resize'))
    })
    expect(after).toHaveAttribute('data-visible', 'false')
    act(() => {
      setScroll(scroller, { left: 0, client: 358, width: 716 })
      window.dispatchEvent(new Event('resize'))
    })
    expect(after).toHaveAttribute('data-visible', 'true')
  })
})

describe('MobileNav — onglet actif visible à l’ouverture (BAR-432)', () => {
  it('ouvert directement sur Carte : deuxième écran (onglets 6 à 10), sans animation', () => {
    const scrollTo = mockLayout(PHONE)
    renderAt('/map')
    expect(scrollTo).toHaveBeenCalledTimes(1)
    // Aligné à gauche, comme l'arrêt magnétique : 5 × 68,6 = 343 px.
    expect(scrollTo).toHaveBeenCalledWith({ left: 343, behavior: 'instant' })
    expect(screen.getByTestId('mobile-nav-more-before')).toHaveAttribute('data-visible', 'true')
    expect(screen.getByTestId('mobile-nav-more-after')).toHaveAttribute('data-visible', 'false')
  })

  it('ouvert sur Paramètres, dernier onglet : la barre ne défile pas au-delà de la fin', () => {
    const scrollTo = mockLayout(PHONE)
    renderAt('/settings')
    // L'onglet commence à 617 px, mais le défilement maximal est de 686 − 343 = 343 px.
    expect(scrollTo).toHaveBeenCalledWith({ left: 343, behavior: 'instant' })
  })

  it('onglet actif déjà entièrement visible (Emails, 5e onglet) : rien ne bouge', () => {
    const scrollTo = mockLayout(PHONE)
    renderAt('/emails')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it.each([
    ['/contacts', null],
    ['/venues', 167],
    ['/settings', 167],
  ])('de 640 à 767 px, ouvert sur %s : défilement jusqu’à %s px', (path, left) => {
    const scrollTo = mockLayout(SMALL_TABLET)
    renderAt(path)
    // Seuls Lieux et Paramètres sont masqués : la barre montre alors les onglets 3 à 10.
    if (left === null) expect(scrollTo).not.toHaveBeenCalled()
    else expect(scrollTo).toHaveBeenCalledWith({ left, behavior: 'instant' })
  })

  it('changement de page vers un onglet masqué : défilement fluide, dans les deux sens', () => {
    const scrollTo = mockLayout(PHONE)
    const goTo = renderWithNavigation('/concerts')
    expect(scrollTo).not.toHaveBeenCalled()
    // Lien interne (ou bouton retour du navigateur) vers Contacts, masqué.
    goTo('/contacts')
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 343, behavior: 'smooth' })
    // Puis Concerts, masqué à son tour : la barre revient au premier écran.
    goTo('/concerts')
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: 'smooth' })
    // Onglet visible (Décisions) : rien ne bouge.
    goTo('/decisions/abc')
    expect(scrollTo).toHaveBeenCalledTimes(2)
  })

  it('mouvement réduit : défilement instantané, même lors d’un changement de page', () => {
    const scrollTo = mockLayout(PHONE)
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({
      ...matchMedia(query),
      matches: query === '(prefers-reduced-motion: reduce)',
    })) as typeof window.matchMedia
    try {
      const goTo = renderWithNavigation('/concerts')
      goTo('/finances')
      expect(scrollTo).toHaveBeenCalledWith({ left: 343, behavior: 'instant' })
    } finally {
      window.matchMedia = matchMedia
    }
  })
})

describe('MobileNav — hauteur réservée par les listes déroulantes (BAR-1044)', () => {
  function Reader() {
    return <output data-testid="nav-height">{useMobileNavHeight()}</output>
  }

  it('publie sa hauteur (zone de sécurité comprise) tant qu’elle est affichée', () => {
    // 375 px sur iPhone : h-16, la bordure du haut et 34 px de zone de sécurité.
    const navRect = function (this: HTMLElement) {
      return { height: this.tagName === 'NAV' ? 99 : 0 } as DOMRect
    }
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(navRect)
    try {
      const { unmount } = render(
        <MemoryRouter initialEntries={['/concerts']}>
          <Reader />
          <MobileNav />
        </MemoryRouter>
      )
      expect(screen.getByTestId('nav-height')).toHaveTextContent('99')
      unmount()
      render(<Reader />)
      expect(screen.getByTestId('nav-height')).toHaveTextContent('0')
    } finally {
      rect.mockRestore()
    }
  })
})

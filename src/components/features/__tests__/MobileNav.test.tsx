// BAR-406 : à 390 px, l'onglet « Carte » était coupé à moitié dans la barre du bas.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { MobileNav } from '../MobileNav'
import { navItems } from '../nav-items'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MobileNav />
    </MemoryRouter>
  )
}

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

// BAR-1044 (recette BAR-1042) : à 375 px, la liste « Choisir un équipement » s'ouvrait sur la
// barre de navigation du bas. La barre publie sa hauteur ; les listes déroulantes la réservent.
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMobileNavHeight, useMobileNavRef } from '../useMobileNavHeight'

// ResizeObserver piloté par le test : `resizeAll()` rejoue les mesures en cours.
const callbacks = new Set<() => void>()
class FakeResizeObserver {
  constructor(private readonly callback: () => void) {}
  observe() {
    callbacks.add(this.callback)
  }
  unobserve() {}
  disconnect() {
    callbacks.delete(this.callback)
  }
}
const resizeAll = () => act(() => callbacks.forEach((cb) => cb()))

// Hauteur rendue par getBoundingClientRect (jsdom ne calcule pas de mise en page).
let navHeight = 0

function Nav() {
  const ref = useMobileNavRef()
  return <nav ref={ref} data-testid="nav" />
}

function Reader() {
  return <output data-testid="height">{useMobileNavHeight()}</output>
}

const shown = () => screen.getByTestId('height').textContent

beforeEach(() => {
  // 375 px, sans zone de sécurité : h-16 et la bordure du haut.
  navHeight = 65
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { height: this.dataset.testid === 'nav' ? navHeight : 0 } as DOMRect
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useMobileNavHeight', () => {
  it('sans barre (bureau, page hors Layout) : 0', () => {
    render(<Reader />)
    expect(shown()).toBe('0')
  })

  it('barre affichée : sa hauteur est publiée tant qu’elle est montée', () => {
    function Page({ nav }: { nav: boolean }) {
      return (
        <>
          <Reader />
          {nav && <Nav />}
        </>
      )
    }
    const { rerender } = render(<Page nav />)
    expect(shown()).toBe('65')
    rerender(<Page nav={false} />)
    expect(shown()).toBe('0')
  })

  it('suit la hauteur de la barre (zone de sécurité de l’iPhone), arrondie au pixel supérieur', () => {
    render(
      <>
        <Reader />
        <Nav />
      </>
    )
    navHeight = 98.5
    resizeAll()
    expect(shown()).toBe('99')
  })

  it('palier md : barre masquée, 0 ; de nouveau sous md, sa hauteur revient', () => {
    render(
      <>
        <Reader />
        <Nav />
      </>
    )
    // `md:hidden` : la barre masquée mesure 0.
    navHeight = 0
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(shown()).toBe('0')
    navHeight = 65
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(shown()).toBe('65')
  })
})

// BAR-406 (revue B1) : après « Retirer mon vote », la notification masquait « Valider mon vote ».
// Une barre d'action fixée en bas publie sa hauteur dans --bottom-bar-h ; le conteneur des
// notifications l'ajoute à sa position basse (components/ui/toast.tsx).
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOTTOM_BAR_HEIGHT_VAR, useBottomBarHeight } from '../useBottomBarHeight'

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

// Hauteur rendue par getBoundingClientRect, par data-testid (jsdom ne calcule pas de mise en page).
let heights: Record<string, number> = {}

function Bar({ id = 'bar', position = 'fixed' }: { id?: string; position?: 'fixed' | 'static' }) {
  const ref = useBottomBarHeight()
  return <div ref={ref} data-testid={id} style={{ position }} />
}

const published = () => document.documentElement.style.getPropertyValue(BOTTOM_BAR_HEIGHT_VAR)

beforeEach(() => {
  heights = { bar: 101 }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { height: heights[this.dataset.testid ?? ''] ?? 0 } as DOMRect
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useBottomBarHeight', () => {
  it('barre fixe : sa hauteur est publiée tant qu’elle est affichée', () => {
    const { unmount } = render(<Bar />)
    expect(published()).toBe('101px')
    unmount()
    expect(published()).toBe('')
  })

  it('suit les changements de hauteur de la barre, arrondis au pixel supérieur', () => {
    render(<Bar />)
    heights.bar = 120.4
    resizeAll()
    expect(published()).toBe('121px')
  })

  it('barre dans le flux de la page (bureau) : rien n’est publié, même après un redimensionnement', () => {
    render(<Bar position="static" />)
    expect(published()).toBe('')
    resizeAll()
    window.dispatchEvent(new Event('resize'))
    expect(published()).toBe('')
  })

  it('passage d’un palier : la barre redevient fixe, sa hauteur est publiée au redimensionnement', () => {
    const { getByTestId } = render(<Bar position="static" />)
    getByTestId('bar').style.position = 'fixed'
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(published()).toBe('101px')
  })

  it('deux barres : la plus haute l’emporte, la variable reste tant qu’une barre est affichée', () => {
    heights = { bar: 101, other: 69 }
    function Bars({ tall }: { tall: boolean }) {
      return (
        <>
          {tall && <Bar />}
          <Bar id="other" />
        </>
      )
    }
    const { rerender, unmount } = render(<Bars tall />)
    expect(published()).toBe('101px')
    rerender(<Bars tall={false} />)
    expect(published()).toBe('69px')
    unmount()
    expect(published()).toBe('')
  })
})

// BAR-1044 (recette BAR-1042) : à 375 px, la liste « Choisir un équipement » de la page
// Préparation s'ouvrait vers le bas et arrivait sur la barre de navigation du bas, ou la
// recouvrait. SelectContent réserve la hauteur de la barre dans son `collisionPadding` : Radix
// ouvre alors la liste vers le haut ou la raccourcit. jsdom ne place rien : on vérifie ce qui est
// transmis à Radix ; e2e/preparation.spec.ts vérifie la position réelle dans Chromium.
import { act, render, screen } from '@testing-library/react'
import type { ComponentPropsWithoutRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMobileNavRef } from '@/hooks/useMobileNavHeight'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../select'

type ContentProps = ComponentPropsWithoutRef<typeof import('@radix-ui/react-select').Content>

// Dernières props reçues par le Content de Radix.
const radix = vi.hoisted(() => ({ content: null as ContentProps | null }))

vi.mock('@radix-ui/react-select', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@radix-ui/react-select')>()
  const { forwardRef, createElement } = await import('react')
  const Content = forwardRef<HTMLDivElement, ContentProps>((props, ref) => {
    radix.content = props
    return createElement(actual.Content, { ...props, ref })
  })
  return { ...actual, Content }
})

// Hauteur de la barre du bas rendue par getBoundingClientRect (jsdom ne calcule pas de mise en page).
let navHeight = 0

function Nav() {
  const ref = useMobileNavRef()
  return <nav ref={ref} data-testid="nav" />
}

function Page({ nav = false, content }: { nav?: boolean; content?: Partial<ContentProps> }) {
  return (
    <>
      <Select defaultOpen>
        <SelectTrigger aria-label="Équipement">
          <SelectValue placeholder="Choisir un équipement" />
        </SelectTrigger>
        <SelectContent {...content}>
          <SelectItem value="ampli">Ampli partagé</SelectItem>
          <SelectItem value="pedalboard">Pedalboard</SelectItem>
        </SelectContent>
      </Select>
      {nav && <Nav />}
    </>
  )
}

beforeEach(() => {
  radix.content = null
  // 375 px, sans zone de sécurité : h-16 et la bordure du haut.
  navHeight = 65
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return {
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      x: 0,
      y: 0,
      width: 0,
      height: this.dataset.testid === 'nav' ? navHeight : 0,
    } as DOMRect
  })
  // Absent de jsdom : Radix l'appelle sur l'option active à l'ouverture.
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockRestore()
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

describe('SelectContent : barre de navigation du bas (BAR-1044)', () => {
  it('sans barre (bureau) : la marge de Radix, 10 px de chaque côté, comme avant', () => {
    render(<Page />)
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(radix.content?.collisionPadding).toBe(10)
  })

  it('barre affichée (375 px) : sa hauteur est réservée en bas, en plus de la marge', () => {
    render(<Page nav />)
    expect(radix.content?.collisionPadding).toEqual({ top: 10, right: 10, bottom: 75, left: 10 })
  })

  it('zone de sécurité de l’iPhone : la barre grandit, la réserve aussi', () => {
    navHeight = 99
    render(<Page nav />)
    expect(radix.content?.collisionPadding).toEqual({ top: 10, right: 10, bottom: 109, left: 10 })
  })

  it('passage à md : la barre est masquée, la liste retrouve la marge de Radix', () => {
    render(<Page nav />)
    navHeight = 0
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(radix.content?.collisionPadding).toBe(10)
  })

  it('marge choisie par l’appelant : conservée, la barre s’y ajoute en bas', () => {
    const { rerender } = render(<Page nav content={{ collisionPadding: 16 }} />)
    expect(radix.content?.collisionPadding).toEqual({ top: 16, right: 16, bottom: 81, left: 16 })
    rerender(<Page nav content={{ collisionPadding: { top: 4 } }} />)
    expect(radix.content?.collisionPadding).toEqual({ top: 4, bottom: 65 })
  })

  it('liste plafonnée à la place disponible du côté où elle s’ouvre (24rem au plus)', () => {
    render(<Page nav />)
    const classes = screen.getByRole('listbox').className.split(' ')
    expect(classes).toContain('max-h-[min(24rem,var(--radix-select-content-available-height,24rem))]')
    expect(classes).not.toContain('max-h-96')
  })

  it('position « item-aligned » : Radix place la liste lui-même, plafond fixe de 24rem', () => {
    render(<Page nav content={{ position: 'item-aligned' }} />)
    const classes = (radix.content?.className ?? '').split(' ')
    expect(classes).toContain('max-h-96')
    expect(classes).not.toContain('max-h-[min(24rem,var(--radix-select-content-available-height,24rem))]')
  })
})

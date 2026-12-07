import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { DesktopNav } from '../DesktopNav'
import { navItems } from '../nav-items'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <DesktopNav />
    </MemoryRouter>
  )
}

describe('DesktopNav', () => {
  it('expose une navigation nommée avec les 10 onglets de la barre mobile', () => {
    renderAt('/concerts')

    const nav = screen.getByRole('navigation', { name: 'Navigation principale' })
    const links = within(nav).getAllByRole('link')

    expect(links).toHaveLength(10)
    expect(links.map((l) => l.getAttribute('href'))).toEqual(navItems.map((i) => i.to))
    expect(links.map((l) => l.textContent)).toEqual(navItems.map((i) => i.label))
  })

  it("marque l'onglet actif avec aria-current=\"page\", y compris sur une sous-route", () => {
    renderAt('/settings/profile')

    const nav = screen.getByRole('navigation', { name: 'Navigation principale' })
    const active = within(nav).getByRole('link', { name: 'Paramètres' })

    expect(active).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: 'Concerts' })).not.toHaveAttribute('aria-current')
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
  })

  it('est masquée sous md (la barre mobile prend le relais)', () => {
    renderAt('/concerts')

    const nav = screen.getByRole('navigation', { name: 'Navigation principale' })
    expect(nav).toHaveClass('hidden', 'md:block')
  })
})

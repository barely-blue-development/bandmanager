import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsLayout } from '../SettingsLayout'

const authState = vi.hoisted(() => ({ isAdmin: false }))

vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => authState,
}))

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <nav aria-label="Navigation principale" />
      <Routes>
        <Route path="/settings" element={<SettingsLayout />}>
          <Route path="profile" element={<p>Contenu profil</p>} />
          <Route path="profile/name" element={<p>Écran nom</p>} />
          <Route path="theme" element={<p>Contenu thème</p>} />
        </Route>
      </Routes>
    </MemoryRouter>
  )
}

describe('SettingsLayout', () => {
  beforeEach(() => {
    authState.isAdmin = false
  })

  it('n’affiche le « Journal d’activité » qu’aux admins (BAR-52)', () => {
    const { unmount } = renderAt('/settings')
    expect(screen.queryByRole('link', { name: 'Journal d’activité' })).not.toBeInTheDocument()
    unmount()

    authState.isAdmin = true
    renderAt('/settings')
    expect(screen.getByRole('link', { name: 'Journal d’activité' })).toHaveAttribute('href', '/settings/activity')
  })

  it('expose une sous-navigation nommée « Paramètres », distincte de la navigation principale', () => {
    renderAt('/settings')

    const navs = screen.getAllByRole('navigation')
    expect(navs).toHaveLength(2)

    const settingsNav = screen.getByRole('navigation', { name: 'Paramètres' })
    expect(within(settingsNav).getByRole('link', { name: 'Profil' })).toHaveAttribute(
      'href',
      '/settings/profile'
    )
    expect(screen.getByRole('navigation', { name: 'Navigation principale' })).not.toBe(settingsNav)
  })

  it('donne un nom accessible au bouton retour des sous-pages', () => {
    renderAt('/settings/profile')

    expect(screen.getByRole('link', { name: 'Retour aux paramètres' })).toHaveAttribute(
      'href',
      '/settings'
    )
    expect(screen.getByText('Contenu profil')).toBeInTheDocument()
  })

  it('bouton retour de 44 px, vers la page parente : le profil depuis ses écrans (BAR-843)', () => {
    const { unmount } = renderAt('/settings/profile/name')
    const back = screen.getByRole('link', { name: 'Retour au profil' })
    expect(back).toHaveAttribute('href', '/settings/profile')
    expect(back).toHaveClass('h-11', 'w-11')
    // Lien de retour, pas un élément de navigation « page courante ».
    expect(back).not.toHaveAttribute('aria-current')
    unmount()

    renderAt('/settings/theme')
    expect(screen.getByRole('link', { name: 'Retour aux paramètres' })).toHaveAttribute('href', '/settings')
  })

  it('colonne de 640 px au bureau pour le profil seulement (écran 19)', () => {
    const { unmount } = renderAt('/settings/profile')
    expect(screen.getByText('Contenu profil').parentElement).toHaveClass('md:max-w-[640px]')
    unmount()

    renderAt('/settings/theme')
    expect(screen.getByText('Contenu thème').parentElement).not.toHaveClass('md:max-w-[640px]')
  })
})

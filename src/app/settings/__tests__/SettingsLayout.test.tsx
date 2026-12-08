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
})

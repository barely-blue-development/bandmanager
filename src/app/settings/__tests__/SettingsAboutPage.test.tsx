import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SettingsAboutPage } from '../SettingsAboutPage'

vi.mock('@/hooks/useOfflineStatus', () => ({
  useOfflineStatus: () => ({ state: 'ready', precachedCount: 42 }),
}))

describe('SettingsAboutPage', () => {
  it("affiche la version automatique, le build et l'état hors ligne", () => {
    render(<SettingsAboutPage />)

    expect(screen.getByTestId('app-version')).toHaveTextContent('0.0.0+test')
    expect(screen.getByTestId('app-version-details')).toHaveTextContent('Publiée le 1 janv. 2026')
    expect(screen.getByTestId('app-version-details')).toHaveTextContent('branche test')
    expect(screen.getByTestId('build-id')).toHaveTextContent(__BUILD_ID__)
    expect(screen.getByTestId('offline-status')).toHaveTextContent('Hors ligne')
    expect(screen.getByTestId('offline-status')).toHaveTextContent('Prêt')
    expect(screen.getByTestId('offline-status')).toHaveTextContent('42 fichiers en cache')
  })
})

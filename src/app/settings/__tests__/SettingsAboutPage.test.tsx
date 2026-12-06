import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SettingsAboutPage } from '../SettingsAboutPage'

vi.mock('@/hooks/useOfflineStatus', () => ({
  useOfflineStatus: () => ({ state: 'ready', precachedCount: 42 }),
}))

describe('SettingsAboutPage', () => {
  it("affiche l'identifiant du build et l'état hors ligne", () => {
    render(<SettingsAboutPage />)

    expect(screen.getByTestId('build-id')).toHaveTextContent(__BUILD_ID__)
    expect(screen.getByTestId('offline-status')).toHaveTextContent('Hors ligne')
    expect(screen.getByTestId('offline-status')).toHaveTextContent('Prêt')
    expect(screen.getByTestId('offline-status')).toHaveTextContent('42 fichiers en cache')
  })
})

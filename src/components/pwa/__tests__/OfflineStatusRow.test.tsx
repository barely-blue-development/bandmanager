import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BuildStatusLine } from '../OfflineStatusRow'
import type { OfflineStatus } from '@/lib/offline-status'

const mockStatus = vi.hoisted(() => ({ current: null as OfflineStatus | null }))

vi.mock('@/hooks/useOfflineStatus', () => ({
  useOfflineStatus: () => mockStatus.current,
}))

describe('BuildStatusLine', () => {
  it("affiche le build et « Vérification… » tant que l'état est inconnu", () => {
    mockStatus.current = null
    render(<BuildStatusLine />)
    const line = screen.getByTestId('build-status-line')
    expect(line).toHaveTextContent(`Version ${__APP_BUILD_INFO__.version}`)
    expect(line).toHaveTextContent('Hors ligne : Vérification…')
  })

  it('affiche « Prêt » quand le service worker contrôle la page', () => {
    mockStatus.current = { state: 'ready', precachedCount: 90 }
    render(<BuildStatusLine />)
    expect(screen.getByTestId('build-status-line')).toHaveTextContent('Hors ligne : Prêt')
  })
})

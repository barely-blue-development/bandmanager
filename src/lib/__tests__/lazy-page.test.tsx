import { Suspense } from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHUNK_RELOAD_KEY, importWithReload, lazyNamedPage, lazyPage } from '../lazy-page'
import { PageLoader } from '@/components/features/PageLoader'

describe('importWithReload', () => {
  const reload = vi.fn()
  const originalLocation = window.location

  beforeEach(() => {
    sessionStorage.clear()
    reload.mockReset()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload },
    })
  })

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation })
  })

  it('retourne le module et efface le marqueur de rechargement', async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
    const mod = await importWithReload(() => Promise.resolve({ ok: true }))
    expect(mod).toEqual({ ok: true })
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBeNull()
    expect(reload).not.toHaveBeenCalled()
  })

  it('recharge la page une seule fois si le chunk est introuvable', async () => {
    const pending = importWithReload(() => Promise.reject(new Error('chunk 404')))
    // La promesse ne se résout jamais (la page se recharge) : on laisse tourner la micro-tâche.
    await new Promise((r) => setTimeout(r, 0))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem(CHUNK_RELOAD_KEY)).toBe('1')
    void pending
  })

  it("propage l'erreur si un rechargement a déjà eu lieu", async () => {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
    await expect(importWithReload(() => Promise.reject(new Error('chunk 404')))).rejects.toThrow(
      'chunk 404'
    )
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('lazyPage / lazyNamedPage', () => {
  it('affiche le loader puis la page exportée par défaut', async () => {
    const Page = lazyPage(() => Promise.resolve({ default: () => <p>Page concerts</p> }))
    render(
      <Suspense fallback={<PageLoader />}>
        <Page />
      </Suspense>
    )
    expect(screen.getByRole('status', { name: 'Chargement de la page' })).toBeInTheDocument()
    expect(await screen.findByText('Page concerts')).toBeInTheDocument()
  })

  it('résout un export nommé', async () => {
    const Page = lazyNamedPage(
      () => Promise.resolve({ SettingsThemePage: () => <p>Thème</p> }),
      'SettingsThemePage'
    )
    render(
      <Suspense fallback={<PageLoader />}>
        <Page />
      </Suspense>
    )
    expect(await screen.findByText('Thème')).toBeInTheDocument()
  })
})

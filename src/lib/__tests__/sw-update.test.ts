import { afterEach, describe, expect, it, vi } from 'vitest'
import { watchServiceWorkerUpdates } from '../sw-update'

function fakeRegistration() {
  return { update: vi.fn().mockResolvedValue(undefined) } as unknown as ServiceWorkerRegistration & {
    update: ReturnType<typeof vi.fn>
  }
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('watchServiceWorkerUpdates', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('ne fait rien sans enregistrement', () => {
    expect(() => watchServiceWorkerUpdates(undefined)()).not.toThrow()
  })

  it("vérifie la mise à jour quand l'app redevient visible", () => {
    const registration = fakeRegistration()
    const stop = watchServiceWorkerUpdates(registration)

    setVisibility('hidden')
    expect(registration.update).not.toHaveBeenCalled()
    setVisibility('visible')
    expect(registration.update).toHaveBeenCalledTimes(1)

    stop()
    setVisibility('visible')
    expect(registration.update).toHaveBeenCalledTimes(1)
  })

  it('vérifie toutes les heures, mais pas hors ligne', () => {
    vi.useFakeTimers()
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    const registration = fakeRegistration()
    const stop = watchServiceWorkerUpdates(registration)

    vi.advanceTimersByTime(60 * 60 * 1000)
    expect(registration.update).toHaveBeenCalledTimes(1)

    online.mockReturnValue(false)
    vi.advanceTimersByTime(60 * 60 * 1000)
    expect(registration.update).toHaveBeenCalledTimes(1)
    stop()
  })
})

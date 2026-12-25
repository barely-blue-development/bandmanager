import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useRetryWhenOnline } from '@/hooks/useRetryWhenOnline'

const backOnline = () =>
  act(() => {
    window.dispatchEvent(new Event('online'))
  })

describe('useRetryWhenOnline (BAR-941)', () => {
  it('lecture en échec : relance à chaque retour du réseau', () => {
    const retry = vi.fn()
    renderHook(() => useRetryWhenOnline(true, retry))
    expect(retry).not.toHaveBeenCalled()
    backOnline()
    expect(retry).toHaveBeenCalledTimes(1)
    backOnline()
    expect(retry).toHaveBeenCalledTimes(2)
  })

  it('rien à relire : le retour du réseau ne relance rien', () => {
    const retry = vi.fn()
    renderHook(() => useRetryWhenOnline(false, retry))
    backOnline()
    expect(retry).not.toHaveBeenCalled()
  })

  it('la lecture a réussi entre-temps, ou la fiche est fermée : plus de relance', () => {
    const retry = vi.fn()
    const { rerender, unmount } = renderHook(({ active }) => useRetryWhenOnline(active, retry), {
      initialProps: { active: true },
    })
    rerender({ active: false })
    backOnline()
    expect(retry).not.toHaveBeenCalled()

    rerender({ active: true })
    unmount()
    backOnline()
    expect(retry).not.toHaveBeenCalled()
  })

  it('appelle la dernière fonction reçue, sans réabonnement à chaque rendu', () => {
    const add = vi.spyOn(window, 'addEventListener')
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = renderHook(({ retry }) => useRetryWhenOnline(true, retry), { initialProps: { retry: first } })
    rerender({ retry: second })
    backOnline()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    expect(add.mock.calls.filter(([type]) => type === 'online')).toHaveLength(1)
    add.mockRestore()
  })
})

// BAR-1173 : nom de « notre groupe » pour les concerts et les finances.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const auth = vi.hoisted(() => ({ band: null as { id: string; slug: string; name: string } | null }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))

import { useBandName } from '../useBandName'

describe('useBandName', () => {
  beforeEach(() => {
    localStorage.clear()
    auth.band = null
  })

  it('groupe du compte en priorité', () => {
    localStorage.setItem('band_name', 'Nom saisi sur cet appareil')
    auth.band = { id: 'b2', slug: 'demo', name: 'Démo' }
    expect(renderHook(() => useBandName()).result.current).toBe('Démo')
  })

  it('sans groupe lisible : nom saisi sur l’appareil, sinon « Notre groupe »', () => {
    expect(renderHook(() => useBandName()).result.current).toBe('Notre groupe')
    localStorage.setItem('band_name', 'Les Barely Blue')
    expect(renderHook(() => useBandName()).result.current).toBe('Les Barely Blue')
  })
})

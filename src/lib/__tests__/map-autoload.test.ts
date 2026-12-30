// BAR-1247 : « Toujours afficher la carte sur cet appareil », mémorisé dans le localStorage seulement.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MAP_AUTOLOAD_STORAGE_KEY, readMapAutoload, storeMapAutoload } from '../map-autoload'

beforeEach(() => window.localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('préférence « Toujours afficher la carte »', () => {
  it('absente par défaut : la carte attend le geste du membre', () => {
    expect(readMapAutoload()).toBe(false)
  })

  it('mémorisée sur l’appareil, puis retirée', () => {
    storeMapAutoload(true)
    expect(window.localStorage.getItem(MAP_AUTOLOAD_STORAGE_KEY)).toBe('1')
    expect(readMapAutoload()).toBe(true)

    storeMapAutoload(false)
    expect(window.localStorage.getItem(MAP_AUTOLOAD_STORAGE_KEY)).toBeNull()
    expect(readMapAutoload()).toBe(false)
  })

  it('stockage indisponible : pas d’erreur, et pas de chargement automatique', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    expect(() => storeMapAutoload(true)).not.toThrow()
    expect(readMapAutoload()).toBe(false)
  })
})

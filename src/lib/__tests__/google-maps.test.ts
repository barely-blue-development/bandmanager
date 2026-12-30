// BAR-1247 : géocodage par l'API Maps JavaScript (plus l'API REST), chargée seulement à ce moment-là,
// et jamais bloquant pour l'enregistrement. `loadGoogleMaps` et le géocodeur Google sont simulés.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ loadGoogleMaps: vi.fn(), geocode: vi.fn() }))

vi.mock('@/lib/google-maps-loader', () => ({ loadGoogleMaps: mocks.loadGoogleMaps }))

import { GEOCODE_TIMEOUT_MS, geocodeAddress, hasCoordinates, resolveCoordinates } from '../google-maps'

const location = (lat: number, lng: number) => ({ lat: () => lat, lng: () => lng })

function installFakeGeocoder() {
  class FakeGeocoder {
    geocode = mocks.geocode
  }
  window.google = { maps: { Geocoder: FakeGeocoder } } as unknown as typeof window.google
}

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.pushState({}, '', '/')
  mocks.loadGoogleMaps.mockReset().mockResolvedValue(undefined)
  mocks.geocode.mockReset().mockResolvedValue({ results: [{ geometry: { location: location(45.76, 4.83) } }] })
  installFakeGeocoder()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (window as { google?: unknown }).google
})

describe('geocodeAddress (BAR-1247)', () => {
  it('charge l’API Maps puis passe par google.maps.Geocoder, jamais par l’API REST', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(geocodeAddress('  1 rue de la République, Lyon  ')).resolves.toEqual({ lat: 45.76, lng: 4.83 })

    expect(mocks.loadGoogleMaps).toHaveBeenCalledTimes(1)
    expect(mocks.geocode).toHaveBeenCalledWith({ address: '1 rue de la République, Lyon' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('échoue si Google refuse, si l’adresse est introuvable ou si l’API ne se charge pas', async () => {
    mocks.geocode.mockRejectedValueOnce(new Error('REQUEST_DENIED'))
    await expect(geocodeAddress('Lyon')).rejects.toThrow('REQUEST_DENIED')

    mocks.geocode.mockResolvedValueOnce({ results: [] })
    await expect(geocodeAddress('Nulle part')).rejects.toThrow('Adresse introuvable')

    mocks.loadGoogleMaps.mockRejectedValueOnce(new Error('Chargement Google Maps impossible'))
    await expect(geocodeAddress('Lyon')).rejects.toThrow('Chargement Google Maps impossible')
  })

  it('abandonne au bout du délai : un réseau lent ne bloque pas l’enregistrement', async () => {
    vi.useFakeTimers()
    mocks.geocode.mockReturnValue(new Promise(() => {}))

    const pending = geocodeAddress('Lyon')
    const assertion = expect(pending).rejects.toThrow('Géocodage trop long')
    await vi.advanceTimersByTimeAsync(GEOCODE_TIMEOUT_MS)
    await assertion
  })

  it('refuse une adresse vide sans rien charger', async () => {
    await expect(geocodeAddress('   ')).rejects.toThrow()
    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
  })

  it('mode E2E : coordonnées factices, aucun chargement de Google', async () => {
    window.history.pushState({}, '', '/?__e2e')
    await expect(geocodeAddress('Paris')).resolves.toEqual({ lat: 48.8566, lng: 2.3522 })
    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
    expect(mocks.geocode).not.toHaveBeenCalled()
  })
})

describe('resolveCoordinates (BAR-1247)', () => {
  it('sans géocodage demandé : garde les coordonnées actuelles, rien ne part chez Google', async () => {
    await expect(resolveCoordinates('Lyon', false, { lat: 1, lng: 2 })).resolves.toEqual({
      lat: 1,
      lng: 2,
      geocodeFailed: false,
    })
    await expect(resolveCoordinates('Lyon', false, {})).resolves.toEqual({ lat: null, lng: null, geocodeFailed: false })
    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
    expect(mocks.geocode).not.toHaveBeenCalled()
  })

  it('géocodage réussi : nouvelles coordonnées', async () => {
    await expect(resolveCoordinates('Lyon', true, { lat: 1, lng: 2 })).resolves.toEqual({
      lat: 45.76,
      lng: 4.83,
      geocodeFailed: false,
    })
  })

  it('géocodage en échec : sans coordonnées, signalé, sans lever ni écrire l’adresse dans la console', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.geocode.mockRejectedValueOnce(new Error('OVER_QUERY_LIMIT'))

    await expect(resolveCoordinates('12 rue Secrète, Lyon', true, { lat: 1, lng: 2 })).resolves.toEqual({
      lat: null,
      lng: null,
      geocodeFailed: true,
    })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('rue Secrète')
  })
})

describe('hasCoordinates', () => {
  it('exige la latitude et la longitude', () => {
    expect(hasCoordinates({ lat: 0, lng: 0 })).toBe(true)
    expect(hasCoordinates({ lat: 1, lng: null })).toBe(false)
    expect(hasCoordinates({})).toBe(false)
    expect(hasCoordinates(null)).toBe(false)
  })
})

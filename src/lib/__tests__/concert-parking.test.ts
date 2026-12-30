// BAR-1247 : parking d'un concert. L'adresse ne repart chez Google que si elle a changé (ou si les
// coordonnées manquent) ; un échec du géocodage n'empêche plus l'enregistrement.
// `loadGoogleMaps` et le géocodeur Google sont simulés ; l'écriture (upsertParkingWithExpense) est espionnée.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ loadGoogleMaps: vi.fn(), geocode: vi.fn(), upsert: vi.fn() }))

vi.mock('@/lib/google-maps-loader', () => ({ loadGoogleMaps: mocks.loadGoogleMaps }))
vi.mock('@/lib/concerts', () => ({ upsertParkingWithExpense: mocks.upsert }))

import { needsParkingGeocoding, saveConcertParking, type ConcertParkingDraft } from '../concert-parking'

const ADDRESS = '5 allée des Arts, Nantes'
const current = { address: ADDRESS, lat: 47.21, lng: -1.55 }
const draft = (address: string | null): ConcertParkingDraft => ({
  status: 'reserved',
  address,
  access_code: '1234',
  price: 12,
  notes: null,
})

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.pushState({}, '', '/')
  mocks.loadGoogleMaps.mockReset().mockResolvedValue(undefined)
  mocks.geocode
    .mockReset()
    .mockResolvedValue({ results: [{ geometry: { location: { lat: () => 47.22, lng: () => -1.56 } } }] })
  mocks.upsert.mockReset().mockImplementation(async (concertId: string, patch: object) => ({ concert_id: concertId, ...patch }))
  class FakeGeocoder {
    geocode = mocks.geocode
  }
  window.google = { maps: { Geocoder: FakeGeocoder } } as unknown as typeof window.google
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (window as { google?: unknown }).google
})

describe('saveConcertParking (BAR-1247)', () => {
  it('adresse inchangée : aucun géocodage, coordonnées gardées', async () => {
    const result = await saveConcertParking('c1', draft(ADDRESS), current)

    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
    expect(mocks.geocode).not.toHaveBeenCalled()
    expect(mocks.upsert).toHaveBeenCalledWith('c1', expect.objectContaining({ address: ADDRESS, lat: 47.21, lng: -1.55 }))
    expect(result.geocodeFailed).toBe(false)
  })

  it('nouvelle adresse : géocodée une fois, nouvelles coordonnées et nouveau lien', async () => {
    const result = await saveConcertParking('c1', draft('Parking du Zénith, Saint-Herblain'), current)

    expect(mocks.geocode).toHaveBeenCalledTimes(1)
    expect(mocks.geocode).toHaveBeenCalledWith({ address: 'Parking du Zénith, Saint-Herblain' })
    expect(mocks.upsert).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({
        address: 'Parking du Zénith, Saint-Herblain',
        lat: 47.22,
        lng: -1.56,
        google_maps_url: 'https://www.google.com/maps/search/?api=1&query=Parking%20du%20Z%C3%A9nith%2C%20Saint-Herblain',
      })
    )
    expect(result.geocodeFailed).toBe(false)
  })

  it('géocodage en échec : le parking est quand même enregistré, sans coordonnées', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.geocode.mockRejectedValueOnce(new Error('ZERO_RESULTS'))

    const result = await saveConcertParking('c1', draft('Parking introuvable'), current)

    expect(mocks.upsert).toHaveBeenCalledTimes(1)
    expect(mocks.upsert).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ address: 'Parking introuvable', access_code: '1234', price: 12, lat: null, lng: null })
    )
    expect(result.geocodeFailed).toBe(true)
  })

  it('premier parking (aucun enregistré) avec une adresse : géocodé', async () => {
    await saveConcertParking('c1', draft(ADDRESS), null)
    expect(mocks.geocode).toHaveBeenCalledTimes(1)
  })

  it('sans adresse : aucun géocodage, coordonnées et lien laissés tels quels', async () => {
    await saveConcertParking('c1', draft('   '), current)

    expect(mocks.geocode).not.toHaveBeenCalled()
    const patch = mocks.upsert.mock.calls[0][1] as Record<string, unknown>
    expect(patch.address).toBeNull()
    expect(patch).not.toHaveProperty('lat')
    expect(patch).not.toHaveProperty('lng')
    expect(patch).not.toHaveProperty('google_maps_url')
  })
})

describe('needsParkingGeocoding', () => {
  it('seulement si l’adresse change ou si les coordonnées manquent', () => {
    expect(needsParkingGeocoding(ADDRESS, current)).toBe(false)
    expect(needsParkingGeocoding(`  ${ADDRESS} `, current)).toBe(false)
    expect(needsParkingGeocoding('Autre parking', current)).toBe(true)
    expect(needsParkingGeocoding(ADDRESS, { ...current, lat: null })).toBe(true)
    expect(needsParkingGeocoding(null, current)).toBe(false)
  })
})

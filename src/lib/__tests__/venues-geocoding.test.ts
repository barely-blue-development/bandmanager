// BAR-1247 (minimisation, BAR-1246) : quand l'adresse d'un lieu part-elle chez Google ?
import { describe, expect, it } from 'vitest'

import { needsVenueGeocoding, venueGeocodeQuery } from '../venues'

const saved = {
  address: '22 rue de la Paix',
  postal_code: '31000',
  city: 'Toulouse',
  country: 'France',
  lat: 43.6,
  lng: 1.44,
}

describe('venueGeocodeQuery', () => {
  it('rue, code postal, ville et pays, sans les parties vides', () => {
    expect(venueGeocodeQuery(saved)).toBe('22 rue de la Paix, 31000, Toulouse, France')
    expect(venueGeocodeQuery({ city: '  Paris ', address: '', country: null })).toBe('Paris')
  })

  it('vide sans rue, ville ni pays (un code postal seul ne suffit pas)', () => {
    expect(venueGeocodeQuery({ postal_code: '75011' })).toBe('')
    expect(venueGeocodeQuery({})).toBe('')
  })
})

describe('needsVenueGeocoding', () => {
  it('modification sans changement d’adresse : pas de géocodage', () => {
    expect(needsVenueGeocoding({ ...saved }, saved)).toBe(false)
    // Espaces autour : même adresse.
    expect(needsVenueGeocoding({ ...saved, city: ' Toulouse ' }, saved)).toBe(false)
  })

  it('rue, code postal, ville ou pays modifiés : géocodage', () => {
    expect(needsVenueGeocoding({ ...saved, address: '1 place du Capitole' }, saved)).toBe(true)
    expect(needsVenueGeocoding({ ...saved, postal_code: '31400' }, saved)).toBe(true)
    expect(needsVenueGeocoding({ ...saved, city: 'Blagnac' }, saved)).toBe(true)
    expect(needsVenueGeocoding({ ...saved, country: 'Espagne' }, saved)).toBe(true)
  })

  it('coordonnées manquantes : géocodage, même sans changement d’adresse', () => {
    const withoutCoordinates = { ...saved, lat: null, lng: null }
    expect(needsVenueGeocoding(withoutCoordinates, withoutCoordinates)).toBe(true)
  })

  it('nouvelle adresse choisie dans les suggestions, avec ses coordonnées : pas de second envoi', () => {
    expect(needsVenueGeocoding({ ...saved, address: '1 place du Capitole', lat: 43.604, lng: 1.443 }, saved)).toBe(false)
  })

  it('création : géocodage seulement sans coordonnées fournies par la suggestion', () => {
    expect(needsVenueGeocoding({ city: 'Paris', lat: null, lng: null })).toBe(true)
    expect(needsVenueGeocoding({ city: 'Paris', lat: 48.85, lng: 2.35 })).toBe(false)
  })

  it('sans adresse : rien à géocoder', () => {
    expect(needsVenueGeocoding({ lat: null, lng: null })).toBe(false)
    expect(needsVenueGeocoding({ postal_code: '75011', lat: null, lng: null }, saved)).toBe(false)
  })
})

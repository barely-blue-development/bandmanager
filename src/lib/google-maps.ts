import { isE2EMode } from '@/lib/e2e'
import { loadGoogleMaps } from '@/lib/google-maps-loader'

export type GeocodeResult = { lat: number; lng: number }

/** Coordonnées à enregistrer avec une adresse, et si son géocodage a échoué (BAR-1247). */
export type ResolvedCoordinates = { lat: number | null; lng: number | null; geocodeFailed: boolean }

/**
 * Message d'un enregistrement réussi dont l'adresse n'a pas pu être géocodée (BAR-1247) : la fiche
 * est enregistrée sans coordonnées, elle n'apparaît pas sur la carte.
 */
export const GEOCODE_FAILED_MESSAGE = 'Adresse enregistrée, mais impossible de la placer sur la carte.'

/**
 * Au-delà, on enregistre sans coordonnées : sur un réseau mobile lent, le chargement de l'API Maps
 * ne doit pas bloquer l'enregistrement.
 */
export const GEOCODE_TIMEOUT_MS = 10_000

export function hasCoordinates(value: { lat?: number | null; lng?: number | null } | null | undefined): boolean {
  return value?.lat != null && value?.lng != null
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Géocodage trop long')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

async function geocodeWithMapsJs(address: string): Promise<GeocodeResult> {
  await loadGoogleMaps()
  const maps = window.google?.maps
  if (!maps?.Geocoder) throw new Error('Géocodeur Google Maps indisponible')

  const { results } = await new maps.Geocoder().geocode({ address })
  const location = results?.[0]?.geometry?.location
  if (!location) throw new Error('Adresse introuvable')
  return { lat: location.lat(), lng: location.lng() }
}

/**
 * Coordonnées d'une adresse, par le géocodeur de l'API Maps JavaScript (BAR-1247). L'API REST
 * `geocode/json` refuse les clés restreintes au site ; ici, une seule clé publique restreinte suffit.
 * L'API Maps n'est chargée qu'à ce moment-là : l'enregistrement d'une adresse est le geste du membre.
 * Lève une erreur si l'adresse est introuvable, si Google refuse ou si la réponse tarde.
 */
export async function geocodeAddress(address: string): Promise<GeocodeResult> {
  const trimmed = address.trim()
  if (!trimmed) {
    throw new Error('Address is required for geocoding')
  }

  // In Playwright E2E we avoid external network calls.
  if (isE2EMode()) {
    return { lat: 48.8566, lng: 2.3522 }
  }

  return withTimeout(geocodeWithMapsJs(trimmed), GEOCODE_TIMEOUT_MS)
}

/**
 * Coordonnées à enregistrer (BAR-1247) : l'adresse ne part chez Google que si `shouldGeocode` ;
 * sinon on garde `current`. Un échec du géocodage n'empêche pas l'enregistrement : coordonnées
 * vides et `geocodeFailed`, pour afficher `GEOCODE_FAILED_MESSAGE`.
 */
export async function resolveCoordinates(
  query: string,
  shouldGeocode: boolean,
  current: { lat?: number | null; lng?: number | null }
): Promise<ResolvedCoordinates> {
  if (!shouldGeocode) {
    return { lat: current.lat ?? null, lng: current.lng ?? null, geocodeFailed: false }
  }
  try {
    const { lat, lng } = await geocodeAddress(query)
    return { lat, lng, geocodeFailed: false }
  } catch (error) {
    // Jamais l'adresse dans la console : seulement la raison de l'échec.
    console.warn('[géocodage] enregistrement sans coordonnées :', (error as Error)?.message ?? error)
    return { lat: null, lng: null, geocodeFailed: true }
  }
}

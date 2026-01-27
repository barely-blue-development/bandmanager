import { isE2EMode } from '@/lib/e2e'

export type GeocodeResult = { lat: number; lng: number }

export async function geocodeAddress(address: string): Promise<GeocodeResult> {
  const trimmed = address.trim()
  if (!trimmed) {
    throw new Error('Address is required for geocoding')
  }

  // In Playwright E2E we avoid external network calls.
  if (isE2EMode()) {
    return { lat: 48.8566, lng: 2.3522 }
  }

  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY
  if (!apiKey) {
    throw new Error('Missing VITE_GOOGLE_MAPS_API_KEY environment variable')
  }

  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json')
  url.searchParams.set('address', trimmed)
  url.searchParams.set('key', apiKey)

  const res = await fetch(url.toString())
  if (!res.ok) {
    throw new Error(`Geocoding request failed (${res.status})`)
  }

  const json = (await res.json()) as {
    status: string
    results?: Array<{ geometry: { location: { lat: number; lng: number } } }>
    error_message?: string
  }

  if (json.status !== 'OK' || !json.results?.[0]) {
    throw new Error(json.error_message || `Geocoding failed (${json.status})`)
  }

  return json.results[0].geometry.location
}

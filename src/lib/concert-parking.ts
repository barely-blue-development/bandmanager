import { hasCoordinates, resolveCoordinates } from '@/lib/google-maps'
import { upsertParkingWithExpense, type ConcertParking, type ConcertParkingStatus } from '@/lib/concerts'

export type ConcertParkingDraft = {
  status: ConcertParkingStatus
  address: string | null
  access_code: string | null
  price: number | null
  notes: string | null
}

type ParkingLocation = Pick<ConcertParking, 'address' | 'lat' | 'lng'>

/** Lien « Ouvrir dans Google Maps » : une recherche par l'adresse, ouverte seulement au clic du membre. */
export function parkingMapsUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
}

/**
 * BAR-1247 (minimisation, BAR-1246) : l'adresse du parking ne part chez Google que si elle a
 * changé ou si ses coordonnées manquent, et plus à chaque enregistrement.
 */
export function needsParkingGeocoding(address: string | null | undefined, current: ParkingLocation | null): boolean {
  const next = (address ?? '').trim()
  if (!next) return false
  if (!hasCoordinates(current)) return true
  return next !== (current?.address ?? '').trim()
}

/**
 * Enregistre le parking d'un concert. Un échec du géocodage n'empêche plus l'enregistrement :
 * le parking est enregistré sans coordonnées et `geocodeFailed` permet de prévenir le membre.
 * `current` : le parking tel qu'affiché à l'ouverture du formulaire (`null` s'il n'existe pas).
 */
export async function saveConcertParking(
  concertId: string,
  draft: ConcertParkingDraft,
  current: ParkingLocation | null
): Promise<{ parking: ConcertParking; geocodeFailed: boolean }> {
  const address = draft.address?.trim() ? draft.address : null
  const { lat, lng, geocodeFailed } = await resolveCoordinates(
    address ?? '',
    needsParkingGeocoding(address, current),
    current ?? {}
  )

  const parking = await upsertParkingWithExpense(concertId, {
    status: draft.status,
    address,
    access_code: draft.access_code,
    price: draft.price,
    notes: draft.notes,
    // Sans adresse, on ne touche ni aux coordonnées ni au lien (comportement inchangé).
    ...(address ? { lat, lng, google_maps_url: parkingMapsUrl(address) } : {}),
  })

  return { parking, geocodeFailed }
}

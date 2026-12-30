import { supabase } from '@/lib/supabase'
import { e2eStorageGet, e2eStorageSet, e2eUuid, isE2EMode } from '@/lib/e2e'
import { hasCoordinates, resolveCoordinates, type ResolvedCoordinates } from '@/lib/google-maps'
import type { Database } from '@/types/supabase'

export type Venue = Database['public']['Tables']['venues']['Row']
export type VenueInsert = Database['public']['Tables']['venues']['Insert']
export type VenueUpdate = Database['public']['Tables']['venues']['Update']
export type VenueType = Database['public']['Enums']['venue_type']

const E2E_VENUES_KEY = 'bm_e2e_venues'

export async function listVenues(params?: { search?: string; type?: VenueType | 'all' }) {
  if (isE2EMode()) {
    const venues = e2eStorageGet<Venue[]>(E2E_VENUES_KEY, [])
    const needle = (params?.search ?? '').trim().toLowerCase()
    const type = params?.type ?? 'all'

    const filtered = venues
      .filter((v) => (type === 'all' ? true : v.type === type))
      .filter((v) => {
        if (!needle) return true
        const hay = `${v.name} ${v.city ?? ''} ${v.country ?? ''}`.toLowerCase()
        return hay.includes(needle)
      })
      .sort((a, b) => ((a.created_at ?? '') < (b.created_at ?? '') ? 1 : -1))

    return filtered
  }

  let query = supabase.from('venues').select('*').order('created_at', { ascending: false })

  if (params?.type && params.type !== 'all') {
    query = query.eq('type', params.type)
  }

  const search = params?.search?.trim()
  if (search) {
    // Search by name/city
    query = query.or(`name.ilike.%${search}%,city.ilike.%${search}%`)
  }

  console.debug('[venues] listVenues: calling supabase')
  const { data, error } = await query
  console.debug('[venues] listVenues: supabase returned')
  if (error) throw error
  return data as Venue[]
}

export async function getVenue(id: string) {
  if (isE2EMode()) {
    const venues = e2eStorageGet<Venue[]>(E2E_VENUES_KEY, [])
    const venue = venues.find((v) => v.id === id)
    if (!venue) throw new Error('Venue not found')
    return venue
  }

  const { data, error } = await supabase.from('venues').select('*').eq('id', id).single()
  if (error) throw error
  return data as Venue
}

export async function createVenue(input: Omit<VenueInsert, 'id' | 'created_at' | 'updated_at'>) {
  if (isE2EMode()) {
    const venues = e2eStorageGet<Venue[]>(E2E_VENUES_KEY, [])
    const now = new Date().toISOString()
    const venue: Venue = {
      id: e2eUuid(),
      created_at: now,
      updated_at: now,
      created_by: null,
      ...input,
    } as Venue
    e2eStorageSet(E2E_VENUES_KEY, [venue, ...venues])
    return venue
  }

  const { data, error } = await supabase.from('venues').insert(input).select('*').single()
  if (error) throw error
  return data as Venue
}

export async function updateVenue(id: string, patch: VenueUpdate) {
  if (isE2EMode()) {
    const venues = e2eStorageGet<Venue[]>(E2E_VENUES_KEY, [])
    const now = new Date().toISOString()
    const next = venues.map((v) => (v.id === id ? ({ ...v, ...patch, updated_at: now } as Venue) : v))
    e2eStorageSet(E2E_VENUES_KEY, next)
    const updated = next.find((v) => v.id === id)
    if (!updated) throw new Error('Venue not found')
    return updated
  }

  const { data, error } = await supabase.from('venues').update(patch).eq('id', id).select('*').single()
  if (error) throw error
  return data as Venue
}

export async function deleteVenue(id: string) {
  if (isE2EMode()) {
    const venues = e2eStorageGet<Venue[]>(E2E_VENUES_KEY, [])
    e2eStorageSet(
      E2E_VENUES_KEY,
      venues.filter((v) => v.id !== id)
    )
    return
  }

  const { error } = await supabase.from('venues').delete().eq('id', id)
  if (error) throw error
}

type VenueAddressFields = Partial<Pick<Venue, 'address' | 'postal_code' | 'city' | 'country' | 'lat' | 'lng'>>

const ADDRESS_FIELDS = ['address', 'postal_code', 'city', 'country'] as const

function addressPart(value: string | null | undefined) {
  return (value ?? '').toString().trim()
}

/**
 * Adresse envoyée au géocodeur : « rue, code postal, ville, pays ». Vide sans rue, ville ni pays
 * (un code postal seul ne suffit pas à placer un lieu).
 */
export function venueGeocodeQuery(venue: VenueAddressFields): string {
  if (!addressPart(venue.address) && !addressPart(venue.city) && !addressPart(venue.country)) return ''
  return ADDRESS_FIELDS.map((field) => addressPart(venue[field]))
    .filter(Boolean)
    .join(', ')
}

/**
 * BAR-1247 (minimisation, BAR-1246) : l'adresse d'un lieu ne part chez Google que si ses
 * coordonnées manquent, ou si la rue, le code postal, la ville ou le pays ont changé sans que de
 * nouvelles coordonnées les accompagnent. Une suggestion Google choisie dans le formulaire fournit
 * déjà les coordonnées de sa nouvelle adresse : pas de second envoi.
 * `previous` : le lieu enregistré (modification) ; absent à la création.
 */
export function needsVenueGeocoding(draft: VenueAddressFields, previous?: VenueAddressFields | null): boolean {
  if (!venueGeocodeQuery(draft)) return false
  if (!hasCoordinates(draft)) return true
  if (!previous) return false
  const addressChanged = ADDRESS_FIELDS.some((field) => addressPart(draft[field]) !== addressPart(previous[field]))
  if (!addressChanged) return false
  return draft.lat === previous.lat && draft.lng === previous.lng
}

/** Coordonnées à enregistrer avec le lieu : géocodage seulement si nécessaire, jamais bloquant. */
export function resolveVenueCoordinates(
  draft: VenueAddressFields,
  previous?: VenueAddressFields | null
): Promise<ResolvedCoordinates> {
  return resolveCoordinates(venueGeocodeQuery(draft), needsVenueGeocoding(draft, previous), draft)
}

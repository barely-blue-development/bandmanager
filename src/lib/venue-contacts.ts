import { supabase } from '@/lib/supabase'
import { e2eStorageGet, e2eStorageSet, e2eUuid, isE2EMode } from '@/lib/e2e'
import type { Database } from '@/types/supabase'

export type VenueContact = Database['public']['Tables']['venue_contacts']['Row']
export type VenueContactInsert = Database['public']['Tables']['venue_contacts']['Insert']

const E2E_VENUE_CONTACTS_KEY = 'bm_e2e_venue_contacts'

export async function listVenueContactsByVenue(venueId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<VenueContact[]>(E2E_VENUE_CONTACTS_KEY, [])
    return rows.filter((r) => r.venue_id === venueId)
  }

  const { data, error } = await supabase
    .from('venue_contacts')
    .select('*')
    .eq('venue_id', venueId)
    .order('created_at', { ascending: true })

  if (error) throw error
  return data as VenueContact[]
}

export async function listVenueContactsByContact(contactId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<VenueContact[]>(E2E_VENUE_CONTACTS_KEY, [])
    return rows.filter((r) => r.contact_id === contactId)
  }

  const { data, error } = await supabase
    .from('venue_contacts')
    .select('*')
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })

  if (error) throw error
  return data as VenueContact[]
}

export async function addVenueContact(input: Omit<VenueContactInsert, 'id' | 'created_at'>) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<VenueContact[]>(E2E_VENUE_CONTACTS_KEY, [])
    const now = new Date().toISOString()
    const row: VenueContact = {
      id: e2eUuid(),
      created_at: now,
      is_primary: false,
      ...input,
    } as VenueContact

    // enforce unique (venue_id, contact_id)
    const next = [row, ...rows.filter((r) => !(r.venue_id === row.venue_id && r.contact_id === row.contact_id))]
    e2eStorageSet(E2E_VENUE_CONTACTS_KEY, next)
    return row
  }

  const { data, error } = await supabase.from('venue_contacts').insert(input).select('*').single()
  if (error) throw error
  return data as VenueContact
}

export async function removeVenueContact(venueId: string, contactId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<VenueContact[]>(E2E_VENUE_CONTACTS_KEY, [])
    e2eStorageSet(
      E2E_VENUE_CONTACTS_KEY,
      rows.filter((r) => !(r.venue_id === venueId && r.contact_id === contactId))
    )
    return
  }

  const { error } = await supabase
    .from('venue_contacts')
    .delete()
    .eq('venue_id', venueId)
    .eq('contact_id', contactId)

  if (error) throw error
}

export async function setPrimaryVenueContact(venueId: string, contactId: string, isPrimary: boolean) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<VenueContact[]>(E2E_VENUE_CONTACTS_KEY, [])
    const next = rows.map((r) => {
      if (r.venue_id !== venueId) return r
      if (isPrimary) {
        // Only one primary per venue
        return { ...r, is_primary: r.contact_id === contactId }
      }
      if (r.contact_id === contactId) return { ...r, is_primary: false }
      return r
    })
    e2eStorageSet(E2E_VENUE_CONTACTS_KEY, next)
    return
  }

  if (isPrimary) {
    // Clear previous primary then set
    const { error: clearError } = await supabase
      .from('venue_contacts')
      .update({ is_primary: false })
      .eq('venue_id', venueId)
      .eq('is_primary', true)
    if (clearError) throw clearError
  }

  const { error } = await supabase
    .from('venue_contacts')
    .update({ is_primary: isPrimary })
    .eq('venue_id', venueId)
    .eq('contact_id', contactId)

  if (error) throw error
}

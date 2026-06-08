import { supabase } from '@/lib/supabase'
import { e2eStorageGet, e2eStorageSet, e2eUuid, isE2EMode } from '@/lib/e2e'
import type { Database } from '@/types/supabase'

export type Contact = Database['public']['Tables']['contacts']['Row']
export type ContactInsert = Database['public']['Tables']['contacts']['Insert']
export type ContactUpdate = Database['public']['Tables']['contacts']['Update']

const E2E_CONTACTS_KEY = 'bm_e2e_contacts'

export async function listContacts(params?: { search?: string }) {
  if (isE2EMode()) {
    const contacts = e2eStorageGet<Contact[]>(E2E_CONTACTS_KEY, [])
    const needle = (params?.search ?? '').trim().toLowerCase()

    const filtered = contacts
      .filter((c) => {
        if (!needle) return true
        const hay = `${c.first_name ?? ''} ${c.last_name ?? ''} ${c.email ?? ''}`.toLowerCase()
        return hay.includes(needle)
      })
      .sort((a, b) => ((a.created_at ?? '') < (b.created_at ?? '') ? 1 : -1))

    return filtered
  }

  let query = supabase.from('contacts').select('*').order('created_at', { ascending: false })

  const search = params?.search?.trim()
  if (search) {
    query = query.or(
      `first_name.ilike.%${search}%,last_name.ilike.%${search}%,email.ilike.%${search}%`
    )
  }

  console.debug('[contacts] listContacts: calling supabase')
  const { data, error } = await query
  console.debug('[contacts] listContacts: supabase returned')
  if (error) throw error
  return data as Contact[]
}

export async function getContact(id: string) {
  if (isE2EMode()) {
    const contacts = e2eStorageGet<Contact[]>(E2E_CONTACTS_KEY, [])
    const contact = contacts.find((c) => c.id === id)
    if (!contact) throw new Error('Contact not found')
    return contact
  }

  const { data, error } = await supabase.from('contacts').select('*').eq('id', id).single()
  if (error) throw error
  return data as Contact
}

export async function createContact(input: Omit<ContactInsert, 'id' | 'created_at' | 'updated_at'>) {
  if (isE2EMode()) {
    const contacts = e2eStorageGet<Contact[]>(E2E_CONTACTS_KEY, [])
    const now = new Date().toISOString()
    const contact: Contact = {
      id: e2eUuid(),
      created_at: now,
      updated_at: now,
      created_by: null,
      ...input,
    } as Contact
    e2eStorageSet(E2E_CONTACTS_KEY, [contact, ...contacts])
    return contact
  }

  const { data, error } = await supabase.from('contacts').insert(input).select('*').single()
  if (error) throw error
  return data as Contact
}

export async function updateContact(id: string, patch: ContactUpdate) {
  if (isE2EMode()) {
    const contacts = e2eStorageGet<Contact[]>(E2E_CONTACTS_KEY, [])
    const now = new Date().toISOString()
    const next = contacts.map((c) => (c.id === id ? ({ ...c, ...patch, updated_at: now } as Contact) : c))
    e2eStorageSet(E2E_CONTACTS_KEY, next)
    const updated = next.find((c) => c.id === id)
    if (!updated) throw new Error('Contact not found')
    return updated
  }

  const { data, error } = await supabase.from('contacts').update(patch).eq('id', id).select('*').single()
  if (error) throw error
  return data as Contact
}

export async function deleteContact(id: string) {
  if (isE2EMode()) {
    const contacts = e2eStorageGet<Contact[]>(E2E_CONTACTS_KEY, [])
    e2eStorageSet(
      E2E_CONTACTS_KEY,
      contacts.filter((c) => c.id !== id)
    )
    return
  }

  const { error } = await supabase.from('contacts').delete().eq('id', id)
  if (error) throw error
}

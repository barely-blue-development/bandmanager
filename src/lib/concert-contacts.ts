import { supabase } from '@/lib/supabase'
import { e2eStorageGet, e2eStorageSet, e2eUuid, isE2EMode } from '@/lib/e2e'
import type { Database } from '@/types/supabase'

export type ConcertContact = Database['public']['Tables']['concert_contacts']['Row']
export type ConcertContactInsert = Database['public']['Tables']['concert_contacts']['Insert']

const E2E_CONCERT_CONTACTS_KEY = 'bm_e2e_concert_contacts'

export async function listConcertContacts(concertId: string) {
    if (isE2EMode()) {
        const rows = e2eStorageGet<ConcertContact[]>(E2E_CONCERT_CONTACTS_KEY, [])
        return rows.filter((r) => r.concert_id === concertId)
    }

    const { data, error } = await supabase
        .from('concert_contacts')
        .select('*')
        .eq('concert_id', concertId)
        .order('created_at', { ascending: true })

    if (error) throw error
    return data as ConcertContact[]
}

export async function setConcertContacts(concertId: string, contactIds: string[]) {
    if (isE2EMode()) {
        const rows = e2eStorageGet<ConcertContact[]>(E2E_CONCERT_CONTACTS_KEY, [])
        const next = rows.filter((r) => r.concert_id !== concertId)
        const now = new Date().toISOString()

        for (const contactId of contactIds) {
            if (!contactId || contactId === 'none') continue
            next.push({
                id: e2eUuid(),
                concert_id: concertId,
                contact_id: contactId,
                is_primary: false,
                created_at: now,
            } as ConcertContact)
        }

        e2eStorageSet(E2E_CONCERT_CONTACTS_KEY, next)
        return
    }

    // Use a transaction-like approach: delete all, then insert
    await supabase.from('concert_contacts').delete().eq('concert_id', concertId)

    const validIds = contactIds.filter(id => id && id !== 'none')

    if (validIds.length > 0) {
        const inserts: ConcertContactInsert[] = validIds.map((contactId) => ({
            concert_id: concertId,
            contact_id: contactId,
            is_primary: false,
        }))

        const { error } = await supabase.from('concert_contacts').insert(inserts)
        if (error) throw error
    }
}

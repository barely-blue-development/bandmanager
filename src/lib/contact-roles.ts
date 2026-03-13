import { supabase } from '@/lib/supabase'

export interface ContactRole {
    id: string
    label: string
    sort_order: number
    created_at: string
}

export async function listContactRoles(): Promise<ContactRole[]> {
    const { data, error } = await supabase
        .from('contact_roles')
        .select('*')
        .order('sort_order', { ascending: true })

    if (error) throw error
    return data as ContactRole[]
}

export async function createContactRole(label: string, sort_order: number): Promise<ContactRole> {
    const { data, error } = await supabase
        .from('contact_roles')
        .insert({ label, sort_order })
        .select('*')
        .single()

    if (error) throw error
    return data as ContactRole
}

export async function updateContactRole(id: string, patch: { label?: string; sort_order?: number }): Promise<ContactRole> {
    if (patch.label) {
        // Fetch the old role to propagate the update to contacts
        const { data: oldRole, error: fetchError } = await supabase
            .from('contact_roles')
            .select('label')
            .eq('id', id)
            .single()

        if (fetchError) throw fetchError

        // If the label has changed, update matching contacts
        if (oldRole && oldRole.label !== patch.label) {
            const { error: contactsError } = await supabase
                .from('contacts')
                .update({ role: patch.label })
                .eq('role', oldRole.label)

            if (contactsError) throw contactsError
        }
    }

    const { data, error } = await supabase
        .from('contact_roles')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single()

    if (error) throw error
    return data as ContactRole
}

export async function deleteContactRole(id: string): Promise<void> {
    const { data: oldRole, error: fetchError } = await supabase
        .from('contact_roles')
        .select('label')
        .eq('id', id)
        .single()

    if (fetchError) throw fetchError

    if (oldRole) {
        const { error: contactsError } = await supabase
            .from('contacts')
            .update({ role: null })
            .eq('role', oldRole.label)

        if (contactsError) throw contactsError
    }

    const { error } = await supabase.from('contact_roles').delete().eq('id', id)
    if (error) throw error
}

export async function updateContactRolesOrder(updates: { id: string; sort_order: number }[]): Promise<void> {
    const promises = updates.map(update =>
        supabase
            .from('contact_roles')
            .update({ sort_order: update.sort_order })
            .eq('id', update.id)
    )

    // Attendre que toutes les requêtes soient terminées
    const results = await Promise.all(promises)
    const error = results.find(res => res.error)?.error
    if (error) throw error
}

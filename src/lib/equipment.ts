import { supabase } from '@/lib/supabase'
import { e2eStorageGet, e2eStorageSet, e2eUuid, isE2EMode } from '@/lib/e2e'
import type { Database } from '@/types/supabase'

export type Equipment = Database['public']['Tables']['equipment']['Row']
export type EquipmentInsert = Database['public']['Tables']['equipment']['Insert']
export type EquipmentUpdate = Database['public']['Tables']['equipment']['Update']

export type EquipmentCategory = Database['public']['Enums']['equipment_category']
export type EquipmentOwnerType = Database['public']['Enums']['equipment_owner_type']

const E2E_EQUIPMENT_KEY = 'bm_e2e_equipment'

/**
 * Matériel actif au sens de la base : `is_active = true`, comme le filtre Supabase de
 * `listAllEquipment` et la RLS de lecture de `equipment`. Une valeur nulle n'est donc pas active.
 * Le harnais `?__e2e` filtre avec cette même fonction (BAR-1044).
 */
export function isActiveEquipment(item: Pick<Equipment, 'is_active'>) {
  return item.is_active === true
}

/**
 * Clés `undefined` retirées, comme supabase-js qui ne les envoie pas : en base, la colonne garde
 * sa valeur (mise à jour) ou prend sa valeur par défaut (création).
 */
function withoutUndefined<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Partial<T>
}

export async function listEquipment(params: {
  view: 'mine' | 'group' | 'home'
  currentEmail: string
  includeInactive?: boolean
}) {
  const includeInactive = params.includeInactive ?? false

  if (isE2EMode()) {
    const rows = e2eStorageGet<Equipment[]>(E2E_EQUIPMENT_KEY, [])
    const filtered = rows
      .filter((row) => includeInactive || isActiveEquipment(row))
      .filter((row) => {
        if (params.view === 'mine') return row.owner_type === 'personal' && row.owner_id === params.currentEmail
        if (params.view === 'group') return row.owner_type === 'shared'
        return row.stored_at_user_id === params.currentEmail
      })
      .sort((a, b) => {
        if (a.sort_order != null && b.sort_order != null) return a.sort_order - b.sort_order
        return (a.created_at ?? '') < (b.created_at ?? '') ? 1 : -1
      })

    return filtered
  }

  let query = supabase
    .from('equipment')
    .select('*')
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })

  if (!includeInactive) {
    query = query.eq('is_active', true)
  }

  if (params.view === 'mine') {
    query = query.eq('owner_type', 'personal').eq('owner_id', params.currentEmail)
  } else if (params.view === 'group') {
    query = query.eq('owner_type', 'shared')
  } else {
    query = query.eq('stored_at_user_id', params.currentEmail)
  }

  const { data, error } = await query
  if (error) throw error
  return data as Equipment[]
}

export async function listAllEquipment(params?: { includeInactive?: boolean }) {
  const includeInactive = params?.includeInactive ?? false

  if (isE2EMode()) {
    const rows = e2eStorageGet<Equipment[]>(E2E_EQUIPMENT_KEY, [])
    return rows
      .filter((row) => includeInactive || isActiveEquipment(row))
      .sort((a, b) => {
        if (a.sort_order != null && b.sort_order != null) return a.sort_order - b.sort_order
        return (a.created_at ?? '') < (b.created_at ?? '') ? 1 : -1
      })
  }

  let query = supabase
    .from('equipment')
    .select('*')
    .order('sort_order', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
  if (!includeInactive) query = query.eq('is_active', true)

  const { data, error } = await query
  if (error) throw error
  return data as Equipment[]
}

export async function getEquipment(id: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<Equipment[]>(E2E_EQUIPMENT_KEY, [])
    const item = rows.find((r) => r.id === id)
    if (!item) throw new Error('Equipment not found')
    return item
  }

  const { data, error } = await supabase.from('equipment').select('*').eq('id', id).single()
  if (error) throw error
  return data as Equipment
}

export async function createEquipment(input: Omit<EquipmentInsert, 'id' | 'created_at' | 'updated_at'>) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<Equipment[]>(E2E_EQUIPMENT_KEY, [])
    const now = new Date().toISOString()
    // Comme la base : `is_active` absent prend la valeur par défaut (true), un `null` explicite reste nul.
    const item: Equipment = {
      id: e2eUuid(),
      created_at: now,
      updated_at: now,
      created_by: input.created_by ?? null,
      is_active: true,
      ...withoutUndefined(input),
    } as Equipment

    e2eStorageSet(E2E_EQUIPMENT_KEY, [item, ...rows])
    return item
  }

  const { data, error } = await supabase.from('equipment').insert(input).select('*').single()
  if (error) throw error
  return data as Equipment
}

export async function updateEquipment(id: string, patch: EquipmentUpdate) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<Equipment[]>(E2E_EQUIPMENT_KEY, [])
    const now = new Date().toISOString()
    const next = rows.map((r) =>
      r.id === id ? ({ ...r, ...withoutUndefined(patch), updated_at: now } as Equipment) : r
    )
    e2eStorageSet(E2E_EQUIPMENT_KEY, next)
    const updated = next.find((r) => r.id === id)
    if (!updated) throw new Error('Equipment not found')
    return updated
  }

  const { data, error } = await supabase.from('equipment').update(patch).eq('id', id).select('*').single()
  if (error) throw error
  return data as Equipment
}

export async function deleteEquipment(id: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<Equipment[]>(E2E_EQUIPMENT_KEY, [])
    e2eStorageSet(
      E2E_EQUIPMENT_KEY,
      rows.filter((r) => r.id !== id)
    )
    return
  }

  const { error } = await supabase.from('equipment').delete().eq('id', id)
  if (error) throw error
}

/**
 * Met à jour l'ordre de plusieurs équipements en une seule passe.
 * `orderedIds` est la liste des IDs dans le nouvel ordre désiré.
 */
export async function updateEquipmentOrder(orderedIds: string[]) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<Equipment[]>(E2E_EQUIPMENT_KEY, [])
    const orderMap = new Map(orderedIds.map((id, i) => [id, i]))
    const next = rows.map((r) => {
      const newOrder = orderMap.get(r.id)
      return newOrder !== undefined ? { ...r, sort_order: newOrder } : r
    })
    e2eStorageSet(E2E_EQUIPMENT_KEY, next)
    return
  }

  // Mise à jour en parallèle de chaque ligne
  const updates = orderedIds.map((id, i) =>
    supabase.from('equipment').update({ sort_order: i }).eq('id', id)
  )
  const results = await Promise.all(updates)
  const failed = results.find((r) => r.error)
  if (failed?.error) throw failed.error
}

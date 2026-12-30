import { differenceInCalendarDays, parseISO } from 'date-fns'

import { supabase } from '@/lib/supabase'
import { E2E_BAND_ID, e2eStorageGet, e2eStorageSet, e2eUuid, getE2EAppUser, isE2EMode } from '@/lib/e2e'
import type { Database } from '@/types/supabase'

export type ConcertEquipment = Database['public']['Tables']['concert_equipment']['Row']
export type ConcertEquipmentInsert = Database['public']['Tables']['concert_equipment']['Insert']
export type ConcertEquipmentUpdate = Database['public']['Tables']['concert_equipment']['Update']
export type EquipmentCheckStatus = Database['public']['Enums']['equipment_check_status']

export type ConcertPreparation = Database['public']['Tables']['concert_preparation']['Row']
export type ConcertPreparationInsert = Database['public']['Tables']['concert_preparation']['Insert']
export type ConcertPreparationUpdate = Database['public']['Tables']['concert_preparation']['Update']
export type ConcertPreparationStatus = Database['public']['Enums']['concert_preparation_status']
export const PREPARATION_REMINDER_OFFSETS_DAYS = [14, 7, 1] as const
export type PreparationReminderOffsetDays = (typeof PREPARATION_REMINDER_OFFSETS_DAYS)[number]

const E2E_CONCERT_EQUIPMENT_KEY = 'bm_e2e_concert_equipment'
const E2E_CONCERT_PREPARATION_KEY = 'bm_e2e_concert_preparation'

function nowIso() {
  return new Date().toISOString()
}

export function getPreparationReminderOffsetDays(params: {
  concertDate: string
  now?: Date
}): PreparationReminderOffsetDays | null {
  const concertDay = parseISO(params.concertDate)
  const now = params.now ?? new Date()
  const diff = differenceInCalendarDays(concertDay, now)

  if (PREPARATION_REMINDER_OFFSETS_DAYS.includes(diff as PreparationReminderOffsetDays)) {
    return diff as PreparationReminderOffsetDays
  }

  return null
}

export function buildPreparationSummary(rows: ConcertEquipment[]) {
  const normalized = rows.map((row) => ({ ...row, status: (row.status ?? 'pending') as EquipmentCheckStatus }))
  const required = normalized.filter((row) => row.is_required ?? true)

  const ready = required.filter((row) => row.status === 'ready').length
  const missing = required.filter((row) => row.status === 'missing').length
  const issue = required.filter((row) => row.status === 'issue').length
  const pending = required.filter((row) => row.status === 'pending').length

  return {
    requiredCount: required.length,
    readyCount: ready,
    missingCount: missing,
    issueCount: issue,
    pendingCount: pending,
  }
}

export function computePreparationStatus(params: {
  concertDate: string
  equipment: ConcertEquipment[]
  now?: Date
}): ConcertPreparationStatus {
  const { concertDate, equipment } = params
  const now = params.now ?? new Date()

  const summary = buildPreparationSummary(equipment)
  const allReady = summary.requiredCount > 0 && summary.readyCount === summary.requiredCount

  if (allReady) return 'completed'

  const concertDay = parseISO(concertDate)
  const diff = differenceInCalendarDays(concertDay, now)

  if (diff <= 1 && summary.requiredCount > 0) return 'overdue'
  if (summary.requiredCount > 0) return 'in_progress'
  return 'not_started'
}

export async function listConcertEquipment(concertId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertEquipment[]>(E2E_CONCERT_EQUIPMENT_KEY, [])
    return rows.filter((row) => row.concert_id === concertId)
  }

  const { data, error } = await supabase.from('concert_equipment').select('*').eq('concert_id', concertId).order('created_at')
  if (error) throw error
  return (data ?? []) as ConcertEquipment[]
}

export async function upsertConcertEquipment(input: ConcertEquipmentInsert) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertEquipment[]>(E2E_CONCERT_EQUIPMENT_KEY, [])
    const now = nowIso()
    const existingIndex = rows.findIndex(
      (row) => row.concert_id === input.concert_id && row.equipment_id === input.equipment_id
    )

    if (existingIndex >= 0) {
      const updated = { ...rows[existingIndex], ...input, updated_at: now } as ConcertEquipment
      const next = [...rows]
      next[existingIndex] = updated
      e2eStorageSet(E2E_CONCERT_EQUIPMENT_KEY, next)
      return updated
    }

    const nextItem: ConcertEquipment = {
      id: e2eUuid(),
      band_id: E2E_BAND_ID,
      created_at: now,
      updated_at: now,
      status: (input.status ?? 'pending') as EquipmentCheckStatus,
      is_required: input.is_required ?? true,
      checked_by: input.checked_by ?? null,
      checked_at: input.checked_at ?? null,
      notes: input.notes ?? null,
      concert_id: input.concert_id,
      equipment_id: input.equipment_id,
    }

    e2eStorageSet(E2E_CONCERT_EQUIPMENT_KEY, [nextItem, ...rows])
    return nextItem
  }

  const { data, error } = await supabase
    .from('concert_equipment')
    // Multi-groupe (BAR-1168, G6) : la clé unique inclut `band_id`. Le front ne l'envoie pas (G18) :
    // la base prend son défaut, le groupe du compte connecté.
    .upsert(input, { onConflict: 'concert_id,equipment_id,band_id' })
    .select('*')
    .single()
  if (error) throw error
  return data as ConcertEquipment
}

export async function updateConcertEquipment(id: string, patch: ConcertEquipmentUpdate) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertEquipment[]>(E2E_CONCERT_EQUIPMENT_KEY, [])
    const now = nowIso()
    const next = rows.map((row) => (row.id === id ? ({ ...row, ...patch, updated_at: now } as ConcertEquipment) : row))
    e2eStorageSet(E2E_CONCERT_EQUIPMENT_KEY, next)
    const updated = next.find((row) => row.id === id)
    if (!updated) throw new Error('Concert equipment not found')
    return updated
  }

  const { data, error } = await supabase.from('concert_equipment').update(patch).eq('id', id).select('*').single()
  if (error) throw error
  return data as ConcertEquipment
}

export async function deleteConcertEquipment(id: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertEquipment[]>(E2E_CONCERT_EQUIPMENT_KEY, [])
    e2eStorageSet(
      E2E_CONCERT_EQUIPMENT_KEY,
      rows.filter((row) => row.id !== id)
    )
    return
  }

  const { error } = await supabase.from('concert_equipment').delete().eq('id', id)
  if (error) throw error
}

export async function getConcertPreparation(concertId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertPreparation[]>(E2E_CONCERT_PREPARATION_KEY, [])
    return rows.find((row) => row.concert_id === concertId) ?? null
  }

  const { data, error } = await supabase.from('concert_preparation').select('*').eq('concert_id', concertId).maybeSingle()
  if (error) throw error
  return data as ConcertPreparation | null
}

export async function listConcertPreparations(concertIds: string[]) {
  if (concertIds.length === 0) return []

  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertPreparation[]>(E2E_CONCERT_PREPARATION_KEY, [])
    return rows.filter((row) => concertIds.includes(row.concert_id))
  }

  const { data, error } = await supabase.from('concert_preparation').select('*').in('concert_id', concertIds)
  if (error) throw error
  return (data ?? []) as ConcertPreparation[]
}

export async function upsertConcertPreparation(input: ConcertPreparationInsert) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertPreparation[]>(E2E_CONCERT_PREPARATION_KEY, [])
    const now = nowIso()
    const existingIndex = rows.findIndex((row) => row.concert_id === input.concert_id)

    if (existingIndex >= 0) {
      const updated = { ...rows[existingIndex], ...input, updated_at: now } as ConcertPreparation
      const next = [...rows]
      next[existingIndex] = updated
      e2eStorageSet(E2E_CONCERT_PREPARATION_KEY, next)
      return updated
    }

    const nextItem: ConcertPreparation = {
      id: e2eUuid(),
      band_id: E2E_BAND_ID,
      concert_id: input.concert_id,
      status: (input.status ?? 'not_started') as ConcertPreparationStatus,
      reminder_sent_3_days: input.reminder_sent_3_days ?? false,
      reminder_sent_1_day: input.reminder_sent_1_day ?? false,
      completed_at: input.completed_at ?? null,
      created_at: now,
      updated_at: now,
    }

    e2eStorageSet(E2E_CONCERT_PREPARATION_KEY, [nextItem, ...rows])
    return nextItem
  }

  const { data, error } = await supabase
    .from('concert_preparation')
    // Multi-groupe (BAR-1168, G6) : une préparation par concert et par groupe ; `band_id` par défaut.
    .upsert(input, { onConflict: 'concert_id,band_id' })
    .select('*')
    .single()
  if (error) throw error
  return data as ConcertPreparation
}

export function resolveCheckedByEmail(value: string | null | undefined) {
  if (value?.trim()) return value
  const appUser = getE2EAppUser()
  return appUser.email
}

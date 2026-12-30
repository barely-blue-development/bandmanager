import { format, parseISO, isSameDay, isSameMonth, isSameYear } from 'date-fns'
import { fr } from 'date-fns/locale'
import { supabase } from '@/lib/supabase'
import { e2eStorageGet, e2eStorageSet, e2eUuid, isE2EMode } from '@/lib/e2e'
import { setConcertContacts } from '@/lib/concert-contacts'
import { notifyConcertCreated } from '@/lib/concert-notifications'
import { getBandDisplayName } from '@/lib/group-settings'
import type { Database } from '@/types/supabase'

export type Concert = Database['public']['Tables']['concerts']['Row']
export type ConcertInsert = Database['public']['Tables']['concerts']['Insert']
export type ConcertUpdate = Database['public']['Tables']['concerts']['Update']
export type ConcertStatus = Database['public']['Enums']['concert_status']

export type ConcertTransaction = Database['public']['Tables']['concert_transactions']['Row']
export type ConcertTransactionInsert = Database['public']['Tables']['concert_transactions']['Insert']
export type ConcertTransactionUpdate = Database['public']['Tables']['concert_transactions']['Update']
export type TransactionPartyType = Database['public']['Enums']['transaction_party_type']

export type ConcertParking = Database['public']['Tables']['concert_parking']['Row']
export type ConcertParkingInsert = Database['public']['Tables']['concert_parking']['Insert']
export type ConcertParkingUpdate = Database['public']['Tables']['concert_parking']['Update']
export type ConcertParkingStatus = Database['public']['Enums']['parking_status']

export type ConcertCaptation = Database['public']['Tables']['concert_captation']['Row']
export type ConcertCaptationInsert = Database['public']['Tables']['concert_captation']['Insert']
export type ConcertCaptationUpdate = Database['public']['Tables']['concert_captation']['Update']
export type CaptationType = Database['public']['Enums']['captation_type']

export type ConcertLineup = Database['public']['Tables']['concert_lineup']['Row']
export type ConcertLineupInsert = Database['public']['Tables']['concert_lineup']['Insert']
export type ConcertLineupUpdate = Database['public']['Tables']['concert_lineup']['Update']

const E2E_CONCERTS_KEY = 'bm_e2e_concerts'
const E2E_TRANSACTIONS_KEY = 'bm_e2e_concert_transactions'
const E2E_PARKING_KEY = 'bm_e2e_concert_parking'
const E2E_CAPTATION_KEY = 'bm_e2e_concert_captation'
const E2E_LINEUP_KEY = 'bm_e2e_concert_lineup'

function nowIso() {
  return new Date().toISOString()
}

function asTimeValue(v: string | null | undefined) {
  if (!v) return null
  const s = v.trim()
  return s ? s : null
}

export function parseTimeToMinutes(time: string | null | undefined): number | null {
  if (!time) return null
  const t = time.trim()
  if (!t) return null

  // Accept HH:mm or HH:mm:ss
  const parts = t.split(':')
  if (parts.length < 2) return null
  const hours = Number(parts[0])
  const minutes = Number(parts[1])
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null
  return hours * 60 + minutes
}

export function formatMoney(amount: number | null | undefined) {
  const n = amount ?? 0
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n)
}

export function formatDateTime(isoStart: string, isoEnd?: string | null) {
  try {
    const startObj = parseISO(isoStart)
    const endObj = isoEnd ? parseISO(isoEnd) : null

    if (endObj && !isSameDay(startObj, endObj)) {
      const sameYear = isSameYear(startObj, endObj)
      const sameMonth = sameYear && isSameMonth(startObj, endObj)

      if (sameMonth) {
        return `Du ${format(startObj, 'd', { locale: fr })} au ${format(endObj, 'd MMM yyyy', { locale: fr })}`
      }
      if (sameYear) {
        return `Du ${format(startObj, 'd MMM', { locale: fr })} au ${format(endObj, 'd MMM yyyy', { locale: fr })}`
      }
      return `Du ${format(startObj, 'd MMM yyyy', { locale: fr })} au ${format(endObj, 'd MMM yyyy', { locale: fr })}`
    }

    const timeStartStr = format(startObj, 'HH:mm', { locale: fr })
    const dateStartStr = format(startObj, 'EEE d MMM yyyy', { locale: fr })

    if (timeStartStr !== '00:00') {
      return `${dateStartStr} · ${timeStartStr}`
    }
    return dateStartStr
  } catch {
    return isoStart
  }
}

export function getConcertTotalExpenses(expenses: Array<{ amount?: number | null }>) {
  return expenses.reduce((sum, e) => sum + Number(e.amount ?? 0), 0)
}

export function getConcertTotalIncomes(incomes: Array<{ amount?: number | null }>) {
  return incomes.reduce((sum, i) => sum + Number(i.amount ?? 0), 0)
}

export function getConcertBalance(expensesTotal: number, incomesTotal: number) {
  return incomesTotal - expensesTotal
}

export type ConcertTimelineItem = {
  key: string
  minutes: number
  timeLabel: string
  title: string
  subtitle?: string
}

function minutesToLabel(minutes: number) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function buildConcertTimeline(params: {
  concert: Pick<Concert, 'doors_time' | 'soundcheck_time' | 'concert_start_time'>
  lineup: Array<Pick<ConcertLineup, 'id' | 'order_index' | 'artist_name' | 'slot_start' | 'slot_end' | 'is_our_band'>>
}) {
  const items: ConcertTimelineItem[] = []

  const doors = parseTimeToMinutes(params.concert.doors_time)
  if (doors != null) {
    items.push({ key: 'doors', minutes: doors, timeLabel: minutesToLabel(doors), title: 'Ouverture des portes' })
  }

  const soundcheck = parseTimeToMinutes(params.concert.soundcheck_time)
  if (soundcheck != null) {
    items.push({
      key: 'soundcheck',
      minutes: soundcheck,
      timeLabel: minutesToLabel(soundcheck),
      title: 'Balance (soundcheck)',
    })
  }

  const start = parseTimeToMinutes(params.concert.concert_start_time)
  if (start != null) {
    items.push({ key: 'concert-start', minutes: start, timeLabel: minutesToLabel(start), title: 'Début concert' })
  }

  const lineupSorted = [...params.lineup].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  for (const slot of lineupSorted) {
    const slotStart = parseTimeToMinutes(slot.slot_start)
    if (slotStart != null) {
      items.push({
        key: `lineup-${slot.id}-start`,
        minutes: slotStart,
        timeLabel: minutesToLabel(slotStart),
        title: slot.artist_name,
        subtitle: slot.is_our_band ? 'Notre groupe' : undefined,
      })
    }

    const slotEnd = parseTimeToMinutes(slot.slot_end)
    if (slotEnd != null) {
      items.push({
        key: `lineup-${slot.id}-end`,
        minutes: slotEnd,
        timeLabel: minutesToLabel(slotEnd),
        title: `Fin: ${slot.artist_name}`,
        subtitle: slot.is_our_band ? 'Notre groupe' : undefined,
      })
    }
  }

  return items.sort((a, b) => a.minutes - b.minutes)
}

export async function listConcerts() {
  if (isE2EMode()) {
    const rows = e2eStorageGet<Concert[]>(E2E_CONCERTS_KEY, [])
    return rows.sort((a, b) => (a.date_start < b.date_start ? 1 : -1))
  }

  console.debug('[concerts] listConcerts: calling supabase')
  const { data, error } = await supabase.from('concerts').select('*').order('date_start', { ascending: false })
  console.debug('[concerts] listConcerts: supabase returned')
  if (error) throw error
  return (data ?? []) as Concert[]
}

export async function getConcert(id: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<Concert[]>(E2E_CONCERTS_KEY, [])
    const found = rows.find((c) => c.id === id)
    if (!found) throw new Error('Concert not found')
    return found
  }

  const { data, error } = await supabase.from('concerts').select('*').eq('id', id).single()
  if (error) throw error
  return data as Concert
}

export async function createConcert(
  input: Omit<ConcertInsert, 'id' | 'created_at' | 'updated_at'> & { contact_ids?: string[] },
  options: {
    /**
     * Nom de « notre groupe » dans la programmation créée avec le concert : celui du groupe du
     * compte (`useBandName`, BAR-1173). Par défaut, le nom saisi sur l'appareil.
     */
    bandName?: string
  } = {}
) {
  // Déstructuration plutôt que `delete` : le type de `dbInput` n'a plus `contact_ids`, que
  // supabase-js ≥ 2.10x refuse (propriété en trop) dans `insert` (BAR-843).
  const { contact_ids, ...dbInput } = input
  const contactIds = contact_ids || []
  const bandName = options.bandName?.trim() || getBandDisplayName()

  if (isE2EMode()) {
    const rows = e2eStorageGet<Concert[]>(E2E_CONCERTS_KEY, [])
    const now = nowIso()
    const concert: Concert = {
      id: e2eUuid(),
      created_at: now,
      updated_at: now,
      created_by: null,
      date_start: input.date_start,
      date_end: input.date_end ?? null,
      doors_time: asTimeValue(input.doors_time),
      soundcheck_time: asTimeValue(input.soundcheck_time),
      concert_start_time: asTimeValue(input.concert_start_time),
      status: (input.status ?? 'contacted') as ConcertStatus,
      venue_id: input.venue_id ?? null,
      contact_id: contactIds.length > 0 ? contactIds[0] : null,
      cachet: (input.cachet as number | null | undefined) ?? null,
      notes: input.notes ?? null,
      gmail_thread_id: input.gmail_thread_id ?? null,
    } as Concert

    e2eStorageSet(E2E_CONCERTS_KEY, [concert, ...rows])
    await setConcertContacts(concert.id, contactIds)

    // Auto-create lineup entry for our band
    await addLineupItem({
      concert_id: concert.id,
      order_index: 0,
      artist_name: bandName,
      is_our_band: true,
      slot_start: null,
      slot_end: null,
      notes: null,
    })

    void notifyConcertCreated({ concertId: concert.id }).catch((error) => {
      console.error('Failed to send concert creation notification:', error)
    })

    return concert
  }

  const { data, error } = await supabase.from('concerts').insert({ ...dbInput, contact_id: contactIds.length > 0 ? contactIds[0] : null }).select('*').single()
  if (error) throw error

  await setConcertContacts((data as Concert).id, contactIds)

  // Auto-create lineup entry for our band
  await addLineupItem({
    concert_id: (data as Concert).id,
    order_index: 0,
    artist_name: bandName,
    is_our_band: true,
    slot_start: null,
    slot_end: null,
    notes: null,
  })

  void notifyConcertCreated({ concertId: (data as Concert).id }).catch((error) => {
    console.error('Failed to send concert creation notification:', error)
  })

  return data as Concert
}

export async function updateConcert(id: string, patch: ConcertUpdate & { contact_ids?: string[] }) {
  const { contact_ids: contactIds, ...rest } = patch
  const dbPatch: ConcertUpdate = { ...rest }
  if (contactIds) {
    dbPatch.contact_id = contactIds.length > 0 ? contactIds[0] : null
  }

  if (isE2EMode()) {
    const rows = e2eStorageGet<Concert[]>(E2E_CONCERTS_KEY, [])
    const now = nowIso()
    const next = rows.map((c) => (c.id === id ? ({ ...c, ...dbPatch, updated_at: now } as Concert) : c))
    e2eStorageSet(E2E_CONCERTS_KEY, next)
    if (contactIds) {
      await setConcertContacts(id, contactIds)
    }
    const updated = next.find((c) => c.id === id)
    if (!updated) throw new Error('Concert not found')
    return updated
  }

  const { data, error } = await supabase.from('concerts').update(dbPatch).eq('id', id).select('*').single()
  if (error) throw error
  if (contactIds) {
    await setConcertContacts(id, contactIds)
  }
  return data as Concert
}

export async function deleteConcert(id: string) {
  if (isE2EMode()) {
    const concerts = e2eStorageGet<Concert[]>(E2E_CONCERTS_KEY, [])
    e2eStorageSet(
      E2E_CONCERTS_KEY,
      concerts.filter((c) => c.id !== id)
    )

    // Cascade delete related entities
    const transactions = e2eStorageGet<ConcertTransaction[]>(E2E_TRANSACTIONS_KEY, [])
    e2eStorageSet(
      E2E_TRANSACTIONS_KEY,
      transactions.filter((t) => t.concert_id !== id)
    )

    const parking = e2eStorageGet<ConcertParking[]>(E2E_PARKING_KEY, [])
    e2eStorageSet(
      E2E_PARKING_KEY,
      parking.filter((p) => p.concert_id !== id)
    )

    const captations = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
    e2eStorageSet(
      E2E_CAPTATION_KEY,
      captations.filter((c) => c.concert_id !== id)
    )

    const lineup = e2eStorageGet<ConcertLineup[]>(E2E_LINEUP_KEY, [])
    e2eStorageSet(
      E2E_LINEUP_KEY,
      lineup.filter((l) => l.concert_id !== id)
    )

    return
  }

  const { error } = await supabase.from('concerts').delete().eq('id', id)
  if (error) throw error
}

export async function listTransactions(concertId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertTransaction[]>(E2E_TRANSACTIONS_KEY, [])
    return rows.filter((t) => t.concert_id === concertId)
  }

  const { data, error } = await supabase
    .from('concert_transactions')
    .select('*')
    .eq('concert_id', concertId)
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data ?? []) as ConcertTransaction[]
}

export async function listAllTransactions() {
  if (isE2EMode()) {
    return e2eStorageGet<ConcertTransaction[]>(E2E_TRANSACTIONS_KEY, [])
  }

  const { data, error } = await supabase.from('concert_transactions').select('*').order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as ConcertTransaction[]
}

export async function listExpenses(concertId: string) {
  const all = await listTransactions(concertId)
  return all.filter((t) => t.payer_type === 'band' || t.payer_type === 'member')
}

export async function listAllExpenses() {
  const all = await listAllTransactions()
  return all.filter((t) => t.payer_type === 'band' || t.payer_type === 'member')
}

export async function listIncomes(concertId: string) {
  const all = await listTransactions(concertId)
  return all.filter((t) => t.beneficiary_type === 'band' || t.beneficiary_type === 'member')
}

export async function listAllIncomes() {
  const all = await listAllTransactions()
  return all.filter((t) => t.beneficiary_type === 'band' || t.beneficiary_type === 'member')
}

export async function createTransaction(input: Omit<ConcertTransactionInsert, 'id' | 'created_at' | 'updated_at'>) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertTransaction[]>(E2E_TRANSACTIONS_KEY, [])
    const now = nowIso()
    const tx: ConcertTransaction = {
      id: e2eUuid(),
      created_at: now,
      updated_at: now,
      created_by: null,
      description: null,
      reimbursable: false,
      source_table: null,
      source_id: null,
      ...input,
      amount: Number(input.amount ?? 0),
    } as ConcertTransaction
    e2eStorageSet(E2E_TRANSACTIONS_KEY, [...rows, tx])
    return tx
  }

  const { data, error } = await supabase.from('concert_transactions').insert(input).select('*').single()
  if (error) throw error
  return data as ConcertTransaction
}

export async function updateTransaction(id: string, patch: ConcertTransactionUpdate) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertTransaction[]>(E2E_TRANSACTIONS_KEY, [])
    const now = nowIso()
    const next = rows.map((t) => (t.id === id ? ({ ...t, ...patch, updated_at: now } as ConcertTransaction) : t))
    e2eStorageSet(E2E_TRANSACTIONS_KEY, next)
    const updated = next.find((t) => t.id === id)
    if (!updated) throw new Error('Transaction not found')
    return updated
  }

  const { data, error } = await supabase.from('concert_transactions').update(patch).eq('id', id).select('*').single()
  if (error) throw error
  return data as ConcertTransaction
}

export async function deleteTransaction(id: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertTransaction[]>(E2E_TRANSACTIONS_KEY, [])
    e2eStorageSet(
      E2E_TRANSACTIONS_KEY,
      rows.filter((t) => t.id !== id)
    )
    return
  }

  const { error } = await supabase.from('concert_transactions').delete().eq('id', id)
  if (error) throw error
}

export async function createExpense(input: { concert_id: string; description: string; amount: number; reimbursable?: boolean; source_table?: string | null; source_id?: string | null }) {
  return createTransaction({
    concert_id: input.concert_id,
    payer: 'band',
    payer_type: 'band',
    beneficiary: input.description || 'Dépense',
    beneficiary_type: 'external',
    amount: input.amount,
    reimbursable: input.reimbursable ?? false,
    description: input.description || null,
    source_table: input.source_table ?? null,
    source_id: input.source_id ?? null,
  })
}

export async function updateExpense(id: string, patch: { amount?: number; description?: string | null; reimbursable?: boolean }) {
  const update: ConcertTransactionUpdate = { amount: patch.amount }
  if (patch.description !== undefined) {
    update.description = patch.description
    if (patch.description) update.beneficiary = patch.description
  }
  if (patch.reimbursable !== undefined) update.reimbursable = patch.reimbursable
  return updateTransaction(id, update)
}

export async function deleteExpense(id: string) {
  return deleteTransaction(id)
}

export async function createIncome(input: { concert_id: string; description: string; amount: number; reimbursable?: boolean }) {
  return createTransaction({
    concert_id: input.concert_id,
    payer: input.description || 'Revenu',
    payer_type: 'external',
    beneficiary: 'band',
    beneficiary_type: 'band',
    amount: input.amount,
    reimbursable: input.reimbursable ?? false,
    description: input.description || null,
    source_table: null,
    source_id: null,
  })
}

export async function updateIncome(id: string, patch: { amount?: number; description?: string | null; reimbursable?: boolean }) {
  const update: ConcertTransactionUpdate = { amount: patch.amount }
  if (patch.description !== undefined) {
    update.description = patch.description
    if (patch.description) update.payer = patch.description
  }
  if (patch.reimbursable !== undefined) update.reimbursable = patch.reimbursable
  return updateTransaction(id, update)
}

export async function deleteIncome(id: string) {
  return deleteTransaction(id)
}

export async function getParking(concertId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertParking[]>(E2E_PARKING_KEY, [])
    return rows.find((p) => p.concert_id === concertId) ?? null
  }

  const { data, error } = await supabase.from('concert_parking').select('*').eq('concert_id', concertId).maybeSingle()
  if (error) throw error
  return (data ?? null) as ConcertParking | null
}

export async function upsertParkingWithExpense(concertId: string, patch: Omit<ConcertParkingUpdate, 'concert_id'>) {
  // 1) upsert parking
  const current = await getParking(concertId)

  const upsertPayload: ConcertParkingInsert = {
    ...(current ? { id: current.id } : {}),
    concert_id: concertId,
    status: (patch.status as ConcertParkingStatus | undefined) ?? (current?.status ?? 'to_book'),
    address: patch.address ?? current?.address ?? null,
    access_code: patch.access_code ?? current?.access_code ?? null,
    price: (patch.price as number | null | undefined) ?? current?.price ?? null,
    notes: patch.notes ?? current?.notes ?? null,
    // `null` explicite = sans coordonnées (adresse modifiée mais pas géocodée, BAR-1247) ;
    // seul un champ absent garde les coordonnées enregistrées.
    lat: patch.lat !== undefined ? patch.lat : (current?.lat ?? null),
    lng: patch.lng !== undefined ? patch.lng : (current?.lng ?? null),
    google_maps_url: patch.google_maps_url ?? current?.google_maps_url ?? null,
    transaction_id: current?.transaction_id ?? null,
  }

  let saved: ConcertParking
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertParking[]>(E2E_PARKING_KEY, [])
    const now = nowIso()
    if (current) {
      saved = { ...current, ...upsertPayload, updated_at: now } as ConcertParking
      e2eStorageSet(
        E2E_PARKING_KEY,
        rows.map((p) => (p.concert_id === concertId ? saved : p))
      )
    } else {
      saved = {
        id: e2eUuid(),
        created_at: now,
        updated_at: now,
        created_by: null,
        transaction_id: null,
        ...upsertPayload,
      } as ConcertParking
      e2eStorageSet(E2E_PARKING_KEY, [...rows, saved])
    }
  } else {
    const { data, error } = await supabase.from('concert_parking').upsert(upsertPayload).select('*').single()
    if (error) throw error
    saved = data as ConcertParking
  }

  // 2) sync transaction
  const price = Number(saved.price ?? 0)
  if (price > 0) {
    const description = 'Parking'
    if (saved.transaction_id) {
      await updateExpense(saved.transaction_id, { amount: price, description })
      return saved
    }

    const tx = await createExpense({
      concert_id: concertId,
      description,
      amount: price,
      source_table: 'concert_parking',
      source_id: saved.id,
    })

    const updatedParking: ConcertParkingUpdate = { transaction_id: tx.id }
    if (isE2EMode()) {
      const rows = e2eStorageGet<ConcertParking[]>(E2E_PARKING_KEY, [])
      const now = nowIso()
      const next = rows.map((p) => (p.id === saved.id ? ({ ...p, ...updatedParking, updated_at: now } as ConcertParking) : p))
      e2eStorageSet(E2E_PARKING_KEY, next)
    } else {
      const { error } = await supabase.from('concert_parking').update(updatedParking).eq('id', saved.id)
      if (error) throw error
    }

    return { ...saved, transaction_id: tx.id } as ConcertParking
  }

  // if price removed/zero => delete linked transaction
  if (saved.transaction_id) {
    await deleteExpense(saved.transaction_id)
    const updatedParking: ConcertParkingUpdate = { transaction_id: null }
    if (isE2EMode()) {
      const rows = e2eStorageGet<ConcertParking[]>(E2E_PARKING_KEY, [])
      const now = nowIso()
      const next = rows.map((p) => (p.id === saved.id ? ({ ...p, ...updatedParking, updated_at: now } as ConcertParking) : p))
      e2eStorageSet(E2E_PARKING_KEY, next)
    } else {
      const { error } = await supabase.from('concert_parking').update(updatedParking).eq('id', saved.id)
      if (error) throw error
    }
    return { ...saved, transaction_id: null } as ConcertParking
  }

  return saved
}

export async function listCaptations(concertId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
    return rows.filter((c) => c.concert_id === concertId)
  }

  const { data, error } = await supabase
    .from('concert_captation')
    .select('*')
    .eq('concert_id', concertId)
    .order('created_at', { ascending: true })

  if (error) throw error
  return (data ?? []) as ConcertCaptation[]
}

export async function createCaptationWithExpense(input: Omit<ConcertCaptationInsert, 'id' | 'created_at' | 'updated_at' | 'transaction_id'>) {
  let captation: ConcertCaptation

  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
    const now = nowIso()
    captation = {
      id: e2eUuid(),
      created_at: now,
      updated_at: now,
      created_by: null,
      transaction_id: null,
      contact_id: null,
      contact_name: null,
      contact_email: null,
      contact_phone: null,
      notes: null,
      ...input,
      amount: input.amount == null ? null : Number(input.amount),
      is_paid: Boolean(input.is_paid ?? false),
    } as ConcertCaptation
    e2eStorageSet(E2E_CAPTATION_KEY, [...rows, captation])
  } else {
    const { data, error } = await supabase.from('concert_captation').insert(input).select('*').single()
    if (error) throw error
    captation = data as ConcertCaptation
  }

  const shouldExpense = captation.is_paid && Number(captation.amount ?? 0) > 0
  if (!shouldExpense) return captation

  const tx = await createExpense({
    concert_id: captation.concert_id,
    description: `Captation (${captation.type})`,
    amount: Number(captation.amount ?? 0),
    source_table: 'concert_captation',
    source_id: captation.id,
  })

  const patch: ConcertCaptationUpdate = { transaction_id: tx.id }
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
    const now = nowIso()
    const next = rows.map((c) => (c.id === captation.id ? ({ ...c, ...patch, updated_at: now } as ConcertCaptation) : c))
    e2eStorageSet(E2E_CAPTATION_KEY, next)
  } else {
    const { error } = await supabase.from('concert_captation').update(patch).eq('id', captation.id)
    if (error) throw error
  }

  return { ...captation, transaction_id: tx.id } as ConcertCaptation
}

export async function updateCaptationWithExpense(id: string, patch: ConcertCaptationUpdate) {
  const current = await getCaptation(id)
  if (!current) throw new Error('Captation not found')

  let next: ConcertCaptation
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
    const now = nowIso()
    next = { ...current, ...patch, updated_at: now } as ConcertCaptation
    e2eStorageSet(
      E2E_CAPTATION_KEY,
      rows.map((c) => (c.id === id ? next : c))
    )
  } else {
    const { data, error } = await supabase.from('concert_captation').update(patch).eq('id', id).select('*').single()
    if (error) throw error
    next = data as ConcertCaptation
  }

  const amount = Number(next.amount ?? 0)
  const shouldExpense = next.is_paid && amount > 0

  if (shouldExpense) {
    if (next.transaction_id) {
      await updateExpense(next.transaction_id, { amount, description: `Captation (${next.type})` })
      return next
    }

    const tx = await createExpense({
      concert_id: next.concert_id,
      description: `Captation (${next.type})`,
      amount,
      source_table: 'concert_captation',
      source_id: next.id,
    })

    const linkPatch: ConcertCaptationUpdate = { transaction_id: tx.id }
    if (isE2EMode()) {
      const rows = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
      const now = nowIso()
      const updated = rows.map((c) => (c.id === id ? ({ ...c, ...linkPatch, updated_at: now } as ConcertCaptation) : c))
      e2eStorageSet(E2E_CAPTATION_KEY, updated)
    } else {
      const { error } = await supabase.from('concert_captation').update(linkPatch).eq('id', next.id)
      if (error) throw error
    }

    return { ...next, transaction_id: tx.id } as ConcertCaptation
  }

  if (next.transaction_id) {
    await deleteExpense(next.transaction_id)
    const unlinkPatch: ConcertCaptationUpdate = { transaction_id: null }
    if (isE2EMode()) {
      const rows = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
      const now = nowIso()
      const updated = rows.map((c) => (c.id === id ? ({ ...c, ...unlinkPatch, updated_at: now } as ConcertCaptation) : c))
      e2eStorageSet(E2E_CAPTATION_KEY, updated)
    } else {
      const { error } = await supabase.from('concert_captation').update(unlinkPatch).eq('id', next.id)
      if (error) throw error
    }

    return { ...next, transaction_id: null } as ConcertCaptation
  }

  return next
}

export async function deleteCaptation(id: string) {
  const current = await getCaptation(id)
  if (!current) return

  if (current.transaction_id) {
    await deleteExpense(current.transaction_id)
  }

  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
    e2eStorageSet(
      E2E_CAPTATION_KEY,
      rows.filter((c) => c.id !== id)
    )
    return
  }

  const { error } = await supabase.from('concert_captation').delete().eq('id', id)
  if (error) throw error
}

export async function getCaptation(id: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertCaptation[]>(E2E_CAPTATION_KEY, [])
    return rows.find((c) => c.id === id) ?? null
  }

  const { data, error } = await supabase.from('concert_captation').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return (data ?? null) as ConcertCaptation | null
}

export async function listLineup(concertId: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertLineup[]>(E2E_LINEUP_KEY, [])
    return rows
      .filter((l) => l.concert_id === concertId)
      .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
  }

  const { data, error } = await supabase
    .from('concert_lineup')
    .select('*')
    .eq('concert_id', concertId)
    .order('order_index', { ascending: true })

  if (error) throw error
  return (data ?? []) as ConcertLineup[]
}

export async function addLineupItem(input: Omit<ConcertLineupInsert, 'id' | 'created_at' | 'updated_at'>) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertLineup[]>(E2E_LINEUP_KEY, [])
    const now = nowIso()
    const item: ConcertLineup = {
      id: e2eUuid(),
      created_at: now,
      updated_at: now,
      created_by: null,
      slot_start: null,
      slot_end: null,
      notes: null,
      is_our_band: false,
      ...input,
    } as ConcertLineup

    // normalize order: append if not provided
    const current = rows.filter((l) => l.concert_id === input.concert_id)
    const maxOrder = current.reduce((m, l) => Math.max(m, l.order_index ?? 0), -1)
    if (input.order_index == null) {
      item.order_index = maxOrder + 1
    }

    e2eStorageSet(E2E_LINEUP_KEY, [...rows, item])
    return item
  }

  const { data, error } = await supabase.from('concert_lineup').insert(input).select('*').single()
  if (error) throw error
  return data as ConcertLineup
}

export async function updateLineupItem(id: string, patch: ConcertLineupUpdate) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertLineup[]>(E2E_LINEUP_KEY, [])
    const now = nowIso()
    const next = rows.map((l) => (l.id === id ? ({ ...l, ...patch, updated_at: now } as ConcertLineup) : l))
    e2eStorageSet(E2E_LINEUP_KEY, next)
    const updated = next.find((l) => l.id === id)
    if (!updated) throw new Error('Lineup item not found')
    return updated
  }

  const { data, error } = await supabase.from('concert_lineup').update(patch).eq('id', id).select('*').single()
  if (error) throw error
  return data as ConcertLineup
}

export async function deleteLineupItem(id: string) {
  if (isE2EMode()) {
    const rows = e2eStorageGet<ConcertLineup[]>(E2E_LINEUP_KEY, [])
    e2eStorageSet(
      E2E_LINEUP_KEY,
      rows.filter((l) => l.id !== id)
    )
    return
  }

  const { error } = await supabase.from('concert_lineup').delete().eq('id', id)
  if (error) throw error
}

export async function moveLineupItem(concertId: string, id: string, direction: 'up' | 'down') {
  const lineup = await listLineup(concertId)
  const index = lineup.findIndex((l) => l.id === id)
  if (index === -1) return
  const swapIndex = direction === 'up' ? index - 1 : index + 1
  if (swapIndex < 0 || swapIndex >= lineup.length) return

  const a = lineup[index]
  const b = lineup[swapIndex]

  await Promise.all([
    updateLineupItem(a.id, { order_index: b.order_index }),
    updateLineupItem(b.id, { order_index: a.order_index }),
  ])
}

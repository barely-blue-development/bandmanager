// BAR-1173 : les upsert de la préparation visent les clés uniques par groupe de BAR-1168 (G6),
// sans jamais envoyer `band_id` (G18) : la base prend son défaut, le groupe du compte connecté.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => {
  const single = vi.fn().mockResolvedValue({ data: { id: 'ligne' }, error: null })
  const select = vi.fn(() => ({ single }))
  const upsert = vi.fn(() => ({ select }))
  const from = vi.fn(() => ({ upsert }))
  return { single, select, upsert, from }
})
vi.mock('../supabase', () => ({ supabase: { from: db.from } }))

import { upsertConcertEquipment, upsertConcertPreparation } from '../concert-preparation'

describe('préparation de concert — upsert par groupe', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('matériel du concert : conflit sur (concert_id, equipment_id, band_id), band_id non envoyé', async () => {
    await upsertConcertEquipment({ concert_id: 'c1', equipment_id: 'e1', status: 'ready' })

    expect(db.from).toHaveBeenCalledWith('concert_equipment')
    const [payload, options] = db.upsert.mock.calls[0] as unknown as [Record<string, unknown>, unknown]
    expect(options).toEqual({ onConflict: 'concert_id,equipment_id,band_id' })
    expect(payload).toEqual({ concert_id: 'c1', equipment_id: 'e1', status: 'ready' })
    expect(payload).not.toHaveProperty('band_id')
  })

  it('préparation du concert : conflit sur (concert_id, band_id), band_id non envoyé', async () => {
    await upsertConcertPreparation({ concert_id: 'c1', status: 'in_progress' })

    expect(db.from).toHaveBeenCalledWith('concert_preparation')
    const [payload, options] = db.upsert.mock.calls[0] as unknown as [Record<string, unknown>, unknown]
    expect(options).toEqual({ onConflict: 'concert_id,band_id' })
    expect(payload).not.toHaveProperty('band_id')
  })
})

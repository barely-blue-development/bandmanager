// BAR-1044 (revue de Victor, BAR-1041) : le harnais `?__e2e` comptait un `is_active` nul comme
// actif, alors que la base, la RLS et `isActiveEquipment` le comptent comme inactif.
import { beforeEach, describe, expect, it } from 'vitest'

import {
  createEquipment,
  isActiveEquipment,
  listAllEquipment,
  listEquipment,
  updateEquipment,
  type Equipment,
} from '../equipment'

const E2E_EQUIPMENT_KEY = 'bm_e2e_equipment'
const MOI = 'e2e@example.com'

function row(id: string, is_active: boolean | null): Equipment {
  return {
    id,
    name: id,
    band_id: 'b1',
    description: null,
    category: 'amplification',
    owner_type: 'shared',
    owner_id: null,
    stored_at_user_id: MOI,
    photo_url: null,
    notes: null,
    is_active,
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
    created_by: null,
    serial_number: null,
    sort_order: null,
  }
}

const seed = (rows: Equipment[]) => window.localStorage.setItem(E2E_EQUIPMENT_KEY, JSON.stringify(rows))
const stored = () => JSON.parse(window.localStorage.getItem(E2E_EQUIPMENT_KEY) ?? '[]') as Equipment[]
const ids = (rows: Equipment[]) => rows.map((r) => r.id).sort()

const shared = {
  category: 'amplification',
  owner_type: 'shared',
  owner_id: null,
  stored_at_user_id: MOI,
} as const

describe('équipement, harnais ?__e2e : is_active nul traité comme en base (BAR-1044)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.pushState({}, '', '/?__e2e')
    seed([row('actif', true), row('desactive', false), row('nul', null)])
  })

  it('listAllEquipment : la ligne à is_active nul n’est servie qu’avec includeInactive', async () => {
    const served = await listAllEquipment()
    expect(ids(served)).toEqual(['actif'])
    // Une seule source de vérité : tout ce qui est servi comme actif l'est pour la page Préparation.
    expect(served.every(isActiveEquipment)).toBe(true)
    expect(ids(await listAllEquipment({ includeInactive: true }))).toEqual(['actif', 'desactive', 'nul'])
  })

  it('listEquipment : même règle dans chaque vue', async () => {
    for (const view of ['group', 'home'] as const) {
      expect(ids(await listEquipment({ view, currentEmail: MOI }))).toEqual(['actif'])
      expect(ids(await listEquipment({ view, currentEmail: MOI, includeInactive: true }))).toEqual([
        'actif',
        'desactive',
        'nul',
      ])
    }
  })

  it('createEquipment : is_active absent prend la valeur par défaut de la base (true), un null explicite reste nul', async () => {
    seed([])
    const sansValeur = await createEquipment({ name: 'Sans valeur', ...shared })
    const indefini = await createEquipment({ name: 'Indéfini', ...shared, is_active: undefined })
    const nul = await createEquipment({ name: 'Nul', ...shared, is_active: null })
    const inactif = await createEquipment({ name: 'Inactif', ...shared, is_active: false })

    expect([sansValeur.is_active, indefini.is_active, nul.is_active, inactif.is_active]).toEqual([
      true,
      true,
      null,
      false,
    ])
    expect((await listAllEquipment()).map((r) => r.name).sort()).toEqual(['Indéfini', 'Sans valeur'])
  })

  it('updateEquipment : une clé undefined laisse la valeur en place, comme supabase-js', async () => {
    await updateEquipment('actif', { is_active: undefined, notes: 'Révisé' })
    expect(stored().find((r) => r.id === 'actif')).toMatchObject({ is_active: true, notes: 'Révisé' })
    expect(ids(await listAllEquipment())).toEqual(['actif'])

    await updateEquipment('actif', { is_active: null })
    expect(stored().find((r) => r.id === 'actif')?.is_active).toBeNull()
    expect(await listAllEquipment()).toEqual([])
  })
})

// BAR-1173 : le profil du compte connecté porte son groupe (`app_users.band_id` → `bands`), lu
// dans la même requête. L'accès (trouvé / introuvable / erreur) ne dépend jamais du groupe.
// Supabase est simulé ici : que la relation existe et soit la seule désignée sur le vrai schéma
// est vérifié par src/test/rls/bar1173_embarquements.test.ts.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => {
  const single = vi.fn()
  const eq = vi.fn(() => ({ single }))
  const select = vi.fn((_columns: string) => ({ eq }))
  const from = vi.fn((_table: string) => ({ select }))
  return { single, eq, select, from }
})
vi.mock('@/lib/supabase', () => ({ supabase: { from: db.from } }))

import { fetchAppUserByEmail } from '../app-users'

// La clé de la relation est obligatoire : sans elle, PostgREST répond PGRST201 sur une base
// multi-groupe (trois tables de jonction relient aussi `app_users` et `bands`).
const PROFILE_SELECT = '*, band:bands!app_users_band_id_fkey(id, slug, name)'

const ROW = {
  email: 'nina@bandmanager.test',
  name: 'Nina',
  role: 'member',
  is_active: true,
  color: null,
  instruments: [],
  phone: null,
  created_at: null,
  updated_at: null,
}

describe('fetchAppUserByEmail — groupe du compte', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.sessionStorage.clear()
  })

  it('lit la fiche et son groupe en une requête, filtrée sur l’e-mail du compte', async () => {
    db.single.mockResolvedValueOnce({
      data: { ...ROW, band_id: 'b2', band: { id: 'b2', slug: 'demo', name: 'Démo' } },
      error: null,
    })

    const result = await fetchAppUserByEmail(ROW.email)

    expect(db.from).toHaveBeenCalledWith('app_users')
    expect(db.select).toHaveBeenCalledWith(PROFILE_SELECT)
    expect(db.eq).toHaveBeenCalledWith('email', ROW.email)
    expect(db.single).toHaveBeenCalledTimes(1)
    expect(result).toEqual({
      status: 'found',
      appUser: { ...ROW, band_id: 'b2', band: { id: 'b2', slug: 'demo', name: 'Démo' } },
    })
  })

  it('désigne le groupe par la clé app_users_band_id_fkey : sans elle, PGRST201 et aucun compte n’entre', async () => {
    db.single.mockResolvedValueOnce({ data: { ...ROW, band_id: 'b2', band: null }, error: null })

    await fetchAppUserByEmail(ROW.email)

    expect(db.select.mock.calls[0][0]).toContain('band:bands!app_users_band_id_fkey(')
  })

  it('groupe illisible (RLS) ou mal formé : profil trouvé, groupe null', async () => {
    db.single.mockResolvedValueOnce({ data: { ...ROW, band_id: 'b2', band: null }, error: null })
    await expect(fetchAppUserByEmail(ROW.email)).resolves.toEqual({
      status: 'found',
      appUser: { ...ROW, band_id: 'b2', band: null },
    })

    db.single.mockResolvedValueOnce({ data: { ...ROW, band: { id: 'b2', slug: 'Pas Un Slug', name: 'X' } }, error: null })
    const malformed = await fetchAppUserByEmail(ROW.email)
    expect(malformed.status === 'found' && malformed.appUser.band).toBeNull()
  })

  it('base pas encore multi-groupe (relation inconnue, PGRST200) : relit la fiche seule, l’accès ne change pas', async () => {
    db.single
      .mockResolvedValueOnce({
        data: null,
        error: { code: 'PGRST200', message: "Could not find a relationship between 'app_users' and 'bands'" },
      })
      .mockResolvedValueOnce({ data: ROW, error: null })

    const result = await fetchAppUserByEmail(ROW.email)

    expect(db.select).toHaveBeenNthCalledWith(1, PROFILE_SELECT)
    expect(db.select).toHaveBeenNthCalledWith(2, '*')
    expect(result).toEqual({ status: 'found', appUser: { ...ROW, band: null } })
  })

  it('aucune fiche : introuvable (refus), comme avant', async () => {
    db.single.mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: '0 rows' } })
    await expect(fetchAppUserByEmail(ROW.email)).resolves.toEqual({ status: 'not_found' })
    expect(db.single).toHaveBeenCalledTimes(1)
  })

  it('autre erreur (réseau, serveur) : erreur, jamais un refus ni une relecture sans groupe', async () => {
    const error = { code: '500', message: 'boom' }
    db.single.mockResolvedValueOnce({ data: null, error })
    await expect(fetchAppUserByEmail(ROW.email)).resolves.toEqual({ status: 'error', error })
    expect(db.single).toHaveBeenCalledTimes(1)

    const thrown = new TypeError('Failed to fetch')
    db.single.mockRejectedValueOnce(thrown)
    await expect(fetchAppUserByEmail(ROW.email)).resolves.toEqual({ status: 'error', error: thrown })
  })
})

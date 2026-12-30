// @vitest-environment node
// BAR-1172 (G13) : le client service_role borné au groupe. Chaque cas oppose
// deux groupes (A = Barely Blue, B = Démo) sur la même base simulée, avec les
// contraintes de la base (band_id obligatoire, clés composites, unicités).
import { describe, expect, it } from 'vitest'

import {
  BAND_RPCS,
  BandScopeError,
  TABLES_WITHOUT_BAND_ID,
  conflictColumns,
  forBand,
  isBandId,
  type RawServiceClient,
} from './bandScope'
import type { FakeDb } from './test-support/fakeSupabase'
import {
  BAND_A,
  BAND_B,
  CONCERT_A,
  CONCERT_B,
  ENDPOINT_B,
  MEMBRE_A,
  MEMBRE_B,
  deuxGroupesDb,
  rowsOf,
} from './test-support/deuxGroupes'

function scoped(db: FakeDb, band: string) {
  return forBand(db.client() as unknown as RawServiceClient, band)
}

describe('forBand : groupe', () => {
  it.each([null, undefined, '', 'barely-blue', '1', `${BAND_A} `, 42, { id: BAND_A }])('groupe invalide %s → erreur', (band) => {
    expect(() => forBand(deuxGroupesDb().client() as unknown as RawServiceClient, band as string)).toThrow(BandScopeError)
  })

  it('isBandId : uuid seulement', () => {
    expect(isBandId(BAND_A)).toBe(true)
    expect(isBandId(BAND_A.toUpperCase())).toBe(true)
    expect(isBandId('demo')).toBe(false)
  })

  it('client figé : le groupe ne se change pas après coup', () => {
    const a = scoped(deuxGroupesDb(), BAND_A)
    expect(a.bandId).toBe(BAND_A)
    expect(() => {
      ;(a as { bandId: string }).bandId = BAND_B
    }).toThrow(TypeError)
    expect(a.bandId).toBe(BAND_A)
  })
})

describe('forBand : lectures', () => {
  it('chaque groupe ne lit que ses lignes', async () => {
    const db = deuxGroupesDb()
    const a = await scoped(db, BAND_A).from('concerts').select('id')
    const b = await scoped(db, BAND_B).from('concerts').select('id')
    expect((a.data as { id: string }[]).map((r) => r.id)).toEqual([CONCERT_A])
    expect((b.data as { id: string }[]).map((r) => r.id)).toEqual([CONCERT_B])
  })

  it('un id d’un autre groupe → introuvable (comme un id inexistant)', async () => {
    const db = deuxGroupesDb()
    const autre = await scoped(db, BAND_A).from('concerts').select('id').eq('id', CONCERT_B).maybeSingle()
    const inexistant = await scoped(db, BAND_A)
      .from('concerts')
      .select('id')
      .eq('id', '00000000-0000-4000-8000-000000000000')
      .maybeSingle()
    expect(autre).toEqual(inexistant)
    expect(autre.data).toBeNull()
  })

  it('jointure embarquée : reste dans le groupe (clé composite)', async () => {
    const db = deuxGroupesDb()
    const { data } = await scoped(db, BAND_B).from('push_subscriptions').select('endpoint, app_users!push_subscriptions_app_user_email_fkey!inner(is_active)')
    expect(data).toEqual([
      expect.objectContaining({ endpoint: ENDPOINT_B, app_users: expect.objectContaining({ band_id: BAND_B, is_active: true }) }),
    ])
  })

  it('filtre band_id toujours posé (journal des requêtes)', async () => {
    const db = deuxGroupesDb()
    await scoped(db, BAND_A).from('app_users').select('email').eq('is_active', true)
    expect(db.log.at(-1)?.filters).toContainEqual({ col: 'band_id', kind: 'eq', value: BAND_A })
  })
})

describe('forBand : écritures', () => {
  it('insertion : band_id posé par le client borné', async () => {
    const db = deuxGroupesDb()
    const { error } = await scoped(db, BAND_B)
      .from('concert_preparation')
      .insert({ id: 'prep-b', concert_id: CONCERT_B })
    expect(error).toBeNull()
    expect(rowsOf(db, 'concert_preparation', BAND_B)).toEqual([expect.objectContaining({ id: 'prep-b' })])
    expect(rowsOf(db, 'concert_preparation', BAND_A)).toEqual([])
  })

  it('insertion d’une ligne qui apporte son band_id → refusée avant la base, même le bon', async () => {
    const db = deuxGroupesDb()
    const before = db.snapshot()
    const a = scoped(db, BAND_A)
    expect(() => a.from('concert_preparation').insert({ concert_id: CONCERT_A, band_id: BAND_B })).toThrow(BandScopeError)
    expect(() => a.from('concert_preparation').insert([{ concert_id: CONCERT_A, band_id: BAND_A }])).toThrow(BandScopeError)
    expect(() => a.from('concert_preparation').insert({ concert_id: CONCERT_A, band_id: null })).toThrow(BandScopeError)
    expect(db.snapshot()).toBe(before)
    expect(db.log).toEqual([])
  })

  it('une ligne sans band_id échoue (23502) : seule la base brute le permettrait, et la base refuse', async () => {
    const db = deuxGroupesDb()
    const { error } = await db.client().from('concert_preparation').insert({ concert_id: CONCERT_A })
    expect(error?.code).toBe('23502')
    expect(db.rows('concert_preparation')).toEqual([])
  })

  it('insertion qui vise un concert d’un autre groupe → clé composite (23503), rien écrit', async () => {
    const db = deuxGroupesDb()
    const { error } = await scoped(db, BAND_A).from('concert_preparation').insert({ concert_id: CONCERT_B })
    expect(error?.code).toBe('23503')
    expect(db.rows('concert_preparation')).toEqual([])
  })

  it('upsert : cible de conflit sans band_id → refusé avant la base', () => {
    const db = deuxGroupesDb()
    const a = scoped(db, BAND_A)
    for (const onConflict of ['app_user_email,endpoint', 'band', 'band_ids', '', ' , ']) {
      expect(() =>
        a.from('push_subscriptions').upsert({ app_user_email: MEMBRE_A, endpoint: ENDPOINT_B }, { onConflict })
      ).toThrow(BandScopeError)
    }
    expect(() =>
      a.from('push_subscriptions').upsert({ app_user_email: MEMBRE_A, endpoint: ENDPOINT_B }, {} as { onConflict: string })
    ).toThrow(BandScopeError)
    expect(db.log).toEqual([])
  })

  it('upsert sur la même clé naturelle que l’autre groupe : n’écrase jamais sa ligne', async () => {
    const db = deuxGroupesDb()
    const before = rowsOf(db, 'integration_tokens', BAND_B)
    const { error } = await scoped(db, BAND_A)
      .from('integration_tokens')
      .upsert({ service: 'gmail', access_token: 'nouveau-a', refresh_token: 'r', expires_at: 1, updated_at: 'x' }, { onConflict: 'band_id,service' })
    expect(error).toBeNull()
    expect(rowsOf(db, 'integration_tokens', BAND_B)).toEqual(before)
    expect(rowsOf(db, 'integration_tokens', BAND_A)).toEqual([expect.objectContaining({ access_token: 'nouveau-a' })])
  })

  it('modification : band_id jamais modifiable ; un id de l’autre groupe ne change rien', async () => {
    const db = deuxGroupesDb()
    const a = scoped(db, BAND_A)
    expect(() => a.from('concerts').update({ band_id: BAND_B })).toThrow(BandScopeError)
    expect(() => a.from('concerts').update({ status: 'x', band_id: BAND_A })).toThrow(BandScopeError)
    const before = db.snapshot()
    const { data, error } = await a.from('push_subscriptions').update({ p256dh: 'pirate' }).eq('id', 'sub-b').select('id')
    expect(error).toBeNull()
    expect(data).toEqual([])
    expect(db.snapshot()).toBe(before)
  })

  it('suppression : un id de l’autre groupe ne supprime rien', async () => {
    const db = deuxGroupesDb()
    await scoped(db, BAND_A).from('push_subscriptions').delete().eq('endpoint', ENDPOINT_B)
    expect(rowsOf(db, 'push_subscriptions', BAND_B)).toHaveLength(1)
    await scoped(db, BAND_B).from('push_subscriptions').delete().eq('app_user_email', MEMBRE_B)
    expect(rowsOf(db, 'push_subscriptions', BAND_B)).toHaveLength(0)
    expect(rowsOf(db, 'push_subscriptions', BAND_A)).toHaveLength(1)
  })
})

describe('forBand : tables et fonctions SQL', () => {
  it.each([...TABLES_WITHOUT_BAND_ID, 'Concerts', 'concerts;drop table bands', 'public.concerts', '', 'a'.repeat(64)])(
    'table %s → refusée',
    (table) => {
      expect(() => scoped(deuxGroupesDb(), BAND_A).from(table)).toThrow(BandScopeError)
    }
  )

  it('fonction hors liste → refusée ; p_band_id fourni par l’appelant → refusé', () => {
    const db = deuxGroupesDb()
    const a = scoped(db, BAND_A)
    expect(() => a.rpc('exec_sql' as (typeof BAND_RPCS)[number], {})).toThrow(BandScopeError)
    expect(() => a.rpc('drive_media_root_owners', { p_band_id: BAND_B, p_folder_ids: [] })).toThrow(BandScopeError)
    expect(db.rpcCalls).toEqual([])
  })

  it('fonction autorisée : p_band_id posé par le client borné', async () => {
    const db = deuxGroupesDb()
    await scoped(db, BAND_B).rpc('drive_media_record_revisions', { p_items: [] })
    expect(db.rpcCalls).toEqual([{ fn: 'drive_media_record_revisions', args: { p_band_id: BAND_B, p_items: [] } }])
  })

  it('conflictColumns', () => {
    expect(conflictColumns('concert_id, member_email ,band_id')).toEqual(['concert_id', 'member_email', 'band_id'])
    expect(conflictColumns(undefined)).toEqual([])
    expect(conflictColumns(['band_id'])).toEqual([])
  })
})

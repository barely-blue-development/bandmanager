// BAR-490 : « Marquer publiée » relit les médias Drive (drive-media/check) juste
// avant l'appel, pour que la base connaisse leur type ; un échec de Drive
// n'empêche pas l'appel (la base tranche).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  rpc: vi.fn(),
  calls: [] as string[],
}))

vi.mock('../supabase', () => ({
  supabase: {
    functions: { invoke: mocks.invoke },
    rpc: mocks.rpc,
  },
}))

import { MARK_PUBLISHED_CHECK_TIMEOUT_MS, markPublicationPublished } from '../publications'

const ID1 = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'
const ID2 = '1ZyXwVuTsRqPoNmLkJiHgFeDcBa543210'

beforeEach(() => {
  mocks.calls.length = 0
  mocks.invoke.mockReset().mockImplementation(async () => {
    mocks.calls.push('check')
    return { data: { results: [] }, error: null }
  })
  mocks.rpc.mockReset().mockImplementation(async () => {
    mocks.calls.push('rpc')
    return { data: null, error: null }
  })
})

describe('markPublicationPublished (BAR-490)', () => {
  it('relit les médias puis marque la publication', async () => {
    await markPublicationPublished('d1', ' https://instagram.com/p/x ', [ID1, ID2, ID1])
    expect(mocks.calls).toEqual(['check', 'rpc'])
    expect(mocks.invoke).toHaveBeenCalledWith('drive-media/check', {
      body: [ID1, ID2],
      timeout: MARK_PUBLISHED_CHECK_TIMEOUT_MS,
    })
    expect(mocks.rpc).toHaveBeenCalledWith('mark_publication_published', {
      p_decision_id: 'd1',
      p_published_url: 'https://instagram.com/p/x',
    })
  })

  it('Drive indisponible : l’appel part quand même, la base tranche', async () => {
    mocks.invoke.mockResolvedValueOnce({ data: null, error: new Error('503') })
    await markPublicationPublished('d1', null, [ID1])
    expect(mocks.rpc).toHaveBeenCalledTimes(1)

    mocks.invoke.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await markPublicationPublished('d1', null, [ID1])
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
  })

  it('relecture bornée dans le temps : délai dépassé, l’appel part quand même', async () => {
    expect(MARK_PUBLISHED_CHECK_TIMEOUT_MS).toBeGreaterThan(0)
    expect(MARK_PUBLISHED_CHECK_TIMEOUT_MS).toBeLessThanOrEqual(10_000)
    // functions-js abandonne la requête au-delà de `timeout` et renvoie une erreur.
    mocks.invoke.mockImplementationOnce(async (_name: string, opts: { timeout?: number }) => {
      mocks.calls.push(`check:${opts.timeout}`)
      return { data: null, error: new Error('FunctionsFetchError: aborted') }
    })
    await markPublicationPublished('d1', null, [ID1])
    expect(mocks.calls).toEqual([`check:${MARK_PUBLISHED_CHECK_TIMEOUT_MS}`, 'rpc'])
  })

  it('sans média Drive : pas de relecture', async () => {
    await markPublicationPublished('d1', null)
    await markPublicationPublished('d1', null, [])
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
  })

  it('refus de la base renvoyé tel quel', async () => {
    const refus = { code: 'P0001', message: 'publication_media_unverified', details: null, hint: null }
    mocks.rpc.mockResolvedValueOnce({ data: null, error: refus })
    await expect(markPublicationPublished('d1', null, [ID1])).rejects.toBe(refus)
  })
})

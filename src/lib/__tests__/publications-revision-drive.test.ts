// BAR-465 : médias Drive relus (drive-media/check) juste avant « Marquer comme publié »,
// au mieux et dans un délai borné, pour que la base voie un fichier modifié depuis la validation.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  checkDriveFiles: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: mocks.rpc } }))
vi.mock('@/lib/drive-media', () => ({ checkDriveFiles: mocks.checkDriveFiles }))

import { DRIVE_CHECK_TIMEOUT_MS, markPublicationPublished, refreshDriveRevisions } from '@/lib/publications'

const A = 'aaaaaaaaaaa'
const B = 'bbbbbbbbbbb'
const DELAI = { timeoutMs: DRIVE_CHECK_TIMEOUT_MS }

beforeEach(() => {
  mocks.rpc.mockReset().mockResolvedValue({ data: null, error: null })
  mocks.checkDriveFiles
    .mockReset()
    .mockImplementation(async (ids: string[]) =>
      ids.map((id) => ({ id, status: 'ok', revision: 'enregistree' }))
    )
})

describe('refreshDriveRevisions', () => {
  it('relit les fichiers et rend ceux dont Google ne donne pas de révision', async () => {
    mocks.checkDriveFiles.mockResolvedValueOnce([
      { id: A, status: 'ok', revision: 'enregistree' },
      { id: B, status: 'ok', revision: 'indisponible' },
      { id: 'ccccccccccc', status: 'ok', revision: 'non_enregistree' },
      { id: 'ddddddddddd', status: 'non_partage' },
    ])
    expect(await refreshDriveRevisions([A, B, 'ccccccccccc', 'ddddddddddd'])).toEqual([B])
    expect(mocks.checkDriveFiles).toHaveBeenCalledWith([A, B, 'ccccccccccc', 'ddddddddddd'], DELAI)
  })

  it('aucun média : aucun appel', async () => {
    expect(await refreshDriveRevisions([])).toEqual([])
    expect(mocks.checkDriveFiles).not.toHaveBeenCalled()
  })

  it('Drive ou la fonction indisponibles : ne lève rien', async () => {
    mocks.checkDriveFiles.mockRejectedValueOnce(new Error('drive-media: unavailable'))
    await expect(refreshDriveRevisions([A])).resolves.toEqual([])
  })

  it('attente bornée : le bouton n’attend pas le délai global des requêtes (20 s)', () => {
    expect(DRIVE_CHECK_TIMEOUT_MS).toBeGreaterThan(0)
    expect(DRIVE_CHECK_TIMEOUT_MS).toBeLessThanOrEqual(10_000)
  })
})

describe('markPublicationPublished', () => {
  it('relit les médias de la version avant l’appel à la base', async () => {
    await markPublicationPublished('d1', ' https://instagram.com/p/x ', [A, B])
    expect(mocks.checkDriveFiles).toHaveBeenCalledWith([A, B], DELAI)
    expect(mocks.rpc).toHaveBeenCalledWith('mark_publication_published', {
      p_decision_id: 'd1',
      p_published_url: 'https://instagram.com/p/x',
    })
    expect(mocks.checkDriveFiles.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.rpc.mock.invocationCallOrder[0]
    )
  })

  it('Drive ne répond pas, ou pas dans le délai : l’appel part quand même, la base tranche', async () => {
    // checkDriveFiles échoue comme « indisponible » quand le délai est dépassé (requête abandonnée).
    mocks.checkDriveFiles.mockRejectedValueOnce(new Error('drive-media: unavailable'))
    await markPublicationPublished('d1', null, [A])
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })

  it('refus de la base (fichier modifié) : l’erreur remonte à l’écran', async () => {
    const refus = { code: 'P0001', message: 'publication_media_changed' }
    mocks.rpc.mockResolvedValueOnce({ data: null, error: refus })
    await expect(markPublicationPublished('d1', null, [A])).rejects.toBe(refus)
  })

  it('aucun média Drive (ancien lien seulement) : pas de relecture', async () => {
    await markPublicationPublished('d1')
    expect(mocks.checkDriveFiles).not.toHaveBeenCalled()
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })
})

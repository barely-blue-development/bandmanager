// BAR-211 : client drive-media (JWT en en-tête, jamais dans l'URL ; liens
// construits depuis l'id validé ; pas de cache service worker).
import { beforeEach, describe, expect, it, vi } from 'vitest'

import swSource from '../../sw.ts?raw'

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  invoke: vi.fn(),
}))

vi.mock('../supabase', () => ({
  supabase: {
    auth: { getSession: mocks.getSession },
    functions: { invoke: mocks.invoke },
  },
}))

import {
  DriveThumbnailError,
  checkDriveFiles,
  driveViewUrl,
  driveFileIdFromUrl,
  errorKindFromResponse,
  fetchDriveThumbnail,
  isValidDriveFileId,
  safeHttpsUrl,
} from '../drive-media'

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'

function jsonRes(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => {
  vi.restoreAllMocks()
  mocks.getSession.mockResolvedValue({ data: { session: { access_token: 'jwt-session' } } })
  mocks.invoke.mockReset()
})

describe('driveViewUrl / isValidDriveFileId (B8)', () => {
  it('construit le lien depuis un id valide', () => {
    expect(driveViewUrl(ID)).toBe(`https://drive.google.com/file/d/${ID}/view`)
  })

  it.each(['../x', 'https://evil.example/x', 'javascript:alert(1)', 'abc', '', null])('id invalide %s → aucun lien', (id) => {
    expect(isValidDriveFileId(id)).toBe(false)
    expect(driveViewUrl(id)).toBeNull()
  })
})

describe('fetchDriveThumbnail', () => {
  it('JWT dans l’en-tête Authorization, jamais dans l’URL', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Blob(['x'], { type: 'image/jpeg' })))
    await fetchDriveThumbnail(ID, 's800')
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`https://test.supabase.co/functions/v1/drive-media?file=${ID}&size=s800`)
    expect(String(url)).not.toContain('jwt-session')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer jwt-session')
  })

  it('id invalide ou session absente : aucun appel réseau', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    await expect(fetchDriveThumbnail('../files')).rejects.toBeInstanceOf(DriveThumbnailError)
    mocks.getSession.mockResolvedValue({ data: { session: null } })
    await expect(fetchDriveThumbnail(ID)).rejects.toMatchObject({ kind: 'error' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'not_shared', 'not_shared'],
    [404, 'not_found', 'not_shared'],
    [404, 'no_thumbnail', 'processing'],
    [503, 'unavailable', 'unavailable'],
    [502, 'bad_upstream', 'unavailable'],
    [401, 'Unauthorized', 'error'],
    [403, 'Forbidden', 'error'],
  ])('%s %s → %s', async (status, code, kind) => {
    expect(await errorKindFromResponse(jsonRes({ error: code }, status))).toBe(kind)
  })
})

describe('checkDriveFiles', () => {
  it('envoie les ids valides dédoublonnés à drive-media/check', async () => {
    mocks.invoke.mockResolvedValue({ data: { results: [{ id: ID, status: 'ok' }] }, error: null })
    expect(await checkDriveFiles([ID, ID, '../x'])).toEqual([{ id: ID, status: 'ok' }])
    expect(mocks.invoke).toHaveBeenCalledWith('drive-media/check', { body: [ID] })
  })

  it('délai maximal transmis seulement quand il est demandé (BAR-490)', async () => {
    mocks.invoke.mockResolvedValue({ data: { results: [] }, error: null })
    await checkDriveFiles([ID], { timeoutMs: 8000 })
    expect(mocks.invoke).toHaveBeenLastCalledWith('drive-media/check', { body: [ID], timeout: 8000 })
    await checkDriveFiles([ID])
    expect(mocks.invoke).toHaveBeenLastCalledWith('drive-media/check', { body: [ID] })
  })

  it('délai dépassé : erreur « indisponible »', async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: new Error('FunctionsFetchError: aborted') })
    await expect(checkDriveFiles([ID], { timeoutMs: 8000 })).rejects.toMatchObject({ kind: 'unavailable' })
  })

  it('aucun id valide : aucun appel', async () => {
    expect(await checkDriveFiles(['../x'])).toEqual([])
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})

describe('service worker', () => {
  it('ne met pas drive-media en cache (avis BAR-212, B6)', () => {
    expect(swSource).not.toMatch(/drive-media|functions\/v1/)
  })
})

describe('driveFileIdFromUrl / safeHttpsUrl (BAR-244)', () => {
  it('extrait un id valide de /d/<id> ou ?id=<id>', () => {
    expect(driveFileIdFromUrl(`https://drive.google.com/file/d/${ID}/view`)).toBe(ID)
    expect(driveFileIdFromUrl(`https://drive.google.com/open?id=${ID}`)).toBe(ID)
    expect(driveFileIdFromUrl('https://drive.google.com/file/d/court/view')).toBeNull()
    expect(driveFileIdFromUrl('https://cdn.tiers.example/x.png')).toBeNull()
    expect(driveFileIdFromUrl(null)).toBeNull()
  })

  it('ne garde que les URL https:', () => {
    expect(safeHttpsUrl(' https://cdn.tiers.example/x.png ')).toBe('https://cdn.tiers.example/x.png')
    expect(safeHttpsUrl('http://cdn.tiers.example/x.png')).toBeNull()
    expect(safeHttpsUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpsUrl('data:image/png;base64,AAAA')).toBeNull()
    expect(safeHttpsUrl('/relatif')).toBeNull()
    expect(safeHttpsUrl(undefined)).toBeNull()
  })
})

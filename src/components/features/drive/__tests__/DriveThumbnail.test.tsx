// BAR-211 : DriveThumbnail (chargement, miniature, non partagé, réessai,
// URL blob: révoquée au démontage).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fetchDriveThumbnail = vi.hoisted(() => vi.fn())

vi.mock('@/lib/drive-media', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/drive-media')>()
  return { ...actual, fetchDriveThumbnail }
})

import { DRIVE_THUMBNAIL_MESSAGES, DriveThumbnailError } from '@/lib/drive-media'
import { DriveThumbnail } from '../DriveThumbnail'

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'

beforeEach(() => {
  fetchDriveThumbnail.mockReset()
  URL.createObjectURL = vi.fn(() => 'blob:https://band-manager.org/abc')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('DriveThumbnail', () => {
  it('affiche le chargement puis la miniature en URL blob:', async () => {
    fetchDriveThumbnail.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }))
    const { unmount } = render(<DriveThumbnail fileId={ID} alt="Affiche" />)
    expect(screen.getByRole('status', { name: 'Chargement de l’aperçu' })).toBeInTheDocument()
    const img = await screen.findByRole('img', { name: 'Affiche' })
    expect(img).toHaveAttribute('src', 'blob:https://band-manager.org/abc')
    expect(fetchDriveThumbnail).toHaveBeenCalledWith(ID, 's800', expect.any(AbortSignal))
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:https://band-manager.org/abc')
  })

  it('non partagé : renvoie au dossier du groupe, sans bouton réessayer', async () => {
    fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('not_shared'))
    render(<DriveThumbnail fileId={ID} alt="Affiche" />)
    expect(await screen.findByText(DRIVE_THUMBNAIL_MESSAGES.not_shared)).toBeInTheDocument()
    expect(DRIVE_THUMBNAIL_MESSAGES.not_shared).not.toMatch(/n.existe pas|tout le monde/i)
    expect(screen.queryByRole('button', { name: /réessayer/i })).not.toBeInTheDocument()
  })

  it('indisponible : bouton réessayer qui relance le chargement', async () => {
    fetchDriveThumbnail
      .mockRejectedValueOnce(new DriveThumbnailError('unavailable'))
      .mockResolvedValueOnce(new Blob(['x'], { type: 'image/png' }))
    render(<DriveThumbnail fileId={ID} alt="Affiche" />)
    fireEvent.click(await screen.findByRole('button', { name: /réessayer/i }))
    await waitFor(() => expect(screen.getByRole('img', { name: 'Affiche' })).toBeInTheDocument())
    expect(fetchDriveThumbnail).toHaveBeenCalledTimes(2)
  })

  it('vidéo en traitement : message dédié', async () => {
    fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('processing'))
    render(<DriveThumbnail fileId={ID} alt="Clip" isVideo />)
    expect(await screen.findByText(DRIVE_THUMBNAIL_MESSAGES.processing)).toBeInTheDocument()
  })

  it('chargement différé : rien avant l’approche de l’écran', async () => {
    let trigger: (entries: { isIntersecting: boolean }[]) => void = () => {}
    const observe = vi.fn()
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn((cb: typeof trigger) => {
        trigger = cb
        return { observe, disconnect: vi.fn() }
      })
    )
    fetchDriveThumbnail.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }))
    render(<DriveThumbnail fileId={ID} alt="Affiche" />)
    expect(observe).toHaveBeenCalled()
    expect(fetchDriveThumbnail).not.toHaveBeenCalled()
    act(() => trigger([{ isIntersecting: true }]))
    await screen.findByRole('img', { name: 'Affiche' })
    vi.unstubAllGlobals()
  })
})

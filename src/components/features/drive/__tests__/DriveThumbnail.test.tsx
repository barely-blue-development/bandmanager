// BAR-211 : DriveThumbnail (chargement, miniature, non partagé, réessai,
// URL blob: révoquée au démontage).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fetchDriveThumbnail = vi.hoisted(() => vi.fn())

vi.mock('@/lib/drive-media', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/drive-media')>()
  return { ...actual, fetchDriveThumbnail }
})

import { DRIVE_THUMBNAIL_MESSAGES, DriveThumbnailError, resetThumbnailFailures } from '@/lib/drive-media'
import { DriveThumbnail } from '../DriveThumbnail'

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'

beforeEach(() => {
  resetThumbnailFailures()
  fetchDriveThumbnail.mockReset()
  URL.createObjectURL = vi.fn(() => 'blob:https://band-manager.org/abc')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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

  it('vidéo sans miniature (processing) : visuel vidéo, pas d’état d’erreur (BAR-237)', async () => {
    fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('processing'))
    const { container } = render(<DriveThumbnail fileId={ID} alt="Clip" isVideo />)
    expect(await screen.findByRole('img', { name: 'Vidéo — aperçu en préparation' })).toBeInTheDocument()
    expect(screen.getByTestId('drive-thumbnail')).toHaveAttribute('data-state', 'video')
    expect(container.querySelector('.lucide-circle-alert, .lucide-alert-circle')).toBeNull()
    expect(container.querySelector('.lucide-play')).not.toBeNull()
    expect(screen.queryByText(DRIVE_THUMBNAIL_MESSAGES.processing)).not.toBeInTheDocument()
  })

  it('vidéo sans miniature en vignette compacte : même visuel vidéo', async () => {
    fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('unavailable'))
    const { container } = render(<DriveThumbnail fileId={ID} alt="Clip" isVideo fill compact />)
    expect(await screen.findByRole('img', { name: 'Vidéo — aperçu indisponible' })).toBeInTheDocument()
    expect(container.querySelector('.lucide-play')).not.toBeNull()
  })

  it('vidéo non partagée : garde l’alerte « non partagé »', async () => {
    fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('not_shared'))
    render(<DriveThumbnail fileId={ID} alt="Clip" isVideo />)
    expect(await screen.findByText(DRIVE_THUMBNAIL_MESSAGES.not_shared)).toBeInTheDocument()
    expect(screen.getByTestId('drive-thumbnail')).toHaveAttribute('data-state', 'not_shared')
  })

  it('photo en traitement : message dédié et réessai', async () => {
    fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('processing'))
    render(<DriveThumbnail fileId={ID} alt="Affiche" />)
    expect(await screen.findByText(DRIVE_THUMBNAIL_MESSAGES.processing)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /réessayer/i })).toBeInTheDocument()
  })

  it('vidéo chargée : texte « Vidéo » pour les lecteurs d’écran', async () => {
    fetchDriveThumbnail.mockResolvedValue(new Blob(['x'], { type: 'image/jpeg' }))
    render(<DriveThumbnail fileId={ID} alt="Clip" isVideo />)
    await screen.findByRole('img', { name: 'Clip' })
    expect(screen.getByText('Vidéo')).toHaveClass('sr-only')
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

  describe('même fichier ailleurs dans la page (BAR-275)', () => {
    /** Observateur qui ne voit jamais la miniature : vignette hors écran. */
    class NeverVisible {
      observe() {}
      disconnect() {}
    }

    it('la vignette hors écran prend l’échec de l’aperçu au lieu de rester en chargement', async () => {
      fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('not_shared'))
      render(<DriveThumbnail fileId={ID} alt="Aperçu" />)
      await screen.findByText(DRIVE_THUMBNAIL_MESSAGES.not_shared)
      vi.stubGlobal('IntersectionObserver', NeverVisible)
      render(<DriveThumbnail fileId={ID} alt="Vignette" fill compact />)
      const states = screen.getAllByTestId('drive-thumbnail').map((el) => el.getAttribute('data-state'))
      expect(states).toEqual(['not_shared', 'not_shared'])
      expect(fetchDriveThumbnail).toHaveBeenCalledTimes(1)
    })

    it('l’échec arrivé après coup remplace le chargement de la vignette hors écran', async () => {
      vi.stubGlobal('IntersectionObserver', NeverVisible)
      render(<DriveThumbnail fileId={ID} alt="Vignette" fill compact />)
      expect(screen.getByTestId('drive-thumbnail')).toHaveAttribute('data-state', 'loading')
      vi.unstubAllGlobals()
      fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('unavailable'))
      render(<DriveThumbnail fileId={ID} alt="Aperçu" />)
      await waitFor(() =>
        expect(screen.getAllByTestId('drive-thumbnail').map((el) => el.getAttribute('data-state'))).toEqual([
          'error',
          'error',
        ])
      )
    })

    it('« Réessayer » relance toutes les miniatures du fichier', async () => {
      fetchDriveThumbnail.mockRejectedValueOnce(new DriveThumbnailError('unavailable'))
      render(<DriveThumbnail fileId={ID} alt="Aperçu" />)
      await screen.findByRole('button', { name: /réessayer/i })
      render(<DriveThumbnail fileId={ID} alt="Vignette" fill compact />)
      expect(fetchDriveThumbnail).toHaveBeenCalledTimes(1)
      fetchDriveThumbnail.mockResolvedValue(new Blob(['x'], { type: 'image/png' }))
      fireEvent.click(screen.getByRole('button', { name: /réessayer/i }))
      expect(await screen.findByRole('img', { name: 'Aperçu' })).toBeInTheDocument()
      expect(await screen.findByRole('img', { name: 'Vignette' })).toBeInTheDocument()
      expect(fetchDriveThumbnail).toHaveBeenCalledTimes(3)
    })
  })

  it('retour sur la fiche après « non partagé » : nouvelle tentative, sans attendre 2 min (BAR-279)', async () => {
    fetchDriveThumbnail
      .mockRejectedValueOnce(new DriveThumbnailError('not_shared'))
      .mockResolvedValueOnce(new Blob(['x'], { type: 'image/jpeg' }))
    const first = render(<DriveThumbnail fileId={ID} alt="Affiche" />)
    expect(await screen.findByText(DRIVE_THUMBNAIL_MESSAGES.not_shared)).toBeInTheDocument()
    first.unmount() // sortie de la fiche ; le fichier est partagé dans Drive entre-temps
    render(<DriveThumbnail fileId={ID} alt="Affiche" />)
    expect(await screen.findByRole('img', { name: 'Affiche' })).toBeInTheDocument()
    expect(fetchDriveThumbnail).toHaveBeenCalledTimes(2)
  })

  it('pendant la consultation, l’échec reste partagé : pas de nouvelle requête (BAR-279)', async () => {
    fetchDriveThumbnail.mockRejectedValue(new DriveThumbnailError('not_shared'))
    const preview = render(<DriveThumbnail fileId={ID} alt="Aperçu" />)
    expect(await screen.findByText(DRIVE_THUMBNAIL_MESSAGES.not_shared)).toBeInTheDocument()
    // Une autre miniature du même fichier apparaît tant que l'aperçu reste affiché.
    render(<DriveThumbnail fileId={ID} alt="Vignette" compact fill />)
    expect(screen.getAllByText(DRIVE_THUMBNAIL_MESSAGES.not_shared)).toHaveLength(2)
    expect(fetchDriveThumbnail).toHaveBeenCalledTimes(1)
    preview.unmount()
  })
})

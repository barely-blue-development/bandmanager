// BAR-275 : cadre plafonné à 60 % de l'écran, points du carrousel accessibles (44 px).
// BAR-279 : au-delà de 7 médias, navigation « ‹ n / N › » sur une ligne.
// BAR-281 : glissé au doigt juste après « › » : l'index suit le média affiché.
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

vi.mock('@/components/features/drive/DriveThumbnail', () => ({
  DriveThumbnail: () => <div data-testid="drive-thumbnail" data-state="loaded" />,
}))

import { ContentPreview } from '../ContentPreview'

const media = [
  { fileId: 'e2eScene00001', name: 'scene.jpg', isVideo: false },
  { fileId: 'e2eFoule00002', name: 'foule.jpg', isVideo: false },
  { fileId: 'e2eVideo00004', name: 'clip.mp4', isVideo: true },
]

function renderPreview(format: 'story' | 'post' = 'story') {
  return render(
    <ContentPreview format={format} media={media} caption="Samedi au Rex" tags={[]} music={null} publicationIso={null} />
  )
}

describe('ContentPreview (BAR-275)', () => {
  it('cadre 9:16 : largeur bornée par 60 % de la hauteur d’écran', () => {
    renderPreview('story')
    const region = screen.getByRole('region', { name: 'Aperçu de la publication, format 9:16' })
    expect(region).toHaveClass('mx-auto', 'w-[min(100%,calc(60svh*9/16))]')
    expect(screen.getByTestId('content-preview-carousel')).toHaveClass('aspect-[9/16]', 'w-full')
  })

  it('cadre 4:5 : même plafond, au ratio 4:5', () => {
    renderPreview('post')
    expect(screen.getByRole('region', { name: 'Aperçu de la publication, format 4:5' })).toHaveClass(
      'w-[min(100%,calc(60svh*4/5))]'
    )
  })

  it('points du carrousel : boutons nommés « Média n sur N », zone 44 × 44, média courant signalé', () => {
    renderPreview()
    const dots = screen.getAllByRole('button', { name: /^Média \d sur 3$/ })
    expect(dots).toHaveLength(3)
    dots.forEach((dot) => expect(dot).toHaveClass('h-11', 'w-11'))
    expect(dots[0]).toHaveAttribute('aria-current', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Média 2 sur 3' }))
    expect(screen.getByTestId('content-preview-counter')).toHaveTextContent('2 / 3')
    expect(screen.getByTestId('content-preview-dot-2')).toHaveAttribute('aria-current', 'true')
    expect(screen.getByTestId('content-preview-dot-1')).not.toHaveAttribute('aria-current')
  })

  it('8 médias et plus : pas de points, une seule ligne « ‹ n / N › » (BAR-279)', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      fileId: `e2eMedia${String(i).padStart(5, '0')}`,
      name: `photo-${i + 1}.jpg`,
      isVideo: false,
    }))
    render(<ContentPreview format="post" media={many} caption="" tags={[]} music={null} publicationIso={null} />)
    expect(screen.queryByTestId('content-preview-dot-1')).not.toBeInTheDocument()
    expect(screen.queryByTestId('content-preview-counter')).not.toBeInTheDocument()
    const stepper = screen.getByRole('group', { name: 'Choisir le média affiché' })
    expect(stepper).toHaveClass('flex')
    expect(stepper).not.toHaveClass('flex-wrap')
    const prev = screen.getByRole('button', { name: 'Média précédent' })
    const next = screen.getByRole('button', { name: 'Média suivant' })
    ;[prev, next].forEach((b) => expect(b).toHaveClass('h-11', 'w-11'))
    const position = screen.getByTestId('content-preview-position')
    expect(position).toHaveAttribute('aria-live', 'polite')
    expect(position).toHaveTextContent('Média 1 sur 12')
    expect(prev).toBeDisabled()
    fireEvent.click(next)
    fireEvent.click(next)
    expect(position).toHaveTextContent('3 / 12')
    expect(position).toHaveTextContent('Média 3 sur 12')
    fireEvent.click(prev)
    expect(position).toHaveTextContent('Média 2 sur 12')
  })

  it('7 médias : les points restent, sur une ligne', () => {
    const seven = media.concat(media, media).slice(0, 7).map((m, i) => ({ ...m, fileId: `${m.fileId}${i}` }))
    render(<ContentPreview format="post" media={seven} caption="" tags={[]} music={null} publicationIso={null} />)
    expect(screen.getAllByRole('button', { name: /^Média \d sur 7$/ })).toHaveLength(7)
    expect(screen.queryByTestId('content-preview-stepper')).not.toBeInTheDocument()
  })

  it('deux appuis rapides sur « › » pendant le défilement animé : on arrive bien au média 3 (BAR-279)', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ fileId: `e2eMedia${i}0000`, name: `p${i}.jpg`, isVideo: false }))
    render(<ContentPreview format="post" media={many} caption="" tags={[]} music={null} publicationIso={null} />)
    const track = screen.getByTestId('content-preview-carousel')
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: 360 })
    const scrollTo = vi.fn()
    track.scrollTo = scrollTo as unknown as typeof track.scrollTo
    const next = screen.getByTestId('content-preview-step-next')
    fireEvent.click(next)
    // Position intermédiaire du défilement animé vers le média 2.
    track.scrollLeft = 100
    fireEvent.scroll(track)
    fireEvent.click(next)
    expect(screen.getByTestId('content-preview-position')).toHaveTextContent('3 / 9')
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 720, behavior: 'smooth' })
    // Arrivée : le défilement suit de nouveau le glissement au doigt.
    track.scrollLeft = 720
    fireEvent.scroll(track)
    track.scrollLeft = 360 * 5
    fireEvent.scroll(track)
    expect(screen.getByTestId('content-preview-position')).toHaveTextContent('6 / 9')
  })

  it('glissé au doigt juste après « › » : l’index et l’annonce suivent le média affiché (BAR-281)', () => {
    vi.useFakeTimers()
    try {
      const many = Array.from({ length: 9 }, (_, i) => ({ fileId: `e2eMedia${i}0000`, name: `p${i}.jpg`, isVideo: false }))
      render(<ContentPreview format="post" media={many} caption="" tags={[]} music={null} publicationIso={null} />)
      const track = screen.getByTestId('content-preview-carousel')
      Object.defineProperty(track, 'clientWidth', { configurable: true, value: 360 })
      track.scrollTo = vi.fn() as unknown as typeof track.scrollTo
      fireEvent.click(screen.getByTestId('content-preview-step-next'))
      const position = screen.getByTestId('content-preview-position')
      expect(position).toHaveTextContent('2 / 9')
      // Le doigt reprend la main avant l'arrivée : retour au média 1, la cible (2) n'est jamais atteinte.
      track.scrollLeft = 120
      fireEvent.scroll(track)
      track.scrollLeft = 0
      fireEvent.scroll(track)
      expect(position).toHaveTextContent('2 / 9')
      // Levée du verrou de navigation : l'index est recalé sur le média affiché.
      act(() => {
        vi.advanceTimersByTime(1000)
      })
      expect(position).toHaveTextContent('1 / 9')
      expect(position).toHaveTextContent('Média 1 sur 9')
    } finally {
      vi.useRealTimers()
    }
  })
})

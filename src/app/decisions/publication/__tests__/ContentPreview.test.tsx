// BAR-275 : cadre plafonné à 60 % de l'écran, points du carrousel accessibles (44 px).
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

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
})

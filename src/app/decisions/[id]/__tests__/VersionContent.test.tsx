import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { DecisionTemplateType, DecisionVersion } from '@/lib/decisions'
import { VersionContent } from '../VersionContent'

// La miniature réelle appelle la fonction edge drive-media : on la remplace par un témoin.
vi.mock('@/components/features/drive/DriveThumbnail', () => ({
  DriveThumbnail: ({ fileId }: { fileId: string }) => <div data-testid="drive-thumbnail" data-file-id={fileId} />,
}))

const DRIVE_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz_-012'

function version(overrides: Partial<DecisionVersion> = {}): DecisionVersion {
  return {
    id: 'v1',
    decision_id: 'd1',
    version_number: 1,
    title: null,
    description: null,
    media_url: null,
    google_drive_url: null,
    date_option: null,
    drive_file_id: null,
    drive_file_name: null,
    drive_mime_type: null,
    publication_date: null,
    content_urls: null,
    content_text: null,
    music: null,
    tags: null,
    is_active: true,
    created_by: null,
    created_at: '2026-12-01T10:00:00Z',
    ...overrides,
  }
}

function renderContent(v: DecisionVersion, templateType: DecisionTemplateType) {
  return render(<VersionContent version={v} templateType={templateType} />)
}

function externalSources(container: HTMLElement): string[] {
  return [...container.querySelectorAll('img, iframe, video, source')]
    .map((el) => el.getAttribute('src') ?? '')
    .filter(Boolean)
}

describe('VersionContent — média des anciennes publications (BAR-244)', () => {
  it.each(['story', 'post', 'reel'] as const)('%s : une URL https tierce devient un lien, jamais une image', (type) => {
    const { container } = renderContent(version({ media_url: 'https://cdn.tiers.example/x.png' }), type)

    expect(externalSources(container)).toEqual([])
    const link = screen.getByRole('link', { name: 'Ouvrir le média' })
    expect(link).toHaveAttribute('href', 'https://cdn.tiers.example/x.png')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link.className).toContain('min-h-11')
  })

  it('un lien Drive affiche la miniature drive-media et un lien canonique', () => {
    const { container } = renderContent(
      version({ media_url: `https://drive.google.com/file/d/${DRIVE_ID}/view?usp=sharing` }),
      'post'
    )

    expect(screen.getByTestId('drive-thumbnail')).toHaveAttribute('data-file-id', DRIVE_ID)
    expect(screen.getByRole('link', { name: /Google Drive/ })).toHaveAttribute(
      'href',
      `https://drive.google.com/file/d/${DRIVE_ID}/view`
    )
    expect(screen.queryByRole('link', { name: 'Ouvrir le média' })).not.toBeInTheDocument()
    expect(externalSources(container)).toEqual([])
  })

  it('un lien Drive au format ?id= est aussi reconnu', () => {
    renderContent(version({ media_url: `https://drive.google.com/open?id=${DRIVE_ID}` }), 'story')
    expect(screen.getByTestId('drive-thumbnail')).toHaveAttribute('data-file-id', DRIVE_ID)
  })

  it.each([
    'http://cdn.tiers.example/x.png',
    'javascript:alert(1)',
    'data:image/png;base64,iVBORw0KGgo=',
    'pas une url',
  ])('%s : aucun lien ni média', (url) => {
    const { container } = renderContent(version({ media_url: url }), 'reel')

    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(externalSources(container)).toEqual([])
    expect(screen.getByText('Média non disponible')).toBeInTheDocument()
  })
})

describe('VersionContent — lien google_drive_url (BAR-244)', () => {
  it('https : lien ouvert sans referrer ni opener', () => {
    const url = 'https://docs.google.com/document/d/abc/edit'
    renderContent(version({ google_drive_url: url }), 'google_drive')

    const link = screen.getByRole('link')
    expect(link).toHaveAttribute('href', url)
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it.each(['http://docs.google.com/document/d/abc/edit', 'javascript:alert(1)'])('%s : aucun lien', (url) => {
    renderContent(version({ google_drive_url: url }), 'google_drive')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})

import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('@/components/features/drive/DriveThumbnail', () => ({
  DriveThumbnail: () => <div data-testid="drive-thumbnail" data-state="loaded" />,
}))

import { ContentItemBallot, type ContentItemBallotProps } from '../ContentItemBallot'
import { CaptionDiff } from '../CaptionDiff'
import type { PublicationElement } from '@/lib/publications'

const caption: PublicationElement = {
  id: 'e-caption',
  band_id: 'b1',
  decision_id: 'd1',
  version_id: 'v2',
  kind: 'caption',
  position: 1,
  drive_file_id: null,
  drive_revision: null,
  file_name: null,
  mime_type: null,
  media_type: null,
  format: null,
  legacy_url: null,
  caption: 'On joue samedi 20h au Rex',
  tags: null,
  music_title: null,
  music_artist: null,
  music_url: null,
  publication_date: null,
  fingerprint: 'fp',
  created_at: '2026-12-13T10:00:00Z',
}

function renderBallot(props: Partial<ContentItemBallotProps> = {}) {
  const onVote = vi.fn().mockResolvedValue(undefined)
  render(
    <ContentItemBallot
      element={caption}
      state={{
        element_id: 'e-caption',
        version_id: 'v2',
        version_number: 2,
        kind: 'caption',
        position: 1,
        ok: 1,
        change: 0,
        veto: 0,
        voters_expected: 4,
        pending: 3,
        status: 'pending',
        my_vote: null,
      }}
      displayState="to_vote"
      versionStatus={null}
      versionNumber={1}
      canVote
      myVote={null}
      myComment={null}
      comments={[]}
      voters={[]}
      onVote={onVote}
      {...props}
    />
  )
  return { onVote }
}

describe('ContentItemBallot (BAR-214)', () => {
  it('expose l’état serveur et le pied de vote', () => {
    renderBallot()
    expect(screen.getByTestId('element-caption')).toHaveAttribute('data-state', 'to_vote')
    expect(screen.getByTestId('element-caption-tally')).toHaveTextContent(
      '1 OK · 0 à modifier · 0 veto — 1/4 ont voté'
    )
  })

  it('« À modifier » : libellé court sous 390 px, nom accessible complet (BAR-275)', () => {
    renderBallot()
    const btn = screen.getByTestId('element-caption-choice-change')
    expect(screen.getByRole('button', { name: 'À modifier' })).toBe(btn)
    expect(within(btn).getByText('Modifier')).toHaveClass('min-[390px]:hidden')
    expect(within(btn).getByText('À modifier')).toHaveClass('hidden', 'min-[390px]:inline')
    expect(screen.getByRole('button', { name: 'OK' })).not.toHaveAttribute('aria-label')
  })

  it('OK s’enregistre en un tap, sans commentaire', async () => {
    const { onVote } = renderBallot()
    fireEvent.click(screen.getByTestId('element-caption-choice-ok'))
    await waitFor(() => expect(onVote).toHaveBeenCalledWith('ok'))
    expect(screen.queryByTestId('element-caption-comment')).not.toBeInTheDocument()
  })

  it('À modifier : commentaire obligatoire avant l’envoi', async () => {
    const { onVote } = renderBallot()
    fireEvent.click(screen.getByTestId('element-caption-choice-change'))
    expect(screen.getByTestId('element-caption-choice-change')).toHaveAttribute('aria-pressed', 'true')
    const save = screen.getByTestId('element-caption-comment-save')
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByTestId('element-caption-comment'), { target: { value: '   ' } })
    expect(save).toBeDisabled()
    fireEvent.change(screen.getByTestId('element-caption-comment'), {
      target: { value: 'Ajouter l’heure des portes' },
    })
    fireEvent.click(save)
    await waitFor(() => expect(onVote).toHaveBeenCalledWith('change', 'Ajouter l’heure des portes'))
  })

  it('un refus garde le commentaire saisi et affiche l’erreur sur l’élément', async () => {
    const onVote = vi
      .fn()
      .mockRejectedValue(new Error('L’échéance de cette décision est passée : les votes sont fermés.'))
    renderBallot({ onVote })
    fireEvent.click(screen.getByTestId('element-caption-choice-veto'))
    fireEvent.change(screen.getByTestId('element-caption-comment'), { target: { value: 'Pas ce texte' } })
    fireEvent.click(screen.getByTestId('element-caption-comment-save'))
    expect(await screen.findByTestId('element-caption-comment-error')).toHaveTextContent('échéance')
    expect(screen.getByTestId('element-caption-comment')).toHaveValue('Pas ce texte')
  })

  it('votre vote serveur est le bouton enfoncé', () => {
    renderBallot({ myVote: 'veto', displayState: 'blocked' })
    expect(screen.getByTestId('element-caption-choice-veto')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('element-caption-choice-ok')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('element-caption-badge')).toHaveTextContent('Bloqué (veto)')
  })

  it('auteur ou votes fermés : pas de boutons de vote', () => {
    renderBallot({ canVote: false, displayState: 'in_progress' })
    expect(screen.queryByTestId('element-caption-choice-ok')).not.toBeInTheDocument()
  })

  it('élément validé : replié, rouvrable', () => {
    renderBallot({ displayState: 'validated' })
    expect(screen.queryByTestId('element-caption-tally')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('element-caption-expand'))
    expect(screen.getByTestId('element-caption-tally')).toBeInTheDocument()
  })

  it('nouvelle version : badge « Modifié » et différences de la légende', () => {
    renderBallot({ versionStatus: 'changed', versionNumber: 2, previousCaption: 'On joue samedi au Rex' })
    expect(screen.getByTestId('element-caption')).toHaveAttribute('data-version-status', 'changed')
    expect(screen.getByTestId('element-caption-reset')).toHaveTextContent('Modifié en v2')
    const diff = screen.getByTestId('caption-diff')
    expect(
      within(diff)
        .getAllByTestId('diff-added')
        .map((n) => n.textContent?.trim())
    ).toEqual(['20h'])
  })

  it('élément inchangé : mention « votes conservés »', () => {
    renderBallot({ versionStatus: 'unchanged', versionNumber: 2 })
    expect(screen.getByTestId('element-caption-unchanged')).toBeInTheDocument()
  })
})

describe('CaptionDiff', () => {
  it('balise les ajouts en <ins> et les retraits en <del>', () => {
    render(<CaptionDiff before="Concert au Rex samedi" after="Concert au Bikini samedi" />)
    expect(screen.getByTestId('diff-added').tagName).toBe('INS')
    expect(screen.getByTestId('diff-added')).toHaveTextContent('Bikini')
    expect(screen.getByTestId('diff-removed').tagName).toBe('DEL')
    expect(screen.getByTestId('diff-removed')).toHaveTextContent('Rex')
  })
})

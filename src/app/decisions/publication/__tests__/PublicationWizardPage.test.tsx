import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { loadPublicationDraft, publicationDraftKey } from '@/lib/publication-draft'

const toast = vi.fn()
const savePublication = vi.fn()
const submitPublication = vi.fn()
const checkDriveFiles = vi.fn()
let picks: Array<{ id: string; name: string; mimeType: string }> = []

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'uid-ines' } }) }))
vi.mock('@/hooks/use-toast', () => ({ toast: (...a: unknown[]) => toast(...a) }))
vi.mock('@/hooks/useGoogleDrivePicker', () => ({
  useGoogleDrivePicker: () => ({
    openPicker: (onPick: (f: { id: string; name: string; mimeType: string }) => void) => {
      const next = picks.shift()
      if (next) onPick(next)
    },
  }),
}))
vi.mock('@/components/features/drive/DriveThumbnail', () => ({
  DriveThumbnail: () => <div data-testid="drive-thumbnail" data-state="loaded" />,
}))
vi.mock('@/lib/drive-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/drive-media')>()),
  checkDriveFiles: (...a: unknown[]) => checkDriveFiles(...a),
}))
vi.mock('@/lib/publications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/publications')>()),
  savePublication: (...a: unknown[]) => savePublication(...a),
  submitPublication: (...a: unknown[]) => submitPublication(...a),
}))

import { PublicationWizardPage } from '../PublicationWizardPage'

const KEY = publicationDraftKey('uid-ines', 'new')

function renderWizard() {
  return render(
    <MemoryRouter
      initialEntries={[{ pathname: '/decisions/new/publication', state: { title: 'Post du concert' } }]}
    >
      <Routes>
        <Route path="/decisions/new/publication" element={<PublicationWizardPage />} />
        <Route path="/decisions/:id" element={<p>fiche publication</p>} />
        <Route path="/decisions" element={<p>liste</p>} />
      </Routes>
    </MemoryRouter>
  )
}

function flushSave() {
  act(() => {
    vi.advanceTimersByTime(600)
  })
}

const next = () => screen.getByTestId('publication-wizard-next')

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  window.localStorage.clear()
  toast.mockReset()
  savePublication
    .mockReset()
    .mockResolvedValue({ decision_id: 'd-new', version_id: 'v-new', version_number: 1, status: 'draft' })
  submitPublication
    .mockReset()
    .mockResolvedValue({ decision_id: 'd-new', version_id: 'v-new', version_number: 1 })
  checkDriveFiles
    .mockReset()
    .mockImplementation(async (ids: string[]) =>
      ids.map((id) => ({ id, status: id.startsWith('prive') ? 'non_partage' : 'ok' }))
    )
  picks = [
    { id: 'photo1aaaaaa', name: 'scene.jpg', mimeType: 'image/jpeg' },
    { id: 'photo2bbbbbb', name: 'public.jpg', mimeType: 'image/jpeg' },
  ]
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PublicationWizardPage (BAR-214)', () => {
  it('étape 1 : « Suivant » inactif sans média ; titre repris de la création', () => {
    renderWizard()
    expect(screen.getByTestId('publication-wizard')).toHaveAttribute('data-step', '1')
    expect(screen.getByTestId('decision-new-title')).toHaveValue('Post du concert')
    expect(next()).toBeDisabled()
  })

  it('ordre, format et brouillon : repris tels quels après un rechargement', async () => {
    const view = renderWizard()
    fireEvent.click(screen.getByTestId('publication-media-add'))
    fireEvent.click(screen.getByTestId('publication-media-add'))
    await waitFor(() =>
      expect(screen.getByTestId('publication-media-2')).toHaveAttribute('data-shared', 'true')
    )
    fireEvent.click(screen.getByTestId('publication-media-2-up'))
    fireEvent.click(screen.getByTestId('publication-format-story'))
    expect(screen.getByTestId('publication-format-story')).toHaveAttribute('aria-checked', 'true')
    flushSave()

    const saved = loadPublicationDraft(KEY)
    expect(saved?.content.media.map((m) => m.name)).toEqual(['public.jpg', 'scene.jpg'])
    expect(saved?.content.format).toBe('story')

    view.unmount()
    renderWizard()
    expect(screen.getByTestId('decision-draft-resumed')).toBeInTheDocument()
    expect(screen.getByTestId('publication-media-1')).toHaveTextContent('public.jpg')
    expect(screen.getByTestId('publication-format-story')).toHaveAttribute('aria-checked', 'true')
  })

  it('média non partagé : alerte sur la ligne et passage bloqué', async () => {
    picks = [{ id: 'priveeeeeeee', name: 'perso.jpg', mimeType: 'image/jpeg' }]
    renderWizard()
    fireEvent.click(screen.getByTestId('publication-media-add'))
    const row = await screen.findByTestId('publication-media-1')
    await waitFor(() => expect(row).toHaveAttribute('data-shared', 'false'))
    expect(within(row).getByTestId('publication-media-not-shared')).toBeInTheDocument()
    expect(next()).toBeDisabled()
  })

  it('« Suivant » enregistre côté serveur ; un échec réseau ne bloque pas l’assistant', async () => {
    renderWizard()
    fireEvent.click(screen.getByTestId('publication-media-add'))
    await waitFor(() => expect(next()).toBeEnabled())
    fireEvent.click(next())
    await waitFor(() => expect(screen.getByTestId('publication-wizard')).toHaveAttribute('data-step', '2'))
    expect(screen.queryByTestId('publication-wizard-step-1')).not.toBeInTheDocument()
    expect(savePublication).toHaveBeenCalledTimes(1)
    expect(savePublication.mock.calls[0][0]).toMatchObject({ decisionId: null })

    // Tags : virgule = étiquette, doublon ignoré.
    fireEvent.change(screen.getByTestId('publication-tags-input'), { target: { value: 'live,' } })
    fireEvent.change(screen.getByTestId('publication-tags-input'), { target: { value: 'LIVE,' } })
    expect(screen.getAllByTestId(/^publication-tag-\d+$/)).toHaveLength(1)
    expect(screen.getByTestId('publication-caption-count')).toHaveAttribute('data-over', 'false')

    savePublication.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fireEvent.click(next())
    await waitFor(() => expect(screen.getByTestId('publication-wizard')).toHaveAttribute('data-step', '3'))
    // La 2ᵉ sauvegarde réutilise la publication créée par la 1ʳᵉ.
    expect(savePublication.mock.calls[1][0]).toMatchObject({ decisionId: 'd-new' })
  })

  it('étape 3 : échéance proposée la veille, envoi au groupe', async () => {
    renderWizard()
    fireEvent.click(screen.getByTestId('publication-media-add'))
    await waitFor(() => expect(next()).toBeEnabled())
    fireEvent.click(next())
    await waitFor(() => expect(screen.getByTestId('publication-wizard')).toHaveAttribute('data-step', '2'))
    fireEvent.click(next())
    await waitFor(() => expect(screen.getByTestId('publication-wizard')).toHaveAttribute('data-step', '3'))

    fireEvent.change(screen.getByTestId('publication-date'), { target: { value: '2099-10-31' } })
    fireEvent.change(screen.getByTestId('publication-time'), { target: { value: '00:30' } })
    expect(screen.getByTestId('publication-deadline-suggestion')).toHaveTextContent('30 oct. à 18h00')

    fireEvent.click(screen.getByTestId('decision-publish'))
    await waitFor(() => expect(screen.getByText('fiche publication')).toBeInTheDocument())
    expect(submitPublication).toHaveBeenCalledWith({
      decisionId: 'd-new',
      versionId: 'v-new',
      deadlineIso: null,
    })
    // Envoyé : le brouillon du téléphone est effacé.
    expect(loadPublicationDraft(KEY)).toBeNull()
  })

  it('refus du serveur à l’envoi : message lisible, on reste sur l’assistant', async () => {
    submitPublication.mockRejectedValueOnce({ code: '22023', message: 'publication_reel_single_video' })
    renderWizard()
    fireEvent.click(screen.getByTestId('publication-media-add'))
    await waitFor(() => expect(next()).toBeEnabled())
    fireEvent.click(next())
    await waitFor(() => expect(screen.getByTestId('publication-wizard')).toHaveAttribute('data-step', '2'))
    fireEvent.click(next())
    await waitFor(() => expect(screen.getByTestId('publication-wizard')).toHaveAttribute('data-step', '3'))
    fireEvent.change(screen.getByTestId('publication-date'), { target: { value: '2099-12-20' } })
    fireEvent.click(screen.getByTestId('decision-publish'))
    expect(await screen.findByTestId('decision-publish-error')).toHaveTextContent(
      'Un Reel contient une seule vidéo.'
    )
  })
})

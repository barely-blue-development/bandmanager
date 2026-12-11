import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { draftKey, emptyDraft, loadDraft, saveDraft } from '@/lib/decision-draft'

const createDecision = vi.fn()
const toast = vi.fn()

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'uid-ines' } }) }))
vi.mock('@/hooks/use-toast', () => ({ toast: (...a: unknown[]) => toast(...a) }))
vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker: vi.fn() }) }))
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  createDecision: (...a: unknown[]) => createDecision(...a),
}))

import { NewDecisionPage } from '@/app/decisions/new/NewDecisionPage'

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/decisions/new']}>
      <Routes>
        <Route path="/decisions/new" element={<NewDecisionPage />} />
        <Route path="/decisions/:id" element={<p>fiche décision</p>} />
        <Route path="/decisions" element={<p>liste des décisions</p>} />
      </Routes>
    </MemoryRouter>
  )
}

/** Laisse passer l'anti-rebond de la sauvegarde automatique. */
function flushSave() {
  act(() => {
    vi.advanceTimersByTime(600)
  })
}

const publish = () => screen.getByTestId('decision-publish')

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  window.localStorage.clear()
  createDecision.mockReset()
  toast.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('NewDecisionPage (BAR-141)', () => {
  it('Publier est bloqué avec un motif visible tant que sujet et titre manquent', () => {
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Nouvelle décision' })).toHaveFocus()
    expect(publish()).toBeDisabled()
    expect(screen.getByText('Choisis un sujet pour publier')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    expect(screen.getByText('Ajoute un titre pour publier')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Affiche' } })
    expect(publish()).toBeEnabled()
    expect(screen.queryByTestId('decision-publish-help')).toBeNull()
  })

  it('enregistre le brouillon automatiquement et le restaure après fermeture', () => {
    const { unmount } = renderPage()
    expect(screen.getByTestId('decision-draft-status')).toBeEmptyDOMElement()
    fireEvent.click(screen.getByTestId('decision-template-post'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Post du 15 mai' } })
    expect(screen.getByTestId('decision-draft-status')).toHaveTextContent('Enregistrement…')
    flushSave()
    expect(screen.getByTestId('decision-draft-status')).toHaveTextContent('Brouillon')
    expect(loadDraft('uid-ines')?.title).toBe('Post du 15 mai')
    unmount()

    renderPage()
    expect(screen.getByTestId('decision-new-title')).toHaveValue('Post du 15 mai')
    expect(screen.getByTestId('decision-template-post')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('decision-draft-resumed')).toHaveTextContent('Brouillon repris du')
  })

  it("écrit tout de suite quand l'appli passe en arrière-plan", () => {
    renderPage()
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Setlist' } })
    expect(loadDraft('uid-ines')).toBeNull()
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(loadDraft('uid-ines')?.title).toBe('Setlist')
  })

  it('fermer garde le brouillon, sans confirmation', () => {
    renderPage()
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Setlist' } })
    fireEvent.click(screen.getByRole('button', { name: 'Fermer (le brouillon est conservé)' }))
    expect(screen.getByText('liste des décisions')).toBeInTheDocument()
    expect(loadDraft('uid-ines')?.title).toBe('Setlist')
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Brouillon gardé' }))
  })

  it("fermer n'annonce pas « Brouillon gardé » quand l'appareil refuse l'écriture (BAR-154)", () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('plein', 'QuotaExceededError')
    })
    try {
      renderPage()
      fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Setlist' } })
      fireEvent.click(screen.getByRole('button', { name: 'Fermer (le brouillon est conservé)' }))
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Brouillon non enregistré', variant: 'destructive' })
      )
      expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'Brouillon gardé' }))
    } finally {
      setItem.mockRestore()
    }
  })

  it('« Recommencer à zéro » efface le brouillon après confirmation', async () => {
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Ancien' })
    renderPage()
    fireEvent.click(screen.getByTestId('decision-draft-reset'))
    fireEvent.click(await screen.findByRole('button', { name: 'Effacer' }))
    expect(screen.getByTestId('decision-new-title')).toHaveValue('')
    expect(window.localStorage.getItem(draftKey('uid-ines'))).toBeNull()
    expect(screen.queryByTestId('decision-draft-resumed')).toBeNull()
  })

  it('bloque la publication si l’échéance du brouillon repris est passée', () => {
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Vieux', deadline: '2020-01-01T10:00' })
    renderPage()
    expect(screen.getByText('Cette échéance est passée.')).toBeInTheDocument()
    expect(publish()).toBeDisabled()
  })

  it('publication réussie : brouillon effacé, fiche ouverte', async () => {
    createDecision.mockResolvedValue({ id: 'dec-1' })
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Affiche', deadline: '2030-12-18T20:00' })
    renderPage()
    await act(async () => {
      fireEvent.click(publish())
    })
    expect(createDecision).toHaveBeenCalledTimes(1)
    expect(createDecision.mock.calls[0][0]).toMatchObject({ title: 'Affiche', deadline: '2030-12-18T19:00:00.000Z' })
    expect(screen.getByText('fiche décision')).toBeInTheDocument()
    expect(loadDraft('uid-ines')).toBeNull()
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Décision publiée' }))
  })

  it('double toucher sur Publier : un seul envoi', async () => {
    let resolve!: (v: unknown) => void
    createDecision.mockReturnValue(new Promise((r) => (resolve = r)))
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Affiche' })
    renderPage()
    fireEvent.click(publish())
    fireEvent.click(publish())
    expect(publish()).toHaveTextContent('Publication…')
    await act(async () => resolve({ id: 'dec-1' }))
    expect(createDecision).toHaveBeenCalledTimes(1)
  })

  it('échec réseau : brouillon conservé et message sous le bouton', async () => {
    createDecision.mockRejectedValue(new TypeError('Failed to fetch'))
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Affiche' })
    renderPage()
    await act(async () => {
      fireEvent.click(publish())
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Pas de connexion. Ton brouillon est gardé')
    expect(publish()).toHaveTextContent('Réessayer')
    expect(loadDraft('uid-ines')?.title).toBe('Affiche')
  })

  it('hors ligne : rien n’est envoyé', () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false })
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Affiche' })
    renderPage()
    fireEvent.click(publish())
    expect(createDecision).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('Pas de connexion')
  })
})

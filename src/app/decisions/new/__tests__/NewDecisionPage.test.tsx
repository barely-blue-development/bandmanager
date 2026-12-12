import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

// Lot 3 : la base connaît-elle les systèmes à options ? (BAR-166, compatibilité)
const optionSystemsAvailable = vi.fn()
vi.mock('@/lib/decision-systems', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-systems')>()),
  optionSystemsAvailable: () => optionSystemsAvailable(),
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
  optionSystemsAvailable.mockReset().mockResolvedValue(true)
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

describe('NewDecisionPage — systèmes de vote (BAR-169)', () => {
  const card = (system: string) => screen.getByTestId(`decision-system-${system}`)

  it('4 cartes en langage courant, un exemple chacune, Pour / Contre proposé par défaut', () => {
    renderPage()
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => r.querySelector('.font-semibold')?.textContent)).toEqual([
      'Disponibilités',
      'Pour / Contre',
      'Choisir une option',
      'Noter',
    ])
    expect(card('availability')).toHaveTextContent('Ex. : date de la release party ?')
    expect(card('approve_reject')).toHaveAttribute('aria-checked', 'true')
    expect(card('approve_reject')).toHaveTextContent('Proposé')
    expect(card('approve_reject')).toHaveTextContent('Choisi')
    // Lecteur d'écran : description + exemple.
    expect(card('rating')).toHaveAccessibleDescription('Chacun donne 1 à 5 étoiles à chaque option. Ex. : quel morceau en rappel ?')
  })

  it('sujet Date → Disponibilités proposé, saisie des dates ; un choix touché n’est plus modifié', () => {
    renderPage()
    fireEvent.click(screen.getByTestId('decision-template-date'))
    expect(card('availability')).toHaveAttribute('aria-checked', 'true')
    expect(card('availability')).toHaveTextContent('Proposé')
    expect(screen.getByTestId('decision-new-dates')).toBeInTheDocument()
    // L'ancienne date unique du lot 2 disparaît en Disponibilités.
    expect(screen.queryByLabelText('Date proposée')).toBeNull()

    fireEvent.click(card('rating'))
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    expect(card('rating')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('decision-new-options')).toBeInTheDocument()
  })

  it('Disponibilités : au moins 2 dates, puis publication avec les dates à l’heure de Paris', async () => {
    createDecision.mockResolvedValue({ id: 'd-new' })
    renderPage()
    fireEvent.click(screen.getByTestId('decision-template-date'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Release party' } })
    expect(screen.getByText('Ajoute au moins 2 dates pour publier')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('decision-date-0'), { target: { value: '2026-12-12' } })
    fireEvent.change(screen.getByLabelText('Heure de la date 1 (facultative, heure de Paris)'), { target: { value: '20:00' } })
    fireEvent.change(screen.getByTestId('decision-date-1'), { target: { value: '2026-12-13' } })
    expect(publish()).toBeEnabled()
    await act(async () => {
      fireEvent.click(publish())
    })
    const [decision, versions] = createDecision.mock.calls[0]
    expect(decision).toMatchObject({ title: 'Release party', vote_system: 'availability', allow_multiple: false })
    expect(versions[0].options).toEqual([{ date_at: '2026-12-12T19:00:00.000Z' }, { date_at: '2026-12-12T23:00:00.000Z' }])
    expect(await screen.findByText('fiche décision')).toBeInTheDocument()
  })

  it('Choisir une option : options, « Plusieurs réponses possibles », ajout et retrait', async () => {
    createDecision.mockResolvedValue({ id: 'd-new' })
    renderPage()
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    fireEvent.click(card('choice'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'T-shirt' } })
    expect(screen.queryByRole('button', { name: "Supprimer l'option 1" })).toBeNull()
    fireEvent.change(screen.getByTestId('decision-option-0'), { target: { value: 'Noir' } })
    fireEvent.change(screen.getByTestId('decision-option-1'), { target: { value: 'Blanc' } })
    fireEvent.click(screen.getByTestId('decision-add-option'))
    fireEvent.change(screen.getByTestId('decision-option-2'), { target: { value: 'Gris' } })
    fireEvent.click(screen.getByRole('button', { name: "Supprimer l'option 3" }))
    fireEvent.click(screen.getByTestId('decision-allow-multiple'))
    expect(screen.getByTestId('decision-how-computed')).toHaveTextContent('Comment le résultat est calculé ?')
    await act(async () => {
      fireEvent.click(publish())
    })
    const [decision, versions] = createDecision.mock.calls[0]
    expect(decision).toMatchObject({ vote_system: 'choice', allow_multiple: true })
    expect(versions[0].options).toEqual([{ label: 'Noir' }, { label: 'Blanc' }])
  })

  it('10 options au maximum', () => {
    renderPage()
    fireEvent.click(card('rating'))
    for (let i = 0; i < 8; i++) fireEvent.click(screen.getByTestId('decision-add-option'))
    expect(screen.getByTestId('decision-add-option')).toBeDisabled()
    expect(screen.getByText('10 options maximum')).toBeInTheDocument()
  })

  it('le choix de système est gardé dans le brouillon', () => {
    const { unmount } = renderPage()
    fireEvent.click(card('rating'))
    fireEvent.change(screen.getByTestId('decision-option-0'), { target: { value: 'Morceau A' } })
    flushSave()
    unmount()
    renderPage()
    expect(card('rating')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('decision-option-0')).toHaveValue('Morceau A')
  })

  it('base sans la migration du lot 3 : pas de cartes, Pour / Contre publié comme au lot 2', async () => {
    optionSystemsAvailable.mockResolvedValue(false)
    createDecision.mockResolvedValue({ id: 'd-new' })
    renderPage()
    await act(async () => {})
    expect(screen.queryByTestId('decision-system-availability')).toBeNull()
    fireEvent.click(screen.getByTestId('decision-template-date'))
    expect(screen.getByLabelText('Date proposée')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Répét' } })
    await act(async () => {
      fireEvent.click(publish())
    })
    const [decision, versions] = createDecision.mock.calls[0]
    expect(decision).not.toHaveProperty('vote_system')
    expect(versions[0]).not.toHaveProperty('options')
  })

  it('propose le système d’après le titre, sans réécraser une carte touchée (BAR-207)', async () => {
    renderPage()
    await act(async () => {})
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    expect(screen.getByTestId('decision-system-approve_reject')).toHaveAttribute('aria-checked', 'true')
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Notez les morceaux' } })
    expect(screen.getByTestId('decision-system-rating')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('decision-system-rating')).toHaveTextContent('Proposé')
    // Un tap sur une autre carte gagne, et le titre ne la change plus.
    fireEvent.click(screen.getByTestId('decision-system-choice'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Quand fait-on la répét ?' } })
    expect(screen.getByTestId('decision-system-choice')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('decision-system-availability')).toHaveTextContent('Proposé')
  })

  it('« Je ne sais pas lequel choisir » : deux questions, puis la carte conseillée est présélectionnée', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderPage()
    await act(async () => {})
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    await user.click(screen.getByTestId('decision-system-wizard-open'))
    const dialog = screen.getByTestId('decision-system-wizard')
    expect(within(dialog).getByRole('heading', { name: 'Vous décidez sur…' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Plusieurs options' }))
    expect(within(dialog).getByRole('heading', { name: 'Vous cherchez…' })).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: 'Ce qui convient au plus grand nombre (consensus)' }))
    expect(screen.getByTestId('decision-system-wizard-title')).toHaveTextContent(
      'On vous conseille : Choisir une option, plusieurs réponses possibles'
    )
    // « Retour » revient à la question précédente.
    await user.click(within(dialog).getByRole('button', { name: 'Retour' }))
    expect(within(dialog).getByRole('heading', { name: 'Vous cherchez…' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Ce qui convient au plus grand nombre (consensus)' }))
    await user.click(screen.getByTestId('decision-system-wizard-use'))

    expect(screen.queryByTestId('decision-system-wizard')).toBeNull()
    expect(screen.getByTestId('decision-system-wizard-open')).toHaveFocus()
    expect(screen.getByTestId('decision-system-choice')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: /Plusieurs réponses possibles/ })).toBeChecked()
    // Rien n'est imposé : une autre carte reste sélectionnable.
    fireEvent.click(screen.getByTestId('decision-system-rating'))
    expect(screen.getByTestId('decision-system-rating')).toHaveAttribute('aria-checked', 'true')
  })

  it("l'assistant se ferme avec Échap sans rien changer", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderPage()
    await act(async () => {})
    await user.click(screen.getByTestId('decision-system-wizard-open'))
    await user.click(screen.getByRole('button', { name: 'Des dates' }))
    expect(screen.getByTestId('decision-system-wizard-title')).toHaveTextContent('On vous conseille : Disponibilités')
    await user.keyboard('{Escape}')
    expect(screen.queryByTestId('decision-system-wizard')).toBeNull()
    expect(screen.getByTestId('decision-system-wizard-open')).toHaveFocus()
    expect(screen.getByTestId('decision-system-approve_reject')).toHaveAttribute('aria-checked', 'true')
  })
})

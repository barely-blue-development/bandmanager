import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { draftKey, emptyDraft, loadDraft, saveDraft } from '@/lib/decision-draft'
import { ANONYMOUS_NOTICE } from '@/app/decisions/decision-ui'

const createDecision = vi.fn()
const toast = vi.fn()

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'uid-ines' } }) }))
vi.mock('@/hooks/use-toast', () => ({ toast: (...a: unknown[]) => toast(...a) }))
const openPicker = vi.fn()
vi.mock('@/hooks/useGoogleDrivePicker', () => ({ useGoogleDrivePicker: () => ({ openPicker }) }))
vi.mock('@/lib/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decisions')>()),
  createDecision: (...a: unknown[]) => createDecision(...a),
}))

// Lot 3 : la base connaît-elle les systèmes à options ? (BAR-166, compatibilité)
const optionSystemsAvailable = vi.fn()
// Lot 6 : et Mentions, Classer, Élimination ? (BAR-877)
const preferenceSystemsAvailable = vi.fn()
vi.mock('@/lib/decision-systems', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decision-systems')>()),
  optionSystemsAvailable: () => optionSystemsAvailable(),
  preferenceSystemsAvailable: () => preferenceSystemsAvailable(),
}))

import { NewDecisionPage } from '@/app/decisions/new/NewDecisionPage'

// BAR-653 : échéance posée deux ans plus tard que l'année en cours (une date figée finit par passer
// et la publication est alors bloquée). Le 18 décembre est toujours à l'heure d'hiver à Paris.
const AN = new Date().getUTCFullYear() + 2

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
  openPicker.mockReset()
  optionSystemsAvailable.mockReset().mockResolvedValue(true)
  preferenceSystemsAvailable.mockReset().mockResolvedValue(true)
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
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Affiche', deadline: `${AN}-12-18T20:00` })
    renderPage()
    await act(async () => {
      fireEvent.click(publish())
    })
    expect(createDecision).toHaveBeenCalledTimes(1)
    expect(createDecision.mock.calls[0][0]).toMatchObject({ title: 'Affiche', deadline: `${AN}-12-18T19:00:00.000Z` })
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

describe('NewDecisionPage — fichiers Drive Story / Post / Reel (BAR-254)', () => {
  type Pick = (file: { id: string; name: string; mimeType: string }) => void
  const pickedCallbacks = () => openPicker.mock.calls.map(([onPick]) => onPick as Pick)

  it('le fichier choisi s’affiche dans « Liste de contenus » même si le rappel arrive tard', () => {
    renderPage()
    fireEvent.click(screen.getByTestId('decision-template-story'))
    const add = screen.getByRole('button', { name: 'Ajouter un fichier Drive' })
    // Deux sélecteurs ouverts avant le moindre retour (aller-retour OAuth lent).
    fireEvent.click(add)
    fireEvent.click(add)
    const [first, second] = pickedCallbacks()
    act(() => first({ id: 'f1', name: 'visuel-1.jpg', mimeType: 'image/jpeg' }))
    act(() => second({ id: 'f2', name: 'visuel-2.jpg', mimeType: 'image/jpeg' }))

    expect(screen.getByText('visuel-1.jpg')).toBeInTheDocument()
    expect(screen.getByText('visuel-2.jpg')).toBeInTheDocument()
    flushSave()
    expect(loadDraft('uid-ines')?.version.content_files.map((f) => f.id)).toEqual(['f1', 'f2'])
  })

  it('retirer un fichier ne fait pas réapparaître un fichier ajouté entre-temps', () => {
    renderPage()
    fireEvent.click(screen.getByTestId('decision-template-reel'))
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter un fichier Drive' }))
    act(() => pickedCallbacks()[0]({ id: 'f1', name: 'clip.mp4', mimeType: 'video/mp4' }))
    fireEvent.click(screen.getByRole('button', { name: 'Retirer clip.mp4' }))
    expect(screen.queryByText('clip.mp4')).toBeNull()
  })
})

describe('NewDecisionPage — systèmes de vote (BAR-169)', () => {
  const card = (system: string) => screen.getByTestId(`decision-system-${system}`)

  it('4 cartes en langage courant, un exemple chacune, Pour / Contre proposé par défaut', () => {
    renderPage()
    // Lot 5 : « Qui voit les votes ? » est un second groupe radio sur la page.
    const radios = within(screen.getByRole('radiogroup', { name: 'Comment décider ?' })).getAllByRole('radio')
    // Lot 6 : les 3 autres systèmes sont rangés derrière « Plus de systèmes », replié.
    expect(radios.map((r) => r.querySelector('.font-semibold')?.textContent)).toEqual([
      'Disponibilités',
      'Pour / Contre',
      'Choisir une option',
      'Noter',
    ])
    expect(screen.getByTestId('decision-systems-more')).toHaveTextContent('Plus de systèmes · 3')
    expect(screen.getByTestId('decision-systems-more')).toHaveAttribute('aria-expanded', 'false')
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
})

describe('NewDecisionPage — Nominatif / Anonyme (BAR-413)', () => {
  const mode = (privacy: 'nominative' | 'anonymous') => screen.getByTestId(`decision-privacy-${privacy}`)

  it('« Qui voit les votes ? » visible sans dépliant, Nominatif par défaut, verrouillage annoncé', () => {
    renderPage()
    const group = screen.getByRole('radiogroup', { name: 'Qui voit les votes ?' })
    expect(within(group).getAllByRole('radio')).toHaveLength(2)
    expect(mode('nominative')).toHaveAttribute('aria-checked', 'true')
    expect(mode('nominative')).toHaveTextContent('Choisi')
    expect(mode('anonymous')).toHaveAttribute('aria-checked', 'false')
    expect(mode('anonymous')).toHaveAccessibleDescription(
      'On voit qui a voté, pas le choix de chacun. Ce choix est verrouillé dès le premier vote.'
    )
    expect(screen.getByText('Ce choix est verrouillé dès le premier vote.')).toBeVisible()
    expect(screen.queryByTestId('anonymous-notice')).toBeNull()
    // Le volet « Options de vote » a disparu : plus rien à déplier.
    expect(screen.queryByRole('button', { name: /Options de vote/ })).toBeNull()
  })

  it('Anonyme : le texte imposé s’affiche mot pour mot sous le groupe', () => {
    renderPage()
    fireEvent.click(mode('anonymous'))
    expect(mode('anonymous')).toHaveAttribute('aria-checked', 'true')
    expect(mode('nominative')).toHaveAttribute('tabindex', '-1')
    expect(screen.getByTestId('anonymous-notice').textContent).toBe(ANONYMOUS_NOTICE)
    fireEvent.click(mode('nominative'))
    expect(screen.queryByTestId('anonymous-notice')).toBeNull()
  })

  it('clavier : les flèches changent de mode', () => {
    renderPage()
    mode('nominative').focus()
    fireEvent.keyDown(mode('nominative'), { key: 'ArrowDown' })
    expect(mode('anonymous')).toHaveAttribute('aria-checked', 'true')
    expect(mode('anonymous')).toHaveFocus()
  })

  it('publication anonyme : `privacy` envoyé ; nominative : rien de plus qu’avant', async () => {
    createDecision.mockResolvedValue({ id: 'd-anon' })
    renderPage()
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'On change de batteur ?' } })
    fireEvent.click(mode('anonymous'))
    await act(async () => {
      fireEvent.click(publish())
    })
    expect(createDecision.mock.calls[0][0]).toMatchObject({ title: 'On change de batteur ?', privacy: 'anonymous' })
  })

  it('le mode est gardé dans le brouillon', () => {
    const { unmount } = renderPage()
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    fireEvent.click(mode('anonymous'))
    flushSave()
    unmount()
    renderPage()
    expect(mode('anonymous')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('anonymous-notice')).toBeInTheDocument()
  })

  it('base sans la migration du lot 3 : pas de choix, publication nominative', async () => {
    optionSystemsAvailable.mockResolvedValue(false)
    renderPage()
    await act(async () => {})
    expect(screen.queryByTestId('decision-new-privacy')).toBeNull()
  })
})

describe('NewDecisionPage — lot 6 : Mentions, Classer, Élimination (BAR-879)', () => {
  const card = (system: string) => screen.getByTestId(`decision-system-${system}`)
  const more = () => screen.getByTestId('decision-systems-more')
  const systemRadios = () => within(screen.getByRole('radiogroup', { name: 'Comment décider ?' })).getAllByRole('radio')
  const option = (i: number) => screen.getByTestId(`decision-option-${i}`)
  /** Laisse passer le focus rendu par la feuille de l'assistant à sa fermeture (minuterie de Radix). */
  const settle = () =>
    act(async () => {
      vi.advanceTimersByTime(50)
    })
  /** Rendu, puis réponses des sondages de la base (lots 3 et 6) dans `act`. */
  const renderReady = async () => {
    renderPage()
    await act(async () => {})
  }

  it('« Plus de systèmes » déplie les 3 cartes, chacune avec son exemple, dans le même groupe radio', async () => {
    await renderReady()
    expect(screen.queryByTestId('decision-system-ranking')).toBeNull()
    const button = more()
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById(button.getAttribute('aria-controls')!)).not.toBeNull()

    button.focus()
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveTextContent('Moins de systèmes')
    expect(button).toHaveFocus()
    expect(systemRadios().map((r) => r.querySelector('.font-semibold')?.textContent)).toEqual([
      'Disponibilités',
      'Pour / Contre',
      'Choisir une option',
      'Noter',
      'Mentions',
      'Classer',
      'Élimination',
    ])
    expect(card('majority_judgment')).toHaveTextContent('Ex. : quelle salle pour la release ?')
    expect(card('ranking')).toHaveTextContent("Ex. : l'ordre de la setlist ?")
    expect(card('elimination')).toHaveAccessibleDescription(
      "Chacun range les options. À chaque tour, la moins bien classée est éliminée. Ex. : quel nom pour l'album ?"
    )
    expect(within(document.getElementById(button.getAttribute('aria-controls')!)!).getAllByRole('radio')).toHaveLength(3)

    fireEvent.click(button)
    expect(systemRadios()).toHaveLength(4)
    expect(button).toHaveTextContent('Plus de systèmes · 3')
  })

  it('les flèches ne parcourent que les cartes visibles', async () => {
    await renderReady()
    fireEvent.click(card('rating'))
    fireEvent.keyDown(card('rating'), { key: 'ArrowDown' })
    // Replié : on revient à la 1re carte.
    expect(card('availability')).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(more())
    fireEvent.click(card('rating'))
    fireEvent.keyDown(card('rating'), { key: 'ArrowDown' })
    expect(card('majority_judgment')).toHaveAttribute('aria-checked', 'true')
    expect(card('majority_judgment')).toHaveFocus()
    fireEvent.keyDown(card('majority_judgment'), { key: 'ArrowUp' })
    expect(card('rating')).toHaveAttribute('aria-checked', 'true')
  })

  it('un système du lot 6 choisi : dépliant ouvert d’office, 3 lignes d’options, « Choisi » en texte lisible', async () => {
    await renderReady()
    fireEvent.click(more())
    fireEvent.click(card('majority_judgment'))
    expect(more()).toHaveAttribute('aria-disabled', 'true')
    expect(more()).toHaveAccessibleDescription('Ouvert : un de ces systèmes est choisi.')
    fireEvent.click(more())
    expect(more()).toHaveAttribute('aria-expanded', 'true')
    expect(card('majority_judgment')).toHaveAttribute('aria-checked', 'true')
    // Contraste AA (spec Susan §9, point 2) : texte en text-foreground, coche en text-primary.
    const chosen = within(card('majority_judgment')).getByText('Choisi')
    expect(chosen).toHaveClass('text-foreground')
    expect(chosen).not.toHaveClass('text-primary')

    expect(option(2)).toHaveValue('')
    expect(screen.queryByTestId('decision-option-3')).toBeNull()
    expect(screen.queryByRole('button', { name: "Supprimer l'option 1" })).toBeNull()
    expect(screen.getByText('Au moins 3 options.')).toBeInTheDocument()
    expect(screen.getByTestId('decision-how-computed')).toHaveTextContent('Comment le résultat est calculé ?')
    expect(screen.getByTestId('decision-new-privacy')).toBeInTheDocument()
  })

  it('Classer : publication bloquée sous 3 options, puis envoyée avec le système et les libellés', async () => {
    createDecision.mockResolvedValue({ id: 'd-new' })
    await renderReady()
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Rappel de samedi' } })
    fireEvent.click(more())
    fireEvent.click(card('ranking'))
    fireEvent.change(option(0), { target: { value: 'Le Ferrailleur' } })
    fireEvent.change(option(1), { target: { value: 'La Cave' } })
    expect(publish()).toBeDisabled()
    expect(screen.getByTestId('decision-publish-help')).toHaveTextContent('Ajoute au moins 3 options pour ce système.')
    fireEvent.change(option(2), { target: { value: 'Le Petit Bain' } })
    expect(publish()).toBeEnabled()
    await act(async () => {
      fireEvent.click(publish())
    })
    const [decision, versions] = createDecision.mock.calls[0]
    expect(decision).toMatchObject({ vote_system: 'ranking', allow_multiple: false })
    expect(decision).not.toHaveProperty('privacy')
    expect(versions[0].options).toEqual([{ label: 'Le Ferrailleur' }, { label: 'La Cave' }, { label: 'Le Petit Bain' }])
  })

  it('passer de Choisir à Élimination n’efface rien', async () => {
    await renderReady()
    fireEvent.click(card('choice'))
    fireEvent.change(option(0), { target: { value: 'Noir' } })
    fireEvent.change(option(1), { target: { value: 'Blanc' } })
    fireEvent.click(more())
    fireEvent.click(card('elimination'))
    expect(option(0)).toHaveValue('Noir')
    expect(option(1)).toHaveValue('Blanc')
    expect(option(2)).toHaveValue('')
    fireEvent.click(card('choice'))
    expect(option(0)).toHaveValue('Noir')
    expect(option(1)).toHaveValue('Blanc')
    expect(screen.queryByTestId('decision-option-2')).toBeNull()
  })

  it('10 options au plus pour ce système', async () => {
    await renderReady()
    fireEvent.click(more())
    fireEvent.click(card('majority_judgment'))
    for (let i = 0; i < 7; i++) fireEvent.click(screen.getByTestId('decision-add-option'))
    expect(screen.getByTestId('decision-option-9')).toBeInTheDocument()
    expect(screen.getByTestId('decision-add-option')).toBeDisabled()
    expect(screen.getByText('10 options au plus pour ce système.')).toBeInTheDocument()
  })

  it('Élimination en anonyme : `privacy` et le système envoyés ensemble', async () => {
    createDecision.mockResolvedValue({ id: 'd-anon' })
    await renderReady()
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: "Nom de l'album" } })
    fireEvent.click(more())
    fireEvent.click(card('elimination'))
    ;['Bleu', 'Rouge', 'Vert'].forEach((label, i) => fireEvent.change(option(i), { target: { value: label } }))
    fireEvent.click(screen.getByTestId('decision-privacy-anonymous'))
    await act(async () => {
      fireEvent.click(publish())
    })
    expect(createDecision.mock.calls[0][0]).toMatchObject({ vote_system: 'elimination', privacy: 'anonymous' })
  })

  it.each([
    ['decision_privacy_system_unavailable', 'Ce système de vote est toujours nominatif.'],
    ['decision_options_bounds', 'Ce système de vote demande de 3 à 10 options.'],
  ])('refus de la base (%s) : message sous « Publier », brouillon gardé', async (code, message) => {
    createDecision.mockRejectedValue({ code: 'P0001', message: code })
    await renderReady()
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Salle de la release' } })
    fireEvent.click(more())
    fireEvent.click(card('majority_judgment'))
    ;['A', 'B', 'C'].forEach((label, i) => fireEvent.change(option(i), { target: { value: label } }))
    fireEvent.click(screen.getByTestId('decision-privacy-anonymous'))
    await act(async () => {
      fireEvent.click(publish())
    })
    expect(screen.getByTestId('decision-publish-error')).toHaveTextContent(message)
    expect(publish()).toHaveTextContent('Réessayer')
  })

  it('un titre qui parle d’ordre propose Classer et ouvre « Plus de systèmes »', async () => {
    await renderReady()
    fireEvent.click(screen.getByTestId('decision-template-binary'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Ordre de la setlist' } })
    expect(card('ranking')).toHaveAttribute('aria-checked', 'true')
    expect(card('ranking')).toHaveTextContent('Proposé')
    expect(more()).toHaveAttribute('aria-expanded', 'true')
    // Une carte touchée fige le choix : le titre ne le change plus.
    fireEvent.click(card('rating'))
    fireEvent.change(screen.getByTestId('decision-new-title'), { target: { value: 'Classement des morceaux' } })
    expect(card('rating')).toHaveAttribute('aria-checked', 'true')
    expect(more()).toHaveAttribute('aria-expanded', 'true')
  })

  it('base sans la migration du lot 6 : ni dépliant ni conseil du lot 6, brouillon ramené au système proposé', async () => {
    preferenceSystemsAvailable.mockResolvedValue(false)
    createDecision.mockResolvedValue({ id: 'd-new' })
    saveDraft('uid-ines', { ...emptyDraft(), template: 'binary', title: 'Ordre de la setlist', system: 'ranking', options: ['A', 'B', 'C'] })
    await renderReady()
    expect(screen.queryByTestId('decision-systems-more')).toBeNull()
    expect(systemRadios()).toHaveLength(4)
    expect(card('approve_reject')).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(screen.getByTestId('system-helper-open'))
    fireEvent.click(screen.getByTestId('system-helper-answer-more-options'))
    expect(screen.queryByTestId('system-helper-answer-full-order')).toBeNull()
    expect(screen.queryByTestId('system-helper-answer-no-rejection')).toBeNull()
    expect(screen.queryByTestId('system-helper-answer-pairwise')).toBeNull()
    expect(screen.getByTestId('system-helper-answer-all-that-fit')).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await settle()

    await act(async () => {
      fireEvent.click(publish())
    })
    expect(createDecision.mock.calls[0][0]).not.toHaveProperty('vote_system')
  })

  describe('assistant « Je ne sais pas lequel choisir »', () => {
    const sheet = () => screen.getByTestId('system-helper-sheet')

    it('deux questions au plus, puis un conseil ; « Utiliser Mentions » choisit la carte et y met le focus', async () => {
      await renderReady()
      fireEvent.click(screen.getByTestId('system-helper-open'))
      expect(sheet()).toHaveTextContent('Question 1')
      expect(sheet()).not.toHaveTextContent('sur 2')
      expect(screen.getByRole('heading', { name: 'Sur quoi décidez-vous ?' })).toHaveFocus()
      expect(within(sheet()).queryByRole('button', { name: 'Retour' })).toBeNull()

      fireEvent.click(screen.getByTestId('system-helper-answer-more-options'))
      expect(sheet()).toHaveTextContent('Question 2')
      expect(screen.getByRole('heading', { name: 'Tu cherches…' })).toHaveFocus()
      expect(screen.getByTestId('system-helper-answer-full-order')).toHaveTextContent('Un ordre complet (setlist, priorités)')

      fireEvent.click(screen.getByTestId('system-helper-answer-no-rejection'))
      expect(screen.getByRole('heading', { name: 'On te conseille : Mentions' })).toHaveFocus()
      expect(screen.getByTestId('system-helper-result')).toHaveTextContent('Mentions')
      expect(sheet()).toHaveTextContent('Pourquoi : Une option rejetée par une partie du groupe a peu de chances de gagner.')

      fireEvent.click(screen.getByTestId('system-helper-use'))
      await settle()
      expect(screen.queryByTestId('system-helper-sheet')).toBeNull()
      expect(card('majority_judgment')).toHaveAttribute('aria-checked', 'true')
      expect(card('majority_judgment')).toHaveFocus()
      expect(more()).toHaveAttribute('aria-expanded', 'true')
    })

    it('« Retour » : la réponse déjà donnée est cochée', async () => {
      await renderReady()
      fireEvent.click(screen.getByTestId('system-helper-open'))
      fireEvent.click(screen.getByTestId('system-helper-answer-two-options'))
      expect(screen.getByTestId('system-helper-answer-favorite')).toBeInTheDocument()
      fireEvent.click(within(sheet()).getByRole('button', { name: 'Retour' }))
      expect(screen.getByTestId('system-helper-answer-two-options')).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByTestId('system-helper-answer-dates')).not.toHaveAttribute('aria-pressed')
      // Du conseil, « Retour » ramène à la question qui y a mené.
      fireEvent.click(screen.getByTestId('system-helper-answer-two-options'))
      fireEvent.click(screen.getByTestId('system-helper-answer-each-option'))
      expect(screen.getByTestId('system-helper-result')).toHaveTextContent('Noter')
      fireEvent.click(within(sheet()).getByRole('button', { name: 'Retour' }))
      expect(screen.getByTestId('system-helper-answer-each-option')).toHaveAttribute('aria-pressed', 'true')
    })

    it('« Toutes celles qui conviennent » : Choisir une option avec plusieurs réponses', async () => {
      await renderReady()
      fireEvent.click(screen.getByTestId('system-helper-open'))
      fireEvent.click(screen.getByTestId('system-helper-answer-more-options'))
      fireEvent.click(screen.getByTestId('system-helper-answer-all-that-fit'))
      expect(sheet()).toHaveTextContent('Plusieurs réponses possibles')
      expect(sheet()).toHaveTextContent('Pourquoi : Chacun coche toutes celles qui lui vont.')
      expect(screen.getByTestId('system-helper-use')).toHaveTextContent('Utiliser Choisir une option')
      fireEvent.click(screen.getByTestId('system-helper-use'))
      await settle()
      expect(card('choice')).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByTestId('decision-allow-multiple')).toHaveAttribute('aria-checked', 'true')
    })

    it('« Voir tous les systèmes » ouvre « Plus de systèmes » et rend le focus à la carte cochée', async () => {
      await renderReady()
      fireEvent.click(screen.getByTestId('system-helper-open'))
      fireEvent.click(screen.getByTestId('system-helper-answer-more-options'))
      fireEvent.click(screen.getByTestId('system-helper-answer-pairwise'))
      expect(sheet()).toHaveTextContent('Pourquoi : Une option que le groupe préfère à chacune des autres gagne toujours.')
      fireEvent.click(within(sheet()).getByRole('button', { name: 'Voir tous les systèmes' }))
      await settle()
      expect(screen.queryByTestId('system-helper-sheet')).toBeNull()
      expect(more()).toHaveAttribute('aria-expanded', 'true')
      expect(card('elimination')).toBeInTheDocument()
      // Rien n'a été choisi : Pour / Contre reste coché, et reçoit le focus.
      expect(card('approve_reject')).toHaveAttribute('aria-checked', 'true')
      expect(card('approve_reject')).toHaveFocus()
    })

    it('✕ ou Échap : rien ne change, le focus revient au lien', async () => {
      await renderReady()
      const open = screen.getByTestId('system-helper-open')
      fireEvent.click(open)
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
      await settle()
      expect(screen.queryByTestId('system-helper-sheet')).toBeNull()
      expect(open).toHaveFocus()
      // L'écran de création reste ouvert : Échap n'a fermé que la feuille.
      expect(screen.getByRole('heading', { level: 1, name: 'Nouvelle décision' })).toBeInTheDocument()

      fireEvent.click(open)
      // Le ✕ de 44 px de la feuille vient en premier ; la croix de 16 px de DialogContent, dernier
      // enfant, est masquée par une classe que jsdom n'applique pas.
      fireEvent.click(within(sheet()).getAllByRole('button', { name: 'Fermer' })[0])
      await settle()
      expect(open).toHaveFocus()
      expect(card('approve_reject')).toHaveAttribute('aria-checked', 'true')
    })

    it('ne garde pas les réponses d’une ouverture à l’autre', async () => {
      await renderReady()
      fireEvent.click(screen.getByTestId('system-helper-open'))
      fireEvent.click(screen.getByTestId('system-helper-answer-dates'))
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
      await settle()
      fireEvent.click(screen.getByTestId('system-helper-open'))
      expect(sheet()).toHaveTextContent('Question 1')
      expect(screen.getByTestId('system-helper-answer-dates')).not.toHaveAttribute('aria-pressed')
    })
  })
})
